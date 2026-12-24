// Change of slot (換時段) for a fixed class -- docs/fixed-class-spec.md section 4.
//
// The family picks a new weekday, time and coach for the same course and
// length. Every lesson still 24 hours or more away moves, in order, onto the
// new slot week by week from the date they start on. A week the new slot is
// full (or the coach is off) is skipped and the lesson goes on the end
// instead. Lessons that still cannot be placed within a few weeks past the
// end are put with another coach at the same time on one of the skipped
// weeks; failing that, they become make-up vouchers. Points move with the
// lessons untouched: same course, same length, same price (owner, 2026-10-01).
//
// A move is written the way a reschedule is (confirm-reschedule): the old rows
// are cancelled as 'rescheduled' and new rows carry their points forward, with
// original_booking_id pointing back. The class itself then takes the new slot.

import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getTodayLA, getNowMinutesLA, minutesUntil, SLOT_STEP_MINUTES, isGridStart, GRID_ERROR } from '@/lib/date'
import { addDaysStr, issueVoucher, voucherExpiry } from '@/lib/vouchers'
import {
  FC_COLUMNS, MOVE_EXTRA_WEEKS, classState, evalSlot, halvesOf, isUpcoming, lessonsOf, loadWindow, minToTime,
  renewalHolds, studentBusy, termLastDates, toMin, weekdayOf,
  type FixedClass, type Lesson,
} from '@/lib/fixed-classes'
import { zoneTypeForSlug, groupBandsFor } from '@/lib/zones'
import { familyCanBookAt, familyPools } from '@/lib/locations'
import { isSessionFull, lessonLostBody } from '@/lib/bookings/session-full'
import { settleUnrestored, addSettled, dropEmptySessions, NOTHING_SETTLED, type Settled } from '@/lib/bookings/unrestored'

type Svc = SupabaseClient

export type MoveCtx = {
  fc: FixedClass
  ct: { id: string; slug: string; name: string; max_students: number }
  level: number
  studentIds: string[]
  seats: number
  /** Upcoming lessons 24 hours or more away: these move. */
  movable: Lesson[]
  /** Upcoming lessons inside 24 hours: these stay where they are. */
  stay: Lesson[]
  coachIds: string[]
}

export type MoveItem = { from: string; to: string | null; coachId: string | null; kind: 'move' | 'later' | 'other_coach' | 'voucher' }
export type MovePlan = { items: MoveItem[]; sig: string }
export type MoveTarget = { startDate: string; startTime: string; coachId: string }

/** Read a class and everything a move needs, or say why it cannot move. */
export async function moveContext(svc: Svc, fcId: string, parentId: string): Promise<MoveCtx | { error: string; status: number }> {
  const { data: fcRow } = await svc.from('fixed_classes').select(FC_COLUMNS).eq('id', fcId).maybeSingle()
  const fc = fcRow as FixedClass | null
  if (!fc || fc.parent_id !== parentId) return { error: 'Fixed class not found', status: 404 }
  if (fc.status !== 'active') return { error: 'This fixed class has ended.', status: 400 }
  const [{ data: ct }, { data: st }, { data: coaches }, lessons] = await Promise.all([
    svc.from('course_types').select('id, slug, name, max_students').eq('id', fc.course_type_id).single(),
    svc.from('students').select('id, current_level').eq('id', fc.student_id).single(),
    svc.from('coaches').select('id').eq('is_active', true),
    lessonsOf(svc, [fc.id]),
  ])
  if (!ct || !st) return { error: 'Fixed class not found', status: 404 }
  const today = getTodayLA(), nowMin = getNowMinutesLA()
  const upcoming = (lessons.get(fc.id) || []).filter(l => isUpcoming(l, today, nowMin) && l.rows.every(r => r.status === 'confirmed'))
  const far = (l: Lesson) => minutesUntil(l.date, l.start, today, nowMin) >= 24 * 60
  const studentIds = [fc.student_id, fc.student2_id].filter(Boolean) as string[]
  return {
    fc, ct: ct as any, level: Number(st.current_level ?? 0), studentIds, seats: studentIds.length,
    movable: upcoming.filter(far), stay: upcoming.filter(l => !far(l)),
    coachIds: (coaches || []).map((c: any) => c.id),
  }
}

