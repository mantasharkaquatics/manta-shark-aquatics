import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { allRows } from '@/lib/db-paging'
import { DEFAULT_LOCATION_ID } from '@/lib/locations'
import { addDaysYMD, formatDateLA, getTodayLA } from '@/lib/date'
import { familyOf } from '@/lib/api-auth'
import { practiceKey } from '@/lib/team-practice'
import Stripe from 'stripe'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-05-27.dahlia' as any }) : null

/* The card a monthly place is charged to and the day it is charged next,
   read from Stripe (owner, 2026-12-19, version C: the team card shows them so
   the family need not open Stripe's page to see them). Brand and last four
   only. Anything that fails or is slow leaves both out; the card then reads
   the next charge from the latest receipt as before. */
async function subFacts(subId: string): Promise<{ card: { brand: string; last4: string } | null; next_charge: string | null }> {
  const none = { card: null, next_charge: null }
  if (!stripe) return none
  try {
    const sub = await stripe.subscriptions.retrieve(subId, {
      expand: ['default_payment_method', 'customer.invoice_settings.default_payment_method'],
    }, { timeout: 4000, maxNetworkRetries: 0 })
    const pick = (pm: unknown) => (pm && typeof pm === 'object' && 'card' in pm ? (pm as Stripe.PaymentMethod).card : null)
    const cust = typeof sub.customer === 'object' && sub.customer && !('deleted' in sub.customer && sub.customer.deleted) ? sub.customer as Stripe.Customer : null
    const c = pick(sub.default_payment_method) || pick(cust?.invoice_settings?.default_payment_method)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const end = (sub.items?.data?.[0] as any)?.current_period_end ?? (sub as any).current_period_end
    return {
      card: c ? { brand: c.brand || 'card', last4: c.last4 || '' } : null,
      next_charge: !sub.cancel_at_period_end && typeof end === 'number' ? new Date(end * 1000).toISOString() : null,
    }
  } catch (e) {
    console.warn('[team-memberships] stripe facts unavailable:', e instanceof Error ? e.message : '')
    return none
  }
}

