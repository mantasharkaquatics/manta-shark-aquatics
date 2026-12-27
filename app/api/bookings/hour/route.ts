import { activePartnershipId, openInvitesAtLimit, OPEN_INVITES_ERROR } from '@/lib/partnerships'
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { isSessionFull, sessionFullBody } from '@/lib/bookings/session-full'
import { dropEmptySessions } from '@/lib/bookings/unrestored'
import { requireParent } from '@/lib/api-auth'
import { getCoachBlocks, isBlocked } from '@/lib/availability'
import { sessionsHeldByInvites } from '@/lib/bookings/invite-holds'
import { familyZones, getEffectiveZones } from '@/lib/zones'
import { activeLocations, familyPools, locationParam } from '@/lib/locations'
import { getTodayLA, getNowMinutesLA, formatTime12h, minutesUntil, LESSON_MINUTES, GRID_ERROR } from '@/lib/date'
import { daySlots, zoneStarts } from '@/lib/slots'
import { LEAD_TIME_MINUTES, isWithin24Hours, singleMaxDate, SINGLE_TOO_FAR_ERROR, FIXED_NO_RESCHEDULE_ERROR, SWIMMER_INACTIVE_ERROR } from '@/lib/booking-time'
import { priceLesson } from '@/lib/points'
import { applyPoints, InsufficientPoints, splitGranted, WalletInArrears, walletSummary } from '@/lib/points-wallet'
import { alertRollbackFailed } from '@/lib/bookings/rollback-alert'
import { sendEmail } from '@/lib/email'
import { attachVoucher, claimVoucher, matchingVouchers, releaseVoucher, usableVoucher, voucherFitsDate, VOUCHER_GONE_ERROR, VOUCHER_TOO_EARLY_ERROR, type Voucher } from '@/lib/vouchers'
import { renewalHolds, heldSeats } from '@/lib/fixed-classes'
import { studentsBusyAt } from '@/lib/bookings/student-clash'
import { sessionLocationLine } from '@/lib/locations'
import { lessonCalendar } from '@/lib/lesson-calendar'

export const runtime = 'nodejs'

// One continuous 60-minute private lesson = two contiguous 30-minute halves
// (09:10–09:40 + 09:40–10:10) linked by lesson_group_id, priced as two
// half-hour lessons: each half carries its own points_charged, and the whole
// hour is judged off-peak or not on the time it STARTS, so a parent reading the
// clock gets the same answer we do.
// The second half starts off-grid on purpose: it swallows the 5-minute turnover,
// so the coach's next grid slot is 70 minutes later — a single 10-minute break.
// Halves may be taught by different coaches (relay) when no one covers the hour.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/
const HOUR_MINUTES = LESSON_MINUTES * 2
const toMin = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
const toT = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')

type Iv = { s: number; e: number }

// location: only the coaches' zones at that pool count (lib/locations.ts);
// null = every pool open to families. A hidden pool's blocks never count, for
// options, booking or rescheduling alike (familyZones, found 2026-10-15, F168).
async function loadDay(svc: any, date: string, courseTypeId: string, parentId: string, location: string | null = null) {
  const [{ data: coaches }, { data: sessions }, pools] = await Promise.all([
    svc.from('coaches').select('id, first_name, last_name').eq('is_active', true),
    svc.from('class_sessions')
      .select('id, coach_id, start_time, end_time, course_type_id, enrolled_count, max_students, status')
      .eq('session_date', date).in('status', ['open', 'full']),
    familyPools(svc, parentId),
  ])
  const ids = (coaches || []).map((c: any) => c.id)
  const blocks = await getCoachBlocks(svc, ids, date)
  // Other families' renewal holds (lib/fixed-classes). Only a make-up can
  // reach that far ahead, but it must not land in someone's held slot.
  const holds = await renewalHolds(svc, date, date, parentId)
  const zones = new Map<string, any>()
  await Promise.all(ids.map(async (id: string) => { zones.set(id, familyZones(await getEffectiveZones(svc, id, date, location), pools)) }))
  // A session holding a live 1-on-2 invitation is taken, though nobody is
  // enrolled in it yet (lib/bookings/invite-holds.ts, found 2026-10-07).
  const held = await sessionsHeldByInvites(svc, (sessions || []).filter((s: any) => (s.enrolled_count || 0) <= 0).map((s: any) => s.id))
  const busy = new Map<string, Iv[]>()
  for (const s of sessions || []) {
    if ((s.enrolled_count || 0) <= 0 && !held.has(s.id)) continue
    const st = toMin(s.start_time)
    const en = s.end_time ? toMin(s.end_time) : st + LESSON_MINUTES
    if (!busy.has(s.coach_id)) busy.set(s.coach_id, [])
    busy.get(s.coach_id)!.push({ s: st, e: en })
  }
  return { coaches: coaches || [], sessions: sessions || [], blocks, zones, busy, held, holds, date, courseTypeId }
}