/** The first day a new slot can start on: tomorrow, and after any lesson that is staying. */
export function earliestStart(ctx: MoveCtx, today = getTodayLA()): string {
  let d = addDaysStr(today, 1)
  for (const l of ctx.stay) if (l.date >= d) d = addDaysStr(l.date, 1)
  return d
}
const firstOnOrAfter = (d: string, weekday: number) => addDaysStr(d, (weekday - weekdayOf(d) + 7) % 7)

function hashSig(items: MoveItem[]): string {
  const str = items.map(i => `${i.from}>${i.to || '-'}@${i.coachId || '-'}`).join(',')
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0
  return (h >>> 0).toString(36) + '.' + items.length
}

/** Where every lesson would go. Reads only. */
export async function planMove(svc: Svc, ctx: MoveCtx, target: MoveTarget): Promise<MovePlan | { error: string; status: number }> {
  const today = getTodayLA(), nowMin = getNowMinutesLA()
  const N = ctx.movable.length
  if (N === 0) return { error: 'NOTHING_TO_MOVE', status: 400 }
  // On the 35-minute grid (lib/date.ts, found 2026-10-15). The options list
  // only ever offers grid times, but preview and commit took any HH:MM, and an
  // off-grid class blocks two slots every week. commitMove runs only after
  // this plan, and checks again itself.
  if (!isGridStart(target.startTime)) return { error: GRID_ERROR, status: 400 }
  const startMin = toMin(target.startTime)
  if (weekdayOf(target.startDate) === ctx.fc.weekday && startMin === toMin(ctx.fc.start_time) && target.coachId === ctx.fc.coach_id)
    return { error: 'SAME_SLOT', status: 400 }
  if (target.startDate < earliestStart(ctx, today) || !ctx.coachIds.includes(target.coachId))
    return { error: 'Invalid slot', status: 400 }

  const dates: string[] = []
  for (let i = 0, d = target.startDate; i < N + MOVE_EXTRA_WEEKS; i++, d = addDaysStr(d, 7)) dates.push(d)
  const last = dates[dates.length - 1]
  // The seats and rows being moved do not stand in their own way.
  const ignoreSeats = new Map<string, number>()
  const ignoreIds = new Set<string>()
  for (const l of ctx.movable) for (const r of l.rows) {
    ignoreSeats.set(r.class_session_id, (ignoreSeats.get(r.class_session_id) || 0) + 1)
    ignoreIds.add(r.id)
  }
  const [w, busy, holds, pools] = await Promise.all([
    loadWindow(svc, ctx.coachIds, target.startDate, last),
    studentBusy(svc, ctx.studentIds, target.startDate, last, ignoreIds),
    renewalHolds(svc, target.startDate, last, ctx.fc.parent_id, today),
    familyPools(svc, ctx.fc.parent_id),
  ])
  // The target has to be one the options list could offer (moveOptions): a
  // coach on the zone model, with a weekly zone of this course's type (and,
  // for a group, the swimmer's level band) on that weekday, at a time on that
  // zone's grid. The route used to take any time from any active coach; a
  // time nobody teaches failed every week, so the whole term became 'moved'
  // vouchers usable at once -- past the ±14-day leave window -- and the
  // class was left on a slot that does not exist (found 2026-10-15).
  const zoneType = zoneTypeForSlug(ctx.ct.slug)
  const wd = weekdayOf(target.startDate)
  const onGrid = w.zoned.has(target.coachId) && (w.zones.get(target.coachId) || []).some(r =>
    r.kind === 'weekly' && r.weekday === wd && r.zone_type === zoneType && familyCanBookAt(r.location_id, pools)
    && !(zoneType === 'group' && r.group_level_min != null && r.group_level_max != null
      && (ctx.level < r.group_level_min || ctx.level > r.group_level_max))
    && startMin >= toMin(r.start_time) && (startMin - toMin(r.start_time)) % SLOT_STEP_MINUTES === 0
    && startMin + ctx.fc.minutes <= toMin(r.end_time))
  if (!onGrid) return { error: 'Invalid slot', status: 400 }

  const ok = (coachId: string, date: string) => evalSlot(w, {
    coachId, date, startMin, minutes: ctx.fc.minutes, ct: ctx.ct, level: ctx.level, seats: ctx.seats,
    holds, ignoreSeats, busy, today, nowMin, pools,
  }).status === 'ok'

  const targets: { date: string; coachId: string; kind: MoveItem['kind'] }[] = []
  const skipped: string[] = []
  for (let i = 0; i < dates.length && targets.length < N; i++) {
    if (ok(target.coachId, dates[i])) targets.push({ date: dates[i], coachId: target.coachId, kind: i < N ? 'move' : 'later' })
    else skipped.push(dates[i])
  }
  // Could not all be appended: another coach, same time, on a skipped week.
  for (const d of skipped) {
    if (targets.length >= N) break
    const other = ctx.coachIds.filter(c => c !== target.coachId).find(c => ok(c, d))
    if (other) targets.push({ date: d, coachId: other, kind: 'other_coach' })
  }
  targets.sort((a, b) => a.date.localeCompare(b.date))
  const items: MoveItem[] = ctx.movable.map((l, i) => targets[i]
    ? { from: l.date, to: targets[i].date, coachId: targets[i].coachId, kind: targets[i].kind }
    : { from: l.date, to: null, coachId: null, kind: 'voucher' })
  // A move that places nothing is not a change of slot, only every lesson
  // turned into a voucher; refused (found 2026-10-15).
  if (!items.some(i => i.to)) return { error: 'NO_ROOM_TO_MOVE', status: 409 }
  return { items, sig: hashSig(items) }
}

