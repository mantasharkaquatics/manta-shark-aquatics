import type { SupabaseClient } from '@supabase/supabase-js'
import { allRows } from '@/lib/db-paging'
import { inviteHeldSessions } from '@/lib/bookings/invite-holds'

/* No coach may teach more than 4 hours in a row (owner, 2026-12-25: "我不要讓
   我教練有教學連續超過4小時的機會"). Two gates, since a family can only book
   the hours a coach is open:

   - saving a coach's hours (/api/admin/zones): every pool, the team practices
     and the lessons already booked that day, together;
   - the desk, which may book outside those hours: bulk-create, move-session
     and the two assessment routes ask overLimitDates.

   A gap under 15 minutes does not end a stretch: 5 of them go to the progress
   notes, and the rest has to be 10. Past dates are not asked about -- a lesson
   entered afterwards has already been taught. */

export const MAX_TEACH_MINUTES = 4 * 60
export const BREAK_MINUTES = 15
export const OVER_LIMIT_CODE = 'coach_over_4h'
export const OVER_LIMIT_ERROR = 'The coach would teach more than 4 hours in a row. Leave at least 15 minutes free in between.'

export type TimeSpan = { s: number; e: number }
export type ZoneSpan = TimeSpan & { team: boolean }
const toMin = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
export const minutesToHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** The day's stretches of teaching: spans with less than a break between them are one. */
function stretches(spans: TimeSpan[]): TimeSpan[] {
  const out: TimeSpan[] = []
  for (const x of [...spans].sort((a, b) => a.s - b.s)) {
    const last = out[out.length - 1]
    if (last && x.s - last.e < BREAK_MINUTES) last.e = Math.max(last.e, x.e)
    else out.push({ ...x })
  }
  return out
}
const tooLong = (x: TimeSpan) => x.e - x.s > MAX_TEACH_MINUTES
const touches = (a: TimeSpan, b: TimeSpan) => a.s < b.e && a.e > b.s

/** A stretch over the limit that open hours are part of, or null. Booked
 *  lessons count because the open ones can join onto them. */
export function openHoursOverLimit(open: TimeSpan[], booked: TimeSpan[] = []): TimeSpan | null {
  return stretches([...open, ...booked]).find(x => tooLong(x) && open.some(o => touches(o, x))) || null
}

/** Whether one more lesson makes too long a stretch. Lessons and practices
 *  count always. Hours still open count only when the lesson is outside them:
 *  families can fill them up to it later. Inside them, the hours themselves
 *  were already checked when they were saved. */
export function lessonOverLimit(lesson: TimeSpan, booked: TimeSpan[], open: ZoneSpan[]): boolean {
  const around = (spans: TimeSpan[]) => stretches([...spans, lesson]).some(x => tooLong(x) && touches(x, lesson))
  if (around([...booked, ...open.filter(o => o.team)])) return true
  const inside = open.some(o => !o.team && o.s <= lesson.s && lesson.e <= o.e)
  return !inside && around([...booked, ...open])
}

export const zoneSpans = (rows: { zone_type: string; start_time: string; end_time: string }[]): ZoneSpan[] =>
  rows.filter(z => z.zone_type !== 'closed').map(z => ({ s: toMin(z.start_time), e: toMin(z.end_time), team: z.zone_type === 'team' }))

/** The coach's taught or promised lessons from `from` to `to`, by date. Throws when the read fails. */
export async function bookedByDate(svc: SupabaseClient, coachId: string, from: string, to: string | null, ignoreSessionIds: string[] = []): Promise<Map<string, TimeSpan[]>> {
  const skip = new Set(ignoreSessionIds)
  const [{ data, error }, held] = await Promise.all([
    allRows(() => {
      const q = svc.from('class_sessions').select('id, session_date, start_time, end_time')
        .eq('coach_id', coachId).gte('session_date', from).in('status', ['open', 'full']).gt('enrolled_count', 0)
      return (to ? q.lte('session_date', to) : q).order('id')
    }),
    // A 1-on-2 invitation waiting for its answer (enrolled_count is still 0).
    inviteHeldSessions(svc, { coachIds: [coachId], from, to: to || undefined }),
  ])
  if (error) throw new Error(`coach lessons read failed: ${error.message || error}`)
  const out = new Map<string, TimeSpan[]>()
  for (const r of [...data, ...held] as any[]) {
    if (skip.has(r.id)) continue
    const s = toMin(r.start_time)
    out.set(r.session_date, [...(out.get(r.session_date) || []), { s, e: r.end_time ? toMin(r.end_time) : s + 30 }])
  }
  return out
}

/** The dates on which a desk lesson at s..e would put the coach over the
 *  limit. Throws when a read fails: the desk can try again. */
export async function overLimitDates(svc: SupabaseClient, o: {
  coachId: string; dates: string[]; s: number; e: number; today: string; ignoreSessionIds?: string[]
}): Promise<Set<string>> {
  const dates = [...new Set(o.dates)].filter(d => d >= o.today).sort()
  if (dates.length === 0) return new Set()
  const [from, to] = [dates[0], dates[dates.length - 1]]
  const [booked, { data: zones, error }] = await Promise.all([
    bookedByDate(svc, o.coachId, from, to, o.ignoreSessionIds),
    allRows(() => svc.from('coach_availability_zones')
      .select('id, zone_type, kind, weekday, override_date, start_time, end_time').eq('coach_id', o.coachId)
      .or(`kind.eq.weekly,and(kind.eq.date,override_date.gte.${from},override_date.lte.${to})`).order('id')),
  ])
  if (error) throw new Error(`coach hours read failed: ${error.message || error}`)
  return new Set(dates.filter(d => {
    // As getEffectiveZones: a date's own rows replace the weekly template.
    const own = zones.filter((z: any) => z.kind === 'date' && z.override_date === d)
    const dow = new Date(d + 'T12:00:00Z').getUTCDay()
    const rows = own.length ? own : zones.filter((z: any) => z.kind === 'weekly' && z.weekday === dow)
    const closed = rows.some((z: any) => z.zone_type === 'closed')
    return lessonOverLimit({ s: o.s, e: o.e }, booked.get(d) || [], closed ? [] : zoneSpans(rows))
  }))
}
