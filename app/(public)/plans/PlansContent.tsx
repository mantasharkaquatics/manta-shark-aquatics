'use client'

import { useState, useEffect, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useT, useLocale } from '@/lib/i18n/provider'
import { tDb } from '@/lib/i18n'
import { tierBandLabel } from '@/lib/team-tiers'
import { TRIAL_PRICE_CENTS } from '@/lib/plans'
import {
  BASE_POINTS, MIN_TOPUP_DOLLARS, MAX_TOPUP_DOLLARS,
  TOPUP_COURSES_SHOWN, TOPUP_LESSON_COUNTS, topUpAmount, type TopUpCourse,
  OFF_PEAK_DISCOUNT, OFF_PEAK_ENABLED, GROUP_CLASSES_OPEN, courseOpen,
  ASSESSMENT_POINTS, ASSESSMENT_CREDIT_LESSONS, ASSESSMENT_CREDIT_DAYS, CASH_REFUND_ENABLED,
} from '@/lib/points'
import Link from 'next/link'
import { localePath } from '@/lib/i18n/paths'
import { BRAND } from '@/lib/brand'
import BrandRoot from '@/components/brand/BrandRoot'
import SettleArrearsButton from '@/components/SettleArrearsButton'
import { useFamilyStatus } from '@/lib/use-family-status'
import { myFamilyRole } from '@/lib/my-parent'
import { useFamilyRole } from '@/lib/use-viewer'
import ZellePay from '@/components/ZellePay'
import { appLook } from '@/lib/native-app'
import { openPayment, usePayReturn } from '@/lib/pay-redirect'

const noSubscribe = () => () => {}

// The pricing page under the points system. Every number here is read from
// lib/points.ts -- the same module the booking route charges from -- so the
// page cannot advertise a price the software will not honour. That was the
// whole failure mode of the old packages page, which spelled its figures out
// by hand and drifted away from checkout.
//
// Palette B (2026-09): dark top, light content. The buying card is white on
// the pale-blue band; the one amber button on it is "go to payment".

const money = (n: number) => '$' + n.toLocaleString('en-US')
const num = (n: number) => n.toLocaleString('en-US')