export type MoveOption = { weekday: number; time: string; coachId: string; startDate: string; okWeeks: number; weeks: number }

/**
 * Every weekday, time and coach the class could move to, with how many of the
 * coming weeks are open there -- the list the family chooses from.
 */
export async function moveOptions(svc: Svc, ctx: MoveCtx): Promise<{ options: MoveOption[]; from: string }> {
  const today = getTodayLA(), nowMin = getNowMinutesLA()
  const base = earliestStart(ctx, today)
  const K = Math.max(1, Math.min(ctx.movable.length, 10))
  const end = addDaysStr(base, 7 * K + 6)
  const ignoreSeats = new Map<string, number>()
  const ignoreIds = new Set<string>()
  for (const l of ctx.movable) for (const r of l.rows) {
    ignoreSeats.set(r.class_session_id, (ignoreSeats.get(r.class_session_id) || 0) + 1)
    ignoreIds.add(r.id)
  }
  const [w, busy, holds, pools] = await Promise.all([
    loadWindow(svc, ctx.coachIds, base, end),
    studentBusy(svc, ctx.studentIds, base, end, ignoreIds),
    renewalHolds(svc, base, end, ctx.fc.parent_id, today),
    familyPools(svc, ctx.fc.parent_id),
  ])
  const zoneType = zoneTypeForSlug(ctx.ct.slug)
  const minutes = ctx.fc.minutes
  const curMin = toMin(ctx.fc.start_time)
  const out: MoveOption[] = []
  for (const coachId of ctx.coachIds) {
    if (!w.zoned.has(coachId)) continue
    for (let wd = 0; wd < 7; wd++) {
      const startDate = firstOnOrAfter(base, wd)
      // The times come from the coach's weekly template for that weekday;
      // each week is then judged on its own (time off, date overrides, holds).
      const rows = (w.zones.get(coachId) || []).filter(r => r.kind === 'weekly' && r.weekday === wd && r.zone_type === zoneType && familyCanBookAt(r.location_id, pools))
      const times = new Set<number>()
      for (const r of rows) {
        if (zoneType === 'group' && r.group_level_min != null && r.group_level_max != null
            && (ctx.level < r.group_level_min || ctx.level > r.group_level_max)) continue
        for (let m = toMin(r.start_time); m + minutes <= toMin(r.end_time); m += SLOT_STEP_MINUTES) times.add(m)
      }
      for (const m of times) {
        if (wd === ctx.fc.weekday && m === curMin && coachId === ctx.fc.coach_id) continue
        let okWeeks = 0
        for (let k = 0; k < K; k++) {
          const date = addDaysStr(startDate, 7 * k)
          if (evalSlot(w, { coachId, date, startMin: m, minutes, ct: ctx.ct, level: ctx.level, seats: ctx.seats, holds, ignoreSeats, busy, today, nowMin, pools }).status === 'ok') okWeeks++
        }
        if (okWeeks > 0) out.push({ weekday: wd, time: minToTime(m), coachId, startDate, okWeeks, weeks: K })
      }
    }
  }
  // Monday first; Sunday last.
  out.sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) || a.time.localeCompare(b.time) || b.okWeeks - a.okWeeks)
  return { options: out, from: base }
}

