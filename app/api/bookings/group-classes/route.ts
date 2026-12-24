import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, serviceClient, familyOf } from '@/lib/api-auth'
import { courseOpen } from '@/lib/points'
import { getCoachBlocks, blockedIntervalsFor } from '@/lib/availability'
import { familyZones, getEffectiveZones } from '@/lib/zones'
import { getTodayLA, SLOT_STEP_MINUTES } from '@/lib/date'
import { bandKey, GROUP_BANDS } from '@/lib/zone-colors'
import { renewalHolds, heldSeats, allRows, type Hold } from '@/lib/fixed-classes'
import { activeLocations, familyCanBookAt, familyPools, getLocations, locationParam, zoneAtLocation, DEFAULT_LOCATION_ID, type Location } from '@/lib/locations'

// Parent 1on4 class-based booking (cross-coach).
// GET ?student_id&date=YYYY-MM-DD          → that day's matching-band classes across all coaches
// GET ?student_id&year=YYYY&month=1..12    → dates in that month with at least one matching class (calendar dots)
// GET ?student_id&weeks=1..6[&start=YYYY-MM-DD] → per-day class lists for the coming weeks (weekly schedule section)
// Any shape: &location=<pool id> → only the classes at that pool (lib/locations.ts); absent = every pool
// open to families. A hidden pool's classes are never listed (found 2026-10-15, F168).
// Band matching: zone rows with null band admit all levels (legacy).

const BANDS = GROUP_BANDS
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const idxTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

function bandMatches(z: { group_level_min?: number | null; group_level_max?: number | null }, level: number) {
  if (z.group_level_min == null || z.group_level_max == null) return true
  return level >= z.group_level_min && level <= z.group_level_max
}

/* A class with swimmers in it keeps the band it opened with (found 2026-10-15,
   F82): after the zone is repainted to another band, the class is not offered
   to the new band's swimmers (create refuses them too) -- it is someone else's
   level. The swimmer's own class stays listed as booked. */
function classOutOfBand(own: any, level: number) {
  if (!own || (own.enrolled_count || 0) <= 0 || own.level_min == null || own.level_max == null) return false
  return level < Number(own.level_min) || level > Number(own.level_max)
}

/* A class with swimmers in it that is stamped at another pool than the block
   it sits in (found 2026-10-15, F6): the coach's block was moved to the other
   pool after it was booked, and class_sessions.location_id is only set when a
   lesson is created or moved. Joining it would put this family in a lesson
   that every card, email and SMS places at the old pool, so it is not offered
   until the desk moves it. The swimmer's own class stays listed as booked. */
function classAtOtherPool(own: any, zone: { location_id?: string | null }) {
  if (!own || (own.enrolled_count || 0) <= 0) return false
  return (own.location_id || DEFAULT_LOCATION_ID) !== (zone.location_id || DEFAULT_LOCATION_ID)
}

