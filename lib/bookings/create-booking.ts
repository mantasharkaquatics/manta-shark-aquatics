import { NextResponse } from 'next/server'
import type { requireParent } from '@/lib/api-auth'
import { getCoachBlocks, isBlocked } from '@/lib/availability'
import { getTodayLA, getNowMinutesLA, formatTime12h, minutesUntil, isGridStart, GRID_ERROR } from '@/lib/date'
import { LEAD_TIME_MINUTES, singleMaxDate, SINGLE_TOO_FAR_ERROR, FIXED_NO_RESCHEDULE_ERROR, SWIMMER_INACTIVE_ERROR } from '@/lib/booking-time'
import { priceLesson, courseOpen, COURSE_CLOSED_ERROR } from '@/lib/points'
import { applyPoints, InsufficientPoints, splitGranted, WalletInArrears } from '@/lib/points-wallet'
import { alertRollbackFailed } from '@/lib/bookings/rollback-alert'
import { refundBookingPoints } from '@/lib/bookings/refund'
import { isSessionFull, sessionFullBody, lessonLostBody } from '@/lib/bookings/session-full'
import { settleUnrestored } from '@/lib/bookings/unrestored'
import { familyZones, getEffectiveZones, legacyHoursFit, zoneTypeForSlug } from '@/lib/zones'
import { sendEmail } from '@/lib/email'
import { activePartnershipId, openInvitesAtLimit, OPEN_INVITES_ERROR } from '@/lib/partnerships'
import { sessionsHeldByInvites } from '@/lib/bookings/invite-holds'
import { renewalHoldsInWay } from '@/lib/bookings/desk-checks'
import { studentsBusyAt } from '@/lib/bookings/student-clash'
import { familyPools, sessionLocationLine } from '@/lib/locations'
import { lessonCalendar } from '@/lib/lesson-calendar'
import { bandRange } from '@/lib/zone-colors'

/* One parent booking: /api/bookings/create, and the sibling route for each of
   its two lessons. Moved out of the route (2026-10-22) so the sibling route
   calls it directly: calling the route over HTTP at NEXT_PUBLIC_APP_URL (by
   every sign the bare domain, which redirects to www and so lost the cookie) answered
   "Unauthorized" in production and booked nothing. */
