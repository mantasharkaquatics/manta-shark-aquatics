import { isBlocked } from '@/lib/availability'
import { autoHandBackIfIdle } from '@/lib/chat-handback'
import { familyZones, getEffectiveZones, type EffectiveZones, type ZoneRow } from '@/lib/zones'
import { familyPools, activeLocations, showLocations, zoneAtLocation, DEFAULT_LOCATION_ID, type Location } from '@/lib/locations'
import { NextRequest, NextResponse } from 'next/server'
import { alertDeskChat } from '@/lib/chat-desk-alert'
import { createServerClient } from '@supabase/ssr'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { buildKnowledgeBlock } from '@/lib/ai/knowledge'
import { buildSystemPromptParts } from '@/lib/ai/system-prompt'
import { closuresForAi } from '@/lib/closures'
import { TOPUP_PRESETS, presetLessons, GROUP_CLASSES_OPEN } from '@/lib/points'
import { walletSummary } from '@/lib/points-wallet'
import { getTodayLA, getNowMinutesLA, formatTime12h, formatDateLA, minutesUntil, SLOT_STEP_MINUTES } from '@/lib/date'
import { cancelLesson } from '@/lib/bookings/cancel'
import { readJson, badRequest } from '@/lib/http'
import { ASSESSMENT_MAX_DAYS } from '@/lib/assessment-slot'
import { renewalHolds, heldSeats } from '@/lib/fixed-classes'
import { inviteHeldSessions } from '@/lib/bookings/invite-holds'
import { TRIAL_HOLD_MINUTES } from '@/lib/plans'
import { LEAVE_WINDOW_DAYS } from '@/lib/vouchers'
import { allRows, allRowsIn } from '@/lib/db-paging'
import { graceUsedThisMonth } from '@/lib/vouchers'
import { translate } from '@/lib/i18n/all'
import { takeSlots, keyHash } from '@/lib/ip-rate-limit'
import { claimsCompletedCancellation, trialBookingClaim } from '@/lib/ai/reply-guards'
import { familyOf } from '@/lib/api-auth'
import { recordAnthropic } from '@/lib/ai-usage'

// The fixed texts this route posts itself (the catch-all fallback and the two
// guard replacements) used to be English only, even to a parent writing in
// Chinese (found 2026-10-05). The guest route translates its fallback with
// the page locale; a parent thread has no page locale, so -- like the AI
// itself, which answers in the language the parent wrote in -- the language is
// read off the parent's message, with their saved preferred_language for a
// message that has no letters to go by (an emoji, a number). Kept here rather
// than in the locale files: these are message bodies stored in the thread,
// not UI chrome.
type ReplyLang = 'en' | 'zh-Hant' | 'zh-Hans'
const CANNED: Record<'fallback' | 'cancelGuard' | 'trialGuard' | 'rateLimited' | 'moreOptions', Record<ReplyLang, string>> = {
  fallback: {
    en: 'Thanks for your message! A member of our team will reply here today (messages after 9 PM: the next morning).',
    'zh-Hant': '謝謝您的訊息！我們的團隊成員會在今天回覆您（晚上 9 點後的訊息：隔天早上）。',
    'zh-Hans': '谢谢您的消息！我们的团队成员会在今天回复您（晚上 9 点后的消息：隔天早上）。',
  },
  // It used to say "nothing has been changed on your account", which is not
  // something this route has checked -- and was false when the lesson really
  // had been cancelled on an earlier turn (found 2026-10-15). Now it says only
  // what is known: it cannot confirm it, and a person will.
  cancelGuard: {
    en: "I can't confirm that cancellation from here, so please don't treat the lesson as cancelled yet. A team member has been notified and will check your account and reply here today.",
    'zh-Hant': '我這邊無法確認這次取消，請先不要把這堂課當作已取消。我們已通知團隊成員，今天會查看您的帳戶並在這裡回覆您。',
    'zh-Hans': '我这边无法确认这次取消，请先不要把这堂课当作已取消。我们已通知团队成员，今天会查看您的账户并在这里回复您。',
  },
  trialGuard: {
    en: 'I was not able to reserve that time slot just now, so nothing has been booked or charged. A team member has been notified and will reply here today.',
    'zh-Hant': '剛剛沒能為您保留這個時段，所以沒有預約，也沒有收取任何費用。我們已通知團隊成員，今天會在這裡回覆您。',
    'zh-Hans': '刚刚没能为您保留这个时段，所以没有预约，也没有收取任何费用。我们已通知团队成员，今天会在这里回复您。',
  },
  rateLimited: {
    en: 'You have sent a lot of messages in a short time, so automatic replies are paused for now. A team member has been notified and will reply to you here.',
    'zh-Hant': '您在短時間內傳送了很多訊息，自動回覆先暫停一下。我們已通知團隊成員，會在這裡回覆您。',
    'zh-Hans': '您在短时间内发送了很多消息，自动回复先暂停一下。我们已通知团队成员，会在这里回复您。',
  },
  // Lead-in for the quick-reply choices past MAX_OPTIONS, named in the body.
  moreOptions: {
    en: 'Also available (type one to choose it):',
    'zh-Hant': '其他可選（直接輸入即可選擇）：',
    'zh-Hans': '其他可选（直接输入即可选择）：',
  },
}
// Quick-reply buttons one reply can carry (the prompt says the same).
const MAX_OPTIONS = 12
// Common characters that differ between the two scripts, pair for pair.
const SIMPLIFIED_ONLY = new Set('们这个么说为时吗课预账号还让请谢点发会没过后学级钱现问题开关对经车东边来认识帮应该习练师费单节场员间长电话动写买卖实岁儿两报约择换续邮证网页钟几样给从处')
const TRADITIONAL_ONLY = new Set('們這個麼說為時嗎課預帳號還讓請謝點發會沒過後學級錢現問題開關對經車東邊來認識幫應該習練師費單節場員間長電話動寫買賣實歲兒兩報約擇換續郵證網頁鐘幾樣給從處')
function replyLang(text: string | null | undefined, preferred: string | null | undefined): ReplyLang {
  const pref: ReplyLang | null = preferred === 'zh-Hant' || preferred === 'zh-Hans' || preferred === 'en' ? preferred : null
  const t = String(text || '')
  if (/[\u3400-\u9fff]/.test(t)) {
    let s = 0, tr = 0
    for (const ch of t) { if (SIMPLIFIED_ONLY.has(ch)) s++; else if (TRADITIONAL_ONLY.has(ch)) tr++ }
    if (s !== tr) return s > tr ? 'zh-Hans' : 'zh-Hant'
    return pref === 'zh-Hans' ? 'zh-Hans' : 'zh-Hant'
  }
  if (/[A-Za-z]/.test(t)) return 'en'
  return pref || 'en'
}
const MODEL = 'claude-sonnet-4-6'
const CANCEL_LOCK_MINUTES = 24 * 60

// A signed-in parent's messages that reach the model (owner, 2026-10-08).
// The guest chat was fenced; this one was not, so one account looping on the
// send button could run Claude calls without end. Past either limit the
// assistant is not called: the thread is flagged for the desk and the parent
// told, once, that a person will reply. Counted in ip_rate_hits through
// lib/ip-rate-limit (keyed on a hash of the parent id); that table keeps a
// day, which is the longest window here.
const PARENT_PER_HOUR = 30
const PARENT_PER_DAY = 150
// The chat box takes 800 characters (as the guest chat does); a longer parent
// message did not come from it and is cut before it reaches the model.
const MAX_PARENT_LEN = 800

// Real elapsed minutes, through lib/date like cancelLesson itself (found
// 2026-10-07). This used to count every day as 1440 wall-clock minutes, so in
// the hour before a daylight-saving change the chat and the server disagreed
// about the 24-hour line: on spring-forward a lesson 23h40m away was offered
// as cancellable online and then judged late by the server (grace spent,
// voucher instead of points); on fall-back the chat refused one it could cancel.
function minutesUntilSession(sessionDate: string, startTime: string): number {
  return minutesUntil(sessionDate, String(startTime).slice(0, 5), getTodayLA(), getNowMinutesLA())
}

// The pools for one request (lib/locations.ts), read once. multi = more than
// one pool open to families; while it is false no tool result and no lesson
// carries a pool, so the assistant behaves exactly as it did with one pool.
type Pools = { multi: boolean; all: Location[]; active: Location[]; name: (id: string | null | undefined) => string }

const hm = (x: string) => { const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m }

// The pool a time belongs to: the pool of the coach's zone of that kind that
// covers it (as the class_sessions trigger decides a lesson's pool). A legacy
// coach, on coach_availability with no zones, is the default pool only (lib/zones.ts).
function poolOfTime(eff: EffectiveZones | undefined, zoneType: ZoneRow['zone_type'], start: string, end: string): string {
  if (!eff || eff.legacy) return DEFAULT_LOCATION_ID
  const z = eff.rows.find(r => r.zone_type === zoneType && hm(r.start_time) <= hm(start) && hm(end) <= hm(r.end_time))
  return z?.location_id || DEFAULT_LOCATION_ID
}

