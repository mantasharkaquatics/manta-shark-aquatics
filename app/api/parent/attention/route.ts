import { NextResponse } from 'next/server'
import { requireParent } from '@/lib/api-auth'
import { getTodayLA, getNowMinutesLA } from '@/lib/date'
import { addDaysStr } from '@/lib/vouchers'
import { getWallet, arrears } from '@/lib/points-wallet'
import { classState, lessonsOf, renewOpen, termLastDates } from '@/lib/fixed-classes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/* The red dot on the app's 我的 tab (audit 2026-12-19 #6): something there
   needs the family to act, and 首頁 shows none of it.
   - the wallet owes (a bank return or dispute: booking is paused)
   - a monthly Swim Team charge failed (past_due)
   - a make-up voucher runs out within 7 days
   - a fixed class can be renewed now
   Main and full guardians only: a view-only member can act on none of these,
   so the route answers 401 and the tab carries no dot. Each part that fails
   to read counts as nothing, so a slow table never lights the dot.
   The dot goes once the family has tapped the card (lib/me-seen.ts). */
export async function GET() {
  const ctx = await requireParent()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { svc, parent } = ctx
  const today = getTodayLA()

  // Each thing as a key, so the card that shows it can carry the same dot
  // and the family's look can clear it (lib/me-seen.ts).
  const owes = getWallet(svc, parent.id).then(w => {
    const owed = Math.max(arrears(w), -(w.balance_purchased + w.balance_granted))
    return owed > 0 ? ['owe:' + owed] : []
  }).catch(() => [] as string[])

  const team = svc.from('students').select('id').eq('parent_id', parent.id)
    .then(async ({ data }) => {
      const ids = (data || []).map(s => s.id)
      if (!ids.length) return [] as string[]
      const { data: rows } = await svc.from('team_memberships').select('id')
        .in('student_id', ids).eq('status', 'past_due')
      return (rows || []).map(r => 'team:' + r.id)
    }, () => [] as string[])

  const vouchers = Promise.resolve(svc.from('make_up_vouchers').select('id')
    .eq('parent_id', parent.id).eq('status', 'active').gte('expires_on', today).lte('expires_on', addDaysStr(today, 7)))
    .then(r => (r.data || []).map(v => 'voucher:' + v.id), () => [] as string[])

  const renew = Promise.resolve(svc.from('fixed_classes').select('id').eq('parent_id', parent.id).eq('status', 'active'))
    .then(async ({ data }) => {
      const ids = (data || []).map(f => f.id as string)
      if (!ids.length) return [] as string[]
      const [lessons, ends] = await Promise.all([lessonsOf(svc, ids), termLastDates(svc, ids)])
      const nowMin = getNowMinutesLA()
      return ids.flatMap(id => {
        const last = classState(lessons.get(id) || [], today, nowMin, ends.get(id)).last
        return renewOpen(last, today) ? ['renew:' + id + ':' + last] : []
      })
    }).catch(() => [] as string[])

  const items = (await Promise.all([owes, team, vouchers, renew])).flat()
  return NextResponse.json({ attention: items.length > 0, items }, { headers: { 'Cache-Control': 'no-store' } })
}