const css = `
  .p-app { padding: 14px 16px 16px; max-width: 640px; margin: 0 auto; }
  html.msa-app body:has(.p-app), html.msa-app body:has(.p-app) .rn-space, html.msa-app .b-root:has(.p-app) { background: #e9eff7; }
  /* One screen, nothing to scroll (owner, 2026-11-03): the title and the
     balance share a line, each class's price sits in its own button (the
     separate price list is gone), and the card is tighter than the website's. */
  html.msa-app:has(.p-app), html.msa-app:has(.p-app) body { overscroll-behavior: none; }
  .p-app-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin: 0 0 10px; }
  .p-app h1 { font-size: 24px; font-weight: 800; color: ${BRAND.navy}; margin: 0; }
  .p-app-have { font-size: 15px; font-weight: 800; color: ${BRAND.navy}; margin: 0; min-width: 0; }
  .p-app .p-card { padding: 16px; border-radius: 16px; }
  .p-app .p-seg { display: grid; width: 100%; margin-bottom: 12px; }
  .p-seg button:disabled, .p-count:disabled { opacity: .6; cursor: default; }
  .p-app .p-seg button { padding: 8px 4px; line-height: 1.3; }
  .p-app .p-seg button small { display: block; font-size: 12px; font-weight: 700; opacity: .75; }
  .p-app .p-counts { margin-bottom: 8px; gap: 10px; }
  .p-app .p-count { padding: 10px 8px; }
  .p-app .p-count b, .b-root.zh .p-app .p-count b { font-size: 22px; }
  /* Large text or English: the count wraps inside its button rather than push the page wider (50-role test). */
  .p-app .p-count b { white-space: normal; overflow-wrap: anywhere; line-height: 1.1; }
  .p-app-head h1 { white-space: nowrap; }
  .p-app .p-count span { margin-top: 4px; }
  .p-app .p-total { margin-top: 12px; padding-top: 12px; margin-bottom: 12px; }
  .p-app .p-total strong { font-size: 24px; }
  .p-after { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin: -4px 0 12px; font-size: 13.5px; color: #56647d; font-weight: 600; }
  .p-after .pill { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; background: #e3f5ea; color: #17804a; font-size: 12.5px; font-weight: 800; white-space: nowrap; }
  .p-app-note { margin: 10px 4px 0 !important; }
  /* The same screen on the website, under its floating bar. */
  .p-app.p-web { padding-top: 104px; padding-bottom: 40px; }
  .p-app-gift { font-size: 12px; font-weight: 800; color: #1f7a57; background: #e6f6ec; border-radius: 999px; padding: 2px 8px; white-space: nowrap; }
  .p-toassess { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; background: #fff7e6;
    border: 1px solid #f3dfb4; border-radius: 14px; padding: 12px 14px; margin: 0 0 10px; }
  .p-toassess b { display: block; font-size: 15px; color: ${BRAND.navy}; }
  .p-toassess span { display: block; font-size: 13px; color: ${BRAND.mute}; margin-top: 2px; }
  .p-toassess-go { font-size: 14px; font-weight: 800; color: ${BRAND.blue}; text-decoration: none; white-space: nowrap; }
  /* A short phone (an iPhone SE): tighter still, so it still fits. */
  @media (max-height: 720px) {
    .p-app { padding-top: 8px; }
    .p-app-head { margin-bottom: 6px; }
    .p-app .p-card { padding: 12px 14px; }
    .p-app .p-seg { margin-bottom: 8px; }
    .p-app .p-seg button { padding: 6px 4px; }
    .p-app .p-count { padding: 7px 8px; }
    .p-app .p-total { margin-top: 8px; padding-top: 8px; margin-bottom: 8px; }
    .p-after { display: none; }
    .p-app .p-buy { min-height: 44px; padding-top: 10px; padding-bottom: 10px; }
    .p-app-note { margin-top: 6px !important; }
    /* The still-to-assess card too (50-role test, 2026-11-05): one line on a short phone. */
    .p-app .p-toassess { padding: 8px 12px; margin-bottom: 8px; }
    .p-app .p-toassess span { display: none; }
    /* With that card the page ran past a small phone (J100): the 60-minute note goes. */
    .p-app:has(.p-toassess) .p-app-note { display: none; }
  }
  /* The assessment card sits over the hero's bottom edge: the first thing a
     new family needs, before any price. */
  .p-assess { position: relative; z-index: 2; margin-top: -36px; background: #fff; border: 1px solid ${BRAND.line};
    border-radius: 16px; padding: 22px 26px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 16px; box-shadow: 0 18px 40px rgba(18,37,74,0.12); }
  .p-assess h3 { font-size: 17px; }
  .p-assess p { color: ${BRAND.mute}; font-size: 14px; line-height: 1.65; margin: 6px 0 0; max-width: 62ch; }
  .p-assess > div { flex: 1 1 380px; min-width: 240px; }

  .p-grid { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 24px; align-items: start; }
  .p-card { background: #fff; border: 1px solid ${BRAND.line}; border-radius: 20px; padding: 30px; }
  .p-label { font-size: 13px; color: ${BRAND.mute}; margin: 0 0 8px; font-weight: 600; }

  /* Three equal cells on one line in every language: "1-on-1 Private" wrapped
     the English onto two rows on a phone (owner, 2026-09-28). */
  .p-seg { display: inline-grid; grid-template-columns: repeat(${TOPUP_COURSES_SHOWN.length}, minmax(0, 1fr)); border: 1px solid ${BRAND.line}; border-radius: 10px;
    overflow: hidden; margin-bottom: 20px; background: ${BRAND.paper}; }
  .p-seg button { padding: 10px 18px; font-size: 14px; font-weight: 700; border: 0; cursor: pointer; background: transparent;
    color: ${BRAND.mute}; font-family: inherit; white-space: nowrap; }
  .p-seg button[aria-pressed="true"] { background: ${BRAND.navy}; color: #fff; }

  .p-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 12px; margin-bottom: 14px; }
  .p-count { background: #fff; border: 2px solid ${BRAND.line}; border-radius: 14px; padding: 18px 10px; cursor: pointer;
    text-align: center; font-family: inherit; color: ${BRAND.ink}; }
  .p-count:hover { border-color: #bcd0ea; }
  .p-count[aria-pressed="true"] { border-color: ${BRAND.blue}; background: #eef4fc; }
  .p-count b { display: block; font-family: var(--font-display), serif; font-size: 28px; font-weight: 900; line-height: 1; white-space: nowrap; }
  .b-root.zh .p-count b { font-family: inherit; font-size: 24px; }
  .p-count[aria-pressed="true"] b { color: ${BRAND.blue}; }
  .p-count span { display: block; font-size: 13.5px; margin-top: 6px; color: ${BRAND.mute}; font-variant-numeric: tabular-nums; }
  .p-fine { font-size: 12px; color: ${BRAND.mute}; line-height: 1.7; margin: 0; }

  .p-total { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap;
    border-top: 1px solid ${BRAND.line}; margin-top: 20px; padding-top: 18px; margin-bottom: 16px; }
  .p-total span { font-size: 14px; color: ${BRAND.mute}; }
  .p-total strong { font-family: var(--font-display), serif; font-size: 28px; font-weight: 900; color: ${BRAND.navy}; font-variant-numeric: tabular-nums; }
  .p-buy { width: 100%; }
  .p-warn { margin-top: 14px; background: #fff8e8; border: 1px solid #f5d9a0; border-radius: 12px; padding: 14px 16px; font-size: 14px; line-height: 1.65; }
  .p-err { margin-top: 14px; font-size: 14px; color: #b3261e; }

  .p-price h3 { font-size: 18px; }
  .p-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 12px 0; border-bottom: 1px solid ${BRAND.line}; font-size: 15px; }
  .p-row strong { font-size: 17px; color: ${BRAND.navy}; font-variant-numeric: tabular-nums; }
  .p-row small { font-size: 12px; color: ${BRAND.mute}; margin-left: 7px; font-variant-numeric: tabular-nums; }

  .p-off { display: flex; flex-direction: column; gap: 10px; }
  .p-off div { background: ${BRAND.paper}; border: 1px solid ${BRAND.line}; border-radius: 10px; padding: 12px 14px; }

  /* Swim Team: the one thing points do not buy, so it is set apart in navy. */
  .p-team { background: ${BRAND.navy}; color: #fff; border-radius: 20px; padding: 36px; display: grid; grid-template-columns: 1fr 1fr; gap: 36px; }
  .p-team .b-eyebrow { color: ${BRAND.yellow}; }
  .p-team h2 { font-size: 30px; margin-top: 8px; }
  .p-team .meta { font-size: 13px; color: rgba(255,255,255,0.6); margin: 8px 0; }
  .p-team .desc { font-size: 15px; color: rgba(255,255,255,0.78); line-height: 1.7; margin: 0 0 18px; }
  .p-feats { display: flex; flex-direction: column; gap: 8px; }
  .p-feats div { display: flex; align-items: center; gap: 10px; font-size: 14px; color: rgba(255,255,255,0.82); }
  .p-feats div::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: ${BRAND.yellow}; flex-shrink: 0; }
  .p-tiers { display: flex; flex-direction: column; gap: 9px; margin-bottom: 20px; background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 16px 18px; }
  .p-tiers .r { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13.5px; }
  .p-tiers .r small { color: rgba(255,255,255,0.5); font-size: 12px; }
  .p-tiers .full { font-size: 12px; font-weight: 700; color: #ff9d8f; }
  .p-tiers .left { font-size: 12px; color: rgba(255,255,255,0.6); }
  .p-tiers .note { font-size: 12px; color: rgba(255,255,255,0.5); }
  .p-team .fine { font-size: 13px; color: rgba(255,255,255,0.6); line-height: 1.7; margin: 0 0 16px; }

  @media (max-width: 520px) {
    .p-seg { display: grid; }
    .p-seg button { padding: 11px 6px; }
    .p-count b { font-size: 23px; }
    .b-root.zh .p-count b { font-size: 22px; }
  }
  @media (max-width: 900px) {
    .p-grid, .p-team { grid-template-columns: 1fr; }
    .p-card, .p-team { padding: 24px; }
    .p-assess { margin-top: -28px; padding: 20px; }
    .p-assess .b-btn { width: 100%; }
  }
`