async function getTrialSlots(svc: any, date: string, coachId: string | undefined, parentId: string, pools: Pools, location: string | undefined) {
  const today = getTodayLA()
  const dayDiff = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000)
  if (isNaN(dayDiff) || dayDiff < 0) return { error: 'Date is in the past or invalid.' }
  // The assessment is exempt from the 14-day single-lesson window: the
  // booking page takes it up to ASSESSMENT_MAX_DAYS out, and the chat used to
  // tell parents "within 2 weeks" (found 2026-10-05).
  if (dayDiff > ASSESSMENT_MAX_DAYS) return { error: `Slots can only be checked up to ${ASSESSMENT_MAX_DAYS} days ahead. Ask the parent for a date within ${ASSESSMENT_MAX_DAYS} days.` }
  const dow = new Date(date + 'T00:00:00Z').getUTCDay()

  let coachQ = svc.from('coaches').select('id, first_name, last_name').eq('is_active', true)
  if (coachId) coachQ = coachQ.eq('id', coachId)
  const { data: coaches } = await coachQ
  if (!coaches || coaches.length === 0) return { error: 'Coach not found.' }
  const ids = coaches.map((c: any) => c.id)
  const effMap = new Map<string, any>()
  // Only the asked pool's blocks; a legacy coach comes back with none for any
  // pool but the default, so their coach_availability hours are not offered there.
  await Promise.all(coaches.map(async (c: any) => { effMap.set(c.id, familyZones(await getEffectiveZones(svc, c.id, date, location), pools.all)) }))

  // holds: other families' fixed-class renewal holds (lib/fixed-classes).
  // book_trial_pending refuses a time inside one (lib/assessment-slot), so
  // offering it here meant the parent picked a time and was told it was gone
  // (found 2026-10-08). This family's own holds never keep it out.
  // inviteHeld: sessions a 1-on-2 invitation is waiting on read enrolled_count
  // 0 but are taken (lib/bookings/invite-holds), as on the /booking grid; the
  // chat offered them and could book an assessment over the invitation
  // (found 2026-10-15).
  const [availRes, offRes, sessRes, holds, inviteHeld] = await Promise.all([
    svc.from('coach_availability').select('coach_id, start_time, end_time').in('coach_id', ids).eq('day_of_week', dow).eq('is_active', true),
    svc.from('coach_time_off').select('coach_id, start_time, end_time, block_type').in('coach_id', ids).eq('date', date),
    svc.from('class_sessions').select('coach_id, start_time, end_time').in('coach_id', ids).eq('session_date', date).in('status', ['open', 'full']).gt('enrolled_count', 0),
    renewalHolds(svc, date, date, parentId),
    inviteHeldSessions(svc, { coachIds: ids, from: date, to: date }),
  ])
  const offBlocks: any[] = offRes.data || []
  // Interval-based: a lesson running 09:40–10:10 must hide the 09:45 slot too
  const toMinAi = (x: string) => { const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m }
  const busy = new Map<string, { s: number; e: number }[]>()
  for (const s of [...(sessRes.data || []), ...inviteHeld]) {
    const st = toMinAi(String(s.start_time))
    const en = (s as any).end_time ? toMinAi(String((s as any).end_time)) : st + 30
    if (!busy.has(s.coach_id)) busy.set(s.coach_id, [])
    busy.get(s.coach_id)!.push({ s: st, e: en })
  }
  const isBusy = (coachId: string, a: number, b: number) => (busy.get(coachId) || []).some(iv => a < iv.e && b > iv.s)
  // Paged and chunked (lib/db-paging): unpaged, a family past 1,000 rows lost
  // its newest bookings here, and every session id in one .in() is past what
  // the API takes.
  const { data: ownBookings } = await allRows(() => svc
    .from('bookings')
    .select('id, class_session_id, student_id, status')
    .eq('parent_id', parentId)
    .not('status', 'in', '("cancelled","pending_partner")')
    .order('id', { ascending: true }))
  const ownSessionIds = [...new Set(ownBookings.map((b: any) => b.class_session_id).filter(Boolean))] as string[]
  const ownTimes = new Map<string, string>()
  if (ownSessionIds.length) {
    const { data: ownSess } = await allRowsIn(ownSessionIds, chunk => svc
      .from('class_sessions')
      .select('id, coach_id, start_time')
      .in('id', chunk)
      .eq('session_date', date)
      .order('id', { ascending: true }))
    const stuIds = [...new Set((ownBookings || []).map((b: any) => b.student_id).filter(Boolean))]
    const { data: stus } = stuIds.length
      ? await svc.from('students').select('id, full_name').in('id', stuIds)
      : { data: [] }
    const stuMap = new Map((stus || []).map((x: any) => [x.id, x.full_name]))
    for (const sess of ownSess || []) {
      const bk = (ownBookings || []).find((b: any) => b.class_session_id === sess.id)
      ownTimes.set(`${sess.coach_id}|${String(sess.start_time).slice(0, 5)}`, String(stuMap.get(bk?.student_id) || 'your student'))
    }
  }

  const nowMins = getNowMinutesLA()
  const out: any[] = []
  for (const c of coaches) {
    const times: { time: string; label: string; pool?: string }[] = []
    const effC = effMap.get(c.id)
    const windows = effC && !effC.legacy
      ? effC.rows.filter((z: any) => z.zone_type === 'private')
      : (availRes.data || []).filter((a: any) => a.coach_id === c.id)
    for (const w of windows) {
      // A zone row carries its pool; a coach_availability row is the default pool's.
      const wPool = pools.multi ? { pool: pools.name((w as any).location_id) } : {}
      const [sh, sm] = String(w.start_time).slice(0, 5).split(':').map(Number)
      const [eh, em] = String(w.end_time).slice(0, 5).split(':').map(Number)
      let cur = sh * 60 + sm
      const endMin = eh * 60 + em
      while (cur + 30 <= endMin) {
        const t = `${String(Math.floor(cur / 60)).padStart(2, '0')}:${String(cur % 60).padStart(2, '0')}`
        const tEnd = `${String(Math.floor((cur + 30) / 60)).padStart(2, '0')}:${String((cur + 30) % 60).padStart(2, '0')}`
        // heldSeats with no course type: an assessment is never a fixed-class
        // course, so any overlapping hold takes the whole slot (as in
        // assessmentSlotError).
        if (!(dayDiff === 0 && cur <= nowMins + 30) && !isBusy(c.id, cur, cur + 30) && !isBlocked(offBlocks, c.id, t, tEnd)
          && !(heldSeats(holds, c.id, date, cur, cur + 30, '') > 0)) times.push({ time: t, label: formatTime12h(t), ...wPool })
        cur += SLOT_STEP_MINUTES
      }
    }
    const own = [...ownTimes.entries()]
      .filter(([k]) => k.startsWith(c.id + '|'))
      .map(([k, v]) => ({ time: k.split('|')[1], label: formatTime12h(k.split('|')[1]), already_booked_by_this_family_for: v }))
    if (times.length || own.length) out.push({ coach_id: c.id, coach: `${c.first_name} ${c.last_name}`, available_times: times, ...(own.length ? { this_familys_existing_bookings_at: own, note: 'Times in this_familys_existing_bookings_at are NOT free slots taken by others - they are THIS parent own existing bookings. Never suggest rebooking them or describe them as unavailable.' } : {}) })
  }
  // The pool is named only when families see pools; with one, location is
  // just the open pool the search was pinned to (searchPool).
  return { date, ...(location && pools.multi ? { pool: pools.name(location) } : {}), slots: out }
}

// Static, like every tool description: it sits in the cached prefix.
const LOCATION_INPUT = 'Optional pool id from POOLS (the value in brackets). Only when POOLS lists more than one pool: limits the result to that pool. Omitted = every pool; each time then names its pool.'

/* The tools a view-only family member's questions may use: looking up their
   lessons and swimmers, and handing over to the desk. No points, no
   booking, cancelling, moving or payment links. */
const VIEWER_TOOLS = new Set(['get_upcoming_lessons', 'get_lesson_history', 'get_my_students', 'escalate_to_human'])

const TOOLS = [
  {
    name: 'get_my_points',
    description: "Get the parent's points balance and lessons completed. If the result has booking_paused, a payment came back and the family owes arrears_points: nothing can be booked until that is paid, so never tell them the balance is available to spend. (Late-cancellation allowances no longer exist; any such field in the result is obsolete and must not be mentioned.)",
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_upcoming_lessons',
    description: "Get the parent's upcoming booked lessons, plus any lesson earlier today (started: true -- it has begun or already happened today). Always call this before cancelling or rescheduling so you have real booking ids.",
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_lesson_history',
    description: "Get the parent's 10 most recent past lessons.",
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'cancel_booking',
    description: 'Cancel one upcoming lesson more than 24 hours away. What the family gets follows the policies: a single lesson\'s points come back, a fixed-class lesson becomes a make-up voucher, a make-up returns its voucher. Lessons inside 24 hours cannot be cancelled with this tool. Only call AFTER the parent has explicitly confirmed cancelling this specific lesson in the conversation. booking_id must come from get_upcoming_lessons.',
    input_schema: {
      type: 'object',
      properties: { booking_id: { type: 'string', description: 'The booking id to cancel' } },
      required: ['booking_id'],
    },
  },
  {
    name: 'get_reschedule_link',
    description: 'Get a link that takes the parent to the booking page to reschedule one upcoming lesson. booking_id must come from get_upcoming_lessons.',
    input_schema: {
      type: 'object',
      properties: { booking_id: { type: 'string', description: 'The booking id to reschedule' } },
      required: ['booking_id'],
    },
  },
  {
    name: 'create_topup_link',
    description: 'Create a secure Stripe Checkout link for the parent to add points to their account. The parent completes payment themselves on Stripe. Never claim a payment has been made.',
    input_schema: {
      type: 'object',
      properties: {
        dollars: { type: 'integer', description: `Must be one of the amounts the website sells: ${TOPUP_PRESETS.join(', ')}. 1 dollar = 1 point. Any other figure is refused -- for a smaller amount the parent has to come to the front desk. Ignored when settle_arrears is true.` },
        settle_arrears: { type: 'boolean', description: 'Only when get_my_points says booking_paused: a link for exactly what the family owes (at least the smallest top-up; anything above the debt stays as points). Leave dollars out.' },
      },
      required: [],
    },
  },
  {
    name: 'get_my_students',
    description: "Get the parent's students with real student_id values, whether each has an assigned level, and whether they still need a Swim Assessment.",
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_trial_slots',
    description: `Get real available Swim Assessment time slots for a date (up to ${ASSESSMENT_MAX_DAYS} days ahead; the assessment is not limited to 14 days). Optionally filter by coach_id. Never invent availability; only present times returned by this tool.`,
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        coach_id: { type: 'string', description: 'Optional coach_id from a previous get_trial_slots result' },
        location: { type: 'string', description: LOCATION_INPUT },
      },
      required: ['date'],
    },
  },
  {
    name: 'book_trial_pending',
    description: `Reserve one Swim Assessment slot (pending payment) and get a secure payment link. Only call AFTER the parent has clearly confirmed this exact student, date and time in a LATER message. The slot is held ${TRIAL_HOLD_MINUTES} minutes; the booking is confirmed only after the parent pays.`,
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'From get_my_students' },
        coach_id: { type: 'string', description: 'From get_trial_slots' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'HH:MM 24h, from get_trial_slots' },
      },
      required: ['student_id', 'coach_id', 'date', 'time'],
    },
  },
  {
    name: 'get_group_classes',
    description: "Get real 1-on-4 group class availability for one student, automatically filtered to the student's level band. Pass date (YYYY-MM-DD) for that day's classes, or year+month to learn which dates that month have matching classes. Never invent group class times; only present what this tool returns.",
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'From get_my_students' },
        date: { type: 'string', description: 'YYYY-MM-DD for a single day' },
        year: { type: 'number', description: 'Calendar year, for month view' },
        month: { type: 'number', description: '1-12, for month view' },
        location: { type: 'string', description: LOCATION_INPUT },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'escalate_to_human',
    description: 'Flag this conversation for a human team member. Use when you cannot help, are uncertain, the parent is upset, or the request is outside your abilities.',
    input_schema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short reason for escalation' },
        summary: { type: 'string', description: "2-3 sentence handoff summary for the human team member, in the parent's language: who/what the parent is asking about, what they want, and where it got stuck. Be specific." },
      },
      required: ['reason', 'summary'],
    },
  },
]

