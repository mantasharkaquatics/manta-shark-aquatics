import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createServerClient } from '@supabase/ssr'
import { createClient as createSvcClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { tierFor, TEAM_SQUAD_CAP } from '@/lib/team-tiers'
import { teamSeatsHeld } from '@/lib/waitlist'
import { FIRST_TOPUP_BANK_CAP_DOLLARS, MIN_TOPUP_DOLLARS, MAX_TOPUP_DOLLARS, TOPUP_PRESETS } from '@/lib/points'
import { familyOf } from '@/lib/api-auth'
import { familyCustomer, checkoutCustomer } from '@/lib/stripe-customer'
import { appReturnUrl, fromApp } from '@/lib/app-return'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2026-05-27.dahlia' as any })

export async function POST(req: NextRequest) {
  try {
    const { planId, studentId, points: requestedDollars, settleArrears } = await req.json()

    // Swim Team is still a monthly membership and still comes through here.
    // Everything else is now a points top-up.
    if (planId && planId !== 'team') {
      return NextResponse.json({ error: 'Lesson packages have been replaced by points' }, { status: 400 })
    }

    const cookieStore = await cookies()
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { cookies: { getAll() { return cookieStore.getAll() }, setAll() {} } }
    )

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Not logged in' }, { status: 401 })

    // With the service key: a second guardian's family is found through
    // parent_guardians, which the browser's key cannot read.
    const famSvc = createSvcClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const { data: parent } = await familyOf(famSvc, user.id, 'id, first_name, last_name, email')

    if (!parent) return NextResponse.json({ error: 'Parent not found' }, { status: 404 })

    // Swim Team: per-student monthly subscription (spec v1.1) — price comes from
    // team_tiers.monthly_price_cents, level-matched tier, 24 cap
    if (planId === 'team') {
      if (!studentId) return NextResponse.json({ error: 'Please select a student to enroll.' }, { status: 400 })
      const svc = createSvcClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

      const { data: student } = await svc
        .from('students').select('id, full_name, parent_id, current_level, current_stage')
        .eq('id', studentId).single()
      if (!student || student.parent_id !== parent.id)
        return NextResponse.json({ error: 'Student not found on this account.' }, { status: 403 })
      if (!student.current_level)
        return NextResponse.json({ error: 'This student needs a swim assessment before joining the team.' }, { status: 400 })

      // A band runs from one curriculum position to another, and a position is
      // a level and a stage -- Intermediate ends inside Level 7 where Elite
      // begins. That cannot be a level range filter, so read the bands and
      // choose in code.
      const { data: allTiers } = await svc
        .from('team_tiers').select('id, name, monthly_price_cents, level_min, level_max, min_stage, max_stage')
        .eq('active', true).order('level_min').order('min_stage')
      const tier = tierFor(allTiers || [], student.current_level, student.current_stage)
      if (!tier)
        return NextResponse.json({ error: 'There is no team for this student\'s current level. Teams start at Level 4.' }, { status: 400 })

      const { data: existingRows } = await svc
        .from('team_memberships').select('id, stripe_subscription_id, expires_at')
        .eq('student_id', student.id).in('status', ['active', 'past_due'])
      const liveSub = (existingRows || []).find(r => r.stripe_subscription_id)
      if (liveSub)
        return NextResponse.json({ error: 'This student already has an active team membership.' }, { status: 400 })
      // Prepaid conversion (owner 2026-07-22): a live prepaid membership may convert to the subscription;
      // billing anchors at the prepaid expiry via trial_end so no paid days are lost.
      // A LAPSED prepaid converts too (owner, 2026-10-13): it stays status
      // 'active' after its date, and idx_tm_active_student allows one 'active'
      // row per swimmer, so a second (subscription) row could not be added --
      // the webhook took the unique violation for a duplicate delivery and the
      // family paid for a month with no membership recorded. It is billed at
      // once (no trial_end: its date has passed) and the squad cap still applies.
      const isInDate = (r: { expires_at: string | null }) => !!r.expires_at && new Date(r.expires_at) > new Date()
      const prepaidRows = (existingRows || []).filter(r => !r.stripe_subscription_id)
      const prepaid = prepaidRows.find(isInDate) || prepaidRows[0] || null
      const prepaidLapsed = !!prepaid && !isInDate(prepaid)

      if (!prepaid || prepaidLapsed) {
        const { count: members } = await svc
          .from('team_memberships').select('id', { count: 'exact', head: true })
          .eq('team_tier_id', tier.id).in('status', ['active', 'past_due'])
          // Lapsed prepaid rows stay 'active'; expiry frees the seat.
          .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
        // A place offered to a waitlisted family is theirs for now (lib/waitlist.ts).
        if ((members || 0) + await teamSeatsHeld(svc, tier.id, student.id) >= TEAM_SQUAD_CAP)
          return NextResponse.json({ error: `${tier.name} is currently full. You can join the waitlist on the Swim Team page.` }, { status: 409 })
      }

      // Never fall back to a guessed amount — this is a real charge.
      const priceCents = tier.monthly_price_cents
      if (!priceCents || priceCents <= 0)
        return NextResponse.json({ error: 'Team pricing is not configured. Please contact us.' }, { status: 500 })

      const subMeta: Record<string, string> = { type: 'team_subscription', parent_id: parent.id, student_id: student.id, team_tier_id: tier.id }
      if (prepaid) subMeta.prepaid_membership_id = prepaid.id
      // Stripe checkout requires trial_end >48h in the future; if expiry is closer, bill immediately
      const trialEnd = prepaid && new Date(prepaid.expires_at).getTime() > Date.now() + 49 * 3600 * 1000
        ? Math.floor(new Date(prepaid.expires_at).getTime() / 1000)
        : undefined
      // Only one way to pay at a time (owner, 2026-10-06): any team checkout
      // still open for this swimmer -- another tab, or Back and Join again --
      // is closed before a new one opens, so two can never both be paid. The
      // webhook still cancels and refunds a second one if it slips through.
      try {
        const open = await stripe.checkout.sessions.list({
          status: 'open',
          created: { gte: Math.floor(Date.now() / 1000) - 24 * 60 * 60 },
          limit: 100,
        } as Stripe.Checkout.SessionListParams).autoPagingToArray({ limit: 1000 })
        for (const cs of open) {
          if (cs.status !== 'open' || cs.metadata?.type !== 'team_subscription' || cs.metadata?.student_id !== student.id) continue
          await stripe.checkout.sessions.expire(cs.id).catch(() => {})
        }
      } catch (e: any) {
        console.error('team checkout: could not close older checkouts:', e?.message)
      }

      // Card only (owner 2026-10-21). Link was added on 2026-10-16 (audit
      // F26) and removed again: its fee is almost a card's, a family has no
      // reason to pick it, and the owner did not want it offered. No plain
      // ACH either: the membership is recorded as active the moment checkout
      // completes, and an ACH debit takes up to 4 business days to confirm --
      // and can still fail after the swimmer has started practising. The
      // webhook's generic us_bank_account handling stays for the points
      // top-up and for older team subscriptions that may still be billed by ACH.
      const session = await stripe.checkout.sessions.create({
        locale: 'en',
        payment_method_types: ['card'],
        mode: 'subscription',
        customer_email: parent.email,
        line_items: [{
          price_data: {
            currency: 'usd',
            product_data: { name: `${tier.name} · Monthly Membership (${student.full_name})` },
            unit_amount: priceCents,
            recurring: { interval: 'month' },
          },
          quantity: 1,
        }],
        metadata: subMeta,
        subscription_data: { metadata: subMeta, ...(trialEnd ? { trial_end: trialEnd } : {}) },
        // From the app: /api/app-return opens the app again (lib/app-return.ts).
        success_url: fromApp(req) ? appReturnUrl(req, 'team', 'paid') : `${process.env.NEXT_PUBLIC_APP_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}&team=1`,
        cancel_url: fromApp(req) ? appReturnUrl(req, 'team', 'cancel') : `${process.env.NEXT_PUBLIC_APP_URL}/plans`,
      })
      return NextResponse.json({ url: session.url })
    }

    // ---- POINTS PURCHASE ----------------------------------------------
    // Not a package any more: the parent names a dollar amount and the wallet
    // is credited one point per dollar. lib/points.ts holds what a lesson
    // costs; nothing about the price of lessons belongs in this route.
    // Settling arrears (owner, 2026-10-08): a family whose payment came back
    // pays exactly what it owes -- at least the minimum top-up, the rest of
    // which stays as purchased points -- instead of a whole 10-lesson pack.
    // Worked out here from the wallet, not taken from the page.
    let pointsDollars = requestedDollars
    if (settleArrears === true) {
      const svcW = createSvcClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
      const { data: w } = await svcW.from('point_wallets').select('balance_purchased').eq('parent_id', parent.id).maybeSingle()
      const owed = w && Number(w.balance_purchased) < 0 ? Math.ceil(-Number(w.balance_purchased)) : 0
      if (owed <= 0) return NextResponse.json({ error: 'NO_ARREARS' }, { status: 400 })
      pointsDollars = Math.max(owed, MIN_TOPUP_DOLLARS)
    }
    const dollars = Math.floor(Number(pointsDollars))
    if (!Number.isFinite(dollars) || dollars < MIN_TOPUP_DOLLARS || dollars > MAX_TOPUP_DOLLARS) {
      return NextResponse.json({ error: 'INVALID_AMOUNT' }, { status: 400 })
    }
    // Only the amounts the website sells (lib/points TOPUP_PRESETS); any other
    // is a front-desk sale. The page and the chat assistant only ever send a
    // preset, but this route took any whole dollar from the minimum up (found
    // 2026-10-15). Settling arrears keeps its exact amount.
    if (settleArrears !== true && !TOPUP_PRESETS.includes(dollars)) {
      return NextResponse.json({ error: 'INVALID_AMOUNT' }, { status: 400 })
    }

    // A brand-new family buys the Swim Assessment, not a wallet full of points.
    // Owner, 2026-10-13: online top-ups open once at least one swimmer in the
    // family has FINISHED the assessment (has a level). It used to open as soon
    // as an assessment was booked, so a family could pay $1,950 before anyone
    // had seen the child swim -- and if the assessment changes their mind, that
    // is a refund. Per family, not per student: once anyone here has a level
    // we have met this family. A level assigned by hand in the admin panel
    // counts, which is how a family assessed in person gets through, and the
    // front desk (POS) can still sell points. Paying off arrears is never
    // blocked: that money is owed.
    const svcForGate = createSvcClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
    if (settleArrears !== true) {
      const { data: levelled, error: lvErr } = await svcForGate
        .from('students')
        .select('id')
        .eq('parent_id', parent.id)
        .not('current_level', 'is', null)
        .limit(1)
      if (lvErr) return NextResponse.json({ error: 'Could not check your account. Please try again.' }, { status: 500 })
      if (!levelled || levelled.length === 0) {
        // Two answers, because "book a Swim Assessment" is wrong for a family
        // who just booked one: theirs is "after the assessment".
        const { data: booked } = await svcForGate
          .from('bookings')
          .select('id')
          .eq('parent_id', parent.id)
          .eq('is_trial', true)
          .neq('status', 'cancelled')
          .limit(1)
        return NextResponse.json({ error: booked && booked.length > 0 ? 'ASSESSMENT_PENDING' : 'NEEDS_ASSESSMENT' }, { status: 400 })
      }
    }

    // ---- WHICH PAYMENT METHODS THIS FAMILY GETS -----------------------
    // Bank debit is far cheaper than a card (0.8% capped at $5, against
    // 2.9% + 30c) and the points go into the wallet immediately either way.
    // What differs is that a bank debit can be taken back later, so it is
    // withheld in the two cases where that would cost us real money:
    // a family who already owes us for a payment that came back, and a family
    // we have never been paid by putting through more than the first-top-up
    // cap. Neither is blocked from buying -- they are offered cards.
    let bankDebitOk = true
    let capApplies = false
    const { data: existingWallet } = await svcForGate
      .from('point_wallets').select('balance_purchased').eq('parent_id', parent.id).maybeSingle()
    if ((existingWallet?.balance_purchased ?? 0) < 0) {
      bankDebitOk = false
    } else {
      // "Paid by us before" used to mean any purchases row with status 'paid',
      // which a Swim Assessment writes, and which a bank-debit top-up writes
      // the moment checkout completes -- days before the money settles. So
      // the cap never applied: a family's first $500 debit, still unsettled,
      // lifted it for a $10,000 one (found 2026-10-05).
      //
      // And the cap is on the TOTAL not yet settled, not on this one checkout:
      // five $500 debits from an empty account were five passes of a $500 cap,
      // and the points land before the money does (found 2026-10-05).
      //
      // And it has to hold when several checkouts are opened at once (found
      // 2026-10-07): ten simultaneous requests each read "nothing outstanding"
      // before any of them had created its checkout, and each got bank debit.
      // So, for a family the cap applies to, only ONE bank-debit points
      // checkout may be open at a time -- the same rule the Swim Team checkout
      // follows. Older ones are closed here before this one is weighed, and
      // after creating it we look again: if a request running alongside made
      // a newer one, ours gives way (see keepOnlyNewestBankDebit). A checkout
      // that has been paid but not yet credited by the webhook is counted
      // too (bankDebitExposure).
      const exposure = await bankDebitExposure(svcForGate, parent.id)
      if (exposure.settled) {
        bankDebitOk = true
      } else if (exposure.unsettledDollars === null
        || exposure.unsettledDollars + dollars > FIRST_TOPUP_BANK_CAP_DOLLARS) {
        // Cards only. Any open bank-debit checkout is left alone: this one
        // cannot add to what is owed, so there is no reason to close it.
        bankDebitOk = false
      } else {
        const stillOpen = await closeCheckouts(exposure.openBankDebit)
        bankDebitOk = stillOpen !== null
          && exposure.unsettledDollars + stillOpen + dollars <= FIRST_TOPUP_BANK_CAP_DOLLARS
        capApplies = true
      }
    }

    // The family's Stripe customer, so a card they chose to remember is
    // offered and a new one can be saved (lib/stripe-customer.ts).
    const customerId = await familyCustomer(stripe, famSvc, parent)
    // From the app: /api/app-return opens the app again (lib/app-return.ts).
    const back = fromApp(req)
      ? { success: appReturnUrl(req, 'points', 'paid'), cancel: appReturnUrl(req, 'points', 'cancel') }
      : { success: `${process.env.NEXT_PUBLIC_APP_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`, cancel: `${process.env.NEXT_PUBLIC_APP_URL}/plans` }
    const session = await createPointsCheckout(parent, dollars, bankDebitOk, customerId, back)
    if (bankDebitOk && capApplies && !(await keepOnlyNewestBankDebit(parent.id, session))) {
      // A newer bank-debit checkout for this family appeared while ours was
      // being made. Ours has been closed; the parent gets a card checkout.
      const cardOnly = await createPointsCheckout(parent, dollars, false, customerId, back)
      return NextResponse.json({ url: cardOnly.url })
    }

    return NextResponse.json({ url: session.url })
  } catch (err: any) {
    console.error('Stripe checkout error:', err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}

/** The points checkout itself; bank debit offered only when bankDebitOk. */
function createPointsCheckout(
  parent: { id: string; email: string },
  dollars: number,
  bankDebitOk: boolean,
  customerId: string | null,
  back: { success: string; cancel: string },
): Promise<Stripe.Checkout.Session> {
  return stripe.checkout.sessions.create({
    locale: 'en',
    payment_method_types: bankDebitOk ? ['card', 'us_bank_account'] : ['card'],
    mode: 'payment',
    ...checkoutCustomer(customerId, parent.email),
    line_items: [{
      price_data: {
        currency: 'usd',
        product_data: {
          name: `${dollars.toLocaleString('en-US')} lesson points`,
          description: 'One point books one dollar of lessons. Points you buy never expire.',
        },
        unit_amount: dollars * 100,
      },
      quantity: 1,
    }],
    metadata: {
      kind: 'points',
      parent_id: parent.id,
      points: String(dollars),
    },
    // An open bank-debit checkout counts against the cap (bankDebitExposure),
    // so one the parent walked away from should not hold it for Stripe's
    // default 24 hours. An hour is plenty to finish paying.
    ...(bankDebitOk ? { expires_at: Math.floor(Date.now() / 1000) + 60 * 60 } : {}),
    success_url: back.success,
    cancel_url: back.cancel,
  })
}

/**
 * Has this family ever paid us for points with money that actually arrived,
 * and if not, how many dollars of bank debit are still on their way?
 *
 * A points purchase is one with a 'purchase' row in the ledger -- the only
 * writers are the points webhook and the desk POS, so a Swim Assessment (no
 * ledger row) never counts -- and that was not later reversed. It has
 * settled when:
 *   - it was taken at the desk without Stripe (cash and the like), or
 *   - its Stripe payment intent says 'succeeded'. A card succeeds at once; a
 *     bank debit sits in 'processing' until the funds settle and only then
 *     succeeds, so this is the settlement signal for both.
 * purchases.fee_captured_at was considered and not used: it is filled
 * best-effort and, for bank debits, only by the backfill an admin runs by
 * hand, so a settled debit could wait on it indefinitely.
 *
 * With nothing settled, every unreversed purchase that is not 'succeeded' is
 * money still owed to us, and so is every completed points checkout the
 * ledger has not recorded yet. The bank-debit points checkouts this family
 * has open right now come back separately as openBankDebit: the caller closes
 * them rather than adding them up, so only one is ever open (2026-10-07).
 * unsettledDollars is null when that could not be worked out; the caller then
 * offers cards only.
 */
type OpenCheckout = { id: string; created: number; points: number }

async function bankDebitExposure(svc: any, parentId: string): Promise<{ settled: boolean; unsettledDollars: number | null; openBankDebit: OpenCheckout[] }> {
  const { data: rows, error } = await svc
    .from('point_ledger')
    .select('reason, stripe_session_id, delta_purchased, created_at')
    .eq('parent_id', parentId)
    .in('reason', ['purchase', 'payment_failed', 'chargeback'])
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) {
    console.error('bank-cap check: could not read the ledger:', error.message)
    return { settled: false, unsettledDollars: null, openBankDebit: [] }
  }
  const reversed = new Set((rows || [])
    .filter((r: any) => r.reason !== 'purchase' && r.stripe_session_id)
    .map((r: any) => r.stripe_session_id))
  const bought = (rows || []).filter((r: any) =>
    r.reason === 'purchase' && !(r.stripe_session_id && reversed.has(r.stripe_session_id)))
  if (bought.some((r: any) => !r.stripe_session_id)) return { settled: true, unsettledDollars: 0, openBankDebit: [] }

  // Newest first, stopping at the first settled one -- for a family we know,
  // that is usually the first or second. A family with no settled payment has
  // only a few purchases; past ten unsettled ones the answer is "cards".
  let unsettled = 0
  let unknown = false
  for (const [i, r] of bought.entries()) {
    if (i >= 10) return { settled: false, unsettledDollars: null, openBankDebit: [] }
    const key = String(r.stripe_session_id)
    try {
      let pi: Stripe.PaymentIntent | string | null = null
      if (key.startsWith('cs_')) {
        const cs = await stripe.checkout.sessions.retrieve(key, { expand: ['payment_intent'] })
        pi = cs.payment_intent
      } else if (key.startsWith('pi_')) {
        pi = await stripe.paymentIntents.retrieve(key)
      }
      if (pi && typeof pi === 'object' && pi.status === 'succeeded') return { settled: true, unsettledDollars: 0, openBankDebit: [] }
    } catch (e: any) {
      // Unknown is not settled: the family is offered cards, not refused.
      console.error(`bank-cap check: could not read ${key}:`, e?.message)
      unknown = true
      continue
    }
    unsettled += Math.max(0, Number(r.delta_purchased) || 0)
  }
  if (unknown) return { settled: false, unsettledDollars: null, openBankDebit: [] }

  // This family's recent points checkouts on Stripe.
  //  - Open ones offering bank debit are returned for the caller to close
  //    (they are not added here: only one may stay open, see the caller).
  //  - Completed ones the ledger has never heard of are paid-but-not-yet-
  //    credited: the webhook has not landed, or failed and is being retried.
  //    They were neither open nor in the ledger, so a checkout opened in that
  //    gap used to see nothing outstanding (found 2026-10-07). Unless the
  //    money has already arrived (payment_status 'paid'), they count.
  const recent = await recentPointsCheckouts(parentId)
  if (!recent) return { settled: false, unsettledDollars: null, openBankDebit: [] }
  const inLedger = new Set((rows || []).map((r: any) => r.stripe_session_id).filter(Boolean))
  const openBankDebit: OpenCheckout[] = []
  for (const cs of recent) {
    const points = Math.max(0, Number(cs.metadata?.points) || 0)
    if (cs.status === 'open') {
      if ((cs.payment_method_types || []).includes('us_bank_account')) openBankDebit.push({ id: cs.id, created: createdAt(cs), points })
    } else if (cs.status === 'complete' && cs.payment_status !== 'paid' && !inLedger.has(cs.id)) {
      unsettled += points
    }
  }
  return { settled: false, unsettledDollars: unsettled, openBankDebit }
}

/** Cast: `created` is on every Stripe object, but not in the Session type
 *  this project's type check resolves (same gap as the list params). */
const createdAt = (cs: Stripe.Checkout.Session): number => Number((cs as any).created) || 0

/** This family's points checkouts from the last three days (bank-debit ones
 *  expire after an hour; three days covers Stripe's webhook retries for a
 *  completed one not yet credited). null when Stripe could not be read. */
async function recentPointsCheckouts(parentId: string): Promise<Stripe.Checkout.Session[] | null> {
  try {
    // Cast: these filters are in Stripe's API and in the SDK's .d.ts, but this
    // project's type check sees only the pagination fields of the params type.
    const all = await stripe.checkout.sessions.list({
      created: { gte: Math.floor(Date.now() / 1000) - 3 * 24 * 60 * 60 },
      limit: 100,
    } as Stripe.Checkout.SessionListParams).autoPagingToArray({ limit: 1000 })
    return all.filter(cs => cs.metadata?.kind === 'points' && cs.metadata?.parent_id === parentId)
  } catch (e: any) {
    console.error('bank-cap check: could not list checkouts:', e?.message)
    return null
  }
}

/** Close these open checkouts. Returns the points on any that could not be
 *  closed -- most likely paid a moment ago -- so they still count against the
 *  cap, or null if Stripe could not be asked (the caller offers cards). */
async function closeCheckouts(open: OpenCheckout[]): Promise<number | null> {
  let stillOpen = 0
  for (const cs of open) {
    try {
      await stripe.checkout.sessions.expire(cs.id)
    } catch (e: any) {
      try {
        const now = await stripe.checkout.sessions.retrieve(cs.id)
        if (now.status === 'expired') continue
        if (now.status === 'complete' && now.payment_status === 'paid') continue
      } catch {
        return null
      }
      console.error(`bank-cap check: could not close ${cs.id}:`, e?.message)
      stillOpen += cs.points
    }
  }
  return stillOpen
}

/**
 * After creating a bank-debit points checkout: is it the only one this family
 * has open? Requests made side by side all pass the cap check before any of
 * them has created its checkout, so each looks again afterwards. Every one of
 * them sees the same set and applies the same rule -- the newest (by created
 * time, then id) stays, every other is closed -- so they agree on a single
 * survivor without a lock. Returns false when ours is not the survivor; it
 * has then been closed. If Stripe cannot be read, ours stands: it passed the
 * check before it was made.
 */
async function keepOnlyNewestBankDebit(parentId: string, mine: Stripe.Checkout.Session): Promise<boolean> {
  const recent = await recentPointsCheckouts(parentId)
  if (!recent) return true
  const newer = (a: Stripe.Checkout.Session, b: Stripe.Checkout.Session) =>
    createdAt(a) > createdAt(b) || (createdAt(a) === createdAt(b) && a.id > b.id)
  const rivals = recent.filter(cs =>
    cs.id !== mine.id && cs.status === 'open' && (cs.payment_method_types || []).includes('us_bank_account'))
  if (rivals.some(cs => newer(cs, mine))) {
    await stripe.checkout.sessions.expire(mine.id).catch((e: any) =>
      console.error(`bank-cap check: could not close ${mine.id}:`, e?.message))
    return false
  }
  for (const cs of rivals) {
    await stripe.checkout.sessions.expire(cs.id).catch(() => {})
  }
  return true
}