type TeamTier = { id: string; name: string; level_min: number; level_max: number; min_stage?: number; max_stage?: number; spots_left: number; monthly_price_cents: number }

function TeamTierList({ tiers }: { tiers: TeamTier[] }) {
  const t = useT()
  const locale = useLocale()
  if (tiers.length === 0) return null
  return (
    <div className="p-tiers">
      {tiers.map(tier => (
        <div key={tier.id} className="r">
          <div>
            <b>{tDb(locale, 'team_tiers', tier.id, tier.name)}</b>
            <small> · {tierBandLabel(tier, t('plans.team.stageWord'))}</small>
          </div>
          {tier.spots_left === 0
            ? <span className="full">{t('plans.team.full')}</span>
            : <span className="left">{t(tier.spots_left === 1 ? 'plans.team.spotLeft' : 'plans.team.spotsLeft', { n: tier.spots_left })}</span>}
        </div>
      ))}
      <div className="note">{t('plans.team.autoPlace')}</div>
    </div>
  )
}

/** The Swim Team button still buys a plan, because Swim Team is still a plan.
 *
 *  Not for a visitor who is not signed in (found 2026-10-08): the squads
 *  start at Level 4 and a new swimmer has no level until the assessment, so
 *  "Join" sent a new family through sign-up to a checkout where their child
 *  could not be chosen. Signed out, the next step is the assessment; a
 *  member who is simply signed out still has a way in. */
function TeamButton({ signedIn }: { signedIn: boolean | null }) {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const supabase = createClient()
  const [loading, setLoading] = useState(false)
  if (signedIn === false) {
    return (
      <>
        <p className="fine">{t('plans.team.newFamily')}</p>
        <Link href={localePath('/assessment', locale)} className="b-btn gold" style={{ width: '100%' }}>{t('plans.team.assessBtn')}</Link>
        <p className="fine" style={{ margin: '14px 0 0', textAlign: 'center' }}>
          <Link href={'/login?next=' + encodeURIComponent('/checkout?plan=team')} style={{ color: BRAND.yellow }}>{t('plans.team.memberSignIn')}</Link>
        </p>
      </>
    )
  }
  return (
    <button
      type="button"
      className="b-btn gold"
      style={{ width: '100%' }}
      onClick={async () => {
        setLoading(true)
        const { data: { user } } = await supabase.auth.getUser()
        // ?next= is what the login page reads (found 2026-10-05: ?redirect= was
        // ignored). Encoded, or the inner ?plan=team becomes /login's own param.
        router.push(user ? '/checkout?plan=team' : '/login?next=' + encodeURIComponent('/checkout?plan=team'))
        setLoading(false)
      }}
      disabled={loading}
    >
      {loading ? '…' : t('plans.btn.joinTeam')}
    </button>
  )
}

/**
 * Buying points. The amount is the only thing the parent chooses, and the
 * dollars and the points are shown side by side at every step -- a parent
 * should never have to work out what a number on this page is worth.
 */
