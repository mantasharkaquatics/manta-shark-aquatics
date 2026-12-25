import { LESSON_MINUTES, SLOT_STEP_MINUTES } from '@/lib/date'
import { DEFAULT_LOCATION_ID } from '@/lib/locations'

/* When lessons start (owner, 2026-12-25). Each pool counts from its own first
   lesson, one every 35 minutes: 30 in the water, then 5 for the coach to
   enter the swimmer's progress. A 60-minute lesson runs straight through two
   slots and leaves 10 minutes after it. In the middle of the afternoon there
   is one longer break: 5 minutes for progress and 10 off duty (California's
   rest break). No lesson, a 60-minute one included, runs across it.

   What a family may book does not come from this table: it is the coach's
   zone, counted from the zone's own start (onZoneGrid). The table is what the
   Zones editor paints on, and it ends a zone at each break, so zones start
   where the pool's lessons do. That is also why hours saved on older times
   keep working until they are saved again. */

/** A pool's teaching day: each stretch without a longer break, from its first
 *  lesson to when its last one is over. To move a break or change its length,
 *  change where one stretch ends and the next begins. */
type Stretch = [from: string, to: string]
const DEFAULT_DAY: Stretch[] = [['09:10', '16:05'], ['16:20', '20:55']]
const POOL_DAY: Record<string, Stretch[]> = {
  // The pool is the school's from 3:45 to 7:45; teaching starts at 4:00.
  'heritage-oak': [['16:00', '17:05'], ['17:20', '19:35']],
}

export type Slot = { start: string; end: string }
const toMin = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const dayOf = (locationId?: string | null) => {
  const id = locationId || DEFAULT_LOCATION_ID
  return (Object.hasOwn(POOL_DAY, id) ? POOL_DAY[id] : DEFAULT_DAY).map(([a, b]) => [toMin(a), toMin(b)] as const)
}
function slotsBetween(from: number, to: number): Slot[] {
  const out: Slot[] = []
  for (let m = from; m + LESSON_MINUTES <= to; m += SLOT_STEP_MINUTES) out.push({ start: toTime(m), end: toTime(m + LESSON_MINUTES) })
  return out
}

/** The lesson times a pool offers: the rows of the Zones editor. */
export function daySlots(locationId?: string | null): Slot[] {
  return dayOf(locationId).flatMap(([a, b]) => slotsBetween(a, b))
}

/** The same rhythm over the whole day, for the desk's calendar: a lesson
 *  outside the pool's hours still needs a row. */
export function calendarSlots(locationId?: string | null): Slot[] {
  const whole = dayOf(DEFAULT_LOCATION_ID)
  const [from, to] = [whole[0][0], whole[whole.length - 1][1]]
  const day = dayOf(locationId)
  let first = day[0][0]
  while (first - SLOT_STEP_MINUTES >= from) first -= SLOT_STEP_MINUTES
  return day.flatMap(([a, b], i) => slotsBetween(i === 0 ? first : a, i === day.length - 1 ? Math.max(b, to) : b))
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