/** Split n into k whole parts that add back up to n. */
function split(n: number, k: number): number[] {
  const base = Math.floor(n / k)
  return Array.from({ length: k }, (_, i) => base + (i < n - base * k ? 1 : 0))
}

/** The class's last lesson date, the way the renewal notice and hold read it. */
async function lastDateOf(svc: Svc, fcId: string): Promise<string | null> {
  const [lessons, ends] = await Promise.all([lessonsOf(svc, [fcId]), termLastDates(svc, [fcId])])
  return classState(lessons.get(fcId), undefined, undefined, ends.get(fcId)).last
}

/** Carry out a plan already shown to the family. `notMoved` lists the dates
 *  of lessons that could neither be placed nor turned into a voucher and so
 *  were left on their old slot. */
export async function commitMove(svc: Svc, ctx: MoveCtx, target: MoveTarget, plan: MovePlan):
  Promise<{ ok: true; moved: number; vouchers: number; notMoved: string[] } | { error: string; status: number; code?: string; points?: number }> {
  if (!isGridStart(target.startTime)) return { error: GRID_ERROR, status: 400 }
  const byDate = new Map(ctx.movable.map(l => [l.date, l]))
  const moving = plan.items.filter(i => i.to)
  const toVoucher = plan.items.filter(i => !i.to)
  const startMin = toMin(target.startTime)
  const { fc, ct } = ctx
  // Read before anything moves, to tell afterwards whether the last lesson
  // date changed (step 5).
  const lastBefore = await lastDateOf(svc, fc.id)

  // 1. Take the old rows out of their lessons -- conditionally, so a second
  //    press finds nothing to take.
  const oldIds = moving.flatMap(i => byDate.get(i.from)!.rows.map(r => r.id))
  // Which lesson (its date) each old row belongs to: a 60-minute lesson's
  // two halves and a sibling pair's two seats are one lesson.
  const lessonOfRow = new Map<string, string>()
  for (const i of moving) for (const r of byDate.get(i.from)!.rows) lessonOfRow.set(r.id, i.from)
  const restore = (ids: string[]) => svc.from('bookings').update({ status: 'confirmed', cancellation_reason: null })
    .in('id', ids).eq('status', 'cancelled').eq('cancellation_reason', 'rescheduled')
  /** Put the claimed old rows back. One update for the lot; if the
   *  last-seat guard refuses it (F81: one week's freed seat was sold
   *  meanwhile, and one row failing fails the statement), again lesson by
   *  lesson, so only the weeks that really cannot go back are settled
   *  (refunded, desk told) -- not the whole term. Returns what was lost. */
  const putBack = async (ids: string[]): Promise<Settled> => {
    if (ids.length === 0) return NOTHING_SETTLED
    const { error } = await restore(ids)
    if (!error) return NOTHING_SETTLED
    if (!isSessionFull(error)) {
      console.error(`⚠️ fixed-class move: could not restore ${ids.join(', ')} -- fix by hand:`, error.message)
      return NOTHING_SETTLED
    }
    const byLesson = new Map<string, string[]>()
    for (const id of ids) {
      const k = lessonOfRow.get(id) ?? id
      byLesson.set(k, [...(byLesson.get(k) || []), id])
    }
    let lost = NOTHING_SETTLED
    for (const group of byLesson.values()) {
      const { error: oneErr } = await restore(group)
      if (!oneErr) continue
      console.error(`⚠️ fixed-class move: could not restore ${group.join(', ')}:`, oneErr.message)
      lost = addSettled(lost, await settleUnrestored(svc, { rowIds: group, error: oneErr, where: 'fixed-class move (lib/fixed-move)' }))
    }
    return lost
  }
  // The old lesson(s) are gone, refunded: say so instead of MOVE_CHANGED.
  const lostReply = (lost: Settled) => ({ ...lessonLostBody(lost.byParent[fc.parent_id] ?? lost.points), status: 409 })
  if (oldIds.length > 0) {
    const { data: claimed } = await svc.from('bookings')
      .update({ status: 'cancelled', cancellation_reason: 'rescheduled' })
      .in('id', oldIds).eq('status', 'confirmed').select('id')
    const got = (claimed || []).map((r: any) => r.id)
    if (got.length !== oldIds.length) {
      const lost = await putBack(got)
      if (lost.rows > 0) return lostReply(lost)
      return { error: 'MOVE_CHANGED', status: 409 }
    }
  }

  // 2. The sessions the lessons go into: reused when one exists with room,
  //    otherwise opened.
  const parts = moving.flatMap(i => halvesOf(startMin, fc.minutes, ct.slug).map((h, idx) => ({ item: i, idx, ...h, key: `${i.to}|${h.start}|${i.coachId}` })))
  const createdSessions: string[] = []
  const sessionOf = new Map<string, string>()
  if (parts.length > 0) {
    const { data: ex } = await svc.from('class_sessions')
      .select('id, coach_id, session_date, start_time, enrolled_count, max_students')
      .in('coach_id', [...new Set(moving.map(i => i.coachId!))]).eq('course_type_id', ct.id)
      .in('session_date', [...new Set(moving.map(i => i.to!))]).in('status', ['open', 'full'])
    for (const s of ex || []) {
      const k = `${s.session_date}|${String(s.start_time).slice(0, 5)}|${s.coach_id}`
      if (s.enrolled_count + ctx.seats <= s.max_students && !sessionOf.has(k)) sessionOf.set(k, s.id)
    }
    const need = parts.filter(p => !sessionOf.has(p.key))
    if (need.length > 0) {
      // A group session carries its zone's level band (lib/zones groupBandsFor).
      const bands = await groupBandsFor(svc, ct.slug, need.map(p => ({ coach: p.item.coachId!, date: p.item.to!, start: p.start, end: p.end })))
      const { data: made, error } = await svc.from('class_sessions').insert(need.map((p, i) => ({
        coach_id: p.item.coachId, course_type_id: ct.id, session_date: p.item.to, start_time: p.start, end_time: p.end,
        max_students: ct.max_students, enrolled_count: 0, status: 'open',
        ...bands[i],
      }))).select('id, coach_id, session_date, start_time')
      if (error || !made) {
        const lost = await putBack(oldIds)
        if (lost.rows > 0) return lostReply(lost)
        return { error: error?.message?.includes('coach_timeslot_conflict') ? 'MOVE_CHANGED' : 'Could not move the lessons.', status: 409 }
      }
      for (const s of made as any[]) {
        createdSessions.push(s.id)
        sessionOf.set(`${s.session_date}|${String(s.start_time).slice(0, 5)}|${s.coach_id}`, s.id)
      }
    }
  }

  // 3. The new rows, carrying each old row's points (and its share of any
  //    granted points) forward. Same course and length, so the shape matches
  //    half for half; if it ever did not, the points are split evenly.
  const rows: any[] = []
  for (const i of moving) {
    const l = byDate.get(i.from)!
    const halves = halvesOf(startMin, fc.minutes, ct.slug)
    const group = halves.length > 1 ? randomUUID() : null
    for (const sid of ctx.studentIds) {
      const src = l.rows.filter(r => r.student_id === sid)
      if (src.length === 0) continue
      const same = src.length === halves.length
      const pts = split(src.reduce((a, r) => a + (r.points_charged || 0), 0), halves.length)
      const gr = split(src.reduce((a, r) => a + (r.points_granted || 0), 0), halves.length)
      halves.forEach((h, idx) => {
        const s = same ? src[idx] : src[0]
        rows.push({
          class_session_id: sessionOf.get(`${i.to}|${h.start}|${i.coachId}`), parent_id: fc.parent_id, student_id: sid,
          lesson_credit_id: null, status: 'confirmed', fixed_class_id: fc.id, lesson_group_id: group,
          points_charged: same ? (s.points_charged || 0) : pts[idx],
          points_granted: same ? (s.points_granted || 0) : gr[idx],
          points_granted_expires_at: s.points_granted_expires_at,
          original_booking_id: s.original_booking_id || s.id,
        })
      })
    }
  }
  if (rows.length > 0) {
    const { error } = await svc.from('bookings').insert(rows)
    if (error) {
      // Only sessions still empty: one another family booked into meanwhile
      // stays (the foreign key would refuse the delete anyway). Best effort.
      await dropEmptySessions(svc, createdSessions, 'fixed-class move rollback')
      const lost = await putBack(oldIds)
      console.error('fixed-class move: rows not written:', error.message)
      if (lost.rows > 0) return lostReply(lost)
      // SESSION_FULL: the database's last-seat guard (F81) -- a class filled
      // after the plan was made. The insert is one statement, so none went in.
      return { error: error.message.includes('STUDENT_DOUBLE_BOOKED') || error.message.includes('coach_timeslot_conflict') || isSessionFull(error) ? 'MOVE_CHANGED' : 'Could not move the lessons.', status: 409 }
    }
  }

  // 4. Lessons that could not be placed anywhere become make-up vouchers.
  //    The lesson is cancelled first and the voucher written second. If the
  //    voucher is NOT written, the lesson goes back to how it was, on its old
  //    slot, and is reported in notMoved -- it used to only log, leaving the
  //    family with neither the lesson nor a voucher nor its points (found
  //    2026-10-05). Restoring rather than refunding (refundBookingPoints):
  //    points move with the lessons untouched (owner, 2026-10-01), a restore
  //    is a plain undo of the write just made, and the lesson the family paid
  //    for is still there for the desk to move or voucher by hand. A refund
  //    would turn a lesson into points the family never asked for, and granted
  //    points could come back already expired. A duplicate means a voucher for
  //    this lesson already exists, so that lesson is not restored.
  let vouchers = 0
  const notMoved: string[] = []
  for (const i of toVoucher) {
    const l = byDate.get(i.from)!
    const ids = l.rows.map(r => r.id)
    const { data: before } = await svc.from('bookings')
      .select('id, pending_action, cancellation_reason, cancelled_by, cancelled_at').in('id', ids).eq('status', 'confirmed')
    const { data: c } = await svc.from('bookings')
      .update({ status: 'cancelled', pending_action: null, cancellation_reason: 'cancelled_by_parent', cancelled_by: 'parent', cancelled_at: new Date().toISOString() })
      .in('id', ids).eq('status', 'confirmed').select('id')
    if (!c || c.length === 0) continue
    let v: Awaited<ReturnType<typeof issueVoucher>>
    try {
      v = await issueVoucher(svc, {
        parentId: fc.parent_id, studentId: fc.student_id, student2Id: fc.student2_id,
        courseSlug: ct.slug, minutes: fc.minutes, reason: 'moved',
        expiresOn: voucherExpiry(i.from), sourceBookingId: l.rows[0].id, fixedClassId: fc.id,
      })
    } catch (e) { v = { error: e instanceof Error ? e.message : String(e) } }
    if (v.voucher) { vouchers++; continue }
    if (v.duplicate) { console.error('fixed-class move: a voucher already exists for', l.rows[0].id); continue }
    console.error('fixed-class move: voucher not issued for', l.rows[0].id, v)
    const prev = new Map((before || []).map((b: any) => [b.id, b]))
    let restored = true
    const backIds: string[] = []
    let fullErr: unknown = null
    for (const { id } of c as { id: string }[]) {
      const p = prev.get(id) || {}
      const { data: back, error: rErr } = await svc.from('bookings')
        .update({ status: 'confirmed', pending_action: p.pending_action ?? null, cancellation_reason: p.cancellation_reason ?? null,
          cancelled_by: p.cancelled_by ?? null, cancelled_at: p.cancelled_at ?? null })
        .eq('id', id).eq('status', 'cancelled').eq('cancellation_reason', 'cancelled_by_parent').select('id')
      if (rErr || !back || back.length === 0) restored = false
      else backIds.push(id)
      if (isSessionFull(rErr)) fullErr = rErr
    }
    // A seat of this lesson sold in the meantime (last-seat guard, F81): the
    // lesson cannot come back whole, and half an hour or one sibling's seat
    // is not a lesson. The rows that did go back are cancelled again, and
    // the whole lesson is refunded, with the desk told.
    if (fullErr) {
      if (backIds.length > 0) {
        const { error: reErr } = await svc.from('bookings')
          .update({ status: 'cancelled', pending_action: null, cancellation_reason: 'cancelled_by_parent', cancelled_by: 'parent', cancelled_at: new Date().toISOString() })
          .in('id', backIds).eq('status', 'confirmed')
        if (reErr) console.error(`⚠️ fixed-class move: ${backIds.join(', ')} went back without the rest of their lesson -- fix by hand:`, reErr.message)
      }
      await settleUnrestored(svc, { rowIds: (c as { id: string }[]).map(x => x.id), error: fullErr, where: 'fixed-class move, voucher not issued (lib/fixed-move)' })
    }
    if (!restored) console.error(`⚠️ fixed-class move: lesson ${i.from} (${ids.join(', ')}) cancelled with no voucher and not restored -- fix by hand`)
    notMoved.push(i.from)
  }

  // 5. The class takes its new slot. A move that changes the last lesson
  //    date also clears renewal_notified_at: the notice already sent was for
  //    the old date, and with the flag left set the family never got one for
  //    the new date (found 2026-10-05). The new last date is read only after
  //    the slot is written: termLastDates counts a leave only on the class's
  //    current slot, so read before, the old slot's leave still counted
  //    (found 2026-10-15).
  const { error: fcErr } = await svc.from('fixed_classes')
    .update({ coach_id: target.coachId, weekday: weekdayOf(target.startDate), start_time: target.startTime })
    .eq('id', fc.id)
  if (fcErr) console.error(`⚠️ fixed-class move: lessons moved but class ${fc.id} still shows the old slot:`, fcErr.message)
  const lastAfter = await lastDateOf(svc, fc.id)
  if (lastAfter !== lastBefore) {
    const { error: nErr } = await svc.from('fixed_classes').update({ renewal_notified_at: null }).eq('id', fc.id)
    if (nErr) console.error(`fixed-class move: renewal notice flag not cleared for ${fc.id}:`, nErr.message)
  }

  // 6. Sessions nobody is left in are closed.
  const oldSessions = new Set(plan.items.flatMap(i => byDate.get(i.from)!.rows.map(r => r.class_session_id)))
  for (const sid of oldSessions) {
    const { count } = await svc.from('bookings').select('id', { count: 'exact', head: true })
      .eq('class_session_id', sid).neq('status', 'cancelled')
    if ((count || 0) === 0) await svc.from('class_sessions').update({ status: 'cancelled' }).eq('id', sid).neq('status', 'cancelled')
  }
  return { ok: true, moved: moving.length, vouchers, notMoved }
}