function TopUp({ signedIn, anyAssessed, app = false, locked = false, have = null }: { signedIn: boolean | null; anyAssessed: boolean; app?: boolean; locked?: boolean; have?: number | null }) {
  const t = useT()
  const locale = useLocale()
  const supabase = createClient()
  /* Two questions, not one nine-way comparison: which class, then how many.
     Opens on 1-on-1, 10 lessons (owner, 2026-09-28). */
  const [course, setCourse] = useState<TopUpCourse>('1on1')
  const [lessons, setLessons] = useState<number>(TOPUP_LESSON_COUNTS[0])
  // From the booking page's "not enough points": that class, and how many
  // points the booking still needs (20-role test, 2026-12-01).
  const [short, setShort] = useState(0)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const c = q.get('course')
    if ((TOPUP_COURSES_SHOWN as readonly string[]).includes(c || '')) setCourse(c as TopUpCourse)
    const n = Math.floor(Number(q.get('short')))
    if (n > 0 && n < 100000) setShort(n)
  }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [needsAssessment, setNeedsAssessment] = useState(false)
  // A family whose Swim Assessment is booked but not yet taken (2026-10-13).
  const [assessmentPending, setAssessmentPending] = useState(false)
  // A click that landed before useFamilyStatus answered, and found nobody
  // signed in: show the same signed-out block as signedIn === false.
  const [guestClicked, setGuestClicked] = useState(false)
  // Back from the payment page or a bank app: the button works again.
  usePayReturn(() => setBusy(false))
  const signedOut = signedIn === false || guestClicked
  // A signed-in family in arrears sees what it owes and can pay exactly that
  // (owner, 2026-10-08). Asked only once we know someone is signed in (found
  // 2026-10-08: every visitor's view cost a function call that could only
  // answer 401), and only for the one number this card shows.
  const [owed, setOwed] = useState(0)
  useEffect(() => {
    if (signedIn !== true) return
    fetch('/api/parent/wallet?only=arrears').then(r => (r.ok ? r.json() : null))
      .then(j => { if (j && Number(j.arrears) > 0) setOwed(Number(j.arrears)) })
      .catch(() => {})
  }, [signedIn])

  // A view-only family member pays for nothing: say so up front instead of
  // offering the buttons and refusing on tap (2026-11-04).
  // Not known yet: no buying form until it is (J08).
  const fam = useFamilyRole()
  const viewerRole = signedIn === true && fam === 'viewer'
  const roleUnknown = signedIn === true && fam === undefined

  const chosen = topUpAmount(course, lessons)
  // Always true for the grid as it stands. Kept anyway: it is the guard that
  // fails loudly if a base price ever moves the grid outside what the server
  // accepts, instead of shipping a button that 400s.
  const valid = Number.isFinite(chosen) && chosen >= MIN_TOPUP_DOLLARS && chosen <= MAX_TOPUP_DOLLARS

  async function buy() {
    if (!valid) return
    setBusy(true)
    setError(null)
    setNeedsAssessment(false)
    setAssessmentPending(false)
    // The page already knows someone is signed in: a dropped connection here
    // is not "signed out" (20-role test: the family saw the new-family
    // block and lost the button).
    const { data: { user }, error: authErr } = signedIn === true
      ? { data: { user: true }, error: null }
      : await supabase.auth.getUser()
    if (authErr) { setError(t('points.buy.err.generic')); setBusy(false); return }
    if (!user) {
      // Not to the login page (found 2026-10-08): a new family has no account,
      // and after signing up they still could not buy -- the checkout answers
      // NEEDS_ASSESSMENT. The signed-out block says what to do instead.
      setGuestClicked(true)
      setBusy(false)
      return
    }
    // A view-only family member pays for nothing (owner, 2026-10-23).
    if (await myFamilyRole(supabase) === 'viewer') {
      setError(t('viewer.cantPay'))
      setBusy(false)
      return
    }
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points: chosen }),
        signal: AbortSignal.timeout(20000),
      })
      const data = await res.json()
      if (data.url) {
        // In the app it opens over this page: the button comes back at once.
        if (await openPayment(data.url) === 'sheet') setBusy(false)
        return
      }
      if (data.error === 'NEEDS_ASSESSMENT') setNeedsAssessment(true)
      else if (data.error === 'ASSESSMENT_PENDING') setAssessmentPending(true)
      else if (data.error === 'INVALID_AMOUNT') setError(t('points.buy.err.amount', { min: money(MIN_TOPUP_DOLLARS), max: money(MAX_TOPUP_DOLLARS) }))
      else setError(t('points.buy.err.generic'))
    } catch (e) {
      // Slow enough to give up: nothing was charged, so the button comes back (J70).
      setError(t((e as Error)?.name === 'TimeoutError' ? 'points.buy.err.timeout' : 'points.buy.err.generic'))
    }
    setBusy(false)
  }

  // The prices stay readable for a viewer (the page is called 點數與價目), only
  // the buying goes (50-role test, 2026-11-05).
  // The prices, for those who cannot buy here (yet).
  const priceList = (
    <ul className="p-fine" style={{ fontSize: 14, margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.8 }}>
      <li>{t('appinfo.price.private', { a: BASE_POINTS['1on1'], b: BASE_POINTS['1on2'] })}</li>
      {GROUP_CLASSES_OPEN && <li>{t('viewer.priceGroup', { n: BASE_POINTS['1on4'] })}</li>}
      <li>{t('points.chip.oneDollar')}</li>
    </ul>
  )
  if (roleUnknown) return <div className="p-card" aria-busy="true" style={{ minHeight: 160 }} />
  if (viewerRole) return (
    <div className="p-card">
      <p className="p-fine" style={{ fontSize: 14, marginTop: 0 }}>{t('viewer.cantPay')}</p>
      {priceList}
    </div>
  )

  // No swimmer assessed yet: points could not be used, so no buying to start
  // with -- the box above says whose assessment to book (50-role test,
  // 2026-11-05: the buttons worked until the checkout refused).
  // With the prices, so a new family sees what lessons cost (14-role test 2, J16).
  if (locked && owed === 0) return (
    <div className="p-card"><p className="p-fine" style={{ fontSize: 14, margin: 0 }}>{t('points.buy.afterAssess')}</p>{priceList}</div>
  )

  return (
    <div className="p-card">
      {owed > 0 && (
        <div className="p-warn" style={{ marginTop: 0, marginBottom: 20 }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{t('points.card.arrearsTitle', { n: num(owed) })}</div>
          <div style={{ marginBottom: 12 }}>{t('points.card.arrearsBody')}</div>
          <SettleArrearsButton owed={owed} className="b-btn gold" />
        </div>
      )}
      {/* Which class, first. The points are not tied to one -- the note below
          says so -- but a parent thinking about buying is thinking about a
          class, not about a balance. */}
      {/* The group is named by its visible label, and the lesson counts get a
          name of their own, so a screen reader hears what each set of buttons
          chooses (found 2026-10-15). */}
      {!app && <p className="p-label" id="plans-pick-course">{t('points.buy.pickCourse')}</p>}
      <div className="p-seg" role="group" {...(app ? { 'aria-label': t('points.buy.pickCourse') } : { 'aria-labelledby': 'plans-pick-course' })}>
        {TOPUP_COURSES_SHOWN.map(c => (
          <button key={c} type="button" aria-pressed={course === c} disabled={busy} onClick={() => setCourse(c)}>
            {t('home.program.' + ({ '1on1': 'private', '1on2': 'semi', '1on4': 'group' } as const)[c] + '.name')}
            {/* In the app the price list lives here, one price per class. */}
            {app && <small>{t('points.unit', { n: BASE_POINTS[c] })}</small>}
          </button>
        ))}
      </div>

      {/* Then how many. The biggest thing on the card is the number of LESSONS:
          choosing between ten and thirty lessons is choosing a course of study.
          The money is right underneath and the rate is unchanged. */}
      <div className="p-counts" role="group" aria-label={t('points.buy.pickCount')}>
        {TOPUP_LESSON_COUNTS.map(n => {
          const price = topUpAmount(course, n)
          return (
            <button key={n} type="button" className="p-count" aria-pressed={lessons === n} disabled={busy} onClick={() => setLessons(n)}>
              <b>{t('points.buy.presetCount', { n })}</b>
              <span>{money(price)} · <span style={{ display: 'inline', whiteSpace: 'nowrap', margin: 0, fontSize: 'inherit' }}>{t('points.unit', { n: num(price) })}</span></span>
            </button>
          )
        })}
      </div>

      {/* Cards each naming one course type would imply a restriction that
          does not exist, so this has to say the points are shared. */}
      <p className="p-fine">{t('points.buy.countsNote')}</p>

      {short > 0 && <p className="p-fine" role="status" style={{ color: '#a35a00', fontWeight: 700 }}>{t('points.buy.short', { n: num(short) })}</p>}
      <div className="p-total">
        <span>{t('points.buy.youGet')}</span>
        <strong>{valid ? t('points.buy.pointsFor', { n: num(chosen), price: money(chosen) }) : '—'}</strong>
      </div>
      {/* What the family will have after paying (owner, 2026-12-18): the
          same "enough for N 1-on-1" as the 我的 card. */}
      {valid && have != null && (
        <div className="p-after">
          <span>{t('points.buy.after', { n: num(have + chosen) })}</span>
          {Math.floor((have + chosen) / BASE_POINTS['1on1']) >= 1 && <span className="pill">{t('me.card.lessonsLeft', { n: Math.floor((have + chosen) / BASE_POINTS['1on1']) })}</span>}
        </div>
      )}

      {/* Signed out, the next step is the assessment, as on the Swim Team
          button (found 2026-10-08). Points cannot be spent until a swimmer
          has a level, so a new family is not sent through sign-up to a
          checkout that refuses them. A member who is simply signed out signs
          in and comes back here, in the language the page was read in. */}
      {signedOut ? (
        <>
          <p className="p-fine" style={{ marginBottom: 12 }}>{t('points.buy.newFamily')}</p>
          <Link href={localePath('/assessment', locale)} className="b-btn gold p-buy">{t('plans.team.assessBtn')}</Link>
          <p className="p-fine" style={{ margin: '14px 0 0', textAlign: 'center' }}>
            <Link href={'/login?next=' + encodeURIComponent(localePath('/plans', locale) + '#buy')} className="b-link">{t('points.buy.memberSignIn')}</Link>
          </p>
        </>
      ) : (
        <button type="button" className="b-btn gold p-buy" onClick={buy} disabled={!valid || busy} aria-busy={busy || undefined}>
          {busy ? t('points.buy.busy') : t('points.buy.cta')}
        </button>
      )}

      {/* Read out when they appear, after Buy (found 2026-10-15). */}
      {needsAssessment && (
        <div className="p-warn" role="alert">
          <div style={{ marginBottom: 8 }}>{t('points.buy.err.assessment')}</div>
          {/* In the app it books, so it says so (50-role test, 2026-11-05). */}
          <Link href={app ? '/booking' : localePath('/assessment', locale)} className="b-link">{app ? t('points.toAssess.cta') + ' →' : t('plans.assessFirst.cta')}</Link>
        </div>
      )}
      {assessmentPending && (
        <div className="p-warn" role="alert">{t('points.buy.err.assessmentPending')}</div>
      )}
      {error && <div className="p-err" role="alert">{error}</div>}

      {/* The terms, before paying (owner, 2026-11-05, 決定 4 選項 A). */}
      <p className="p-fine" style={{ marginTop: app ? 10 : 16 }}>{t('points.buy.fine')}{CASH_REFUND_ENABLED && <> <Link className="tap-pad" href={localePath('/faq', locale) + '#faq-q-refund'}>{t('points.buy.refundLink')} ›</Link></>} {t('points.buy.agree')}{' '}
        <a className="tap-pad" href="/terms" target="_blank" rel="noopener" style={{ color: BRAND.blue, fontWeight: 700 }}>{t('checkout.terms')}</a>{locale === 'en' ? '.' : '。'}</p>

      {signedIn === true && anyAssessed && <ZellePay price={valid ? money(chosen) : '—'} />}
    </div>
  )
}