export async function POST(req: NextRequest) {
  const cookieStore = await cookies()
  const supabaseAuth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll() { return cookieStore.getAll() }, setAll() {} } }
  )
  const { data: { user } } = await supabaseAuth.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const reqBody = await readJson(req)
  if (!reqBody) return badRequest()
  const { thread_id } = reqBody
  if (!thread_id) return NextResponse.json({ error: 'Missing thread_id' }, { status: 400 })

  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data: parent, role } = await familyOf(svc, user.id, 'id, email, first_name, preferred_language', { viewer: true })
  // A view-only family member (owner, 2026-10-23) may ask questions, but the
  // assistant does nothing for them: it only looks things up, and anything
  // that books, cancels, moves or pays is for the main account.
  const viewer = role === 'viewer'
  // Who is writing, by their own name: a second guardian or a view-only
  // member is not the main account (20-role test: the assistant and the
  // desk's alert both used the main account's name).
  const writerFirst = String(user.user_metadata?.first_name || '').trim()
  const deskName = role && role !== 'main' && writerFirst
    ? `${writerFirst} (${role === 'viewer' ? 'view-only' : 'second guardian'}, ${parent?.first_name || ''} family)`
    : parent?.first_name
  // 1-on-4 closed (lib/points GROUP_CLASSES_OPEN): the AI has no group-class tool.
  const offered = TOOLS.filter(t => GROUP_CLASSES_OPEN || t.name !== 'get_group_classes')
  const tools = viewer ? offered.filter(t => VIEWER_TOOLS.has(t.name)) : offered
  if (!parent) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { data: thread } = await svc
    .from('chat_threads').select('id, parent_id, mode, ai_context_from').eq('id', thread_id).single()
  if (!thread || thread.parent_id !== parent.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  let historyQuery = svc
    .from('chat_messages')
    .select('id, sender_type, body, metadata, created_at')
    .eq('thread_id', thread_id)
    .is('recalled_at', null) // a recalled reply is gone for the family, and for the AI
    .order('created_at', { ascending: false })
    .limit(12)
  // Hand-back-to-AI cutoff: earlier conversation (human-service segment) is invisible to the AI, like a fresh conversation
  if ((thread as any)?.ai_context_from) historyQuery = historyQuery.gte('created_at', (thread as any).ai_context_from)
  const { data: history } = await historyQuery
  let recent = (history || []).reverse()
  const lastMsg = recent[recent.length - 1]
  if ((thread as any)?.mode === 'human') {
    // The desk took the thread and may have forgotten to hand it back.
    // Owner, 2026-10-08: once the desk has been quiet for 30 minutes, the
    // family's next message goes to the AI again (lib/chat-handback.ts).
    const cutoff = lastMsg?.sender_type === 'parent'
      ? await autoHandBackIfIdle(svc, thread_id, lastMsg.created_at)
      : null
    // The desk's red dot for the family's message, set here now rather than
    // by the widget from the browser (audit F39, 2026-10-15).
    if (!cutoff) {
      await svc.from('chat_threads').update({ unread_by_admin: true }).eq('id', thread_id)
      return NextResponse.json({ ok: true, skipped: 'human_mode' })
    }
    // As after a manual hand-back, the AI starts from the family's new
    // message; the desk's conversation stays out of its context.
    recent = recent.filter((m: any) => String(m.created_at) >= cutoff)
  }
  if (!lastMsg || lastMsg.sender_type !== 'parent') {
    // Something else landed after the family's message (a payment notice):
    // no answer from here, so the desk sees it (was the widget's write).
    if (lastMsg) await svc.from('chat_threads').update({ unread_by_admin: true }).eq('id', thread_id)
    return NextResponse.json({ skipped: true })
  }
  const lang = replyLang(lastMsg.body, (parent as any).preferred_language)

  // Idempotent claim on the triggering message: if another invocation already
  // claimed it (duplicate client call / rapid resend), skip. Fails open if the
  // ai_handled column does not exist yet.
  const { data: msgClaim, error: claimErr } = await svc
    .from('chat_messages')
    .update({ ai_handled: true })
    .eq('id', lastMsg.id)
    .eq('ai_handled', false)
    .select('id')
  if (!claimErr && (!msgClaim || msgClaim.length === 0)) {
    return NextResponse.json({ skipped: true, reason: 'already handled' })
  }

  async function postAiMessage(body: string, escalated: boolean, metadata: Record<string, unknown> | null = null) {
    await svc.from('chat_messages').insert({ thread_id, sender_type: 'ai', body, ...(metadata ? { metadata } : {}) })
    const upd: Record<string, unknown> = {
      last_message_at: new Date().toISOString(),
      last_message_preview: body.slice(0, 120),
    }
    if (escalated) upd.unread_by_admin = true
    await svc.from('chat_threads').update(upd).eq('id', thread_id)
    // A hand-off to a person tells the desk by email and text (owner,
    // 2026-10-22), at most once per conversation every 30 minutes.
    if (escalated) {
      const { data: th } = await svc.from('chat_threads').select('escalation_summary').eq('id', thread_id).maybeSingle()
      const last = String((th as any)?.escalation_summary || '').split('\n\n').pop() || ''
      await alertDeskChat(svc, { threadId: thread_id, parentFirstName: deskName, reason: last.replace(/^\[[^\]]*\]\s*/, '') })
    }
  }

  // The per-parent fence (PARENT_PER_HOUR / PARENT_PER_DAY), after the claim so
  // a duplicate call for the same message is not counted twice. A table error
  // lets the message through (logged): a parent's support chat should not go
  // silent because a counter could not be written.
  {
    const key = keyHash('parent-chat', parent.id)
    const slots = await takeSlots(svc, [
      { scope: 'parent-chat-hour', key, max: PARENT_PER_HOUR, windowMs: 60 * 60 * 1000 },
      { scope: 'parent-chat-day', key, max: PARENT_PER_DAY, windowMs: 24 * 60 * 60 * 1000 },
    ])
    if (slots.result === 'error') console.error('[ai-reply] rate limit could not be counted; letting the message through')
    if (slots.result === 'limited') {
      // Told once per limit window: if this notice is already in the thread
      // within the window that refused (an hour, or a day for the daily cap),
      // further messages only flag the thread for the desk. Looking only at
      // the last 12 messages re-posted it after every 12 more (found
      // 2026-10-08). If the lookup fails, fall back to that recent window.
      const windowMs = slots.failed === 'parent-chat-day' ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000
      const { data: told, error: toldErr } = await svc
        .from('chat_messages')
        .select('id')
        .eq('thread_id', thread_id)
        .eq('sender_type', 'ai')
        .eq('metadata->>rate_limited', 'true')
        .gte('created_at', new Date(Date.now() - windowMs).toISOString())
        .limit(1)
      if (toldErr) console.error('[ai-reply] rate-limit notice lookup failed', toldErr)
      const lastOurs = [...recent].reverse().find(m => m.sender_type !== 'parent')
      const alreadyTold = toldErr
        ? lastOurs?.sender_type === 'ai' && !!lastOurs.metadata?.rate_limited
        : (told || []).length > 0
      if (alreadyTold) {
        await svc.from('chat_threads').update({ unread_by_admin: true }).eq('id', thread_id)
        return NextResponse.json({ ok: true, skipped: true, reason: 'rate_limited' })
      }
      await postAiMessage(CANNED.rateLimited[lang], true, { rate_limited: true })
      return NextResponse.json({ ok: true, escalated: true, limited: true })
    }
  }

  /* The assistant calls the family's own API routes with the family's
     cookie, so it must call the host the family is on. NEXT_PUBLIC_APP_URL
     looks to be the bare domain, which redirects to www, and fetch drops the cookie
     on a redirect to another host: the routes then saw nobody signed in and
     the assistant answered "system error" (found live 2026-10-22, asking it
     for group classes). */
  const origin = req.nextUrl.origin
  const cookieHeader = req.headers.get('cookie') || ''
  let escalate = false
  let cancelSucceededThisTurn = false
  let cancelAlreadyDoneThisTurn = false
  let trialBookSucceededThisTurn = false

  // The pools (POOLS in the prompt). Empty before the locations migration,
  // which reads as the one pool, the default.
  // As this family may book them: an invite-only pool the school never
  // scheduled them at reads as hidden (familyPools).
  const allLocs = await familyPools(svc, parent!.id)
  const pools: Pools = {
    multi: showLocations(allLocs),
    all: allLocs,
    active: activeLocations(allLocs),
    name: id => allLocs.find(l => l.id === (id || DEFAULT_LOCATION_ID))?.name || String(id || DEFAULT_LOCATION_ID),
  }
  // A tool's location input: an id from POOLS or, forgiving, a pool's name.
  // undefined = not given (or one pool, where there is nothing to choose);
  // null = given but not an open pool.
  function poolArg(raw: unknown): string | undefined | null {
    if (!pools.multi || raw == null || String(raw).trim() === '') return undefined
    const v = String(raw).trim().toLowerCase()
    const hit = pools.active.find(l => l.id.toLowerCase() === v || l.name.trim().toLowerCase() === v)
    return hit ? hit.id : null
  }
  const badPool = () => ({ error: `Unknown location. Use one of these pool ids: ${pools.active.map(l => l.id).join(', ')}.` })
  // The pool a slot or class search is narrowed to. With one pool open there
  // is no picker and poolArg gives undefined, which getEffectiveZones and
  // group-classes read as EVERY pool -- including one staff have already
  // painted hours at but not opened (a hidden Monrovia). The chat then offered
  // those times unlabelled, booked the assessment there, and with one pool no
  // email, SMS or dashboard line names it, so the family went to Brea (found
  // 2026-10-15). Pin the one open pool, as the booking page does
  // (booking/page.tsx: `locList.length === 1 ? locList[0].id : null`). Before
  // the locations migration there are no rows and nothing is narrowed.
  // poolArg itself stays as it is: other tools rely on undefined = no filter.
  const searchPool = (loc: string | undefined) =>
    loc ?? (!pools.multi && pools.active.length === 1 ? pools.active[0].id : undefined)

  // Backs trialBookingClaim (the reply guard below): is there an assessment
  // the reply could truthfully be talking about?
  async function trialBookingOnFile(kind: 'done' | 'state'): Promise<boolean> {
    const { data: rows } = await svc.from('bookings')
      .select('class_session_id, created_at')
      .eq('parent_id', parent!.id).eq('is_trial', true)
      .in('status', ['pending_payment', 'confirmed'])
    if (!rows?.length) return false
    if (kind === 'done') {
      const since = Date.now() - 60 * 60 * 1000
      if (rows.some((r: { created_at: string | null }) => r.created_at && new Date(r.created_at).getTime() >= since)) return true
      // "Yes, I booked Emma's assessment for Oct 20" a day later, or about
      // one the family booked on the site, is still true: fall through to
      // "is one coming up" (found 2026-10-15 in review).
    }
    const ids = [...new Set(rows.map((r: { class_session_id: string | null }) => r.class_session_id).filter(Boolean))] as string[]
    if (!ids.length) return false
    const { data: upcoming } = await svc.from('class_sessions')
      .select('id').in('id', ids).gte('session_date', getTodayLA()).limit(1)
    return !!upcoming?.length
  }

  // Backs claimsCompletedCancellation (the reply guard below) the same way.
  // cancelSucceededThisTurn only knows this request, so on the turn after a
  // real cancellation -- "So I got my points back?" "Yes, Kayden's Oct 16
  // lesson was cancelled and the 65 points were returned" -- the true answer
  // was replaced with "nothing has been changed" (found 2026-10-15). A lesson
  // of this family cancelled in the last day -- here, on the dashboard or by
  // the school -- is one the reply can truthfully be about. A lookup error
  // reads as "none", so the guard still stops the claim.
  async function cancellationOnFile(): Promise<boolean> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { data: rows, error } = await svc.from('bookings')
      .select('id')
      .eq('parent_id', parent!.id).eq('status', 'cancelled')
      .gte('cancelled_at', since)
      .limit(1)
    if (error) console.error('[ai-reply guard] cancellation lookup failed', error)
    return !!rows?.length
  }

  // ---------- helpers used by multiple tools ----------
  type LessonBooking = {
    id: string; student_id: string; class_session_id: string; status: string
    partner_booking_id: string | null; points_charged: number | null; is_trial: boolean
    lesson_group_id: string | null; voucher_id: string | null; fixed_class_id: string | null
  }
  type LessonSession = { id: string; session_date: string; start_time: string; end_time: string; coach_id: string; course_type_id: string; location_id?: string | null }
  // What cancelling this lesson now would do, in the words of
  // lib/bookings/cancel.ts (docs/fixed-class-spec.md). The model used to see
  // only "cancellable_online" and could not tell a fixed-class lesson (leave ->
  // voucher, no points back), a make-up (voucher back, or spent inside 24h), a
  // 1-on-2 shared with another family (both families cancelled; inside 24h not
  // online at all) or a sibling 1-on-2 (both children's grace) from a single
  // lesson (found 2026-10-08). The button names are the dashboard's own, in the
  // language the parent is writing in.
  function cancelRule(r: {
    kind: 'single' | 'fixed_class' | 'make_up' | 'assessment'
    slug: string; status: string; started: boolean; late: boolean
    shared: boolean; siblings: boolean; kidNames: string[]; graceUsedBy: string[]
  }): string {
    if (r.kind === 'assessment') return "A Swim Assessment can't be cancelled or moved online; the team handles it (escalate_to_human)."
    if (r.started) return 'This lesson has already started or happened today; it can no longer be cancelled.'
    if (r.status !== 'confirmed') return 'This lesson cannot be cancelled online; the team can help (escalate_to_human).'
    // Where the button is, in the app and on the website (20-role test: "the
    // dashboard" read as 首頁, where the app has no lesson list).
    const late = (key: string) => `the button "${translate(lang, key)}" (in the app: the 課表 / Schedule tab -> tap the lesson -> at the bottom of its sheet; on the website: My Dashboard's lesson list)`
    if (!r.late) {
      if (r.kind === 'make_up') return 'More than 24 hours ahead: cancelling gives the make-up voucher back to the family (same dates; extended to 7 days from today if fewer are left). No points are involved. A make-up cannot be rescheduled.'
      if (r.kind === 'fixed_class') {
        if (r.slug === '1on2' && (r.shared || !r.siblings)) return 'Fixed-class 1-on-2 that cannot be turned into a make-up voucher online; the team handles it (escalate_to_human).'
        return `More than 24 hours ahead: this is LEAVE from a fixed class. The points are NOT returned; the lesson becomes a make-up voucher${r.siblings ? ' for both children' : ''}, for a make-up dated within ${LEAVE_WINDOW_DAYS} days before or after this lesson. A fixed-class lesson cannot be rescheduled.`
      }
      if (r.shared) return 'More than 24 hours ahead: this 1-on-2 is shared with ANOTHER family and is one lesson, so cancelling cancels it for BOTH families and both get their points back in full. Tell the parent this before they confirm.'
      if (r.siblings) return `More than 24 hours ahead: both children's seats (${r.kidNames.join(' & ')}) are one lesson and are cancelled together; the points for both come back in full.`
      return 'More than 24 hours ahead: cancelling returns the points in full (or the parent can reschedule).'
    }
    // Inside 24 hours. The chat itself never cancels these.
    if (r.kind === 'make_up') return `Inside 24 hours: cancelling SPENDS the make-up voucher (nothing comes back, and the monthly grace does not apply). The parent can still do it with ${late('dash.up.cancelLate')}; this chat cannot.`
    if (r.shared) return 'Inside 24 hours, shared with another family: it cannot be cancelled online at all; the parent must contact the team (escalate_to_human).'
    if (r.slug === '1on2' && !r.siblings) return 'Inside 24 hours: this 1-on-2 cannot be cancelled online; the team handles it (escalate_to_human).'
    const who = r.siblings ? `BOTH children's (${r.kidNames.join(' & ')})` : `${r.kidNames[0] || 'the child'}'s`
    if (r.graceUsedBy.length) return `Inside 24 hours: the points are not returned, and the grace of this lesson's month is already used by ${r.graceUsedBy.join(' & ')}, so it cannot be cancelled online. Offer to pass it to the team.`
    return `Inside 24 hours: the points are not returned. The parent can use ${who} monthly grace with ${late(r.kind === 'fixed_class' ? 'dash.up.leaveLate' : 'dash.up.cancelLate')}: the lesson becomes a make-up voucher valid 4 weeks (not points). This chat cannot do it.`
  }

  async function fetchLessonRows(pastNotFuture: boolean) {
    // Paged and ordered by id: one unpaged read stops at 1,000 rows without a
    // word, and the rows it dropped were whichever the database returned last
    // -- the assistant could then tell a family they had no lesson when they
    // did. The session lookup is chunked for the same reason (lib/db-paging).
    const { data: bookings } = await allRows(() => svc
      .from('bookings')
      // lesson_group_id and voucher_id ride along for get_reschedule_link: a
      // 60-minute lesson needs its group id on the booking page, and a make-up
      // cannot be moved at all (found 2026-10-07). fixed_class_id: what a
      // cancellation does depends on it (cancelRule above).
      .select('id, student_id, class_session_id, status, partner_booking_id, points_charged, is_trial, lesson_group_id, voucher_id, fixed_class_id')
      .eq('parent_id', parent!.id)
      // Only lessons the family actually holds (found 2026-10-07). A cart item
      // (in_cart) or a hold waiting on Stripe (pending_payment) is not a booked
      // lesson yet: listing one as "upcoming" let the model offer to cancel a
      // cart item, which the server refuses.
      .not('status', 'in', '("cancelled","pending_partner","in_cart","pending_payment")')
      .order('id', { ascending: true }))
    const rows = bookings as LessonBooking[]
    if (!rows.length) return []
    const sessionIds = [...new Set(rows.map(b => b.class_session_id).filter(Boolean))] as string[]
    const { data: sessionData } = await allRowsIn(sessionIds, chunk => svc
      .from('class_sessions')
      // location_id only once a second pool is open: it is set by the
      // database (the class_sessions trigger), and with one pool the model is
      // not told about pools at all.
      .select('id, session_date, start_time, end_time, coach_id, course_type_id' + (pools.multi ? ', location_id' : ''))
      .in('id', chunk)
      .order('id', { ascending: true }))
    const sessions = sessionData as LessonSession[]
    const sMap = new Map(sessions.map(s => [s.id, s]))
    const coachIds = [...new Set(sessions.map(s => s.coach_id).filter(Boolean))]
    const ctIds = [...new Set(sessions.map(s => s.course_type_id).filter(Boolean))]
    const studentIds = [...new Set(rows.map(b => b.student_id).filter(Boolean))]
    const [coachRes, ctRes, stuRes] = await Promise.all([
      coachIds.length ? svc.from('coaches').select('id, first_name, last_name').in('id', coachIds) : Promise.resolve({ data: [] }),
      ctIds.length ? svc.from('course_types').select('id, name, slug').in('id', ctIds) : Promise.resolve({ data: [] }),
      studentIds.length ? svc.from('students').select('id, full_name').in('id', studentIds) : Promise.resolve({ data: [] }),
    ])
    const cMap = new Map(((coachRes.data || []) as { id: string; first_name: string; last_name: string }[]).map(c => [c.id, c]))
    const ctMap = new Map(((ctRes.data || []) as { id: string; name: string; slug: string }[]).map(c => [c.id, c]))
    const stuMap = new Map(((stuRes.data || []) as { id: string; full_name: string }[]).map(x => [x.id, x]))
    const slugOf = (s: LessonSession) => ctMap.get(s.course_type_id)?.slug || ''

    // One entry per LESSON, as the dashboard shows it (found 2026-10-08): the
    // two halves of a 60-minute lesson used to reach the model as two 30-minute
    // lessons ("you have two lessons on Thursday"; "cancel the 9:40 one" took
    // the whole hour), and the two seats of a sibling 1-on-2 as two lessons.
    // Keyed like the dashboard: a 60-minute group (both children when it is a
    // 1-on-2), else a 1-on-2 session, else the booking itself.
    type Part = { b: LessonBooking; s: LessonSession }
    const groups = new Map<string, Part[]>()
    for (const b of rows) {
      const s = sMap.get(b.class_session_id)
      if (!s) continue
      const slug = slugOf(s)
      const key = b.lesson_group_id
        ? 'G|' + b.lesson_group_id + (slug === '1on2' ? '' : '|' + b.student_id)
        : slug === '1on2' && !b.is_trial ? 'S|' + b.class_session_id : 'B|' + b.id
      const g = groups.get(key) || []
      g.push({ b, s })
      groups.set(key, g)
    }
    const toMin = (x: string) => { const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m }
    const startKey = (s: LessonSession) => `${s.session_date} ${String(s.start_time).slice(0, 5)}`

    const kept: { g: Part[]; mins: number; earlierToday: boolean }[] = []
    for (const g of groups.values()) {
      g.sort((x, y) => startKey(x.s).localeCompare(startKey(y.s)))
      const s = g[0].s
      // Judged by when the lesson STARTS, as cancelLesson judges it.
      const mins = minutesUntilSession(s.session_date, s.start_time)
      // Today's lesson that has already started is still "today" to a parent
      // asking what is on today. It was in neither list, so the assistant
      // answered "no lessons today" on a morning with one. It rides with the
      // upcoming list, flagged, and never counts as cancellable.
      const earlierToday = mins < 0 && s.session_date === getTodayLA()
      if (pastNotFuture ? (mins >= 0 || earlierToday) : (mins < 0 && !earlierToday)) continue
      kept.push({ g, mins, earlierToday })
    }

    // A 1-on-2 is shared with another family when a seat links across, or --
    // as cancelLesson decides it -- when another family holds a confirmed seat
    // in the same session (a desk-made pair may carry no link).
    const pairSessions = [...new Set(kept
      .filter(k => slugOf(k.g[0].s) === '1on2')
      .flatMap(k => k.g.map(x => x.s.id)))]
    const otherFamilySessions = new Set<string>()
    if (!pastNotFuture && pairSessions.length) {
      const { data: seats } = await allRowsIn(pairSessions, chunk => svc
        .from('bookings')
        .select('id, class_session_id')
        .in('class_session_id', chunk)
        .neq('parent_id', parent!.id)
        .eq('status', 'confirmed')
        .order('id', { ascending: true }))
      for (const x of seats as { class_session_id: string }[]) otherFamilySessions.add(x.class_session_id)
    }

    // Whose monthly grace is spent already -- only asked when a lesson is
    // inside 24 hours, the one case it decides.
    const lateKids = !pastNotFuture
      ? [...new Set(kept.filter(k => !k.earlierToday && k.mins < CANCEL_LOCK_MINUTES).flatMap(k => k.g.map(x => x.b.student_id)).filter(Boolean))]
      : []
    // The pass counts in the lesson's month (owner, 2026-12-01, 決定 14):
    // a lesson inside 24 hours may be next month's.
    const lateMonths = [...new Set(kept.filter(k => !k.earlierToday && k.mins < CANCEL_LOCK_MINUTES).map(k => k.g[0].s.session_date.slice(0, 8) + '01'))]
    const graceByMonth = new Map<string, Set<string>>()
    if (lateKids.length && !pastNotFuture) for (const m of lateMonths) graceByMonth.set(m, await graceUsedThisMonth(svc, lateKids, m))
    const graceUsedIn = (date: string) => graceByMonth.get(date.slice(0, 8) + '01') || new Set<string>()
    const nameOf = (id: string) => stuMap.get(id)?.full_name || 'Unknown'

    const out = []
    for (const { g, mins, earlierToday } of kept) {
      const b = g[0].b
      const s = g[0].s
      const last = g[g.length - 1].s
      const coach = cMap.get(s.coach_id)
      const ct = ctMap.get(s.course_type_id)
      const slug = slugOf(s)
      const kidIds = [...new Set(g.map(x => x.b.student_id).filter(Boolean))]
      const kidNames = kidIds.map(nameOf).sort((x, y) => x.localeCompare(y))
      const kind = b.is_trial ? 'assessment' as const : b.voucher_id ? 'make_up' as const : b.fixed_class_id ? 'fixed_class' as const : 'single' as const
      const shared = slug === '1on2' && g.some(x => !!x.b.partner_booking_id || otherFamilySessions.has(x.s.id))
      const siblings = slug === '1on2' && kidIds.length > 1
      const late = mins < CANCEL_LOCK_MINUTES
      out.push({
        booking_id: b.id,
        student: kidNames.join(' & '),
        // An assessment sits on a 1-on-1 course type; without this the
        // assistant told a parent their Swim Assessment was a private lesson.
        course: b.is_trial ? 'Swim Assessment' : (ct?.name || 'Lesson'),
        course_slug: b.is_trial ? 'assessment' : slug,
        // single = booked one at a time; fixed_class = part of a weekly fixed
        // class (固定班); make_up = booked with a make-up voucher (補課).
        kind,
        minutes: toMin(last.end_time) - toMin(s.start_time),
        ...(slug === '1on2' ? { shared_with_other_family: shared, ...(siblings ? { both_children_of_this_family: true } : {}) } : {}),
        coach: coach ? `${coach.first_name} ${coach.last_name}` : 'TBD',
        ...(pools.multi ? { pool: pools.name(s.location_id) } : {}),
        date: s.session_date,
        time: `${formatTime12h(s.start_time.slice(0, 5))} - ${formatTime12h(last.end_time.slice(0, 5))}`,
        status: b.status,
        minutes_until: mins,
        ...(earlierToday ? { started: true } : {}),
        // Whether THIS chat's cancel_booking can do it (24 hours or more
        // ahead, as lib/bookings/cancel.ts draws the line).
        cancellable_online: !earlierToday && !late && !b.is_trial,
        ...(!pastNotFuture ? {
          if_cancelled_now: cancelRule({
            kind, slug, status: b.status, started: earlierToday, late, shared, siblings, kidNames,
            graceUsedBy: kidIds.filter(id => graceUsedIn(s.session_date).has(id)).map(nameOf),
          }),
        } : {}),
        _ids: g.map(x => x.b.id),
        _session: s,
        _booking: b,
      })
    }
    out.sort((a, b) => (a.date + ' ' + String(a._session.start_time).slice(0, 5)).localeCompare(b.date + ' ' + String(b._session.start_time).slice(0, 5)))
    return out
  }

  // Any booking id of the lesson finds it: the model may still hold the
  // second half's id from an earlier turn.
  async function loadOwnedUpcoming(bookingId: string) {
    const rows = await fetchLessonRows(false)
    return rows.find(r => r._ids.includes(bookingId)) || null
  }

  function pub(rows: any[]) {
    return rows.map(({ _session, _booking, _ids, ...rest }) => rest)
  }

  // ---------- tool executor ----------
  async function runTool(name: string, input: any): Promise<any> {
    if (name === 'get_group_classes' && !GROUP_CLASSES_OPEN) return { error: 'Group classes are not offered right now.' }
    if (viewer && !VIEWER_TOOLS.has(name)) return { error: 'This family member can only view. Booking, cancelling, rescheduling, points and payments are for the main account holder.' }
    if (name === 'get_my_points') {
      const w = await walletSummary(svc, parent!.id)
      // Arrears (found 2026-10-15): after a bank return or a dispute the
      // purchased side is negative, and the total can still read positive on
      // bonus points (-40 + 85 = 45). Every booking is refused then
      // (WalletInArrears), but the assistant only saw "45 points" and told
      // the family so. It now sees the debt and that booking is paused.
      const paused = w.arrears > 0
      return {
        ...(paused ? {
          booking_paused: true,
          arrears_points: w.arrears,
          note: `Booking is PAUSED: a payment did not clear (bank return or dispute), so the family owes ${w.arrears} points. No points can be spent and nothing can be booked until that is paid; balance_points is NOT spendable. Explain this kindly, point to the "Pay $... by card" button on the points card of their Dashboard, or offer create_topup_link with settle_arrears: true. If the parent says the payment was fine or disputes it, escalate_to_human.`,
        } : {}),
        balance_points: w.balance,
        balance_dollars: w.balance,
        bonus_points: w.balanceGranted,
        // LA calendar day, not the UTC slice -- a grant made after 5pm Pacific
        // was quoted a day late (found 2026-10-05).
        next_bonus_expiry: w.grantedNextExpiry
          ? `${w.grantedNextExpiry.points} bonus points expire on ${formatDateLA(new Date(w.grantedNextExpiry.date))}`
          : null,
        lessons_completed: w.lessonsCompleted,
      }
    }

    if (name === 'get_upcoming_lessons') {
      return pub(await fetchLessonRows(false))
    }

    if (name === 'get_lesson_history') {
      const rows = await fetchLessonRows(true)
      return pub(rows.reverse().slice(0, 10))
    }

    if (name === 'cancel_booking') {
      const row = await loadOwnedUpcoming(String(input.booking_id || ''))
      if (!row) return { error: 'Booking not found among your upcoming lessons.' }
      if (row.course_slug === 'assessment') {
        escalate = true
        return { error: "A Swim Assessment can't be cancelled online. The conversation has been flagged for a team member." }
      }
      if (!row.cancellable_online) {
        escalate = true
        // What applies to THIS lesson (cancelRule): a make-up spends its
        // voucher, a shared 1-on-2 cannot be cancelled online, a sibling
        // 1-on-2 uses both children's grace, a fixed class "takes leave". It
        // used to describe the single-lesson grace for every lesson, under a
        // button name the dashboard does not have (found 2026-10-08).
        return { error: `This tool cannot cancel this lesson. ${row.if_cancelled_now || ''} The conversation has also been flagged for a team member.` }
      }
      // cancelLesson, not the half-cancel: a 60-minute lesson is two booking
      // rows, and cancelling one of them while saying "done" left a coach
      // holding thirty minutes and half the points unrefunded.
      const result = await cancelLesson(svc, row.booking_id, parent!.id)
      // 409 means two different things. Half an hour left standing is not
      // "already cancelled" -- it needs a person, and saying otherwise would
      // send the family away believing a lesson is gone that is not.
      if (result.remainingBookingIds && result.remainingBookingIds.length > 0) {
        escalate = true
        return { error: 'Only part of this 60-minute lesson could be cancelled. The conversation has been flagged for a team member.' }
      }
      // By the reason, not the status alone (found 2026-10-07): cancelLesson
      // answers 409 for other refusals too, and "already cancelled" was then
      // passed on for a lesson that was still booked.
      if (result.status === 409 && result.error === 'Already cancelled') {
        // True, and the model may say so: not a claim the guard should stop.
        cancelAlreadyDoneThisTurn = true
        return { error: 'This lesson was already cancelled. No further action was taken.' }
      }
      if (result.status === 409) {
        escalate = true
        return { error: `This lesson could not be cancelled online (${result.error || 'refused'}). Nothing was changed. The conversation has been flagged for a team member.` }
      }
      if (!result.ok) {
        escalate = true
        return { error: 'Cancellation failed. The conversation has been flagged for a team member.' }
      }
      // Verify against the database before reporting success
      const { data: check } = await svc
        .from('bookings').select('status').eq('id', row.booking_id).single()
      if (!check || check.status !== 'cancelled') {
        escalate = true
        return { error: 'Cancellation could not be verified. The conversation has been flagged for a team member.' }
      }
      cancelSucceededThisTurn = true
      return {
        success: true,
        cancelled: { student: row.student, course: row.course, date: row.date, time: row.time },
        // Every other row that went with it: the second half of an hour, a
        // sibling's seat in a 1-on-2, the other family's seat. Not all of
        // them are partners, so it does not claim they are.
        also_cancelled: result.cancelledBookingIds.length - 1,
        // What the family got for it (docs/fixed-class-spec.md): points back
        // for a single lesson, a make-up voucher for a fixed-class lesson or a
        // late cancellation on the month's grace, or the voucher back for a
        // make-up lesson.
        points_refunded: result.pointsRefunded ?? 0,
        make_up_voucher: result.voucher ? { course: result.voucher.course_slug, minutes: result.voucher.minutes, use_by: result.voucher.expires_on, usable_from: result.voucher.usable_from ?? null } : null,
        voucher_returned: result.outcome === 'restore',
      }
    }

    if (name === 'get_reschedule_link') {
      const row = await loadOwnedUpcoming(String(input.booking_id || ''))
      if (!row) return { error: 'Booking not found among your upcoming lessons.' }
      // A fixed-class lesson is not moved: the family takes leave (cancel)
      // and books the make-up with the voucher that gives them.
      {
        // A leave voucher is NOT the four-week kind: its make-up has to fall
        // within LEAVE_WINDOW_DAYS either side of the missed lesson. The text
        // said "within four weeks", which the model passed on (found 2026-10-05).
        if (row._booking.fixed_class_id) return { error: `This lesson is part of a fixed weekly class and cannot be rescheduled. Taking leave at least 24 hours ahead turns it into a make-up voucher for a make-up dated within ${LEAVE_WINDOW_DAYS} days before or after this lesson; it can be booked right away. (Inside 24 hours, leave uses the child's monthly grace and that voucher lasts 4 weeks.)` }
      }
      // A make-up lesson (booked with a voucher) is not moved either; the
      // booking route refused it only after the parent had picked a new time
      // (found 2026-10-07). Cancelling it in time gives the voucher back.
      if (row._booking.voucher_id) {
        return { error: 'This is a make-up lesson booked with a make-up voucher, and make-up lessons cannot be rescheduled. If the family cancels it at least 24 hours ahead, the make-up voucher goes back to their account and they can book another time with it from their dashboard.' }
      }
      // A 60-minute lesson shared with another family has no online path that
      // moves both halves and both families together; the dashboard sends it
      // to the desk too.
      if (row._booking.lesson_group_id && row._booking.partner_booking_id) {
        escalate = true
        return { error: 'This 60-minute lesson is shared with another family and cannot be moved online. The conversation has been flagged for a team member, who will arrange the new time.' }
      }
      if (row.course_slug === 'assessment') {
        escalate = true
        return { error: "A Swim Assessment can't be moved online. The conversation has been flagged for a team member." }
      }
      if (!row.cancellable_online) {
        escalate = true
        return { error: 'This lesson starts within 24 hours and cannot be rescheduled online. The conversation has been flagged for a team member.' }
      }
      const b = row._booking
      const partnerParam = b.partner_booking_id ? `&reschedule_partner_booking_id=${b.partner_booking_id}` : ''
      // A 60-minute lesson: the booking page switches to hour mode only when it
      // is given the group id (as the dashboard's own link does). Without it
      // the parent was shown 30-minute times and refused after picking one
      // (found 2026-10-07).
      const groupParam = b.lesson_group_id ? `&reschedule_group_id=${b.lesson_group_id}` : ''
      // The lesson's own pool, so the booking page can open there (lib/locations
      // locationParam); only once there is more than one.
      const locParam = pools.multi && row._session.location_id ? `&location=${encodeURIComponent(row._session.location_id)}` : ''
      const url = `${origin}/booking?reschedule_booking_id=${b.id}&reschedule_slug=${row.course_slug}&reschedule_student_id=${b.student_id}${partnerParam}${groupParam}${locParam}`
      return { url, note: 'The current lesson is only cancelled after the parent confirms the new time on the booking page.' }
    }

    if (name === 'create_topup_link') {
      // Paying off arrears: the checkout route works out the amount from the
      // wallet, as the dashboard's "Pay $X by card" does (found 2026-10-15:
      // the chat could only offer a preset pack).
      if (input.settle_arrears === true) {
        const res = await fetch(`${origin}/api/stripe/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: cookieHeader },
          body: JSON.stringify({ settleArrears: true }),
        })
        const data = await res.json().catch(() => ({}))
        if (data?.error === 'NO_ARREARS') return { error: 'This family owes nothing; booking is not paused. Use dollars with one of the preset amounts instead.' }
        if (!res.ok || !data?.url) {
          escalate = true
          return { error: 'Could not create a payment link. The conversation has been flagged for a team member.' }
        }
        return { url: data.url, settles_arrears: true, note: 'Paying this clears what the family owes; booking opens again as soon as the payment succeeds. Never say it has been paid.' }
      }
      const dollars = Math.floor(Number(input.dollars))
      // The chat sells exactly what the website sells. It used to accept any
      // figure from $50 up, which quietly undercut the storefront: a parent who
      // asked here could buy $200 while the page offered nothing below $650.
      // Small amounts are a front-desk conversation now, not a chat one.
      if (!(TOPUP_PRESETS as readonly number[]).includes(dollars))
        return { error: `The amount must be one of ${TOPUP_PRESETS.join(', ')} dollars. For any other amount, ask the parent to come to the front desk.` }
      const res = await fetch(`${origin}/api/stripe/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookieHeader },
        body: JSON.stringify({ points: dollars }),
      })
      const data = await res.json().catch(() => ({}))
      // A family with nobody assessed yet is not an error to escalate -- it is
      // the answer to their question, and the assistant should give it.
      if (data?.error === 'NEEDS_ASSESSMENT')
        return { error: 'This family has no assessed swimmer yet, so points would sit unused. Tell them to book a Swim Assessment first and offer to help with that.' }
      if (data?.error === 'ASSESSMENT_PENDING')
        return { error: 'This family has a Swim Assessment booked but nobody has finished one yet. Points can be added online once the assessment is done and the swimmer has a level (owner rule) -- tell them that, kindly; the front desk can also help.' }
      if (!res.ok || !data?.url) {
        escalate = true
        return { error: 'Could not create a payment link. The conversation has been flagged for a team member.' }
      }
      return { url: data.url, points: dollars, price: `$${dollars.toLocaleString('en-US')}` }
    }

    if (name === 'get_my_students') {
      const { data: studs } = await svc
        .from('students')
        .select('id, full_name, current_level, trial_used_at, date_of_birth')
        .eq('parent_id', parent!.id)
        // A swimmer the family or the desk has deactivated is not one to
        // offer (adaptive-swim intake lists these as choices, 2026-10-08).
        .neq('is_active', false)
      const ids = (studs || []).map((s: any) => s.id)
      // Age in whole years on today's LA date, so the assistant never has to
      // ask a signed-in family for something the account already holds.
      const today = getTodayLA()
      const ageOf = (dob: string | null) => {
        if (!dob) return null
        const [y, m, d] = String(dob).slice(0, 10).split('-').map(Number)
        const [ty, tm, td] = today.split('-').map(Number)
        if (!y || !m || !d) return null
        return ty - y - ((tm < m || (tm === m && td < d)) ? 1 : 0)
      }
      const { data: trialCreds } = ids.length
        ? await svc.from('lesson_credits').select('student_id').in('student_id', ids).eq('is_trial', true).eq('used_credits', 0)
        : { data: [] }
      const { data: activeTrials } = ids.length
        ? await svc.from('bookings').select('student_id').in('student_id', ids).eq('is_trial', true).neq('status', 'cancelled')
        : { data: [] }
      const credSet = new Set((trialCreds || []).map((c: any) => c.student_id))
      const activeSet = new Set((activeTrials || []).map((b: any) => b.student_id))
      return (studs || []).map((s: any) => {
        const hasCredit = s.current_level == null && credSet.has(s.id) && !activeSet.has(s.id)
        return {
          student_id: s.id,
          name: s.full_name,
          age: ageOf(s.date_of_birth),
          has_assigned_level: s.current_level != null,
          has_prepaid_assessment_credit: hasCredit,
          needs_assessment: s.current_level == null && (!s.trial_used_at || hasCredit),
        }
      })
    }

    if (name === 'get_trial_slots') {
      const date = String(input.date || '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'date must be YYYY-MM-DD.' }
      const location = poolArg(input.location)
      if (location === null) return badPool()
      return await getTrialSlots(svc, date, input.coach_id ? String(input.coach_id) : undefined, parent!.id, pools, searchPool(location))
    }

    if (name === 'get_group_classes') {
      const studentId = String(input.student_id || '')
      const date = input.date ? String(input.date) : ''
      const year = input.year ? String(input.year) : ''
      const month = input.month ? String(input.month) : ''
      if (!studentId) return { error: 'student_id required. Call get_my_students first.' }
      const location = poolArg(input.location)
      if (location === null) return badPool()
      const { data: owned } = await svc
        .from('students').select('id, current_level').eq('id', studentId).eq('parent_id', parent!.id).single()
      if (!owned) return { error: 'Student not found on this account. Call get_my_students for real ids.' }
      let qs = ''
      if (date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'date must be YYYY-MM-DD.' }
        qs = `date=${date}`
      } else if (year && month) {
        qs = `year=${year}&month=${month}`
      } else {
        return { error: 'Provide date (YYYY-MM-DD) or year+month.' }
      }
      // location is passed on for the route to use, and the answer is also
      // narrowed here, so it holds whether or not the route filters by pool.
      // With one pool open, the route is asked for that pool only (searchPool).
      const askPool = searchPool(location)
      const res = await fetch(`${origin}/api/bookings/group-classes?student_id=${studentId}&${qs}${askPool ? `&location=${encodeURIComponent(askPool)}` : ''}`, { headers: { cookie: cookieHeader } })
      const data = await res.json().catch(() => ({} as any))
      if (!res.ok) return { error: data.error || 'Could not load group classes.' }
      if (!pools.multi) return data
      // Day: each class takes the pool of the coach's group zone around it.
      if (date && Array.isArray(data.classes)) {
        const coachIds = [...new Set(data.classes.map((c: any) => String(c.coach_id)))] as string[]
        const effs = new Map(await Promise.all(coachIds.map(async id => [id, await getEffectiveZones(svc, id, date)] as const)))
        data.classes = data.classes
          .map((c: any) => ({ c, loc: poolOfTime(effs.get(String(c.coach_id)), 'group', c.time, c.end_time) }))
          .filter((x: any) => zoneAtLocation({ location_id: x.loc }, location))
          .map((x: any) => ({ ...x.c, pool: pools.name(x.loc) }))
      }
      // Month: the route's dates are for every pool; keep the ones with a
      // group block for this swimmer's band at the asked pool. Resolved as
      // getEffectiveZones does: that day's own rows replace the weekly ones,
      // and a closed row closes the day at every pool.
      if (!date && location && Array.isArray(data.dates) && data.dates.length) {
        const level = owned.current_level == null ? null : Number(owned.current_level)
        const { data: zr } = await svc.from('coach_availability_zones')
          .select('coach_id, zone_type, kind, weekday, override_date, group_level_min, group_level_max, location_id')
          .or(`kind.eq.weekly,and(kind.eq.date,override_date.gte.${data.dates[0]},override_date.lte.${data.dates[data.dates.length - 1]})`)
        const byCoach = new Map<string, any[]>()
        for (const r of zr || []) byCoach.set(r.coach_id, [...(byCoach.get(r.coach_id) || []), r])
        const band = (r: any) => r.group_level_min == null || r.group_level_max == null || (level != null && level >= r.group_level_min && level <= r.group_level_max)
        data.dates = data.dates.filter((ds: string) => {
          const dow = new Date(ds + 'T00:00:00').getDay()
          for (const rows of byCoach.values()) {
            const dateRows = rows.filter(r => r.kind === 'date' && r.override_date === ds)
            const picked = dateRows.length > 0 ? dateRows : rows.filter(r => r.kind === 'weekly' && r.weekday === dow)
            if (picked.some(r => r.zone_type === 'closed')) continue
            if (picked.some(r => r.zone_type === 'group' && band(r) && zoneAtLocation(r, location))) return true
          }
          return false
        })
      }
      return location ? { ...data, pool: pools.name(location) } : data
    }

    if (name === 'book_trial_pending') {
      const studentId = String(input.student_id || '')
      const coachId = String(input.coach_id || '')
      const date = String(input.date || '')
      const time = String(input.time || '')
      if (!studentId || !coachId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
        return { error: 'Missing or invalid fields. Ids must come from get_my_students / get_trial_slots.' }
      const { data: owned } = await svc
        .from('students').select('id, full_name').eq('id', studentId).eq('parent_id', parent!.id).single()
      if (!owned) return { error: 'Student not found on this account. Call get_my_students for real ids.' }
      // Where the assessment will be, for the parent's recap: the pool of the
      // coach's private block at that time (the lesson itself gets it from the
      // class_sessions trigger, the same way).
      const [th, tm] = time.split(':').map(Number)
      const endHm = `${String(Math.floor((th * 60 + tm + 30) / 60)).padStart(2, '0')}:${String((th * 60 + tm + 30) % 60).padStart(2, '0')}`
      // A time at a pool families cannot see is refused here too, not only
      // left out of get_trial_slots (found 2026-10-15): the booking routes do
      // not check the pool, and with one pool nothing would tell the family
      // where to go.
      const slotPool = allLocs.length
        ? poolOfTime(await getEffectiveZones(svc, coachId, date), 'private', time, endHm)
        : null
      if (slotPool && !pools.active.some(l => l.id === slotPool))
        return { error: 'This time is not available. Call get_trial_slots again and offer only the times it returns.' }
      const poolField = pools.multi ? { pool: pools.name(slotPool) } : {}

      const { data: prepaid } = await svc
        .from('lesson_credits').select('id')
        .eq('student_id', studentId).eq('is_trial', true).eq('used_credits', 0)
        .limit(1)
      if (prepaid && prepaid.length > 0) {
        const cres = await fetch(`${origin}/api/bookings/trial-credit-book`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: cookieHeader },
          body: JSON.stringify({ studentId, coachId, date, time }),
        })
        const cdata = await cres.json().catch(() => ({} as any))
        if (!cres.ok || !cdata.ok) {
          return { error: cdata.error || 'Could not book with the prepaid credit. The slot may have just been taken - check get_trial_slots again.' }
        }
        trialBookSucceededThisTurn = true
        return {
          success: true,
          confirmed: true,
          paid_with_prepaid_credit: true,
          student: owned.full_name,
          date,
          time: formatTime12h(time),
          ...poolField,
          note: 'Booked and CONFIRMED using the prepaid assessment credit. No payment is needed. Tell the parent it is confirmed.',
        }
      }

      const res = await fetch(`${origin}/api/stripe/trial-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookieHeader },
        // A link made in chat is also emailed (owner, 2026-10-08); one the
        // family opens from the booking page is not.
        body: JSON.stringify({ studentId, coachId, date, time, sendPaymentEmail: true }),
      })
      const data = await res.json().catch(() => ({} as any))
      if (!res.ok || !data.url) {
        return { error: data.error || 'Could not reserve this slot. It may have just been taken - check get_trial_slots again and offer other times.' }
      }
      trialBookSucceededThisTurn = true
      return {
        success: true,
        student: owned.full_name,
        date,
        time: formatTime12h(time),
        ...poolField,
        payment_url: data.url,
        note: `Slot reserved PENDING PAYMENT only. The parent must pay via payment_url within ${TRIAL_HOLD_MINUTES} minutes or the slot is released automatically. Never say the booking is confirmed.`,
      }
    }

    if (name === 'escalate_to_human') {
      escalate = true
      const summary = String(input.summary || input.reason || '').slice(0, 1000)
      const { data: t } = await svc.from('chat_threads').select('escalation_summary').eq('id', thread_id).single()
      const stamp = new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
      const merged = ((t?.escalation_summary ? t.escalation_summary + '\n\n' : '') + `[${stamp}] ` + summary).slice(-4000)
      await svc.from('chat_threads').update({ escalation_summary: merged }).eq('id', thread_id)
      return { acknowledged: true, note: 'A team member has been notified about THIS request (email and text) and will reply in this chat the same day; after 9 PM, the next morning. Tell the parent this specific request was passed to the team, then ask if there is anything else you can help with right now. You remain available for other questions.' }
    }

    return { error: 'Unknown tool.' }
  }

  try {
    const upcomingSnapshot = pub(await fetchLessonRows(false))
    const { data: tmStuds } = await svc.from('students').select('id, full_name').eq('parent_id', parent.id)
    const tmNameById: Record<string, string> = {}
    for (const st of tmStuds || []) tmNameById[st.id] = st.full_name
    const tmIds = (tmStuds || []).map((st: any) => st.id)
    let teamSnapshot: any[] = []
    if (tmIds.length && !viewer) {
      const { data: tms } = await svc.from('team_memberships')
        .select('student_id, status, cancels_at, expires_at, stripe_subscription_id, team_tiers(name)')
        .in('student_id', tmIds).neq('status', 'cancelled')
      teamSnapshot = (tms || []).map((m: any) => {
        const prepaid = !m.stripe_subscription_id
        const expired = prepaid && m.expires_at ? new Date(m.expires_at).getTime() < Date.now() : false
        return {
          student: tmNameById[m.student_id] || '',
          tier: Array.isArray(m.team_tiers) ? m.team_tiers[0]?.name : m.team_tiers?.name,
          track: prepaid ? 'prepaid' : 'subscription',
          status: expired ? 'expired' : m.status,
          ...(prepaid ? { paid_through: m.expires_at } : {}),
          ...(m.cancels_at ? { cancels_at: m.cancels_at } : {}),
        }
      })
    }
    // Each swimmer's usual pool, from the same route the booking page asks
    // (the pool of their latest lesson), so "use the usual pool" has one
    // answer. Only with more than one pool; a failure just leaves it out.
    let usualPoolsJson: string | undefined
    if (pools.multi) {
      try {
        const lr = await fetch(`${origin}/api/locations`, { headers: { cookie: cookieHeader } })
        const lj = await lr.json().catch(() => ({} as any))
        const usual: Record<string, string> = {}
        for (const [sid, loc] of Object.entries((lj?.studentLocations || {}) as Record<string, string>)) {
          if (tmNameById[sid]) usual[tmNameById[sid]] = pools.name(loc)
        }
        usualPoolsJson = JSON.stringify(usual)
      } catch (e) {
        console.error('[ai-reply] usual pools', e)
      }
    }
    const knowledge = await buildKnowledgeBlock(svc)
    const nowMins = getNowMinutesLA()
    const hh = String(Math.floor(nowMins / 60)).padStart(2, '0')
    const mm = String(nowMins % 60).padStart(2, '0')
    const planList = [
      '1 dollar buys 1 point. Points the family buys never expire (bonus points the school adds usually expire after one year; the birthday gift after three months) and are not tied to a course type.',
      `The website sells exactly these amounts, and nothing else: ${TOPUP_PRESETS.map(p => {
        const shape = presetLessons(p)
        return shape ? `$${p.toLocaleString('en-US')} (${shape.lessons} x ${shape.slug})` : '$' + p.toLocaleString('en-US')
      }).join(', ')}.`,
      'A parent who wants a smaller or different amount has to be sent to the front desk; you cannot create a link for one.',
    ].join('\n')

    const { staticPart, dynamicPart } = buildSystemPromptParts({
      mode: 'live',
      parentName: parent.first_name,
      dateLine: `Current date (local, Southern California): ${getTodayLA()}, current time: ${formatTime12h(`${hh}:${mm}`)}.`,
      upcomingSnapshotJson: JSON.stringify(upcomingSnapshot),
      teamSnapshotJson: JSON.stringify(teamSnapshot),
      planList,
      knowledge,
      pools: pools.active,
      usualPoolsJson,
      closuresLine: await closuresForAi(svc, parent.id),
    })
    // Prompt caching: static part (rules + POLICIES + knowledge) carries cache_control,
    // cached together with the tools prefix; dynamic part (time/parent/snapshot) is not cached.
    const viewerName = writerFirst
    const guardianLine = role === 'full' && writerFirst
      ? `The person writing to you is ${writerFirst}, the family's second guardian -- not ${parent.first_name || 'the main account holder'}. They have the same rights as the main account (book, cancel, top up). Call them ${writerFirst}.`
      : ''
    const viewerLine = viewer ? [
      `IMPORTANT: The person writing to you is not the main account holder but a view-only family member${viewerName ? ` (${viewerName})` : ''}. They can see the lessons, schedule and the swimmers' progress, and nothing else. It is THEIR login that is view-only, not yours: say "you are signed in as a view-only family member", never "I am".`,
      `You cannot book, cancel, reschedule, or make any payment or top-up link for them, and you must not tell them the points balance or anything about payments. When they ask for any of that, say kindly that the main account holder${parent.first_name ? ` (${parent.first_name})` : ''} needs to do it, from their own login or by contacting the front desk. Answering questions, explaining lessons and policies, and reading their lessons are fine.`,
    ].join('\n') : ''
    const system = [
      { type: 'text' as const, text: staticPart, cache_control: { type: 'ephemeral' as const } },
      { type: 'text' as const, text: [dynamicPart, guardianLine, viewerLine].filter(Boolean).join('\n') },
    ]

    const merged: { role: 'user' | 'assistant'; content: any }[] = []
    for (const m of recent) {
      // A system line (the desk handing the chat back) is not something the
      // assistant said.
      if (m.sender_type === 'system') continue
      const role = m.sender_type === 'parent' ? ('user' as const) : ('assistant' as const)
      // A photo (app/api/chat/photo) is for the desk only: the AI is told one
      // was sent, never shown it (owner, 2026-10-28).
      const text = (m as any).metadata?.photo
        ? '[The parent sent a photo. Only the front desk can see photos; you cannot. The desk has been told.]'
        : role === 'user' ? String(m.body || '').slice(0, MAX_PARENT_LEN) : m.body
      const prev = merged[merged.length - 1]
      if (prev && prev.role === role && typeof prev.content === 'string') prev.content += '\n' + text
      else merged.push({ role, content: text })
    }
    while (merged.length && merged[0].role !== 'user') merged.shift()

    let finalText = ''
    for (let i = 0; i < 6; i++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY!,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({ model: MODEL, max_tokens: 1000, system, messages: merged, tools }),
      })
      if (!res.ok) throw new Error(`anthropic status ${res.status}`)
      const data = await res.json()
      await recordAnthropic('parent_chat', MODEL, data?.usage)
      const content = data.content || []
      const toolUses = content.filter((c: any) => c.type === 'tool_use')
      const text = content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('')

      if (data.stop_reason === 'tool_use' && toolUses.length) {
        merged.push({ role: 'assistant', content })
        const results = []
        for (const tu of toolUses) {
          let out
          try {
            out = await runTool(tu.name, tu.input || {})
          } catch (e) {
            console.error('[ai-reply tool]', tu.name, e)
            escalate = true
            out = { error: 'Tool failed. The conversation has been flagged for a team member.' }
          }
          try {
            await svc.from('ai_tool_logs').insert({
              thread_id,
              parent_id: parent.id,
              tool_name: tu.name,
              input: tu.input || {},
              output: out,
            })
          } catch {}
          results.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(out) })
        }
        merged.push({ role: 'user', content: results })
        continue
      }

      finalText = text.trim()
      break
    }

    if (!finalText) throw new Error('no final text from agent loop')

    // Deterministic guard against hallucinated cancellations: if the model
    // claims a completed cancellation but cancel_booking did not succeed in
    // this invocation, replace the reply and flag a human.
    // Only a claim that a lesson WAS cancelled or refunded counts (owner,
    // 2026-10-08; lib/ai/reply-guards.ts): the bare words used to catch every
    // answer about the cancellation or refund policy.
    // scripts/chat-guard-check.mjs holds the cases. A claim no tool backed this
    // turn is checked against the bookings before it is stopped
    // (cancellationOnFile), as the trial guard below does.
    if (claimsCompletedCancellation(finalText) && !cancelSucceededThisTurn && !cancelAlreadyDoneThisTurn && !(await cancellationOnFile())) {
      console.error('[ai-reply guard] blocked hallucinated cancellation claim:', finalText.slice(0, 200))
      escalate = true
      finalText = CANNED.cancelGuard[lang]
    }

    // The same for a Swim Assessment booking. This was one inline regex of
    // Traditional-only phrases, so 已經幫您預約好了, every Simplified claim
    // and "I've booked Emma's assessment" got through (found 2026-10-15); the
    // detector is now trialBookingClaim in lib/ai/reply-guards.ts, cases in
    // scripts/chat-guard-check.mjs. A claim book_trial_pending did not back
    // this turn is checked against the bookings before it is stopped, so a
    // true one on a later turn ("you're welcome -- the assessment is booked")
    // is not replaced with "nothing has been booked":
    //   'done'  ("I've booked", 已為您預約) -- a held or confirmed assessment
    //           made in the last hour, i.e. earlier in this conversation;
    //   'state' ("the assessment is booked", 時段已保留) -- any upcoming one.
    const trialClaim = trialBookingClaim(finalText)
    if (trialClaim && !trialBookSucceededThisTurn && !(await trialBookingOnFile(trialClaim))) {
      console.error('[ai-reply guard] blocked hallucinated trial booking claim:', finalText.slice(0, 200))
      escalate = true
      finalText = CANNED.trialGuard[lang]
    }

    let replyBody = finalText
    let replyMeta: Record<string, unknown> | null = null
    let moreOptions: string[] = []
    const optIdx = finalText.lastIndexOf('<<OPTIONS>>')
    if (optIdx !== -1) {
      replyBody = finalText.slice(0, optIdx).trim()
      try {
        const arr = JSON.parse(finalText.slice(optIdx + '<<OPTIONS>>'.length).trim())
        if (Array.isArray(arr)) {
          const valid = arr
            .filter((o: any) => o && typeof o.label === 'string' && o.label.length <= 60 &&
              (o.type === 'reply' || (o.type === 'link' && typeof o.url === 'string' &&
                (o.url.startsWith('/') || o.url.startsWith('https://')))))
          const clean = valid
            .slice(0, MAX_OPTIONS)
            .map((o: any) => o.type === 'link'
              ? { label: o.label, type: 'link', url: o.url }
              : { label: o.label, type: 'reply' })
          if (clean.length) replyMeta = { options: clean }
          // Past MAX_OPTIONS the rest used to vanish without a word, while
          // the prompt has the body say "please pick one" and list nothing
          // -- a second coach's whole day of assessment times never showed
          // (found 2026-10-15). The prompt now narrows a big set first; if
          // the model still sends too many, the reply choices left over are
          // named in the body, so the parent can type one.
          const rest = (valid as { type: string; label: string }[]).slice(MAX_OPTIONS).filter(o => o.type === 'reply').map(o => o.label)
          if (rest.length) {
            console.warn('[ai-reply] options over the limit:', valid.length)
            moreOptions = rest
          }
        }
      } catch {}
      if (!replyBody) replyBody = finalText
      if (moreOptions.length) replyBody = `${replyBody}\n\n${CANNED.moreOptions[lang]} ${moreOptions.join(', ')}`
    }

    await postAiMessage(replyBody, escalate, replyMeta)
    // changed: a lesson was cancelled or an assessment held this turn, so the
    // page behind the chat reads the account again (ChatWidget fires
    // ACCOUNT_CHANGED_EVENT; found 2026-10-08).
    return NextResponse.json({ ok: true, escalated: escalate, changed: cancelSucceededThisTurn || trialBookSucceededThisTurn })
  } catch (err) {
    console.error('[ai-reply]', err)
    await postAiMessage(CANNED.fallback[lang], true)
    return NextResponse.json({ ok: true, escalated: true, fallback: true, changed: cancelSucceededThisTurn || trialBookSucceededThisTurn })
  }
}