function coachFree(day: any, coachId: string, startMin: number, endMin: number) {
  const eff = day.zones.get(coachId)
  if (!eff) return false
  if (!eff.legacy) {
    const inZone = eff.rows.some((z: any) => z.zone_type === 'private' && toMin(z.start_time) <= startMin && endMin <= toMin(z.end_time))
    if (!inZone) return false
  }
  if (isBlocked(day.blocks, coachId, toT(startMin), toT(endMin))) return false
  if (heldSeats(day.holds, coachId, day.date, startMin, endMin, day.courseTypeId) > 0) return false
  return !(day.busy.get(coachId) || []).some((iv: Iv) => startMin < iv.e && endMin > iv.s)
}

/** The hour starts on one of this coach's lesson starts (lib/slots). A legacy
 *  coach has no zones to count from: that weekday's times. */
function startsOf(day: any, coachId: string): number[] {
  const eff = day.zones.get(coachId)
  if (!eff) return []
  return eff.legacy ? daySlots(new Date(day.date + 'T12:00:00Z').getUTCDay()).map(s => toMin(s.start)) : eff.rows.filter((z: any) => z.zone_type === 'private').flatMap((z: any) => zoneStarts(z, HOUR_MINUTES))
}

export async function POST(req: NextRequest) {
  const auth = await requireParent()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { parent, svc } = auth

  const body = await req.json().catch(() => null)
  if (!body?.action) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const { action, student_id, student2_id, partner, session_date, lesson_group_id } = body
  if (!student_id || !session_date || !DATE_RE.test(session_date))
    return NextResponse.json({ error: 'Missing or invalid fields' }, { status: 400 })

  // Whitelist, not pass-through: only these two shapes may be booked as an hour.
  const courseSlug = body.course_slug === '1on2' ? '1on2' : '1on1'
  const { data: ct } = await svc.from('course_types')
    .select('id, name, slug, duration_minutes, max_students').eq('slug', courseSlug).single()
  if (!ct) return NextResponse.json({ error: 'Course type missing' }, { status: 500 })

  const { data: student } = await svc.from('students')
    .select('id, parent_id, full_name, current_level, is_active').eq('id', student_id).single()
  if (!student || student.parent_id !== parent.id)
    return NextResponse.json({ error: 'Student not found' }, { status: 403 })
  // A deactivated swimmer cannot be booked (found 2026-10-15).
  if (student.is_active === false)
    return NextResponse.json({ error: SWIMMER_INACTIVE_ERROR }, { status: 403 })
  if (student.current_level == null)
    return NextResponse.json({ error: 'This student must complete a Swim Assessment before booking lessons.' }, { status: 403 })

  // A 1-on-2 always books BOTH seats at once - it never joins a stranger's
  // half-full session - so the second swimmer is required, not optional.
  let student2: any = null
  if (ct.slug === '1on2' && (student2_id || (action === 'book' && !partner))) {
    // Only a fresh booking must name the second swimmer. `options` and
    // `reschedule` act on a lesson that already exists, so its roster is read
    // back from lesson_group_id instead - requiring it here returned 400 and
    // left the reschedule picker with no slots at all.
    if (!student2_id)
      return NextResponse.json({ error: 'A 1-on-2 lesson needs a second swimmer.' }, { status: 400 })
    if (student2_id === student_id)
      return NextResponse.json({ error: 'Please pick two different swimmers.' }, { status: 400 })
    const { data: s2 } = await svc.from('students')
      .select('id, parent_id, full_name, current_level, is_active').eq('id', student2_id).single()
    if (!s2 || s2.parent_id !== parent.id)
      return NextResponse.json({ error: 'Second student not found' }, { status: 403 })
    if (s2.is_active === false)
      return NextResponse.json({ error: SWIMMER_INACTIVE_ERROR }, { status: 403 })
    if (s2.current_level == null)
      return NextResponse.json({ error: 'The second student must complete a Swim Assessment before booking lessons.' }, { status: 403 })
    student2 = s2
  }
  // Cross-account: the second seat belongs to another family. Their child is
  // validated here but NOT charged - credits are taken when they accept.
  let partnerStudent: any = null
  const isPartnerBooking = ct.slug === '1on2' && !!partner && !student2
  if (isPartnerBooking) {
    const { data: ps } = await svc.from('students')
      .select('id, parent_id, full_name, current_level, is_active').eq('id', partner.student_id).single()
    // The other family's deactivated child reads as not found (found 2026-10-15).
    if (!ps || ps.parent_id !== partner.parent_id || ps.is_active === false)
      return NextResponse.json({ error: 'Partner student not found' }, { status: 400 })
    if (ps.current_level == null)
      return NextResponse.json({ error: 'The partner student must complete a Swim Assessment before booking lessons.' }, { status: 400 })
    // Only between linked families (found 2026-10-03).
    const pid = await activePartnershipId(svc, parent.id, partner.parent_id)
    if (!pid) return NextResponse.json({ error: 'Partnership not found' }, { status: 403 })
    partner.partnership_id = pid
    if (await openInvitesAtLimit(svc, parent.id))
      return NextResponse.json({ error: OPEN_INVITES_ERROR }, { status: 429 })
    partnerStudent = ps
  }
  const students: any[] = student2 ? [student, student2] : [student]
  const seats = students.length + (isPartnerBooking ? 1 : 0)

  const today = getTodayLA()
  const nowMin = getNowMinutesLA()
  if (session_date < today) return NextResponse.json({ error: 'That date has passed.' }, { status: 400 })
  // A make-up hour, paid with a voucher: it may be booked up to the voucher's
  // date. Anything else booked here is a single lesson (and so is the date a
  // reschedule moves one to), inside the 14-day window.
  // Only a booking (or the list of times for one) uses a voucher. A
  // reschedule naming one used to skip the 14-day limit and move an ordinary
  // hour as far out as the voucher's expiry, the voucher never claimed
  // (found 2026-10-03).
  if (action === 'reschedule' && body.voucher_id)
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  let hourVoucher: Voucher | null = typeof body.voucher_id === 'string' && body.voucher_id
    ? await usableVoucher(svc, body.voucher_id, parent.id, today) : null
  if (typeof body.voucher_id === 'string' && body.voucher_id && !hourVoucher)
    return NextResponse.json({ error: VOUCHER_GONE_ERROR }, { status: 400 })
  if (hourVoucher) {
    const want = new Set(students.map((x: any) => x.id))
    const has = new Set([hourVoucher.student_id, hourVoucher.student2_id].filter(Boolean) as string[])
    if (isPartnerBooking || hourVoucher.course_slug !== ct.slug || hourVoucher.minutes !== 60
        || want.size !== has.size || [...want].some(id => !has.has(id)))
      return NextResponse.json({ error: 'This make-up voucher is for a different lesson.' }, { status: 400 })
    if (session_date > hourVoucher.expires_on)
      return NextResponse.json({ error: 'That date is after this make-up voucher expires.' }, { status: 400 })
    if (hourVoucher.usable_from && session_date < hourVoucher.usable_from)
      return NextResponse.json({ error: VOUCHER_TOO_EARLY_ERROR }, { status: 400 })
  } else if (session_date > singleMaxDate(today)) {
    return NextResponse.json({ error: SINGLE_TOO_FAR_ERROR }, { status: 400 })
  }
  // An ordinary hour booking takes a matching voucher by itself (owner,
  // 2026-10-02), unless the family chose to pay with points. Not for a
  // reschedule (it moves a lesson already paid for) or a cross-account 1-on-2.
  if (!hourVoucher && body.action === 'book' && body.use_vouchers === true && !isPartnerBooking && !lesson_group_id) {
    const mine = await matchingVouchers(svc, parent.id, { slug: ct.slug, minutes: 60, studentIds: students.map((x: any) => x.id) }, today)
    hourVoucher = mine.find(v => voucherFitsDate(v, session_date)) ?? null
  }

  // The booking page sends the pool the family is booking at with `options`,
  // so the hour list only offers that pool's times. Booking and rescheduling
  // still check the zone as before; the database stores which pool it is.
  const location = action === 'options' && typeof body.location === 'string' && body.location
    ? locationParam(body.location, activeLocations(await familyPools(svc, parent.id))) : null
  const day = await loadDay(svc, session_date, ct.id, parent.id, location)
  const nameOf = (id: string) => { const c = day.coaches.find((x: any) => x.id === id); return c ? c.first_name : '' }

  // Rescheduling: the lesson's OWN two sessions must not count as conflicts —
  // not against the student (they ARE the student's lesson) and not against the
  // coach, or every candidate near the current time is reported as taken.
  const excludeSessIds = new Set<string>()
  const groupStudentIds = new Set<string>()
  let currentDate: string | null = null
  let currentStart: string | null = null
  if (lesson_group_id) {
    const { data: grp } = await svc.from('bookings')
      .select('class_session_id, parent_id, student_id').eq('lesson_group_id', lesson_group_id).neq('status', 'cancelled')
    const rows = grp || []
    if (rows.length === 0 || rows.some((r: any) => r.parent_id !== parent.id))
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 })
    for (const r of rows) if (r.class_session_id) excludeSessIds.add(r.class_session_id)
    // Rescheduling moves an EXISTING lesson, so who is in it comes from the
    // group itself - the caller need not resend student2_id, and a 1-on-2's
    // second swimmer is conflict-checked either way.
    for (const r of rows) if (r.student_id) groupStudentIds.add(r.student_id)
    // The picker must be able to SAY which slot is the lesson's present time —
    // it stays selectable (moving coach but not time is legitimate) but should
    // not look like a fresh opening.
    const { data: curRows } = await svc.from('class_sessions')
      .select('session_date, start_time').in('id', Array.from(excludeSessIds))
    const first = (curRows || []).sort((a: any, b: any) => String(a.start_time).localeCompare(String(b.start_time)))[0]
    if (first) { currentDate = first.session_date; currentStart = String(first.start_time).slice(0, 5) }
    const nb = new Map<string, Iv[]>()
    for (const sx of day.sessions) {
      if (excludeSessIds.has(sx.id) || ((sx.enrolled_count || 0) <= 0 && !day.held.has(sx.id))) continue
      const st = toMin(sx.start_time)
      const en = sx.end_time ? toMin(sx.end_time) : st + LESSON_MINUTES
      if (!nb.has(sx.coach_id)) nb.set(sx.coach_id, [])
      nb.get(sx.coach_id)!.push({ s: st, e: en })
    }
    day.busy = nb
  }

  const { data: myBookings } = await svc.from('bookings')
    .select('class_session_id, status')
    .in('student_id', Array.from(new Set([...students.map((x: any) => x.id), ...groupStudentIds])))
    .not('status', 'in', '("cancelled","pending_partner")')
  const mySessIds = new Set((myBookings || []).map((b: any) => b.class_session_id))
  const mine: Iv[] = day.sessions.filter((s: any) => mySessIds.has(s.id) && !excludeSessIds.has(s.id)).map((s: any) => {
    const st = toMin(s.start_time)
    return { s: st, e: s.end_time ? toMin(s.end_time) : st + LESSON_MINUTES }
  })
  const studentBusy = (a: number, b: number) => mine.some(iv => a < iv.e && b > iv.s)

  if (action === 'options') {
    const startsBy = new Map<string, Set<number>>(day.coaches.map((c: any) => [c.id, new Set(startsOf(day, c.id))]))
    const starts = [...new Set([...startsBy.values()].flatMap(x => [...x]))].sort((a, b) => a - b)
    const out: any[] = []
    for (const s1 of starts) {
      const start = toT(s1)
      const mid = s1 + LESSON_MINUTES
      const e2 = s1 + HOUR_MINUTES
      if (minutesUntil(session_date, start, today, nowMin) < LEAD_TIME_MINUTES) continue
      if (studentBusy(s1, e2)) continue
      // Relay removed 2026-07-29 (owner decision): a 60-minute lesson is taught by
      // ONE coach from start to finish. An hour nobody can cover alone is simply
      // not offered — we no longer stitch two coaches together to fill it.
      const both = day.coaches
        .filter((c: any) => startsBy.get(c.id)!.has(s1) && coachFree(day, c.id, s1, mid) && coachFree(day, c.id, mid, e2))
        .map((c: any) => c.id)
      if (both.length === 0) continue
      const combos = both.map((id: string) => ({ coach1_id: id, coach2_id: id, relay: false }))
      out.push({
        start_time: start, mid_time: toT(mid), end_time: toT(e2),
        label: `${formatTime12h(start)} – ${formatTime12h(toT(e2))}`,
        is_current: session_date === currentDate && start === currentStart,
        options: combos.map((c: any) => ({ ...c, coach1_name: nameOf(c.coach1_id), coach2_name: nameOf(c.coach2_id) })),
      })
    }
    // The price of an hour depends on WHICH hour, so each slot carries its own
    // figure rather than one headline number the parent then finds is wrong.
    const wallet = await walletSummary(svc, parent.id)
    const seatsToPay = isPartnerBooking ? 1 : Math.max(1, students.length)
    for (const slot of out) {
      const pr = priceLesson({
        courseSlug: ct.slug, minutes: HOUR_MINUTES,
        sessionDate: session_date, startTime: slot.start_time, seats: seatsToPay,
      })
      slot.points = pr.charged
      slot.off_peak = pr.offPeak
    }
    const { data: rosterRows } = groupStudentIds.size
      ? await svc.from('students').select('id, full_name').in('id', Array.from(groupStudentIds))
      : { data: [] as any[] }
    return NextResponse.json({
      slots: out,
      balance: wallet.balance,
      seats_paid: seatsToPay,
      roster: (rosterRows || []).map((x: any) => ({ id: x.id, full_name: x.full_name })),
    })
  }

  if (action === 'book') {
    const { start_time, coach1_id, coach2_id } = body
    if (!start_time || !TIME_RE.test(start_time) || !coach1_id || !coach2_id)
      return NextResponse.json({ error: 'Missing or invalid fields' }, { status: 400 })
    if (coach1_id !== coach2_id)
      return NextResponse.json({ error: 'A 60-minute lesson must be taught by a single coach.' }, { status: 400 })
    const s1 = toMin(start_time)
    const mid = s1 + LESSON_MINUTES
    const e2 = s1 + HOUR_MINUTES
    if (minutesUntil(session_date, start_time, today, nowMin) < LEAD_TIME_MINUTES)
      return NextResponse.json({ error: 'Bookings must be made at least 30 minutes before the lesson starts.' }, { status: 400 })
    if (studentBusy(s1, e2))
      return NextResponse.json({ error: 'This swimmer already has a lesson during that hour.' }, { status: 409 })
    // The invited child's own lessons (found 2026-10-07). Nothing checked them,
    // so an invitation could be sent for an hour that child already had a
    // lesson in; accepting it then failed (or double-booked the child).
    if (isPartnerBooking) {
      const clash = await studentsBusyAt(svc, [partnerStudent.id], session_date, [{ s: s1, e: e2 }])
      if (clash.length > 0)
        return NextResponse.json({ error: `The other family's swimmer (${partnerStudent.full_name}) already has a lesson at that time. Please pick another time.` }, { status: 409 })
    }
    if (!coachFree(day, coach1_id, s1, mid))
      return NextResponse.json({ error: 'The first half is no longer available. Please pick another time.' }, { status: 409 })
    if (!coachFree(day, coach2_id, mid, e2))
      return NextResponse.json({ error: 'The second half is no longer available. Please pick another time.' }, { status: 409 })
    if (!startsOf(day, coach1_id).includes(s1))
      return NextResponse.json({ error: GRID_ERROR }, { status: 400 })

    // The price. Worked out here, from the hour's start time, and never sent by
    // the client. A cross-account 1-on-2 charges nobody yet -- each family pays
    // for its own seat when the second one accepts.
    const seatsToPay = isPartnerBooking ? 1 : students.length
    let price
    if (hourVoucher) {
      // Nothing is charged; the voucher is the payment. Taken here, before
      // any row exists, and given back by rollback() below.
      price = { charged: 0, perHalfHour: 0 } as any
      // No charge means applyPoints -- the only arrears check on this route --
      // never runs. A wallet in arrears books nothing, a make-up included
      // (owner, 2026-10-08, option A; found 2026-10-08: the voucher path
      // skipped it). Asked before the voucher is taken, so nothing to undo.
      const wallet = await walletSummary(svc, parent.id)
      if (wallet.arrears > 0)
        return NextResponse.json({ error: 'WALLET_IN_ARREARS', owed: wallet.arrears }, { status: 402 })
      if (!(await claimVoucher(svc, hourVoucher.id, parent.id, today)))
        return NextResponse.json({ error: VOUCHER_GONE_ERROR }, { status: 409 })
    } else try {
      price = priceLesson({
        courseSlug: ct.slug, minutes: HOUR_MINUTES,
        sessionDate: session_date, startTime: start_time, seats: seatsToPay,
      })
    } catch {
      return NextResponse.json({ error: 'This lesson cannot be paid for with points.' }, { status: 400 })
    }

    const groupId = randomUUID()
    const partnerExpiry = isPartnerBooking ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null
    const halves = [
      { coach_id: coach1_id, start: toT(s1), end: toT(mid) },
      { coach_id: coach2_id, start: toT(mid), end: toT(e2) },
    ]
    const createdBookings: string[] = []
    const createdSessions: string[] = []
    let pointsTaken = 0
    let grantedTaken = 0
    let grantedExpires: string | null = null
    // Each half-hour row's share of the granted points, handed out in the
    // order the rows are written below.
    let rowGranted: number[] = []
    async function rollback(why: string) {
      if (pointsTaken > 0) {
        await applyPoints(svc, {
          parentId: parent.id, reason: 'booking_failed', points: pointsTaken,
          grantedPart: grantedTaken, grantedExpiresAt: grantedExpires,
          actor: 'system', note: why,
        }).catch(e => alertRollbackFailed(svc, { parentId: parent.id, points: pointsTaken, granted: grantedTaken, why, where: 'online 60-minute lesson booking', error: e }))
        pointsTaken = 0
      }
      if (createdBookings.length > 0) await svc.from('bookings').delete().in('id', createdBookings)
      // Only a session still empty: one another family booked into in the
      // meantime stays (F81; the foreign key would refuse anyway). Best
      // effort -- a failure here is logged and never replaces the real answer.
      await dropEmptySessions(svc, createdSessions, 'hour booking rollback')
      if (hourVoucher) await releaseVoucher(svc, hourVoucher.id)
    }

    // Take the points BEFORE a single row exists, so a family who cannot pay is
    // turned away with nothing to undo. applyPoints is the only arbiter of the
    // balance -- it writes under a guard naming the balance it read, so two
    // concurrent hour bookings cannot both spend the same points.
    if (!isPartnerBooking && !hourVoucher) {
      try {
        const paid = await applyPoints(svc, {
          parentId: parent.id, reason: 'booking', points: -price.charged,
          pricing: { ...price, kind: 'single', date: session_date, startTime: start_time, students: students.map((s: any) => s.id) },
          actor: 'parent',
        })
        pointsTaken = price.charged
        grantedTaken = paid.grantedTaken
        grantedExpires = paid.grantedExpiresAt
        rowGranted = splitGranted(paid.grantedTaken, Array(halves.length * students.length).fill(price.perHalfHour))
      } catch (e: any) {
        if (e instanceof WalletInArrears)
          return NextResponse.json({ error: 'WALLET_IN_ARREARS', owed: e.owed }, { status: 402 })
        if (e instanceof InsufficientPoints)
          return NextResponse.json({ error: 'NOT_ENOUGH_POINTS', needed: e.needed, available: e.available }, { status: 400 })
        console.error('points charge failed:', e)
        return NextResponse.json({ error: 'Could not take the points for this booking. Please try again.' }, { status: 500 })
      }
    }

    // The first half's session: where the hour is, for the emails below.
    let firstSessId: string | null = null
    for (const h of halves) {
      const { data: existing } = await svc.from('class_sessions')
        .select('id, enrolled_count, max_students')
        .eq('coach_id', h.coach_id).eq('session_date', session_date).eq('start_time', h.start)
        .eq('course_type_id', ct.id).in('status', ['open', 'full']).maybeSingle()
      let sessId: string
      if (existing && existing.enrolled_count + seats <= existing.max_students) {
        sessId = existing.id
      } else if (existing) {
        await rollback('the time filled up')
        return NextResponse.json({ error: 'That time just filled up. Please pick another.' }, { status: 409 })
      } else {
        const { data: created, error: sErr } = await svc.from('class_sessions')
          .insert({ course_type_id: ct.id, coach_id: h.coach_id, session_date, start_time: h.start, end_time: h.end, max_students: ct.max_students, enrolled_count: 0, status: 'open' })
          .select('id').single()
        if (sErr || !created) { await rollback('the time slot could not be created'); return NextResponse.json({ error: sErr?.message?.includes('coach_timeslot_conflict') ? 'The coach already has another class at this time.' : 'Could not create the time slot.' }, { status: 409 }) }
        sessId = created.id
        createdSessions.push(created.id)
      }
      if (!firstSessId) firstSessId = sessId
      // Cross-account: this half gets TWO pending rows (ours + theirs), linked to
      // each other, unpaid. Nobody is charged until the partner accepts, and the
      // whole group of four lives or dies together on lesson_group_id.
      if (isPartnerBooking) {
        const { data: mine, error: mErr } = await svc.from('bookings').insert({
          class_session_id: sessId, parent_id: parent.id, student_id: student.id,
          lesson_credit_id: null, status: 'pending_partner', pending_action: null,
          pending_expires_at: partnerExpiry, lesson_group_id: groupId,
        }).select('id').single()
        if (mErr || !mine) { await rollback('the booking could not be written'); return NextResponse.json({ error: 'Could not complete the booking.' }, { status: 409 }) }
        createdBookings.push(mine.id)

        const { data: guest, error: gErr } = await svc.from('bookings').insert({
          class_session_id: sessId, parent_id: partner.parent_id, student_id: partnerStudent.id,
          lesson_credit_id: null, status: 'pending_partner', pending_action: 'confirm',
          pending_expires_at: partnerExpiry, partner_parent_id: parent.id,
          partner_booking_id: mine.id, partnership_id: partner.partnership_id || null,
          is_guest: true, lesson_group_id: groupId,
        }).select('id').single()
        if (gErr || !guest) { await rollback('the partner invitation could not be written'); return NextResponse.json({ error: 'Could not create partner invitation. Please try again.' }, { status: 409 }) }
        createdBookings.push(guest.id)

        await svc.from('bookings').update({ partner_booking_id: guest.id }).eq('id', mine.id)
        continue
      }

      for (const st of students) {
        // Each half-hour row carries its own half of the price, so cancelling
        // adds back up exactly and a half taught is a half counted.
        const g = rowGranted.shift() ?? 0
        const { data: bk, error: bErr } = await svc.from('bookings')
          .insert({ class_session_id: sessId, parent_id: parent.id, student_id: st.id,
                    lesson_credit_id: null, token_package_id: null,
                    points_charged: price.perHalfHour, status: 'confirmed', lesson_group_id: groupId,
                    points_granted: g, points_granted_expires_at: g > 0 ? grantedExpires : null,
                    voucher_id: hourVoucher?.id ?? null })
          .select('id').single()
        if (bErr || !bk) {
          await rollback(isSessionFull(bErr) ? 'the time filled up' : 'a booking row could not be written')
          // The database's last-seat guard (F81): someone took it first.
          if (isSessionFull(bErr)) return NextResponse.json(sessionFullBody(), { status: 409 })
          const m = bErr?.message || ''
          const msg = m.includes('STUDENT_DOUBLE_BOOKED')
            ? `${st.full_name} already has a lesson at this time.`
            : m.includes('coach_timeslot_conflict')
            ? 'The coach already has another class at this time.'
            : 'Could not complete the booking.'
          return NextResponse.json({ error: msg }, { status: 409 })
        }
        createdBookings.push(bk.id)
      }
    }
    if (hourVoucher && createdBookings[0]) await attachVoucher(svc, hourVoucher.id, createdBookings[0])

    // Partner mode: invite the other family instead of confirming anything.
    if (isPartnerBooking) try {
      const [{ data: me }, { data: pp }] = await Promise.all([
        svc.from('parents').select('first_name, last_name').eq('id', parent.id).single(),
        svc.from('parents').select('first_name, email').eq('id', partner.parent_id).single(),
      ])
      if (pp?.email) {
        await sendEmail({
          type: 'partner_booking_invite', to: pp.email, parentName: pp.first_name,
          studentName: partnerStudent.full_name,
          inviterName: ((me?.first_name || '') + ' ' + (me?.last_name || '')).trim(),
          courseName: `${ct.name} (60 min)`, coachName: nameOf(coach1_id),
          date: session_date, time: `${formatTime12h(toT(s1))} - ${formatTime12h(toT(e2))}`,
          location: await sessionLocationLine(svc, firstSessId),
        })
      }
    } catch {}

    // Nothing is confirmed yet in partner mode, so the confirmation email would
    // be a lie. The invitation email is sent above.
    if (!isPartnerBooking) try {
      const { data: p } = await svc.from('parents').select('first_name, email').eq('id', parent.id).single()
      if (p?.email) {
        const who = coach1_id === coach2_id ? nameOf(coach1_id) : `${nameOf(coach1_id)} → ${nameOf(coach2_id)}`
        await sendEmail({
          type: 'booking_confirmed', to: p.email, parentName: p.first_name,
          studentName: students.map((x: any) => x.full_name).join(' & '), courseName: `${ct.name} (60 min)`, coachName: who,
          date: session_date, time: `${formatTime12h(toT(s1))} – ${formatTime12h(toT(e2))}`,
          location: await sessionLocationLine(svc, firstSessId),
          calendar: await lessonCalendar(svc, parent.id, createdBookings),
        })
      }
    } catch {}

    return NextResponse.json({ ok: true, pending_partner: isPartnerBooking, lesson_group_id: groupId, booking_ids: createdBookings, start_time: toT(s1), end_time: toT(e2), relay: coach1_id !== coach2_id })
  }

  if (action === 'reschedule') {
    const { start_time, coach1_id, coach2_id } = body
    if (!lesson_group_id || !start_time || !TIME_RE.test(start_time) || !coach1_id || !coach2_id)
      return NextResponse.json({ error: 'Missing or invalid fields' }, { status: 400 })
    if (coach1_id !== coach2_id)
      return NextResponse.json({ error: 'A 60-minute lesson must be taught by a single coach.' }, { status: 400 })
    const s1 = toMin(start_time)
    const mid = s1 + LESSON_MINUTES
    const e2 = s1 + HOUR_MINUTES
    if (minutesUntil(session_date, start_time, today, nowMin) < LEAD_TIME_MINUTES)
      return NextResponse.json({ error: 'Bookings must be made at least 30 minutes before the lesson starts.' }, { status: 400 })

    const { data: grp } = await svc.from('bookings')
      .select('id, fixed_class_id, voucher_id').eq('lesson_group_id', lesson_group_id).neq('status', 'cancelled')
    if ((grp || []).length < 2)
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 })
    if ((grp || []).some((g: any) => g.fixed_class_id || g.voucher_id))
      return NextResponse.json({ error: FIXED_NO_RESCHEDULE_ERROR }, { status: 400 })

    const { data: curSess } = await svc.from('class_sessions')
      // coach_id and end_time come along so a half-done move can be undone.
      .select('id, session_date, start_time, end_time, coach_id, course_type_id, max_students').in('id', Array.from(excludeSessIds))
    const ordered = (curSess || []).sort((a: any, b: any) => String(a.start_time).localeCompare(String(b.start_time)))
    if (ordered.length < 2)
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 })
    if (isWithin24Hours(ordered[0].session_date, String(ordered[0].start_time).slice(0, 5)))
      return NextResponse.json({ error: 'Lessons cannot be rescheduled within 24 hours of the start time.' }, { status: 400 })

    // Other lessons' rows on these sessions (found 2026-10-05). Booking an hour
    // reuses any open session at that coach and time with room -- including
    // one left empty when another family cancelled -- and the move below
    // carries every row on the session with it. A fixed-class leave moved that
    // way changed the family's term "last lesson" and their voucher's "from
    // lesson on" date to the day THIS lesson went to. Such rows are put back
    // at the old time (after the move) on a session of their own. A row that
    // is not cancelled would be a second family holding a seat in this
    // lesson, which a move must not take anywhere -- that one goes to a person.
    const { data: onHalves } = await svc.from('bookings')
      .select('id, class_session_id, status, lesson_group_id')
      .in('class_session_id', ordered.map((o: any) => o.id))
    const foreign = (onHalves || []).filter((b: any) => b.lesson_group_id !== lesson_group_id)
    if (foreign.some((b: any) => b.status !== 'cancelled'))
      return NextResponse.json({ error: 'This lesson cannot be moved online. Please contact us.' }, { status: 409 })

    if (studentBusy(s1, e2))
      return NextResponse.json({ error: 'This swimmer already has a lesson during that hour.' }, { status: 409 })
    if (!coachFree(day, coach1_id, s1, mid))
      return NextResponse.json({ error: 'The first half is no longer available. Please pick another time.' }, { status: 409 })
    if (!coachFree(day, coach2_id, mid, e2))
      return NextResponse.json({ error: 'The second half is no longer available. Please pick another time.' }, { status: 409 })
    if (!startsOf(day, coach1_id).includes(s1))
      return NextResponse.json({ error: GRID_ERROR }, { status: 400 })

    // Move in place: the bookings keep their ids, their points and their group
    // link. A reschedule is the same lesson at a new time, so it is not
    // re-priced -- otherwise a parent could book a peak hour and shift it
    // off-peak for the discount.
    const halves = [
      { id: ordered[0].id, coach_id: coach1_id, start: toT(s1), end: toT(mid) },
      { id: ordered[1].id, coach_id: coach2_id, start: toT(mid), end: toT(e2) },
    ]
    // Two updates, and the second can still lose a race the checks above just
    // won. Remember where each half was so a failure halfway can put the moved
    // one back: an hour split across two times is the one outcome the spec
    // forbids, and it is worse than a reschedule that simply did not happen.
    const before = new Map(
      (curSess || []).map((c: any) => [c.id, { session_date: c.session_date, start_time: c.start_time, end_time: c.end_time, coach_id: c.coach_id }]),
    )
    const moved: string[] = []
    for (const h of halves) {
      const { error: uErr } = await svc.from('class_sessions')
        .update({ coach_id: h.coach_id, session_date, start_time: h.start, end_time: h.end })
        .eq('id', h.id)
      if (uErr) {
        for (const id of moved) {
          const was = before.get(id)
          if (!was) continue
          const { error: backErr } = await svc.from('class_sessions').update(was).eq('id', id)
          if (backErr) {
            console.error(
              `\u26a0\ufe0f hour reschedule: half ${id} moved but could not be put back after the other half failed. ` +
              `That lesson is now split across two times \u2014 fix by hand:`, backErr.message)
          }
        }
        return NextResponse.json({ error: uErr.message?.includes('coach_timeslot_conflict') ? 'The coach already has another class at this time.' : 'Could not move the lesson.' }, { status: 409 })
      }
      moved.push(h.id)
    }

    // The bookings kept their ids, so they kept reminder_sent_at too: a family
    // that moved the hour after the day-before SMS had gone out never got one
    // for the new time (found 2026-10-07). Clear it on this lesson's rows; the
    // cron judges the new time by its usual window.
    {
      const { error: remErr } = await svc.from('bookings')
        .update({ reminder_sent_at: null })
        .eq('lesson_group_id', lesson_group_id).neq('status', 'cancelled')
      if (remErr) console.error('hour reschedule: could not clear reminder_sent_at:', remErr.message)
      // And the reminder email's stamp (docs/migration-reminder-email.sql; an
      // error before that migration only means there is no stamp to clear).
      await svc.from('bookings').update({ reminder_email_sent_at: null })
        .eq('lesson_group_id', lesson_group_id).neq('status', 'cancelled')
    }

    // The other lessons' cancelled rows go back to where they were: a fresh
    // session at the old coach, date and time (empty, as the one they were on
    // was), so every date read through them -- termLastDates, the voucher's
    // source lesson -- is the date they were actually for. The lesson itself
    // has already moved; a failure here is logged, not undone.
    const shape = new Map((curSess || []).map((c: any) => [c.id, c]))
    for (const sid of [...new Set(foreign.map((b: any) => b.class_session_id as string))]) {
      const was: any = shape.get(sid)
      if (!was) continue
      const rowIds = foreign.filter((b: any) => b.class_session_id === sid).map((b: any) => b.id)
      const { data: home, error: hErr } = await svc.from('class_sessions')
        .insert({ course_type_id: was.course_type_id, coach_id: was.coach_id, session_date: was.session_date,
                  start_time: was.start_time, end_time: was.end_time, max_students: was.max_students,
                  enrolled_count: 0, status: 'open' })
        .select('id').single()
      if (hErr || !home) {
        console.error(`\u26a0\ufe0f hour reschedule: cancelled rows ${rowIds.join(', ')} moved with session ${sid} to ${session_date}; ` +
          `their old session could not be recreated -- fix by hand:`, hErr?.message)
        continue
      }
      const { error: rErr } = await svc.from('bookings').update({ class_session_id: home.id })
        .in('id', rowIds).eq('status', 'cancelled')
      if (rErr) {
        console.error(`\u26a0\ufe0f hour reschedule: cancelled rows ${rowIds.join(', ')} moved with session ${sid} to ${session_date}; ` +
          `they could not be put back on ${home.id} -- fix by hand:`, rErr.message)
        await svc.from('class_sessions').delete().eq('id', home.id)
      }
    }

    // Name everyone actually in the lesson, read back from the group rather
    // than from the request body.
    const { data: grpStudents } = await svc.from('students')
      .select('full_name').in('id', Array.from(groupStudentIds))
    const rescheduledNames = (grpStudents || []).map((x: any) => x.full_name).join(' & ') || student.full_name

    try {
      const { data: p } = await svc.from('parents').select('first_name, email').eq('id', parent.id).single()
      if (p?.email) {
        const who = coach1_id === coach2_id ? nameOf(coach1_id) : `${nameOf(coach1_id)} → ${nameOf(coach2_id)}`
        await sendEmail({
          type: 'booking_rescheduled', to: p.email, parentName: p.first_name,
          studentName: rescheduledNames, courseName: `${ct.name} (60 min)`, coachName: who,
          date: session_date, time: `${formatTime12h(toT(s1))} – ${formatTime12h(toT(e2))}`,
          // Read after the move: the trigger re-places the lesson by its new coach and time.
          location: await sessionLocationLine(svc, ordered[0].id),
          // Same event as the booking's (bookings keep their ids), moved.
          calendar: await lessonCalendar(svc, parent.id,
            ((await svc.from('bookings').select('id').eq('lesson_group_id', lesson_group_id)).data || []).map((r: { id: string }) => r.id)),
        })
      }
    } catch {}

    return NextResponse.json({ ok: true, lesson_group_id, start_time: toT(s1), end_time: toT(e2), relay: coach1_id !== coach2_id })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
