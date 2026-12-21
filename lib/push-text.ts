import type { SupabaseClient } from '@supabase/supabase-js'
import type { EmailPayload, EmailType } from '@/lib/email'
import { getT } from '@/lib/i18n/all'
import { dateTag, type Locale } from '@/lib/i18n'
import { getTodayLA } from '@/lib/date'
import { fmtDate } from '@/lib/fmt-date'
import { courseIn, holdUntil, VIEWER_COPY } from '@/lib/email-family'
import { logFamily, pushFamily, type PushCategory, type PushMessage } from '@/lib/push'

/* The words of each push (owner approved the sample page, 2026-10-27).

   Most pushes ride on a family email that already goes out: the same
   booking, cancellation, reminder, closure or waitlist offer, so every place
   that emails a family about it pushes too, with nothing to add at each
   call site (pushForEmail, called from lib/email.ts). The email still goes.
   The lesson report has no email; review-progress calls pushReport.

   Never the pool's address: a push shows on a locked screen (owner,
   2026-10-22: the address is only for families with a booking). */

type T = (key: string, vars?: Record<string, string | number>) => string

const PUSHED: Partial<Record<EmailType, PushCategory>> = {
  reminder_24h: 'reminders',
  booking_confirmed: 'bookings',
  booking_series_confirmed: 'bookings',
  booking_rescheduled: 'bookings',
  booking_cancelled: 'bookings',
  waitlist_offer: 'bookings',
  block_cancellation_notice: 'always',
  team_practice_cancelled: 'always',
  // Another family's 1-on-2: an answer is wanted within minutes, so the
  // phone hears of it (20-role test: email only).
  partner_booking_invite: 'bookings',
  partner_reschedule_requested: 'bookings',
  partner_booking_confirmed: 'bookings',
  partner_booking_rejected: 'bookings',
  // Money notices (100-role review, 2026-12-19: email only, so an app-only
  // family could lose a make-up or its held time). Under the 'bookings'
  // switch, which the family can turn off.
  voucher_expiring: 'bookings',
  fixed_class_renewal: 'bookings',
  low_balance: 'bookings',
  invoice: 'bookings',
}

/** Not about one lesson: no ?at= chip in the 通知 list. */
const NO_AT = new Set<EmailType>(['voucher_expiring', 'fixed_class_renewal', 'low_balance', 'invoice'])

/** "today", "tomorrow" or "on Fri, Oct 30" / "10/30（五）" -- fmtDate, the one way dates are written (20-role test). */
function dayText(L: Locale, t: T, d?: string, absolute = false): string {
  if (!d) return ''
  const today = getTodayLA()
  if (absolute) return t('push.onDate', { date: fmtDate(new Date(d + 'T12:00:00Z'), dateTag(L), {
    month: L === 'en' ? 'short' : 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC',
  }) })
  if (d === today) return t('push.today')
  const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)
  if (d === tomorrow) return t('push.tomorrow')
  return t('push.onDate', { date: fmtDate(new Date(d + 'T12:00:00Z'), dateTag(L), {
    month: L === 'en' ? 'short' : 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC',
  }) })
}

/** "3:35 PM" out of "3:35 PM – 4:05 PM". */
const startOf = (time?: string) => String(time || '').split(/\s[–-]\s/)[0].trim()

/** 'YYYY-MM-DDTHH:MM' from a date and "3:35 PM" (or "15:35"), else undefined. */
export function lessonAt(date?: string, time?: string): string | undefined {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?/.exec(startOf(time))
  if (!m) return undefined
  let h = Number(m[1])
  const ap = (m[3] || '').toUpperCase()
  if (ap === 'PM' && h < 12) h += 12
  if (ap === 'AM' && h === 12) h = 0
  return `${date}T${String(h).padStart(2, '0')}:${m[2]}`
}

/** The path of a link to our own site ("/booking?x=1"), else the fallback. */
function sitePath(link: string | undefined, fallback: string): string {
  if (!link) return fallback
  try {
    const u = new URL(link, 'https://www.mantasharkaquatics.net')
    return u.pathname + u.search
  } catch { return fallback }
}

function closureReasonText(t: T, p: EmailPayload): string {
  const key = p.closureReasonKey as string | undefined
  return key && key !== 'other' ? t('closure.reason.' + key) : String(p.closureReasonText || '')
}