export default function PlansContent() {
  const t = useT()
  const locale = useLocale()

  // The browser jumps to the hash the moment the HTML lands, then the web fonts
  // and the team-tier fetch change how tall everything above it is, and the
  // section the parent asked for has moved out from under them -- measured at
  // ~1700px off. So re-aim a few times while the page settles, and stop the
  // moment they scroll themselves, so we never fight them for the scrollbar.
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (!id) return
    let done = false
    const stop = () => { done = true }
    const aim = () => { if (!done) document.getElementById(id)?.scrollIntoView({ block: 'start' }) }
    const frame = requestAnimationFrame(aim)
    const timers = [120, 400, 900].map(ms => setTimeout(aim, ms))
    for (const ev of ['wheel', 'touchmove', 'keydown']) window.addEventListener(ev, stop, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      timers.forEach(clearTimeout)
      for (const ev of ['wheel', 'touchmove', 'keydown']) window.removeEventListener(ev, stop)
    }
  }, [])

  // The assessment is not in here: it is paid by card, never with points, so
  // it gets its own row below with a dollar price instead of a points one.
  // The squad fee comes from team_tiers (what the checkout charges), not a
  // number written here. Squads can differ, so a spread reads "from $X".
  // One read for the whole page: the squad list further down uses the same
  // answer (it used to fetch it a second time).
  const [teamTiers, setTeamTiers] = useState<TeamTier[]>([])
  useEffect(() => {
    fetch('/api/team/tiers').then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.tiers) setTeamTiers(d.tiers) })
      .catch(() => {})
  }, [])
  const teamFees = teamTiers.map(x => x.monthly_price_cents / 100).filter(n => n > 0)
  const teamFee = teamFees.length ? Math.min(...teamFees) : null

  // A signed-in family whose every swimmer already has a level has done the
  // assessment: "we haven't met your swimmer yet" was wrong for them (owner,
  // 2026-10-05). Hide that card and point the closing call to booking. Read
  // after paint and only for display; anyone signed out, or with a swimmer
  // still to assess, keeps the assessment-first page.
  const { signedIn, allAssessed, anyAssessed, toAssess = [] } = useFamilyStatus()
  const teamFeeVaries = teamFees.some(n => n !== teamFee)

  const lessonRows = [
    { key: '1on1', points: BASE_POINTS['1on1'] },
    { key: '1on2', points: BASE_POINTS['1on2'] },
    { key: '1on4', points: BASE_POINTS['1on4'] },
  ].filter(r => courseOpen(r.key))

  /* Inside the app this is the 儲值 screen (owner, 2026-11-03): what the
     family has, then buying and the price list -- none of the website's
     hero, Swim Team band or closing call. The price list stays: it is the
     app's 價目 too. */
  const app = useSyncExternalStore(noSubscribe, appLook, () => false)
  /* A signed-in family on the website gets the same screen (owner,
     2026-11-04, 問題 13 選項 A): the visitors' page -- hero, "we haven't met
     your swimmer", Swim Team band, closing call -- was four and a half
     screens with no balance on it. Visitors keep the full page. */
  const compact = app || signedIn === true
  const famRole = useFamilyRole()
  const viewer = famRole === 'viewer'
  const pays = famRole === 'main' || famRole === 'full'
  // Written as 我的's member card writes it: the points bought, and the gift
  // apart (50-role test, 2026-11-05: 2,920 here, 2,880 there).
  const [balance, setBalance] = useState<{ bought: number; gift: number } | null>(null)
  const [balErr, setBalErr] = useState(false)
  const [balTry, setBalTry] = useState(0)
  useEffect(() => {
    // Only once the role is known to be one with points (J84: a view-only
    // member got "cannot read the points" for ever).
    if (!compact || signedIn !== true || !pays) return
    fetch('/api/parent/wallet').then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(j => {
        if (!j || typeof j.balance !== 'number') { setBalErr(true); return }
        const gift = Math.max(0, Number(j.balanceGranted) || 0)
        setBalErr(false)
        setBalance({ bought: typeof j.balancePurchased === 'number' ? j.balancePurchased : j.balance - gift, gift })
      })
  }, [compact, signedIn, pays, balTry])
  // Back from paying or from a bank app (Zelle): read the balance again.
  usePayReturn(() => setBalTry(n => n + 1))
  if (compact) return (
    <BrandRoot>
      <style>{css}</style>
      <div className={'p-app' + (app ? '' : ' p-web')}>
        <div className="p-app-head">
          <h1>{t('points.app.title')}</h1>
          {pays && balance == null && balErr && <button type="button" className="p-app-have tap-auto" style={{ border: 0, background: 'none', font: 'inherit', cursor: 'pointer', color: '#56647d' }} onClick={() => { setBalErr(false); setBalTry(n => n + 1) }}>{t('me.card.walletErr')}</button>}
          {pays && balance != null && <p className="p-app-have">{t('points.app.have', { n: num(balance.bought) })}{balance.gift > 0 && <> <span className="p-app-gift">{t('dash.pointsGift', { n: num(balance.gift) })}</span></>}</p>}
        </div>
        {/* Only the children still to be assessed, by name (the assessment is paid by card, not points). */}
        {/* Still to book it; already booked; taken, level on its way --
            three different things (20-role test, 2026-12-01). */}
        {toAssess.filter(k => !k.state).length > 0 && (() => {
          const open = toAssess.filter(k => !k.state)
          return (
            <div className="p-toassess">
              <div>
                <b>{t('points.toAssess.title', { names: open.map(k => k.name).join(locale === 'en' ? ' & ' : '、') })}</b>
                <span>{viewer ? t('viewer.bookByMain') : t('points.toAssess.body', { price: money(TRIAL_PRICE_CENTS / 100) })}</span>
              </div>
              {!viewer && <Link href={'/booking?student=' + open[0].id} className="p-toassess-go">{t('points.toAssess.cta')} →</Link>}
            </div>
          )
        })()}
        {toAssess.filter(k => k.state).map(k => (
          <div key={k.id} className="p-toassess">
            <div>
              <b>{t(k.state === 'taken' ? 'points.toAssess.taken' : 'points.toAssess.booked', { name: k.name })}</b>
              <span>{t(k.state === 'taken' ? 'points.toAssess.takenBody' : 'points.toAssess.bookedBody')}</span>
            </div>
          </div>
        ))}
        <TopUp signedIn={signedIn} anyAssessed={anyAssessed} app locked={signedIn === true && !anyAssessed && toAssess.length > 0} have={balance ? balance.bought + balance.gift : null} />
        <p className="p-fine p-app-note">{t('points.price.hour')}</p>
      </div>
    </BrandRoot>
  )

  return (
    <BrandRoot>
      <style>{css}</style>

      {/* HERO */}
      <header className="b-hero">
        <div className="b-wrap">
          <p className="b-eyebrow">{t('points.hero.eyebrow')}</p>
          <h1>{t('points.hero.title1')}{locale.startsWith('zh') ? '' : ' '}<em>{t('points.hero.title2')}</em></h1>
          <p className="b-lead">{t('points.hero.subtitle')}</p>
          {/* Only promises that hold for purchased points today. ("Discounts
              you earn" went with VIP; off-peak is switched off.) */}
          <div className="b-chips">
            {['oneDollar', 'noExpiry'].map(slug => (
              <span key={slug}>{t('points.chip.' + slug)}</span>
            ))}
          </div>
        </div>
      </header>

      <div className="b-paper">
        {/* The assessment is not bought with points -- it is the thing a family
            buys before they have any. So it sits above the wallet. */}
        {!allAssessed && <div className="b-wrap">
          <div className="p-assess">
            <div>
              <h3>{t('plans.assessFirst.title')}</h3>
              <p>{t('points.assess.body', { price: money(TRIAL_PRICE_CENTS / 100) })}</p>
            </div>
            <Link href={localePath('/assessment', locale)} className="b-btn line">{t('plans.assessFirst.cta')}</Link>
          </div>
        </div>}

        {/* BUY + PRICE LIST, side by side. The list is next to the button on
            purpose: a parent deciding how much to put in needs to see what a
            lesson costs without scrolling away. */}
        <section id="buy" className="b-sec" style={{ scrollMarginTop: 104, paddingTop: 64 }}>
          <div className="b-wrap">
            <div className="b-head">
              <p className="b-eyebrow">{t('points.buy.eyebrow')}</p>
              <h2>{t('points.buy.title')}</h2>
              <p>{t('points.buy.desc')}</p>
            </div>

            <div className="p-grid">
              <TopUp signedIn={signedIn} anyAssessed={anyAssessed} />

              <div className="p-card p-price">
                <p className="b-eyebrow">{t('points.price.eyebrow')}</p>
                <p className="p-label" style={{ marginTop: 6, marginBottom: 10, fontWeight: 400 }}>{t('points.price.perStudent')}</p>
                <div className="p-row">
                  <span>{t('points.price.row.assessment')}</span>
                  <span style={{ whiteSpace: 'nowrap' }}>
                    <strong>{money(TRIAL_PRICE_CENTS / 100)}</strong>
                    <small>{t('points.price.assessNote')}</small>
                  </span>
                </div>
                {/* The assessment credit is public (owner, 2026-10-08). */}
                <p className="p-fine" style={{ padding: '8px 0 12px', borderBottom: `1px solid ${BRAND.line}` }}>
                  {t('assess.credit.short', { n: ASSESSMENT_CREDIT_LESSONS, days: ASSESSMENT_CREDIT_DAYS, points: ASSESSMENT_POINTS })}
                </p>
                {lessonRows.map(row => (
                  <div key={row.key} className="p-row">
                    <span>{t('points.price.row.' + row.key)}</span>
                    <span style={{ whiteSpace: 'nowrap' }}>
                      <strong>{t('points.unit', { n: row.points })}</strong>
                      <small>{money(row.points)}</small>
                    </span>
                  </div>
                ))}
                <div className="p-row">
                  <span>{t('points.price.row.team')}</span>
                  <span style={{ whiteSpace: 'nowrap' }}>
                    {teamFee != null && <strong>{teamFeeVaries ? t('points.price.teamFrom', { price: money(teamFee) }) : money(teamFee)}</strong>}
                    <small>{t('points.price.teamNote')}</small>
                  </span>
                </div>
                <p className="p-fine" style={{ marginTop: 16 }}>{t('points.price.hour')}</p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* DISCOUNTS. There are none today: VIP was removed (2026-09) and
          off-peak is switched off in lib/points. This band only appears if
          off-peak is switched back on. */}
      {OFF_PEAK_ENABLED && (
        <section id="discounts" className="b-sec" style={{ scrollMarginTop: 104 }}>
          <div className="b-wrap">
            <div className="b-head">
              <p className="b-eyebrow">{t('points.disc.eyebrow')}</p>
              <h2>{t('points.disc.title')}</h2>
              <p>{t('points.disc.desc')}</p>
            </div>
            <div className="b-card" style={{ maxWidth: 520 }}>
              <h3>{t('points.disc.offTitle', { pct: Math.round(OFF_PEAK_DISCOUNT * 100) })}</h3>
              <p>{t('points.disc.offDesc')}</p>
              <div className="p-off" style={{ marginTop: 16 }}>
                {['weekday', 'weekend'].map(k => (
                  <div key={k}>
                    <p className="b-eyebrow" style={{ color: BRAND.mute }}>{t('points.disc.off.' + k + '.label')}</p>
                    <b>{t('points.disc.off.' + k + '.hours')}</b>
                  </div>
                ))}
              </div>
              <p>{t('points.disc.offNote')}</p>
            </div>
          </div>
        </section>
      )}

      {/* SWIM TEAM — the one thing points do not buy */}
      <section id="team" className="b-sec" style={{ scrollMarginTop: 104 }}>
        <div className="b-wrap">
          <div className="p-team">
            <div>
              <p className="b-eyebrow">{t('plans.team.eyebrow')}</p>
              <h2>{t('plans.team.title')}</h2>
              <p className="meta">{t('plans.team.meta')}</p>
              <p className="desc">{t('plans.team.desc')}</p>
              <div className="p-feats">
                {['feat1', 'feat2', 'feat3', 'feat4'].map(feat => <div key={feat}>{t('plans.team.' + feat)}</div>)}
              </div>
            </div>
            <div>
              <TeamTierList tiers={teamTiers} />
              <p className="fine">{t('points.team.notPoints')}</p>
              <TeamButton signedIn={signedIn} />
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="b-final">
        <div className="b-wrap">
          <p className="b-eyebrow" style={{ color: BRAND.yellow, marginBottom: 12 }}>{t('plans.cta.eyebrow')}</p>
          <h2>{t(allAssessed ? 'points.cta.bookTitle' : 'plans.cta.title')}</h2>
          <p>{t(allAssessed ? 'points.cta.bookDesc' : 'points.cta.desc')}</p>
          <div className="b-ctas">
            {allAssessed
              ? <Link href="/booking" className="b-btn gold">{t('points.cta.bookBtn')}</Link>
              : <Link href={localePath('/assessment', locale)} className="b-btn gold">{t('points.cta.btn')}</Link>}
          </div>
        </div>
      </section>
    </BrandRoot>
  )
}