// Parent-facing team memberships. Same service-role pattern as /api/parent/wallet.
export async function GET(req: Request) {
  const cookieStore = await cookies()
  const supabaseAuth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll() { return cookieStore.getAll() }, setAll() {} } }
  )
  const { data: { user } } = await supabaseAuth.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  // A view-only family member sees the practice schedule, not the plan's
  // price, its paid-through date or its receipts (owner, 2026-10-23).
  const { data: parent, role } = await familyOf(svc, user.id, 'id', { viewer: true })
  const viewer = role === 'viewer'
  if (!parent) return NextResponse.json({ error: 'Parent not found' }, { status: 403 })

  const { data: students } = await svc
    .from('students').select('id, full_name').eq('parent_id', parent.id)
  const ids = (students || []).map(s => s.id)
  if (ids.length === 0) return NextResponse.json({ memberships: [] })

  const { data: tmRows } = await svc
    .from('team_memberships')
    .select('id, student_id, status, started_at, cancels_at, stripe_subscription_id, expires_at, team_tier_id, team_tiers(name, monthly_price_cents)')
    .in('student_id', ids)
    .neq('status', 'cancelled')

  /* A prepaid membership is never closed when its paid-through date passes --
     it stays status 'active' with expires_at in the past -- so a lapsed one sat
     on the dashboard as a red "Expired" row forever, and beside the new monthly
     subscription when the family switched (found 2026-10-12). Owner's rule: a
     lapsed prepaid shows for 30 days after it ran out (LA date), then goes; and
     it goes at once if the same child has another live membership (a monthly
     subscription, failed charge included, or an in-date prepaid). Filtered here
     so both places the team card is drawn -- 我的方案 and the points sheet --
     agree. */
  const nowIso = new Date().toISOString()
  const todayLA = getTodayLA()
  const isLapsedPrepaid = (m: any) => !m.stripe_subscription_id && !!m.expires_at && new Date(m.expires_at).toISOString() <= nowIso
  const isLive = (m: any) => m.stripe_subscription_id
    ? (m.status === 'active' || m.status === 'past_due')
    : (m.status === 'active' && !isLapsedPrepaid(m))
  const liveStudents = new Set((tmRows || []).filter(isLive).map((m: any) => m.student_id))
  const tms = (tmRows || []).filter((m: any) => {
    if (!isLapsedPrepaid(m)) return true
    if (liveStudents.has(m.student_id)) return false
    return addDaysYMD(formatDateLA(new Date(m.expires_at)), 30) >= todayLA
  })

  const nameById: Record<string, string> = {}
  for (const s of students || []) nameById[s.id] = s.full_name

  const memberships = await Promise.all(tms.map(async (m: any) => {
    if (viewer) {
      return {
        id: m.id, student_id: m.student_id, team_tier_id: m.team_tier_id || null,
        student_name: nameById[m.student_id] || '',
        tier_name: Array.isArray(m.team_tiers) ? m.team_tiers[0]?.name : m.team_tiers?.name,
        status: m.status, started_at: m.started_at, view_only: true,
        // Whether it still runs, without dates or money (owner, 2026-12-01,
        // 決定 11: a lapsed or failed place read "active" to them).
        state: isLapsedPrepaid(m) || m.status === 'expired' ? 'lapsed' : m.status === 'past_due' ? 'past_due' : 'active',
      }
    }
    let invoices: { id: string; date: string; period_end: string | null; url: string | null }[] = []
    const { data: invRows } = await svc
      .from('invoices')
      .select('id, issued_at, items')
      .eq('team_membership_id', m.id)
      .eq('status', 'paid')
      .order('issued_at', { ascending: false })
    invoices = (invRows || []).map((r: any) => ({
      id: r.id,
      date: r.issued_at,
      period_end: r.items?.[0]?.period_end || null,
      url: `/api/invoices/${r.id}/pdf`,
    }))
    const facts = m.stripe_subscription_id && (m.status === 'active' || m.status === 'past_due')
      ? await subFacts(m.stripe_subscription_id) : { card: null, next_charge: null }
    return {
      id: m.id,
      card: facts.card,
      next_charge: facts.next_charge,
      // The dashboard files each membership under its child in 我的方案.
      student_id: m.student_id,
      team_tier_id: m.team_tier_id || null,
      student_name: nameById[m.student_id] || '',
      tier_name: Array.isArray(m.team_tiers) ? m.team_tiers[0]?.name : m.team_tiers?.name,
      monthly_price_cents: Array.isArray(m.team_tiers) ? m.team_tiers[0]?.monthly_price_cents : m.team_tiers?.monthly_price_cents,
      status: m.status,
      started_at: m.started_at,
      cancels_at: m.cancels_at || null,
      expires_at: m.expires_at || null,
      is_prepaid: !m.stripe_subscription_id,
      invoices,
    }
  }))

  // Practice schedule: read live from team zones (never stored) so tier time
  // changes and three-tier separation are always correct. ?month=YYYY-MM adds
  // per-day resolution (date overrides replace the day, closed skips, time_off excludes).
  const tierIds = [...new Set(tms.map((m: any) => m.team_tier_id).filter(Boolean))]
  const scheduleByTier: Record<string, { weekly_slots: any[]; practice_days: any[] }> = {}
  if (tierIds.length > 0) {
    /* The whole zones table was read on every call, past-date overrides
       included (nothing prunes them), with no order or paging: once it passed
       1,000 rows an arbitrary part was cut off and practice days dropped off
       the team card (found 2026-10-08). Now the weekly template (bounded:
       coaches x weekdays) is read in full, and date overrides only for the
       month asked about. */
    const month = new URL(req.url).searchParams.get('month')
    const monthOk = !!month && /^\d{4}-\d{2}$/.test(month)
    const monthEnd = monthOk ? `${month}-${String(new Date(Number(month!.slice(0, 4)), Number(month!.slice(5, 7)), 0).getDate()).padStart(2, '0')}` : ''
    // location_id: which pool each practice is at (the dashboard names it once
    // more than one pool is open).
    const ZCOLS = 'id, coach_id, zone_type, kind, weekday, override_date, start_time, end_time, team_tier_id, location_id'
    const [{ data: weeklyRows }, { data: dateRows }] = await Promise.all([
      allRows(() => svc.from('coach_availability_zones').select(ZCOLS).eq('kind', 'weekly').order('id')),
      monthOk
        ? allRows(() => svc.from('coach_availability_zones').select(ZCOLS).eq('kind', 'date')
            .gte('override_date', `${month}-01`).lte('override_date', monthEnd).order('id'))
        : Promise.resolve({ data: [] as any[] }),
    ])
    const zoneRows = [...(weeklyRows || []), ...(dateRows || [])]
    const byCoach: Record<string, any[]> = {}
    for (const r of zoneRows || []) (byCoach[r.coach_id] ||= []).push(r)

    // Every practice is for every squad, and the coaches split the squads at
    // the pool (owner, 2027-01-01; lib/team-practice.ts): the same practice
    // painted for two coaches is one, and no coach is named for a squad.
    for (const tid of tierIds) {
      const seen = new Map<string, any>()
      for (const r of weeklyRows || []) {
        if (r.zone_type !== 'team') continue
        const row = { weekday: r.weekday, start_time: String(r.start_time).slice(0, 5), end_time: String(r.end_time).slice(0, 5), coach_name: '', location_id: r.location_id || DEFAULT_LOCATION_ID }
        seen.set(`${r.weekday}|${practiceKey(row)}`, row)
      }
      const weekly = [...seen.values()]
      weekly.sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time))
      scheduleByTier[tid] = { weekly_slots: weekly, practice_days: [] }
    }

    if (monthOk && month) {
      const [yy, mo] = month.split('-').map(Number)
      const last = new Date(yy, mo, 0).getDate()
      const { data: offRows } = await svc.from('coach_time_off')
        .select('coach_id, date, start_time, end_time')
        .gte('date', `${month}-01`).lte('date', `${month}-${String(last).padStart(2, '0')}`)
      const offByKey: Record<string, any[]> = {}
      for (const b of offRows || []) (offByKey[b.coach_id + '|' + b.date] ||= []).push(b)
      const toM = (t: string) => { const [h, m2] = t.split(':').map(Number); return h * 60 + m2 }
      for (let d = 1; d <= last; d++) {
        const ds = `${month}-${String(d).padStart(2, '0')}`
        const dow = new Date(ds + 'T00:00:00').getDay()
        const today = new Map<string, any>()
        for (const cid of Object.keys(byCoach)) {
          const rows = byCoach[cid]
          const dateRows = rows.filter((r: any) => r.kind === 'date' && r.override_date === ds)
          const picked = dateRows.length > 0 ? dateRows : rows.filter((r: any) => r.kind === 'weekly' && r.weekday === dow)
          if (picked.some((r: any) => r.zone_type === 'closed')) continue
          for (const r of picked) {
            if (r.zone_type !== 'team') continue
            const st = String(r.start_time).slice(0, 5), en = String(r.end_time).slice(0, 5)
            const blocks = offByKey[cid + '|' + ds] || []
            const blocked = blocks.some((b: any) => b.start_time == null || b.end_time == null || (toM(st) < toM(String(b.end_time).slice(0, 5)) && toM(en) > toM(String(b.start_time).slice(0, 5))))
            if (blocked) continue
            const row = { date: ds, start_time: st, end_time: en, coach_name: '', location_id: r.location_id || DEFAULT_LOCATION_ID }
            today.set(practiceKey(row), row)
          }
        }
        for (const tid of tierIds) scheduleByTier[tid].practice_days.push(...today.values())
      }
      for (const tid of Object.keys(scheduleByTier)) scheduleByTier[tid].practice_days.sort((a: any, b: any) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time))
    }
  }
  for (const mem of memberships as any[]) {
    const s = mem.team_tier_id ? scheduleByTier[mem.team_tier_id] : null
    mem.weekly_slots = s?.weekly_slots || []
    mem.practice_days = s?.practice_days || []
  }

  return NextResponse.json({ memberships })
}