async function dayClasses(s: any, date: string, level: number, student_id: string, ct: any, coaches: any[], coachName: Record<string, string>, holds: Hold[] = [], location: string | null = null, pools: Location[] = []) {
  const coachIds = (coaches || []).map((c: any) => c.id)
  const [effList, blocksAll, { data: allSess }] = await Promise.all([
    // Only the zones at the pool asked for (a legacy coach counts as the first
    // pool's), and only at pools open to families (familyZones).
    Promise.all(coachIds.map(async (id: string) => familyZones(await getEffectiveZones(s, id, date, location), pools))),
    getCoachBlocks(s, coachIds, date),
    // Cancelled sessions stay out: a slot whose lesson was cancelled gets a new
    // session when it is booked again, and find() below would otherwise pick
    // the dead one and report "4 seats left" for a class with a swimmer in it.
    s.from('class_sessions').select('id, coach_id, start_time, end_time, course_type_id, enrolled_count, max_students, status, level_min, level_max, location_id').eq('session_date', date).neq('status', 'cancelled'),
  ])
  const sess = allSess || []
  // A busy session blocks every slot it overlaps, not just one starting at the same minute
  const sStart = (x: any) => toMin(String(x.start_time).slice(0, 5))
  const sEnd = (x: any) => x.end_time ? toMin(String(x.end_time).slice(0, 5)) : sStart(x) + 30
  const ids = sess.map((x: any) => x.id)
  let myTimes = new Set<string>()
  let mySess: any[] = []
  if (ids.length > 0) {
    const { data: myB } = await s.from('bookings').select('class_session_id')
      .in('class_session_id', ids).eq('student_id', student_id)
      .not('status', 'in', '("cancelled","pending_partner")')
    const mineIds = new Set((myB || []).map((b: any) => b.class_session_id))
    mySess = sess.filter((x: any) => mineIds.has(x.id))
    // "Already booked" is the swimmer's own GROUP class at that time; a private
    // lesson starting at the same minute is a clash, handled by busyAt.
    myTimes = new Set(mySess.filter((x: any) => x.course_type_id === ct.id).map((x: any) => String(x.start_time).slice(0, 5)))
  }
  // The swimmer's other lessons that day (a private lesson, an hour): a group
  // time overlapping one is not offered, as the private calendar already does.
  // It used to show as bookable and the booking then failed (found 2026-10-03).
  const busyAt = (m: number, t: string) => !myTimes.has(t)
    && mySess.some((x: any) => m < sEnd(x) && m + ct.duration_minutes > sStart(x))

  const classes: any[] = []
  coachIds.forEach((cid: string, i: number) => {
    const eff = effList[i]
    if (eff.legacy) return
    const blocked = blockedIntervalsFor(blocksAll, cid)
    for (const z of eff.rows) {
      if (z.zone_type !== 'group' || !bandMatches(z, level)) continue
      for (let m = toMin(z.start_time); m + ct.duration_minutes <= toMin(z.end_time); m += SLOT_STEP_MINUTES) {
        const t = idxTime(m)
        if (blocked.some((b: any) => b.start == null || b.end == null || (m < toMin(String(b.end).slice(0, 5)) && m + ct.duration_minutes > toMin(String(b.start).slice(0, 5))))) continue
        const clash = sess.find((x: any) => x.coach_id === cid && x.course_type_id !== ct.id && x.enrolled_count > 0 && m < sEnd(x) && m + ct.duration_minutes > sStart(x))
        if (clash) continue
        if (busyAt(m, t)) continue
        // A renewal hold (lib/fixed-classes): a private class's slot is taken
        // outright, a 1-on-4 class keeps its own seat(s).
        const held = heldSeats(holds, cid, date, m, m + ct.duration_minutes, ct.id)
        if (held === Infinity) continue
        const own = sess.find((x: any) => x.coach_id === cid && String(x.start_time).slice(0, 5) === t && x.course_type_id === ct.id)
        if (!myTimes.has(t) && (classOutOfBand(own, level) || classAtOtherPool(own, z))) continue
        const enrolled = (own ? own.enrolled_count : 0) + held
        classes.push({
          time: t, end_time: idxTime(m + ct.duration_minutes),
          coach_id: cid, coach_name: coachName[cid] || '',
          enrolled, max: ct.max_students, full: enrolled >= ct.max_students,
          session_id: own && enrolled < ct.max_students ? own.id : undefined,
          // A full class can be waited for (lib/waitlist.ts).
          waitlist_session_id: own && enrolled >= ct.max_students ? own.id : undefined,
          already_booked: myTimes.has(t),
          band: bandKey(z.group_level_min, z.group_level_max),
        })
      }
    }
  })
  classes.sort((a, b) => a.time.localeCompare(b.time) || a.coach_name.localeCompare(b.coach_name))
  return classes
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const student_id = q.get('student_id')
  const date = q.get('date')
  const year = q.get('year')
  const month = q.get('month')
  if (!student_id) return NextResponse.json({ error: 'student_id required' }, { status: 400 })

  // Who may ask (found 2026-10-05): this answered anyone, signed in or not,
  // for any student_id, with the service role -- a swimmer's level band and
  // which classes they are booked into. Now a parent for their OWN child
  // (the booking page, and the AI assistant, which forwards the parent's
  // cookie), or staff (an active coach or an admin).
  const user = await getAuthUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const s = serviceClient()
  const [{ data: student }, { data: admin }, { data: coach }, { data: parent }] = await Promise.all([
    s.from('students').select('id, parent_id, current_level').eq('id', student_id).maybeSingle(),
    s.from('admins').select('id').eq('auth_user_id', user.id).maybeSingle(),
    s.from('coaches').select('id').eq('auth_user_id', user.id).eq('is_active', true).maybeSingle(),
    familyOf(s, user.id, 'id'),
  ])
  const staff = !!admin || !!coach
  if (!staff && !parent) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!student) return NextResponse.json({ error: 'Student not found' }, { status: 404 })
  if (!staff && student.parent_id !== parent!.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const level = student.current_level == null ? null : Number(student.current_level)
  const myBand = level == null ? null : (() => { const b = BANDS.find(([a, z]) => level >= a && level <= z); return b ? { min: b[0], max: b[1] } : null })()
  if (level == null) return NextResponse.json({ band: null, dates: [], classes: [] })
  // 1-on-4 is closed to families (lib/points GROUP_CLASSES_OPEN): nothing to
  // offer, in every shape this route answers. Staff still see the classes.
  if (!staff && !courseOpen('1on4')) return NextResponse.json({ band: myBand, dates: [], classes: [], days: [] })
  const rawLoc = q.get('location')
  const pools = staff ? await getLocations(s) : await familyPools(s, parent!.id)
  const location = rawLoc ? locationParam(rawLoc, activeLocations(pools)) : null

  const [{ data: ct }, { data: coaches }] = await Promise.all([
    s.from('course_types').select('id, max_students, duration_minutes').eq('slug', '1on4').single(),
    s.from('coaches').select('id, first_name, last_name').eq('is_active', true),
  ])
  if (!ct) return NextResponse.json({ error: 'Course type missing' }, { status: 500 })
  const coachName: Record<string, string> = {}
  for (const c of coaches || []) coachName[c.id] = c.first_name

  // ── Day shape ──────────────────────────────────────────────────────
  if (date) {
    const holds = await renewalHolds(s, date, date, student.parent_id)
    const classes = await dayClasses(s, date, level, student_id, ct, coaches || [], coachName, holds, location, pools)
    return NextResponse.json({ band: myBand, classes })
  }

  // ── Range shape (weekly schedule section) ──────────────────────────
  const weeks = q.get('weeks')
  if (weeks) {
    const n = Math.min(Math.max(Number(weeks) || 4, 1), 27)
    const todayStr = getTodayLA()
    const startParam = q.get('start')
    const startStr = startParam && startParam > todayStr ? startParam : todayStr
    const endD = new Date(startStr + 'T00:00:00')
    endD.setDate(endD.getDate() + n * 7 - 1)
    const endStr = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`
    // Everything for the whole range is read in five queries and the days are
    // worked out in memory. This used to call dayClasses once per date, and
    // dayClasses runs two queries per coach plus three more -- about nine round
    // trips a day, over three hundred for six weeks, which is what made the
    // group calendar sit empty for seconds.
    const coachList = (coaches || []) as { id: string }[]
    const coachIds = coachList.map(c => c.id)
    // The holds read with everything else instead of a round of its own
    // before it (2026-10-05).
    const [{ data: zAll }, { data: zAny }, { data: offRows }, { data: sessRows }, { data: myB }, holds] = await Promise.all([
      s.from('coach_availability_zones')
        .select('coach_id, zone_type, kind, weekday, override_date, start_time, end_time, group_level_min, group_level_max, location_id')
        .in('coach_id', coachIds)
        .or(`kind.eq.weekly,and(kind.eq.date,override_date.gte.${startStr},override_date.lte.${endStr})`),
      s.from('coach_availability_zones').select('coach_id').in('coach_id', coachIds),
      // Paged (allRows), ordered by id: up to 27 weeks of every coach's
      // sessions passes the API's silent 1,000-row cap, and a session past the
      // cut read as an empty lane or an empty class (found 2026-10-05).
      allRows(() => s.from('coach_time_off').select('id, coach_id, date, start_time, end_time, block_type')
        .in('coach_id', coachIds).gte('date', startStr).lte('date', endStr).order('id')),
      allRows(() => s.from('class_sessions').select('id, coach_id, session_date, start_time, end_time, course_type_id, enrolled_count, max_students, status, level_min, level_max, location_id')
        .gte('session_date', startStr).lte('session_date', endStr).neq('status', 'cancelled').order('id')),
      allRows(() => s.from('bookings').select('id, class_session_id').eq('student_id', student_id)
        .not('status', 'in', '("cancelled","pending_partner")').order('id')),
      renewalHolds(s, startStr, endStr, student.parent_id),
    ])
    // A coach with no zone rows at all is on the old availability model and has
    // no group zones (getEffectiveZones -> legacy); dayClasses skips them too.
    const zoned = new Set((zAny || []).map((r: any) => r.coach_id))
    const zonesBy: Record<string, any[]> = {}
    for (const r of zAll || []) (zonesBy[r.coach_id] ||= []).push(r)
    const offBy: Record<string, any[]> = {}
    for (const b of offRows || []) (offBy[b.date] ||= []).push(b)
    const sessBy: Record<string, any[]> = {}
    for (const x of sessRows || []) (sessBy[x.session_date] ||= []).push(x)
    const mine = new Set((myB || []).map((b: any) => b.class_session_id))

    const sStart = (x: any) => toMin(String(x.start_time).slice(0, 5))
    const sEnd = (x: any) => x.end_time ? toMin(String(x.end_time).slice(0, 5)) : sStart(x) + 30
    const days: { date: string; classes: any[] }[] = []
    for (const cur = new Date(startStr + 'T00:00:00'); ; cur.setDate(cur.getDate() + 1)) {
      const ds = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`
      if (ds > endStr) break
      const dow = cur.getDay()
      const sess = sessBy[ds] || []
      const myTimes = new Set(sess.filter((x: any) => mine.has(x.id) && x.course_type_id === ct.id).map((x: any) => String(x.start_time).slice(0, 5)))
      // As in the day shape: the swimmer's other lessons that day block the
      // group times they overlap.
      const mySessDay = sess.filter((x: any) => mine.has(x.id))
      const classes: any[] = []
      for (const cid of coachIds) {
        if (!zoned.has(cid)) continue
        // Same resolution as getEffectiveZones: that day's own rows replace the
        // weekly template, and a 'closed' row closes the day.
        const rows = zonesBy[cid] || []
        const dateRows = rows.filter(r => r.kind === 'date' && r.override_date === ds)
        const picked = dateRows.length > 0 ? dateRows : rows.filter(r => r.kind === 'weekly' && r.weekday === dow)
        // A closed day closes every pool; only then narrow to the one asked for.
        if (picked.some(r => r.zone_type === 'closed')) continue
        const blocked = blockedIntervalsFor((offBy[ds] || []) as any, cid)
        for (const z of picked) {
          if (z.zone_type !== 'group' || !bandMatches(z, level) || !zoneAtLocation(z, location) || !familyCanBookAt(z.location_id, pools)) continue
          for (let m = toMin(String(z.start_time).slice(0, 5)); m + ct.duration_minutes <= toMin(String(z.end_time).slice(0, 5)); m += SLOT_STEP_MINUTES) {
            const t = idxTime(m)
            if (blocked.some((b: any) => b.start == null || b.end == null || (m < toMin(String(b.end).slice(0, 5)) && m + ct.duration_minutes > toMin(String(b.start).slice(0, 5))))) continue
            const clash = sess.find((x: any) => x.coach_id === cid && x.course_type_id !== ct.id && x.enrolled_count > 0 && m < sEnd(x) && m + ct.duration_minutes > sStart(x))
            if (clash) continue
            if (!myTimes.has(t) && mySessDay.some((x: any) => m < sEnd(x) && m + ct.duration_minutes > sStart(x))) continue
            const held = heldSeats(holds, cid, ds, m, m + ct.duration_minutes, ct.id)
            if (held === Infinity) continue
            const own = sess.find((x: any) => x.coach_id === cid && String(x.start_time).slice(0, 5) === t && x.course_type_id === ct.id)
            if (!myTimes.has(t) && (classOutOfBand(own, level) || classAtOtherPool(own, z))) continue
            const enrolled = (own ? own.enrolled_count : 0) + held
            classes.push({
              time: t, end_time: idxTime(m + ct.duration_minutes),
              coach_id: cid, coach_name: coachName[cid] || '',
              enrolled, max: ct.max_students, full: enrolled >= ct.max_students,
              session_id: own && enrolled < ct.max_students ? own.id : undefined,
              waitlist_session_id: own && enrolled >= ct.max_students ? own.id : undefined,
              already_booked: myTimes.has(t),
              band: bandKey(z.group_level_min, z.group_level_max),
            })
          }
        }
      }
      classes.sort((a, b) => a.time.localeCompare(b.time) || a.coach_name.localeCompare(b.coach_name))
      if (classes.length > 0) days.push({ date: ds, classes })
    }
    return NextResponse.json({ band: myBand, days })
  }

  // ── Month shape (calendar dots) ────────────────────────────────────
  if (year && month) {
    const y = Number(year), mo = Number(month)
    const last = new Date(y, mo, 0).getDate()
    const mm = String(mo).padStart(2, '0')
    const startD = `${y}-${mm}-01`, endD = `${y}-${mm}-${String(last).padStart(2, '0')}`
    const { data: zrows } = await s.from('coach_availability_zones')
      .select('coach_id, zone_type, kind, weekday, override_date, group_level_min, group_level_max, location_id')
      .or(`kind.eq.weekly,and(kind.eq.date,override_date.gte.${startD},override_date.lte.${endD})`)
    const byCoach: Record<string, any[]> = {}
    for (const r of zrows || []) (byCoach[r.coach_id] ||= []).push(r)
    const todayStr = getTodayLA()
    const dates: string[] = []
    for (let d = 1; d <= last; d++) {
      const ds = `${y}-${mm}-${String(d).padStart(2, '0')}`
      if (ds < todayStr) continue
      const dow = new Date(ds + 'T00:00:00').getDay()
      let hit = false
      for (const cid of Object.keys(byCoach)) {
        const rows = byCoach[cid]
        const dateRows = rows.filter(r => r.kind === 'date' && r.override_date === ds)
        const picked = dateRows.length > 0 ? dateRows : rows.filter(r => r.kind === 'weekly' && r.weekday === dow)
        if (picked.some(r => r.zone_type === 'closed')) continue
        if (picked.some(r => r.zone_type === 'group' && bandMatches(r, level) && zoneAtLocation(r, location) && familyCanBookAt(r.location_id, pools))) { hit = true; break }
      }
      if (hit) dates.push(ds)
    }
    return NextResponse.json({ band: myBand, dates })
  }

  return NextResponse.json({ error: 'date or year+month required' }, { status: 400 })
}