export type ParentCtx = NonNullable<Awaited<ReturnType<typeof requireParent>>>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function createBooking(auth: ParentCtx, body: any): Promise<NextResponse> {
  const { parent, svc } = auth

  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const {
    course_type_id, coach_id, session_date, start_time,
    student_id, student2_id, partner,
    reschedule_booking_id, partner_reschedule,
  } = body
  // A sibling booking (/api/bookings/siblings) books two lessons through here
  // and sends their confirmations once both are in (owner, 2026-10-22).
  const quiet = body.quiet === true && !reschedule_booking_id && !partner_reschedule

  if (!course_type_id || !coach_id || !session_date || !start_time)
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  if (!partner_reschedule && !student_id)
    return NextResponse.json({ error: 'Missing student' }, { status: 400 })
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session_date) || !/^\d{2}:\d{2}$/.test(start_time))
    return NextResponse.json({ error: 'Invalid date or time format' }, { status: 400 })

  // Date & cutoff checks (LA time)
  const today = getTodayLA()
  const nowMin = getNowMinutesLA()
  if (session_date < today || minutesUntil(session_date, start_time, today, nowMin) < LEAD_TIME_MINUTES)
    return NextResponse.json({ error: 'Bookings must be made at least 30 minutes before the lesson starts. Please pick a later time.' }, { status: 400 })
  if (session_date > singleMaxDate(today))
    return NextResponse.json({ error: SINGLE_TOO_FAR_ERROR }, { status: 400 })

  // Course type & coach
  const { data: course } = await svc
    .from('course_types')
    .select('id, name, slug, duration_minutes, max_students')
    .eq('id', course_type_id).single()
  if (!course) return NextResponse.json({ error: 'Course type not found' }, { status: 400 })
  // 1-on-4 is closed to families (lib/points GROUP_CLASSES_OPEN, owner
  // 2026-12-07). A legacy coach's hours would otherwise still take one.
  if (!courseOpen(course.slug))
    return NextResponse.json({ error: COURSE_CLOSED_ERROR }, { status: 409 })
  const { data: coach } = await svc
    .from('coaches').select('id, first_name, last_name, is_active').eq('id', coach_id).single()
  if (!coach) return NextResponse.json({ error: 'Coach not found' }, { status: 400 })
  // A deactivated coach keeps his zones, so an old coach_id still passed the
  // zone check and booked a lesson nobody would teach (found 2026-10-15).
  // recurring and hour already refused one.
  if (coach.is_active === false)
    return NextResponse.json({ error: 'The coach is not available at this time. Please pick another time.' }, { status: 409 })

  const [h, m] = start_time.split(':').map(Number)
  const endTotal = h * 60 + m + course.duration_minutes
  const end_time = String(Math.floor(endTotal / 60)).padStart(2, '0') + ':' + String(endTotal % 60).padStart(2, '0')

  // Coach block check (time_off / admin_block)
  const coachBlocks = await getCoachBlocks(svc, [coach_id], session_date)
  if (isBlocked(coachBlocks, coach_id, start_time, end_time))
    return NextResponse.json({ error: 'The coach is not available at this time. Please pick another time.' }, { status: 409 })

  // Availability-zone validation (spec v1.0): zoned coaches only accept slots that
  // fit entirely inside a zone matching the course type. A legacy coach (no
  // zone rows) is held to his coach_availability hours instead -- skipping
  // the check let a brand-new coach take any time at all (found 2026-10-15).
  // Only blocks at pools open to families count (familyZones, found
  // 2026-10-15, F168): a time at a hidden pool is the desk's to book.
  const effZones = familyZones(await getEffectiveZones(svc, coach_id, session_date), await familyPools(svc, parent.id))
  let groupBand: { min: number; max: number } | null = null
  if (effZones.legacy) {
    if (!(await legacyHoursFit(svc, coach_id, session_date, h * 60 + m, endTotal)))
      return NextResponse.json({ error: 'This time is not available for this course type. Please pick another time.' }, { status: 409 })
  } else {
    // On the 35-minute grid (lib/date.ts isGridStart, found 2026-10-15): the
    // zone check below tests containment only, so 15:20 passed and blocked
    // both the 15:00 and 15:35 slots. Zoned coaches only: a legacy coach's
    // hours are offered every 35 minutes from his own start time.
    if (!isGridStart(start_time))
      return NextResponse.json({ error: GRID_ERROR }, { status: 400 })
    const zt = zoneTypeForSlug(course.slug)
    const toMinZ = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
    const slotStartMin = toMinZ(start_time)
    const slotEndMin = slotStartMin + course.duration_minutes
    const matched = effZones.rows.find(z => z.zone_type === zt && toMinZ(z.start_time) <= slotStartMin && slotEndMin <= toMinZ(z.end_time))
    if (!matched)
      return NextResponse.json({ error: 'This time is not available for this course type. Please pick another time.' }, { status: 409 })
    if (zt === 'group' && matched.group_level_min != null && matched.group_level_max != null)
      groupBand = { min: matched.group_level_min, max: matched.group_level_max }
  }

  // Coach conflict check (any course type, enrolled > 0). Interval overlap, not equality:
  // a 60-minute lesson's second half starts off-grid and would slip past a start-time test.
  // A session holding a live 1-on-2 invitation is taken too, though nobody
  // is enrolled in it yet (lib/bookings/invite-holds.ts, found 2026-10-07).
  const { data: daySessions } = await svc
    .from('class_sessions')
    .select('id, course_type_id, enrolled_count, max_students, start_time, end_time, level_min, level_max')
    .eq('coach_id', coach_id)
    .eq('session_date', session_date)
    .in('status', ['open', 'full'])
  const held = await sessionsHeldByInvites(svc, (daySessions || []).filter((c: any) => (c.enrolled_count || 0) <= 0).map((c: any) => c.id))
  const dayBusy = (daySessions || []).filter((c: any) => (c.enrolled_count || 0) > 0 || held.has(c.id))
  const toMinC = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
  const newStartMin = toMinC(start_time)
  const newEndMin = toMinC(end_time)
  const conflicts = (dayBusy || []).filter((c: any) => {
    const os = toMinC(c.start_time)
    const oe = c.end_time ? toMinC(c.end_time) : os + 30
    return newStartMin < oe && newEndMin > os
  })
  const sameCourseSession = conflicts.find((c: any) => c.course_type_id === course_type_id && toMinC(c.start_time) === newStartMin)
  if (conflicts.some((c: any) => c !== sameCourseSession))
    return NextResponse.json({ error: 'The coach already has another class at this time. Please pick another time.' }, { status: 409 })
  if (sameCourseSession && (sameCourseSession.enrolled_count >= sameCourseSession.max_students || held.has(sameCourseSession.id)))
    return NextResponse.json({ error: 'This time slot is full. Please pick another time.' }, { status: 409 })

  // Held for someone else: a fixed-class renewal or a waitlist offer
  // (lib/fixed-classes renewalHolds). The booking page already hides a held
  // time; this route did not check, so a page left open could take it.
  {
    const hits = await renewalHoldsInWay(svc, {
      coachId: coach_id, courseTypeId: course_type_id, dates: [session_date], spanStart: newStartMin, spanEnd: newEndMin,
      seatsNeeded: student2_id ? 2 : 1, defaultMax: course.max_students || 1,
      capacity: () => (sameCourseSession ? { enrolled: sameCourseSession.enrolled_count || 0, max: sameCourseSession.max_students || 1 } : null),
      exceptParentIds: [parent.id],
    })
    if (hits.size > 0) return NextResponse.json({ error: 'This time slot is full. Please pick another time.' }, { status: 409 })
  }

  // Find or create session
  let sessionId: string | null = sameCourseSession?.id || null
  let reused: any = sameCourseSession || null
  if (!sessionId) {
    const { data: openSessions } = await svc
      .from('class_sessions')
      .select('id, enrolled_count, max_students, level_min, level_max')
      .eq('coach_id', coach_id)
      .eq('session_date', session_date)
      .eq('start_time', start_time)
      .eq('course_type_id', course_type_id)
      .eq('status', 'open')
      .limit(5)
    const found = (openSessions || []).find((x: any) => !held.has(x.id))
    if (found) {
      if (found.enrolled_count >= found.max_students)
        return NextResponse.json({ error: 'This time slot is full. Please pick another time.' }, { status: 409 })
      sessionId = found.id
      reused = found
    }
  }
  // A 1-on-4 class keeps the band it opened with (found 2026-10-15, F82). When
  // the zone's band is repainted, the swimmers already in the class stay
  // (owner, 2026-10-15), and the class is joined only by a swimmer inside
  // ITS band (checked with the student below) -- the zone's band alone let an
  // L4 swimmer into a class of Level 1s. An empty class takes the zone's band.
  const classBand = reused && (reused.enrolled_count || 0) > 0 && reused.level_min != null && reused.level_max != null
    ? { min: Number(reused.level_min), max: Number(reused.level_max) } : null
  if (reused && groupBand && !classBand && (reused.enrolled_count || 0) <= 0
      && (reused.level_min !== groupBand.min || reused.level_max !== groupBand.max)) {
    const { error: bandErr } = await svc.from('class_sessions')
      .update({ level_min: groupBand.min, level_max: groupBand.max }).eq('id', reused.id).eq('enrolled_count', 0)
    if (bandErr) console.error('create: could not re-stamp the class band:', bandErr.message)
  }
  if (!sessionId) {
    const { data: created, error: sessErr } = await svc
      .from('class_sessions')
      .insert({
        course_type_id, coach_id, session_date, start_time, end_time,
        max_students: course.max_students, enrolled_count: 0, status: 'open',
        level_min: groupBand?.min ?? null, level_max: groupBand?.max ?? null,
      })
      .select('id').single()
    if (sessErr || !created)
      return NextResponse.json({ error: 'Could not create the time slot. Please try again.' }, { status: 500 })
    sessionId = created.id
  }

  // Partner-reschedule mode: only resolve the session, client then calls reschedule-partner
  if (partner_reschedule) return NextResponse.json({ session_id: sessionId })

  // Student ownership
  const { data: student } = await svc
    .from('students').select('id, full_name, parent_id, current_level, is_active').eq('id', student_id).single()
  if (!student || student.parent_id !== parent.id)
    return NextResponse.json({ error: 'Student not found' }, { status: 403 })
  if (student.is_active === false)
    return NextResponse.json({ error: SWIMMER_INACTIVE_ERROR }, { status: 403 })
  if (student.current_level == null)
    return NextResponse.json({ error: 'This student must complete a Swim Assessment before booking lessons. Please book a Swim Assessment first.' }, { status: 403 })
  if (groupBand && (student.current_level < groupBand.min || student.current_level > groupBand.max))
    return NextResponse.json({ error: `This group time is for Level ${groupBand.min}–${groupBand.max} students. ${student.full_name} is Level ${student.current_level} — please pick a group time for that level.` }, { status: 409 })
  if (classBand && (Number(student.current_level) < classBand.min || Number(student.current_level) > classBand.max))
    // Worded as the zone refusal above, so the page shows it in the family's language (lib/i18n/errors.ts).
    return NextResponse.json({ error: `This group time is for Level ${bandRange(classBand.min, classBand.max)} students (the class already running then). ${student.full_name} is Level ${student.current_level} — please pick a group time for that level.` }, { status: 409 })
  let student2: any = null
  // A second swimmer belongs only in a 1-on-2. A 1-on-1 used to take one
  // (two rows in a one-seat session, charged twice) -- found 2026-10-03.
  if (student2_id && course.slug !== '1on2')
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  if (student2_id) {
    if (student2_id === student.id)
      return NextResponse.json({ error: 'Please pick two different swimmers.' }, { status: 400 })
    const { data: s2 } = await svc
      .from('students').select('id, parent_id, current_level, full_name, is_active').eq('id', student2_id).single()
    if (!s2 || s2.parent_id !== parent.id)
      return NextResponse.json({ error: 'Second student not found' }, { status: 403 })
    if (s2.is_active === false)
      return NextResponse.json({ error: SWIMMER_INACTIVE_ERROR }, { status: 403 })
    if (s2.current_level == null)
      return NextResponse.json({ error: 'The second student must complete a Swim Assessment before booking lessons.' }, { status: 403 })
    student2 = s2
  }

  const isPartnerBooking = course.slug === '1on2' && !!partner

  // Reschedule validation (ownership + 24-hour rule, server-enforced)
  //
  // A reschedule MOVES a lesson: it carries the original charge to the new
  // time and takes no further points. That only holds while the lesson coming
  // out is the same lesson going in, and this route used to check nothing of
  // the sort -- it read one booking row and let the request describe the rest.
  //
  // A same-account 1-on-2 is two rows sharing one debit, so the per-seat figure
  // inherited from a single-seat lesson, written onto two new rows, doubled the
  // points that lesson was worth. Nobody paid for the second one; both rows
  // refund in full on cancellation, and the difference is minted. It was not
  // reachable from the booking page, which enters a reschedule already locked
  // to one swimmer, but the API took whatever it was handed and there was no
  // ceiling on how often. The old lesson is therefore now loaded in full, and
  // the checks below refuse anything that is not the same lesson moved.
  let oldBooking: any = null
  let oldLessonRows: any[] = []
  if (reschedule_booking_id) {
    const { data: ob } = await svc
      .from('bookings')
      // points_refunded comes along because the refund below subtracts it:
      // without it a lesson refunded in part would be refunded again in full.
      .select('id, parent_id, student_id, status, points_charged, points_refunded, points_granted, points_granted_expires_at, class_session_id, original_booking_id, partner_booking_id, lesson_group_id, fixed_class_id, voucher_id')
      .eq('id', reschedule_booking_id).single()
    if (!ob || ob.parent_id !== parent.id)
      return NextResponse.json({ error: 'Booking to reschedule not found' }, { status: 403 })
    if (ob.fixed_class_id || ob.voucher_id)
      return NextResponse.json({ error: FIXED_NO_RESCHEDULE_ERROR }, { status: 400 })
    if (ob.status !== 'confirmed')
      return NextResponse.json({ error: 'Only confirmed bookings can be rescheduled' }, { status: 400 })
    const { data: oldSess } = await svc
      .from('class_sessions').select('session_date, start_time, course_type_id').eq('id', ob.class_session_id).single()
    if (oldSess && minutesUntil(oldSess.session_date, oldSess.start_time, today, nowMin) < 24 * 60)
      return NextResponse.json({ error: 'Bookings within 24 hours cannot be rescheduled online. Please contact us.' }, { status: 400 })
    // Same kind of lesson. Without this, a 1-on-2 seat (40 points) could be
    // moved onto a 1-on-1 (65) and the difference never charged.
    if (oldSess && oldSess.course_type_id !== course.id)
      return NextResponse.json({ error: 'A lesson can only be moved to the same kind of lesson. Please cancel and book again instead.' }, { status: 400 })

    // Two kinds of lesson this route cannot move, because moving them means
    // touching rows it does not own or does not know about. Both have their own
    // route, and the booking page already sends them there -- but the booking
    // page is not the only way in, and a request that arrives here would move
    // one half and silently orphan the other.
    //
    // A cross-account 1-on-2 belongs to two families: the other family has to
    // agree before their child's lesson moves, which is what
    // /api/bookings/reschedule-partner and the confirmation that follows exist
    // for. A 60-minute lesson is two linked rows that /api/bookings/hour moves
    // in place, keeping their ids, their points and their link to each other.
    // Shared by link, or -- a desk-made pair may carry none -- by another
    // family's confirmed seat in the same 1-on-2 session (found 2026-10-07:
    // one family moved alone, leaving the other in a 1-on-2 by themselves).
    if (ob.partner_booking_id)
      return NextResponse.json({ error: 'This lesson is shared with another family, so it has to be moved from your dashboard — the other family confirms the new time.' }, { status: 400 })
    if (course.slug === '1on2') {
      const { data: others } = await svc.from('bookings').select('id')
        .eq('class_session_id', ob.class_session_id).neq('parent_id', parent.id).eq('status', 'confirmed').limit(1)
      // An older desk-made pair carries no link, so the dashboard's partner
      // move (which follows the link) cannot reach the other family either.
      if ((others || []).length > 0)
        return NextResponse.json({ error: 'This lesson is shared with another family. Please contact us and we will move it for both families.' }, { status: 409 })
    }
    if (ob.lesson_group_id)
      return NextResponse.json({ error: 'This is a 60-minute lesson and both halves move together. Please reschedule it from your dashboard.' }, { status: 400 })

    // Every seat of the old lesson this family paid for. A same-account 1-on-2
    // is ONE lesson spread over two rows sharing a single debit, so both move
    // or neither does. Nothing else is: two siblings in the same 1-on-4 are two
    // independent bookings that happen to share a session, and moving one must
    // not drag the other along.
    if (course.slug === '1on2' && !isPartnerBooking) {
      const { data: rows } = await svc
        .from('bookings')
        .select('id, student_id, points_charged, points_refunded, points_granted, points_granted_expires_at')
        .eq('parent_id', parent.id)
        .eq('class_session_id', ob.class_session_id)
        .eq('status', 'confirmed')
      oldLessonRows = rows || []

      // The dashboard shows a reschedule button on each row and sends only
      // that row's swimmer. Bring the other one along rather than refusing --
      // the parent asked to move the lesson, and the lesson is both seats.
      if (!student2 && oldLessonRows.length === 2) {
        const siblingId = oldLessonRows.map((r: any) => r.student_id).find((id: string) => id !== student.id)
        if (siblingId) {
          const { data: s2 } = await svc
            .from('students').select('id, parent_id, current_level, full_name').eq('id', siblingId).single()
          if (!s2 || s2.parent_id !== parent.id)
            return NextResponse.json({ error: 'This lesson cannot be moved online. Please contact us and we will move it for you.' }, { status: 409 })
          student2 = s2
        }
      }
    } else {
      oldLessonRows = [ob]
      // Two of this family's swimmers in the old lesson move together; an
      // invitation moves one, which would strand the other on the old time.
      if (isPartnerBooking) {
        const { data: own } = await svc.from('bookings').select('id')
          .eq('parent_id', parent.id).eq('class_session_id', ob.class_session_id).eq('status', 'confirmed')
        if ((own || []).length > 1)
          return NextResponse.json({ error: 'This lesson has two swimmers, so both have to move together. Please reschedule from your dashboard.' }, { status: 400 })
      }
    }
    // The lesson moves; the swimmer does not change. The page falls back to
    // the first child when the link names one it cannot find, and this route
    // never checked, so the lesson could land on another child.
    const movingKids = new Set(oldLessonRows.map((r: any) => r.student_id).filter(Boolean))
    if (!movingKids.has(student.id) || (student2 && !movingKids.has(student2.id)))
      return NextResponse.json({ error: 'This lesson cannot be moved online. Please contact us and we will move it for you.' }, { status: 409 })
    oldBooking = ob
  }

  // A 1-on-2 is two swimmers: two of yours, or yours and an invited family's.
  // One swimmer alone used to be sold one 50-point seat of a lesson that is
  // in effect private (65) -- found 2026-10-03.
  // (A move keeps what the lesson has: a 1-on-2 left with one swimmer after
  // the desk refunded the other seat still moves as one seat.)
  if (course.slug === '1on2' && !student2 && !isPartnerBooking && !oldBooking)
    return NextResponse.json({ error: 'A 1-on-2 lesson needs a second swimmer.' }, { status: 400 })
  // The second swimmer is held to the same group level band as the first.
  if (groupBand && student2 && (student2.current_level < groupBand.min || student2.current_level > groupBand.max))
    return NextResponse.json({ error: `This group time is for Level ${groupBand.min}–${groupBand.max} students. ${student2.full_name} is Level ${student2.current_level} — please pick a group time for that level.` }, { status: 409 })
  // Room for every seat this booking takes. The check above only asked
  // whether one more fitted, so two siblings could fill a 3/4 class to 5/4.
  {
    const seatsNeeded = (student2 || isPartnerBooking) ? 2 : 1
    const { data: here } = await svc.from('class_sessions').select('enrolled_count, max_students').eq('id', sessionId).single()
    if (here && (here.enrolled_count ?? 0) + seatsNeeded > here.max_students)
      return NextResponse.json({ error: 'This time slot is full. Please pick another time.' }, { status: 409 })
  }
  // An invitation needs a live link between the two families.
  if (isPartnerBooking) {
    const pid = await activePartnershipId(svc, parent.id, partner?.parent_id)
    if (!pid) return NextResponse.json({ error: 'Partnership not found' }, { status: 403 })
    partner.partnership_id = pid
    if (await openInvitesAtLimit(svc, parent.id))
      return NextResponse.json({ error: OPEN_INVITES_ERROR }, { status: 429 })
  }

  // ---- PRICE AND SETTLE (points) --------------------------------------
  // One currency, so this whole section is a fraction of what the package and
  // token system needed here: no course-type matching, no token window, no
  // all-or-nothing seat allocation across two kinds of money.
  //
  // The price is worked out server-side from lib/points.ts. The client never
  // sends a price; it only sends what it wants to book.
  const seatsToPay = student2 && !isPartnerBooking ? 2 : 1

  // The same seats have to come out as go in. Fewer would strand a swimmer on
  // the old session; more is the hole described above.
  if (oldBooking && !isPartnerBooking) {
    if (oldLessonRows.length !== seatsToPay)
      return NextResponse.json({
        error: oldLessonRows.length > seatsToPay
          ? 'This lesson has two swimmers, so both have to move together. Please reschedule from your dashboard.'
          : 'A swimmer cannot be added while moving a lesson. Please book the second swimmer separately.',
      }, { status: 400 })
    // Every seat of one lesson carries the same per-seat charge, and the
    // inherited figure below is written onto all of them. If that is not true
    // of this lesson, the arithmetic is not ours to guess at.
    const perSeat = oldLessonRows.map((r: any) => r.points_charged ?? 0)
    const settled = oldLessonRows.every((r: any) => (r.points_refunded ?? 0) === 0)
    if (!settled || new Set(perSeat).size !== 1)
      return NextResponse.json({ error: 'This lesson cannot be moved online. Please contact us and we will move it for you.' }, { status: 409 })
  }

  let price
  try {
    price = priceLesson({
      courseSlug: course.slug,
      minutes: 30,
      sessionDate: session_date,
      startTime: start_time,
      seats: seatsToPay,
    })
  } catch {
    return NextResponse.json({ error: 'This lesson cannot be paid for with points.' }, { status: 400 })
  }

  // A reschedule is the same lesson moved, so it keeps its original charge --
  // no re-pricing, no top-up, no refund of the difference. Re-pricing downward
  // would let a parent book a peak slot and move it off-peak for the discount,
  // and the parent can already cancel and rebook when they are more than 24
  // hours out, so there is nothing to protect by charging again.
  // Per-seat, from the old lesson itself. Equal across its rows by the check
  // above, so writing it onto every new row preserves the total exactly.
  const inheritedPoints: number | null =
    oldBooking && !isPartnerBooking ? (oldLessonRows[0]?.points_charged ?? null) : null

  const rootOriginalId = oldBooking ? (oldBooking.original_booking_id || oldBooking.id) : null

  // A reschedule claims the old lesson FIRST: a conditional flip from
  // confirmed, so two requests sent at once cannot both move it and leave two
  // lessons for one payment (found 2026-10-03). Anything that fails below
  // puts it back.
  const claimedOldIds: string[] = []
  const restoreOld = async (): Promise<NextResponse | null> => {
    if (claimedOldIds.length === 0) return null
    const ids = [...claimedOldIds]
    claimedOldIds.length = 0
    const { error: backErr } = await svc.from('bookings')
      .update({ status: 'confirmed', cancellation_reason: null, pending_new_session_id: null })
      .in('id', ids).eq('status', 'cancelled')
    // The old seat sold in the meantime (F81): its points go back, desk told,
    // and the family must hear that the old lesson is gone -- not the
    // failure's usual "nothing changed" (lostReply).
    if (!backErr) return null
    const lost = await settleUnrestored(svc, { rowIds: ids, error: backErr, where: 'online lesson move (bookings/create)' })
    return lost.rows > 0
      ? NextResponse.json(lessonLostBody(lost.byParent[parent.id] ?? lost.points), { status: 409 })
      : null
  }
  if (oldBooking) {
    const oldIds = oldLessonRows.length > 0 ? oldLessonRows.map((r: any) => r.id) : [oldBooking.id]
    const { data: got } = await svc.from('bookings')
      .update({ status: 'cancelled', cancellation_reason: 'rescheduled', pending_new_session_id: sessionId })
      .in('id', oldIds).eq('status', 'confirmed').select('id')
    claimedOldIds.push(...(got || []).map((r: any) => r.id))
    if (claimedOldIds.length !== oldIds.length) {
      { const lost = await restoreOld(); if (lost) return lost }
      return NextResponse.json({ error: 'Only confirmed bookings can be rescheduled' }, { status: 409 })
    }
  }

  // Settle BEFORE the row exists, so a request that cannot pay is turned away
  // with nothing to undo rather than leaving a booking nobody paid for. A
  // cross-account 1-on-2 settles when the other family confirms, not here.
  let chargedTotal = 0
  let perSeatCharged = inheritedPoints ?? price.perSeat
  // How many of each seat's points were granted ones, and when they expire.
  // A moved lesson keeps its old rows' figures, seat for seat.
  const seatCount = student2 && !isPartnerBooking ? 2 : 1
  let seatGranted: number[] = oldBooking && !isPartnerBooking
    ? Array.from({ length: seatCount }, (_, i) => Number(oldLessonRows[i]?.points_granted) || 0)
    : Array(seatCount).fill(0)
  let grantedExpires: string | null = oldBooking && !isPartnerBooking
    ? (oldLessonRows.find((r: any) => Number(r.points_granted) > 0)?.points_granted_expires_at ?? null)
    : null
  let grantedTaken = 0
  const refundSpent = async (why: string) => {
    if (chargedTotal > 0) {
      await applyPoints(svc, {
        parentId: parent.id, reason: 'booking_failed', points: chargedTotal,
        grantedPart: grantedTaken, grantedExpiresAt: grantedExpires,
        actor: 'system', note: why,
      }).catch(e => alertRollbackFailed(svc, { parentId: parent.id, points: chargedTotal, granted: grantedTaken, why, where: 'online single-lesson booking', error: e }))
      chargedTotal = 0
    }
  }

  if (!isPartnerBooking && inheritedPoints === null) {
    try {
      const paid = await applyPoints(svc, {
        parentId: parent.id,
        reason: 'booking',
        points: -price.charged,
        // The lesson rides along so the statement can say which one this was
        // (the booking row does not exist yet, so booking_id cannot).
        pricing: { ...price, kind: 'single', date: session_date, startTime: start_time, students: [student.id, ...(student2 ? [student2.id] : [])] },
        actor: 'parent',
      })
      chargedTotal = price.charged
      grantedTaken = paid.grantedTaken
      grantedExpires = paid.grantedExpiresAt
      seatGranted = splitGranted(paid.grantedTaken, Array(seatCount).fill(price.perSeat))
    } catch (e: any) {
      { const lost = await restoreOld(); if (lost) return lost }
      if (e instanceof WalletInArrears)
        return NextResponse.json({ error: 'WALLET_IN_ARREARS', owed: e.owed }, { status: 402 })
      if (e instanceof InsufficientPoints) {
        return NextResponse.json(
          { error: 'NOT_ENOUGH_POINTS', needed: e.needed, available: e.available },
          { status: 400 },
        )
      }
      console.error('points charge failed:', e)
      return NextResponse.json({ error: 'Could not take the points for this booking. Please try again.' }, { status: 500 })
    }
  }

  // Insert initiator booking
  const { data: newBooking, error: bookErr } = await svc
    .from('bookings')
    .insert({
      class_session_id: sessionId,
      parent_id: parent.id,
      lesson_credit_id: null,
      token_package_id: null,
      points_charged: isPartnerBooking ? null : perSeatCharged,
      points_granted: isPartnerBooking ? 0 : seatGranted[0],
      points_granted_expires_at: !isPartnerBooking && seatGranted[0] > 0 ? grantedExpires : null,
      student_id: student.id,
      status: isPartnerBooking ? 'pending_partner' : 'confirmed',
      pending_action: null,
      pending_expires_at: isPartnerBooking ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null,
      original_booking_id: rootOriginalId,
    })
    .select('id').single()
  if (bookErr || !newBooking) {
    await refundSpent(isSessionFull(bookErr) ? 'the time filled up' : 'booking insert failed')
    { const lost = await restoreOld(); if (lost) return lost }
    // The database's last-seat guard (F81): someone took it first.
    if (isSessionFull(bookErr)) return NextResponse.json(sessionFullBody(), { status: 409 })
    const m = bookErr?.message || ''
    const msg = m.includes('STUDENT_DOUBLE_BOOKED')
      ? 'This swimmer already has a lesson at this time. Please pick another time.'
      : m.includes('coach_timeslot_conflict')
      ? 'The coach already has another class at this time. Please pick another time.'
      : 'Booking failed. Please try again.'
    return NextResponse.json({ error: msg }, { status: 409 })
  }

  // Second student on the same account. Both seats were paid in one debit
  // above, so there is nothing left to settle here -- only to undo if the row
  // will not go in.
  if (student2 && !isPartnerBooking) {
    const { error: s2Err } = await svc.from('bookings').insert({
      class_session_id: sessionId,
      parent_id: parent.id,
      lesson_credit_id: null,
      token_package_id: null,
      points_charged: perSeatCharged,
      points_granted: seatGranted[1] ?? 0,
      points_granted_expires_at: (seatGranted[1] ?? 0) > 0 ? grantedExpires : null,
      student_id: student2.id,
      status: 'confirmed',
      original_booking_id: rootOriginalId,
    })
    if (s2Err) {
      // A 1-on-2 with one swimmer is not a lesson: undo both.
      await refundSpent('second swimmer could not be booked')
      await svc.from('bookings')
        .update({ status: 'cancelled', cancellation_reason: 'partner_double_booked' })
        .eq('id', newBooking.id)
      { const lost = await restoreOld(); if (lost) return lost }

      if (isSessionFull(s2Err)) return NextResponse.json(sessionFullBody(), { status: 409 })
      const who = student2.full_name || 'The second swimmer'
      const msg2 = (s2Err.message || '').includes('STUDENT_DOUBLE_BOOKED')
        ? `${who} already has a lesson at this time. Neither booking was made - please pick another time.`
        : 'Booking failed. Please try again.'
      return NextResponse.json({ error: msg2 }, { status: 409 })
    }
  }

  const { data: parentRow } = await svc
    .from('parents').select('first_name, last_name, email').eq('id', parent.id).single()

  // Cross-account partner pending booking (replaces create-partner-pending)
  let partnerBookingId: string | null = null
  if (isPartnerBooking && partner) {
    const { data: pStudent } = await svc
      .from('students').select('id, parent_id, full_name, current_level, is_active').eq('id', partner.student_id).single()
    // A deactivated child of the other family reads as not found: this family
    // is not told about another family's swimmers (found 2026-10-15).
    if (!pStudent || pStudent.parent_id !== partner.parent_id || pStudent.is_active === false) {
      await svc.from('bookings').update({ status: 'cancelled', cancellation_reason: 'partner_invalid' }).eq('id', newBooking.id)
      { const lost = await restoreOld(); if (lost) return lost }
      return NextResponse.json({ error: 'Partner student not found' }, { status: 400 })
    }
    if (pStudent.current_level == null) {
      await svc.from('bookings').update({ status: 'cancelled', cancellation_reason: 'partner_needs_assessment' }).eq('id', newBooking.id)
      { const lost = await restoreOld(); if (lost) return lost }
      return NextResponse.json({ error: 'The partner student must complete a Swim Assessment before booking lessons.' }, { status: 400 })
    }
    // The invited child's own lessons (found 2026-10-07): only the family and
    // the level were checked, so an invitation could go out for a time that
    // child was already booked, and accepting it could only fail.
    const partnerClash = await studentsBusyAt(svc, [pStudent.id], session_date, [{ s: newStartMin, e: newEndMin }])
    if (partnerClash.length > 0) {
      await svc.from('bookings').update({ status: 'cancelled', cancellation_reason: 'partner_double_booked' }).eq('id', newBooking.id)
      { const lost = await restoreOld(); if (lost) return lost }
      return NextResponse.json({ error: `The other family's swimmer (${pStudent.full_name}) already has a lesson at that time. Please pick another time.` }, { status: 409 })
    }
    const expiry = new Date(Date.now() + 15 * 60 * 1000).toISOString()
    const { data: guest, error: guestErr } = await svc.from('bookings').insert({
      class_session_id: sessionId,
      parent_id: partner.parent_id,
      lesson_credit_id: null,
      student_id: partner.student_id,
      status: 'pending_partner',
      pending_action: 'confirm',
      pending_expires_at: expiry,
      partner_parent_id: parent.id,
      partner_booking_id: newBooking.id,
      partnership_id: partner.partnership_id || null,
      is_guest: true,
    }).select('id').single()
    if (guestErr || !guest) {
      await svc.from('bookings').update({ status: 'cancelled', cancellation_reason: 'partner_invalid' }).eq('id', newBooking.id)
      { const lost = await restoreOld(); if (lost) return lost }
      return NextResponse.json({ error: 'Could not create partner invitation. Please try again.' }, { status: 500 })
    }
    partnerBookingId = guest.id
    // Both rows point at each other, as the hour route does. Without the
    // inviter's link, the inviter could move or late-cancel the shared lesson
    // as if it were theirs alone (found 2026-10-03).
    await svc.from('bookings').update({ pending_expires_at: expiry, partner_booking_id: guest.id }).eq('id', newBooking.id)
    try {
      const { data: pp } = await svc.from('parents').select('first_name, email').eq('id', partner.parent_id).single()
      if (pp) {
        await sendEmail({
            type: 'partner_booking_invite',
            to: pp.email,
            parentName: pp.first_name,
            studentName: pStudent.full_name,
            inviterName: ((parentRow?.first_name || '') + ' ' + (parentRow?.last_name || '')).trim(),
            courseName: course.name,
            coachName: coach.first_name,
            date: session_date,
            time: formatTime12h(start_time),
            location: await sessionLocationLine(svc, sessionId),
          })
      }
    } catch {}
  }

  // Finalize reschedule: cancel old booking
  if (oldBooking) {
    // The old rows were claimed (cancelled) before anything was inserted.
    // Rescheduling into a cross-account 1-on-2 makes a fresh invitation that
    // settles when the other family confirms, so the old lesson's points come
    // back now rather than riding along. Every row that was just cancelled,
    // not only the one named: a same-account 1-on-2 moved into an invitation
    // gives up two seats, and refunding one of them would keep the other's
    // points for a lesson that is no longer on anyone's calendar.
    if (isPartnerBooking) {
      for (const row of (oldLessonRows.length > 0 ? oldLessonRows : [oldBooking])) {
        const back = await refundBookingPoints(svc, {
          booking: row,
          parentId: parent.id,
          reason: 'cancel_refund',
          actor: 'system',
          note: 'rescheduled into a new 1-on-2 invitation',
        })
        // A failed refund here was invisible (found 2026-10-15): 'rescheduled'
        // tells the Reviews queue the points moved to the new row, and here
        // nothing moved -- an invitation charges nothing until accepted. Only
        // a failed row is relabelled, so it shows as "refund not finished"
        // and refund-retry can act on it; the schedule's activity feed keys
        // on 'rescheduled' and keeps every row that did refund.
        if (back === 0 && (Number(row.points_charged) || 0) > (Number(row.points_refunded) || 0)) {
          const { error: relErr } = await svc.from('bookings')
            .update({ cancellation_reason: 'cancelled_by_parent', cancelled_by: 'parent' })
            .eq('id', row.id).eq('status', 'cancelled').eq('cancellation_reason', 'rescheduled')
          if (relErr) console.error(`⚠️ booking ${row.id}: refund failed and the row could not be relabelled for Reviews -- refund it by hand:`, relErr.message)
        }
      }
    }
  }

  // Confirmation email (skipped for pending partner bookings)
  if (!isPartnerBooking && !quiet) {
    try {
      if (parentRow?.email) {
        await sendEmail({
            type: oldBooking ? 'booking_rescheduled' : 'booking_confirmed',
            to: parentRow.email,
            parentName: parentRow.first_name,
            // Both children of a sibling 1-on-2 -- the email named only the
            // first, as if the other were not booked (found 2026-10-07).
            studentName: student2 ? `${student.full_name} & ${student2.full_name}` : student.full_name,
            courseName: course.name,
            coachName: (coach.first_name + ' ' + (coach.last_name || '')).trim(),
            date: session_date,
            time: formatTime12h(start_time) + ' – ' + formatTime12h(end_time),
            location: await sessionLocationLine(svc, sessionId),
            // The new time in, and on a move the old time out of, the calendar.
            calendar: await lessonCalendar(svc, parent.id, [newBooking.id, ...(oldBooking ? (oldLessonRows.length ? oldLessonRows.map((r: any) => r.id) : [oldBooking.id]) : [])]),
          })
      }
    } catch {}
  }

  return NextResponse.json({ success: true, booking_id: newBooking.id, partner_booking_id: partnerBookingId })
}