/** The push for one family email, or null when that email has none. */
export function pushOfEmail(p: EmailPayload): PushMessage | null {
  const category = PUSHED[p.type]
  if (!category) return null
  const dates = (p.dates as string[] | undefined) || []
  const times = (p.times as string[] | undefined) || []
  const at = p.type === 'partner_reschedule_requested' ? lessonAt(p.newDate as string | undefined, p.newTime as string | undefined)
    : p.type === 'booking_series_confirmed' && dates.length ? lessonAt(dates[0], times[0] || (p.time as string | undefined))
    : p.type === 'waitlist_offer' || NO_AT.has(p.type) ? undefined
    : lessonAt(p.date as string | undefined, p.time as string | undefined)
  // abs: the 通知 list's words -- a date, never "today" / "tomorrow".
  const words = (L: Locale, abs: boolean): { title: string; body: string } => {
      const t = getT(L) as T
      const who = String(p.studentName || '').trim() || t('push.yourSwimmer')
      const course = courseIn(L, t, p.courseName)
      const coach = String(p.coachName || '').trim()
      const v = { who, course, coach, day: dayText(L, t, p.date, abs), time: startOf(p.time) }
      switch (p.type) {
        case 'reminder_24h':
          return abs
            ? { title: t('push.reminder.logTitle'), body: t(coach ? 'push.booked.body' : 'push.booked.bodyNoCoach', v) }
            : { title: t('push.reminder.title'), body: t(coach ? 'push.reminder.body' : 'push.reminder.bodyNoCoach', v) }
        case 'booking_confirmed':
          return { title: t('push.booked.title', v), body: t(coach ? 'push.booked.line' : 'push.booked.lineNoCoach', v) }
        case 'booking_series_confirmed': {
          const first = { ...v, day: dayText(L, t, dates[0], abs), time: startOf(times[0] || p.time) }
          return dates.length > 1
            ? { title: t('push.series.title'), body: t('push.series.body', { ...first, n: dates.length }) }
            : { title: t('push.booked.title', first), body: t(coach ? 'push.booked.line' : 'push.booked.lineNoCoach', first) }
        }
        case 'booking_rescheduled':
          return { title: t('push.moved.title'), body: t(coach ? 'push.moved.body' : 'push.moved.bodyNoCoach', v) }
        case 'booking_cancelled':
          return {
            title: t('push.cancel.title', v),
            body: p.refundKind === 'points' ? t('push.cancel.bodyPoints', v)
              : p.refundKind === 'voucher' ? t('push.cancel.bodyVoucher', v)
              : t('push.cancel.body', v),
          }
        case 'block_cancellation_notice':
          return p.closureReasonKey
            ? { title: t('push.closure.title'), body: t('push.closure.body', { ...v, reason: closureReasonText(t, p) }) }
            : { title: t('push.schoolCancel.title'), body: t('push.schoolCancel.body', v) }
        case 'team_practice_cancelled':
          return { title: t('push.closure.title'), body: t('push.teamClosure.body', { ...v, reason: closureReasonText(t, p) }) }
        case 'waitlist_offer':
          return {
            title: t('push.wait.title'),
            body: t('push.wait.body', { ...v, until: holdUntil(L, p.deadlineAt as string | undefined, p.deadline) }),
          }
        case 'partner_booking_invite':
          return { title: t('push.pInvite.title'), body: t('push.pInvite.body', { ...v, who: String(p.inviterName || '').trim() || t('push.aFamily'), kid: who }) }
        case 'partner_reschedule_requested':
          return { title: t('push.pMove.title'), body: t('push.pMove.body', { ...v, who: String(p.requesterStudentName || '').trim() || t('push.aFamily'),
            day: dayText(L, t, p.newDate as string | undefined, abs), time: startOf(p.newTime as string | undefined), until: String(p.deadline || '') }) }
        case 'partner_booking_confirmed':
          return { title: t('push.pYes.title'), body: t('push.pYes.body', v) }
        case 'partner_booking_rejected':
          return { title: t('push.pNo.title'), body: t('push.pNo.body', v) }
        case 'voucher_expiring': {
          const names = (p.studentNames || []).map(n => String(n).trim().split(/\s+/)[0]).filter(Boolean)
          return { title: t('push.voucherExp.title'), body: t('push.voucherExp.body', {
            who: names.length ? names.join(L === 'en' ? ' & ' : '、') : t('push.yourSwimmer'), day: dayText(L, t, p.expiresOn, true) }) }
        }
        case 'fixed_class_renewal': {
          const names = (p.studentNames || []).map(n => String(n).trim().split(/\s+/)[0]).filter(Boolean)
          const kid = names.length ? names.join(L === 'en' ? ' & ' : '、') : t('push.yourSwimmer')
          return { title: t('push.renew.title'), body: p.expiresOn
            ? t('push.renew.body', { who: kid, day: fmtDate(new Date(p.expiresOn + 'T12:00:00Z'), dateTag(L), {
              month: L === 'en' ? 'short' : 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC' }) })
            : t('push.renew.bodyNoHold', { who: kid }) }
        }
        case 'low_balance':
          return { title: t('push.lowBal.title'), body: (p.weeksLeft ?? 0) < 1
            ? t('push.lowBal.body0', { n: Number(p.balance ?? 0).toLocaleString('en-US') })
            : t('push.lowBal.body', { n: Number(p.balance ?? 0).toLocaleString('en-US'), weeks: Math.floor(p.weeksLeft ?? 0) }) }
        case 'invoice': {
          const amt = Number(p.amount)
          return { title: t('push.paid.title'), body: Number.isFinite(amt) && amt > 0
            ? t('push.paid.body', { amount: '$' + amt.toLocaleString('en-US', { maximumFractionDigits: 2 }) })
            : t('push.paid.bodyNoAmount') }
        }
        default:
          return { title: '', body: '' }
      }
  }
  return {
    category,
    kind: p.type,
    at,
    viewerOk: VIEWER_COPY.has(p.type),
    // The lesson list: the app's 課表 tab (the whole dashboard in a browser).
    url: p.type === 'waitlist_offer' ? sitePath(p.linkUrl as string | undefined, '/booking')
      : p.type === 'fixed_class_renewal' ? sitePath(p.linkUrl as string | undefined, '/dashboard/me')
      : p.type === 'voucher_expiring' ? '/dashboard?vouchers=1'
      : p.type === 'low_balance' ? '/plans'
      : p.type === 'invoice' ? '/dashboard/me'
      : p.type === 'partner_booking_invite' ? '/dashboard/schedule#invites' : '/dashboard/schedule',
    text: (L) => words(L, false),
    logText: (L) => words(L, true),
  }
}

/** Push the notice that goes with this family email, to the family it is
 *  addressed to. Best effort. */
export async function pushForEmail(svc: SupabaseClient, p: EmailPayload): Promise<void> {
  const msg = pushOfEmail(p)
  if (!msg) return
  const to = String(p.to || '').trim().toLowerCase()
  if (!to) return
  const { data: fam } = await svc.from('parents').select('id').eq('email', to).limit(1).maybeSingle()
  const id = (fam as { id?: string } | null)?.id
  if (id) await pushFamily(svc, id, msg)
}

/** A lesson report the desk just approved (no email goes with it). Opens the
 *  swimmer's lesson records. */
export async function pushReport(svc: SupabaseClient, opts: { studentId: string; coachId?: string | null }): Promise<void> {
  try {
    const { data: s } = await svc.from('students').select('parent_id, full_name').eq('id', opts.studentId).maybeSingle()
    const st = s as { parent_id?: string | null; full_name?: string | null } | null
    if (!st?.parent_id) return
    let coach = ''
    if (opts.coachId) {
      const { data: c } = await svc.from('coaches').select('first_name').eq('id', opts.coachId).maybeSingle()
      coach = String((c as { first_name?: string | null } | null)?.first_name || '').trim()
    }
    const first = String(st.full_name || '').trim().split(/\s+/)[0] || ''
    await pushFamily(svc, st.parent_id, {
      category: 'reports',
      kind: 'report',
      viewerOk: true,
      url: `/dashboard?records=${encodeURIComponent(opts.studentId)}`,
      text: (L) => {
        const t = getT(L) as T
        const who = first || t('push.yourSwimmer')
        return {
          title: t('push.report.title', { who }),
          body: coach ? t('push.report.body', { coach }) : t('push.report.bodyNoCoach'),
        }
      },
    })
  } catch (e) {
    console.warn('push: report push failed', e instanceof Error ? e.message : '')
  }
}

/** The desk answered in the chat (owner, 2026-12-01, 決定 4): the family's
 *  phones hear of it at once. Only that a reply came -- the words stay in
 *  the app (a push shows on a locked screen). Not logged in the bell: the
 *  unread reply already counts on the 訊息 tab and the icon. 'always': there
 *  is no switch for it, as with closures. */
export async function pushChatReply(svc: SupabaseClient, parentId: string): Promise<void> {
  try {
    await pushFamily(svc, parentId, {
      category: 'always',
      kind: 'chat_reply',
      log: false,
      viewerOk: true,
      url: '/dashboard/chat',
      text: (L) => {
        const t = getT(L) as T
        return { title: t('push.chatReply.title'), body: t('push.chatReply.body') }
      },
    })
  } catch (e) {
    console.warn('push: chat reply push failed', e instanceof Error ? e.message : '')
  }
}

/** The desk's test notice (admin family page, owner 2026-10-27): proves a
 *  family's phones get notices. Sent like a closure -- past the family's
 *  switches -- so a switched-off kind cannot make the test look broken. */
export async function pushTest(svc: SupabaseClient, parentId: string): Promise<number> {
  return pushFamily(svc, parentId, {
    category: 'always',
    kind: 'test',
    viewerOk: true,
    url: '/dashboard',
    text: (L) => {
      const t = getT(L) as T
      return { title: t('push.test.title'), body: t('push.test.body') }
    },
  })
}

/** A swimmer finished a stage, or moved up a level (owner, 2026-10-28): kept
 *  for the 通知 tab and shown as an event strip in the app's chat. No push
 *  goes with it. Never throws. */
export async function logProgress(svc: SupabaseClient, opts: { studentId: string; kind: 'stage_up' | 'level_up'; level: number; stage: number }): Promise<void> {
  try {
    const { data: s } = await svc.from('students').select('parent_id, full_name').eq('id', opts.studentId).maybeSingle()
    const st = s as { parent_id?: string | null; full_name?: string | null } | null
    if (!st?.parent_id) return
    const first = String(st.full_name || '').trim().split(/\s+/)[0] || ''
    await logFamily(svc, st.parent_id, {
      kind: opts.kind,
      viewerOk: true,
      url: '/dashboard',
      text: (L) => {
        const t = getT(L) as T
        const who = first || t('push.yourSwimmer')
        const level = t('level.badge', { n: opts.level, name: t(`level.${opts.level}.name`) })
        return opts.kind === 'level_up'
          ? { title: t('push.levelUp.title', { who, n: opts.level }), body: level }
          : { title: t('push.stageUp.title', { who, n: opts.stage }), body: level }
      },
    })
  } catch (e) {
    console.warn('push: progress log failed', e instanceof Error ? e.message : '')
  }
}

/** A Swim Team card charge failed (100-role review, 2026-12-19: the webhook
 *  only marked past_due; no email, push or bell row). Opens that swimmer's
 *  team card, whose button now reads 更新信用卡. Never throws. */
export async function pushTeamPaymentFailed(svc: SupabaseClient, studentId: string): Promise<void> {
  try {
    const { data: s } = await svc.from('students').select('parent_id, full_name').eq('id', studentId).maybeSingle()
    const st = s as { parent_id?: string | null; full_name?: string | null } | null
    if (!st?.parent_id) return
    const first = String(st.full_name || '').trim().split(/\s+/)[0] || ''
    await pushFamily(svc, st.parent_id, {
      category: 'bookings',
      kind: 'team_payment_failed',
      viewerOk: false,
      url: `/dashboard?team=${encodeURIComponent(studentId)}`,
      text: (L) => {
        const t = getT(L) as T
        return { title: t('push.teamFail.title'), body: t('push.teamFail.body', { who: first || t('push.yourSwimmer') }) }
      },
    })
  } catch (e) {
    console.warn('push: team payment push failed', e instanceof Error ? e.message : '')
  }
}

/** The birthday gift of points came in (owner, 2026-12-21). An offer, so it is
 *  pushed only to those who said yes to 優惠和活動; the 通知 list keeps it for
 *  every paying member with the app. Never throws. */
export async function pushBirthdayGift(svc: SupabaseClient, g: { parentId: string; who: string; points: number; expiresAt: string }): Promise<void> {
  await pushFamily(svc, g.parentId, {
    category: 'news',
    kind: 'birthday_gift',
    viewerOk: false,
    url: '/dashboard?points=1',
    text: (L) => {
      const t = getT(L) as T
      const date = fmtDate(new Date(g.expiresAt), dateTag(L), { month: L === 'en' ? 'short' : 'numeric', day: 'numeric', timeZone: 'America/Los_Angeles' })
      return { title: t('push.bday.title', { who: g.who || t('push.yourSwimmer') }), body: t('push.bday.body', { n: g.points, date }) }
    },
  })
}
