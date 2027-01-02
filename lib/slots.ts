import { LESSON_MINUTES, SLOT_STEP_MINUTES } from '@/lib/date'
import { DEFAULT_LOCATION_ID } from '@/lib/locations'

/* When lessons start. Every pool follows one table but Monrovia, which has
   its own (owner, 2026-12-27; days and times of 2026-12-31). One lesson every 35 minutes: 30 in the water, then 5 for the coach to enter the swimmer's progress. A
   60-minute lesson runs straight through two slots and leaves 10 minutes
   after it. After the fourth lesson there is a longer break: 5 minutes for
   progress and 10 off duty (California's rest break). The owner found it too
   early after the second; after the third, only two 60-minute lessons fit.
   No lesson, a 60-minute one included, runs across it.

   What a family may book does not come from this table: it is the coach's
   zone, counted from the zone's own start (onZoneGrid). The table is what the
   Zones editor paints on, and it ends a zone at each break, so zones start
   where the lessons do. That is also why hours saved on older times keep
   working until they are saved again. */

/** One stretch of teaching without a longer break, from its first lesson to
 *  when its last one is over. To move a break or change its length, change
 *  where one stretch ends and the next begins. */
type Stretch = [from: string, to: string]
/** Monday to Friday. Heritage Oak's pool is the school's from 3:45 to 7:45. */
const WEEKDAY: Stretch[] = [['16:00', '18:15'], ['18:30', '19:35']]
/** Saturday and Sunday: a morning, and an afternoon that starts and ends
 *  earlier, with seven lessons (owner, 2026-12-27). */
const WEEKEND: Stretch[] = [
  ['09:00', '11:15'], ['11:30', '12:35'],
  ['14:00', '16:15'], ['16:30', '18:10'],
]

/** A pool's own days, where they differ from the table above: per weekday
 *  (0 = Sunday), an empty list for a day without lessons. Monrovia (owner,
 *  2026-12-31): Monday, Wednesday and Friday from 3:00; Monday and Wednesday
 *  end by 5:30, for the drive to the Swim Team's 6:00 practice. */
const POOL_DAYS: Record<string, Partial<Record<number, Stretch[]>>> = {
  monrovia: {
    0: [], 2: [], 4: [], 6: [],
    1: [['15:00', '17:15']], 3: [['15:00', '17:15']],
    5: [['15:00', '17:15'], ['17:30', '19:10']],
  },
}

/** The desk's calendar has rows from here to here, whatever the table says. */
const DESK_DAY = [9 * 60, 21 * 60] as const

export type Slot = { start: string; end: string }
const toMin = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const slotAt = (m: number): Slot => ({ start: toTime(m), end: toTime(m + LESSON_MINUTES) })
function slotsBetween(from: number, to: number): Slot[] {
  const out: Slot[] = []
  for (let m = from; m + LESSON_MINUTES <= to; m += SLOT_STEP_MINUTES) out.push(slotAt(m))
  return out
}

/** A pool's lesson times on one weekday (0 = Sunday); none = no lessons there
 *  that day. */
export function daySlots(weekday: number, locationId?: string | null): Slot[] {
  const own = POOL_DAYS[locationId || DEFAULT_LOCATION_ID]?.[weekday]
  return (own ?? (weekday === 0 || weekday === 6 ? WEEKEND : WEEKDAY)).flatMap(([a, b]) => slotsBetween(toMin(a), toMin(b)))
}

/** When lessons run on one weekday, for a public page: the day's stretches
 *  with the 15-minute breaks left out ("4:00 to 7:35"), so only a real gap,
 *  like the weekend's lunch, splits them. */
export function dayHours(weekday: number, locationId?: string | null): Slot[] {
  const out: Slot[] = []
  for (const s of daySlots(weekday, locationId)) {
    const last = out[out.length - 1]
    if (last && toMin(s.start) - toMin(last.end) < 30) last.end = s.end
    else out.push({ ...s })
  }
  return out
}

/** Every lesson time of a pool's week, each with the `days` that have it. */
export function weekSlots(locationId?: string | null): (Slot & { days: number[] })[] {
  const rows = new Map<string, Slot & { days: number[] }>()
  for (let d = 0; d < 7; d++) for (const s of daySlots(d, locationId)) {
    const row = rows.get(s.start)
    if (row) row.days.push(d)
    else rows.set(s.start, { ...s, days: [d] })
  }
  return [...rows.values()].sort((a, b) => a.start.localeCompare(b.start))
}

/** A weekday's times with the rest of the day filled in at the same rhythm,
 *  for the desk's calendar: a lesson outside them still needs a row. A day
 *  without lessons at this pool gets the usual rows. */
export function calendarSlots(weekday: number, locationId?: string | null): Slot[] {
  const own = daySlots(weekday, locationId)
  const day = own.length ? own : daySlots(weekday)
  const out: Slot[] = []
  for (let m = toMin(day[0].start) - SLOT_STEP_MINUTES; m >= DESK_DAY[0]; m -= SLOT_STEP_MINUTES) out.unshift(slotAt(m))
  day.forEach((s, i) => {
    out.push(s)
    const until = i + 1 < day.length ? toMin(day[i + 1].start) : DESK_DAY[1]
    out.push(...slotsBetween(toMin(s.start) + SLOT_STEP_MINUTES, until))
  })
  return out
}

/** The lesson starts inside one zone, in minutes: what families are offered. */
export function zoneStarts(z: { start_time: string; end_time: string }, minutes = LESSON_MINUTES): number[] {
  const out: number[] = []
  for (let m = toMin(z.start_time); m + minutes <= toMin(z.end_time); m += SLOT_STEP_MINUTES) out.push(m)
  return out
}

/** Whether a lesson may START then in this zone: on the 35-minute count from
 *  the zone's own start. Every booking route asks (found 2026-10-15): they
 *  tested only that the lesson fitted inside a zone, so a hand-made request
 *  for a time between two slots took both away from other families -- every
 *  week of a term, through a fixed class or a move. A 60-minute lesson is
 *  asked about its first half only; the second starts off the count on
 *  purpose. The refusal is GRID_ERROR (lib/date), which lib/i18n/errors.ts
 *  translates. */
export function onZoneGrid(z: { start_time: string }, startMin: number): boolean {
  const d = startMin - toMin(z.start_time)
  return d >= 0 && d % SLOT_STEP_MINUTES === 0
}
