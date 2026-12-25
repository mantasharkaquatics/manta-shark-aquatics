import type { SupabaseClient } from '@supabase/supabase-js'
import { pushFamily } from '@/lib/push'
import { allRows } from '@/lib/db-paging'
import { getT, toLocale } from '@/lib/i18n/all'
import { sendRawEmail } from '@/lib/email'
import { SCHOOL_MAILING_ADDRESS, SITE_URL } from '@/lib/site-config'
import { unsubscribeToken, unsubscribePageUrl, unsubscribeHeaders } from '@/lib/unsubscribe'
import { createHmac, timingSafeEqual } from 'crypto'
import { getTodayLA } from '@/lib/date'
import { sendSms } from '@/lib/sms'
import { LEGAL_VERSIONS } from '@/lib/legal'
import { smsHourOk, smsText } from '@/lib/announcement-sms'

/* Announcements the desk writes on Admin > 公告 (owner, 2026-10-28) for the
   app's 學校公告 list. docs/migration-app-inbox.sql. Written in the desk's own
   words and shown as typed, in one language, like a closure's own reason.

   Who gets one (owner, 2026-12-20; docs/migration-announcement-audience.sql):
   - audience 'all': every family, except `excluded` -- the ones the desk
     unticked for this one plus every family blocked (封閉,
     parents.announcements_blocked) when it was posted;
   - audience 'some': only the families in `recipients`. A blocked family
     cannot be picked.
   A family sees in the app only the announcements meant for it, and the list
   of ids never leaves the server (FAMILY_COLS).

   How it reaches them, both optional, chosen when posting:
   - kind 'notice' (school information): pushed to everyone with the app
     (category 'always') and emailed to the main account and its family
     members;
   - kind 'promo' (events, offers): pushed only to people who turned on
     優惠和活動 (category 'news', off until turned on -- Apple 4.5.4) and
     emailed only to newsletter subscribers, with an unsubscribe link and the
     postal address (CAN-SPAM).
   Not kept in push_log: the list itself holds them.

   Who saw it (owner, 2026-12-20; docs/migration-announcement-reads.sql):
   announcement_reads keeps one row per person who opened the 通知 list while
   it was there (via 'app' or 'web'), or clicked the email's button ('email').
   An email that was only read is not counted -- an open pixel would count
   every iPhone's Mail as read (Apple loads pictures ahead), and the desk
   would then skip people who never saw it. needs_ack adds a 收到 button
   (in the list and in the email) for the ones that matter. The desk can
   remind only the families who have not seen it, by push and email, by
   hand or once by itself remind_after_hours after posting
   (remindDueAnnouncements, run by the 15-minute cleanup cron). Reminders
   are push and email only.

   Scheduled, edited (owner, 2026-12-21; docs/migration-announcement-
   schedule.sql): an announcement can wait (pending) for send_at; families
   see nothing and nothing goes out until the 15-minute cleanup cron sends it
   (sendDueAnnouncements), with the push / email chosen then (want_push /
   want_email), and its created_at becomes the moment it went. The words can
   be changed after posting (edited_at); what was pushed or emailed stays as
   it was sent. A test copy can be emailed to the desk's own address.

   Text messages (owner, 2026-12-25; docs/migration-announcement-sms.sql):
   a school notice (never an offer) can also be texted to the main phone of
   families whose SMS terms list school notices, 8 AM to 9 PM only --
   lib/announcement-sms.ts has the rules and the words. A test text goes to
   the school's own ADMIN_ALERT_PHONE.

   What each family can get is on AnnFamily: `push` (none = no app, off =
   the app but notifications not allowed, on = school notices, news = offers
   too: someone in the family turned on 學校公告與活動), `subscribed` (the
   newsletter, for offer emails) and `sms`. */

export type AnnouncementKind = 'notice' | 'promo'
export type Audience = 'all' | 'some'

/** What a family is sent. */
export type Announcement = {
  id: string
  title: string
  body: string
  pinned: boolean
  expires_at: string | null
  created_at: string
  /** The family is asked to press 收到. */
  needs_ack?: boolean
}

export type Reminder = { at: string; auto: boolean; push: number | null; email: boolean; families: number }

/** What the desk sees. */
export type DeskAnnouncement = Announcement & {
  pushed_at: string | null
  push_count: number | null
  audience: Audience
  recipients: string[]
  excluded: string[]
  kind: AnnouncementKind
  emailed_at: string | null
  email_count: number | null
  needs_ack?: boolean
  remind_after_hours?: number | null
  auto_reminded_at?: string | null
  reminders?: Reminder[]
  pending?: boolean
  send_at?: string | null
  want_push?: boolean
  want_email?: boolean
  want_sms?: boolean
  texted_at?: string | null
  sms_count?: number | null
  edited_at?: string | null
}

const FAMILY_COLS = 'id, title, body, pinned, expires_at, created_at'
const READ_COLS = FAMILY_COLS + ', audience, recipients, excluded, needs_ack'
const DESK_COLS = FAMILY_COLS + ', pushed_at, push_count, audience, recipients, excluded, kind, emailed_at, email_count, needs_ack, remind_after_hours, auto_reminded_at, reminders, pending, send_at, want_push, want_email, edited_at'
const SMS_COLS = ', want_sms, texted_at, sms_count'

type Reach = { audience?: Audience | null; recipients?: string[] | null; excluded?: string[] | null }

/** Is this announcement meant for this family? */
export function meantFor(a: Reach, parentId: string): boolean {
  if (a.audience === 'some') return (a.recipients || []).includes(parentId)
  return !(a.excluded || []).includes(parentId)
}

/** What this family sees now: meant for it, not taken down, not past its end;
 *  pinned first. Before the audience migration has run every announcement is
 *  for everyone, as it was. */
export async function activeAnnouncements(svc: SupabaseClient, parentId: string): Promise<Announcement[]> {
  const now = new Date().toISOString()
  const read = (cols: string, sent: boolean) => {
    let q = svc.from('announcements').select(cols)
      .is('deleted_at', null).or(`expires_at.is.null,expires_at.gt.${now}`)
    if (sent) q = q.eq('pending', false)
    return q.order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(100)
  }
  let { data, error } = await read(READ_COLS, true)
  if (error) ({ data, error } = await read(READ_COLS, false))
  if (error) ({ data, error } = await read(FAMILY_COLS, false))
  if (error) return []
  return ((data || []) as unknown as (Announcement & Reach)[])
    .filter(a => meantFor(a, parentId))
    .slice(0, 50)
    .map(a => ({ id: a.id, title: a.title, body: a.body, pinned: a.pinned, expires_at: a.expires_at, created_at: a.created_at, needs_ack: !!a.needs_ack }))
}

/** Every announcement not taken down, for the desk. */
export async function allAnnouncements(svc: SupabaseClient): Promise<DeskAnnouncement[]> {
  const read = (cols: string) => svc.from('announcements').select(cols)
    .is('deleted_at', null).order('created_at', { ascending: false }).limit(200)
  let { data, error } = await read(DESK_COLS + SMS_COLS)
  // Before docs/migration-announcement-sms.sql.
  if (error) ({ data, error } = await read(DESK_COLS))
  if (error) throw new Error(error.message)
  return (data || []) as unknown as DeskAnnouncement[]
}

// ---------------------------------------------------------------------------
// The families the desk chooses from

export type AnnFamily = {
  id: string
  name: string
  email: string | null
  swimmers: string[]
  blocked: boolean
  subscribed: boolean
  /** A phone with the app that allows notifications (school notices). */
  hasApp: boolean
  /** none: no app; off: the app, notifications not allowed; on: school
   *  notices; news: offers too. */
  push: PushReach
  /** Can be texted a school notice: a phone and the SMS terms that list it. */
  sms: boolean
}

export type PushReach = 'none' | 'off' | 'on' | 'news'

type ParentRow = { id: string; first_name: string | null; last_name: string | null; email: string | null; phone?: string | null; sms_terms_version?: string | null; newsletter_subscribed: boolean | null; announcements_blocked: boolean | null; deletion_requested_at: string | null }
const PARENT_COLS = 'id, first_name, last_name, email, phone, newsletter_subscribed, announcements_blocked, deletion_requested_at'

/** Can this family be texted a school notice? */
function smsOk(p: { phone?: string | null; sms_terms_version?: string | null }): boolean {
  return !!p.phone?.trim() && !!p.sms_terms_version && p.sms_terms_version >= LEGAL_VERSIONS.sms
}

/** Every family account (not one asking to be deleted), by name. */
export async function announcementFamilies(svc: SupabaseClient): Promise<AnnFamily[]> {
  const [first, kids, phones, news] = await Promise.all([
    allRows(() => svc.from('parents').select(PARENT_COLS + ', sms_terms_version').order('id')),
    allRows(() => svc.from('students').select('id, full_name, parent_id').order('id')),
    allRows(() => svc.from('push_devices').select('id, parent_id, auth_user_id, permission').order('id')),
    allRows(() => svc.from('push_settings').select('auth_user_id').eq('news', true).order('auth_user_id')),
  ])
  // Before docs/migration-announcement-sms.sql: no one can be texted yet.
  const pars = first.error ? await allRows(() => svc.from('parents').select(PARENT_COLS).order('id')) : first
  if (pars.error) throw new Error(pars.error.message || String(pars.error))
  const byParent = new Map<string, string[]>()
  for (const s of kids.data as { full_name: string | null; parent_id: string | null }[]) {
    if (!s.parent_id || !s.full_name) continue
    byParent.set(s.parent_id, [...(byParent.get(s.parent_id) || []), s.full_name])
  }
  const newsOn = new Set(((news.error ? [] : news.data) as { auth_user_id: string }[]).map(r => r.auth_user_id))
  const reachOfFamily = new Map<string, PushReach>()
  const rank: Record<PushReach, number> = { none: 0, off: 1, on: 2, news: 3 }
  for (const d of (phones.error ? [] : phones.data) as { parent_id: string; auth_user_id: string; permission: boolean }[]) {
    const r: PushReach = !d.permission ? 'off' : newsOn.has(d.auth_user_id) ? 'news' : 'on'
    const was = reachOfFamily.get(d.parent_id) || 'none'
    if (rank[r] > rank[was]) reachOfFamily.set(d.parent_id, r)
  }
  return (pars.data as ParentRow[])
    .filter(p => !p.deletion_requested_at)
    .map(p => ({
      id: p.id,
      name: `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email || '—',
      email: p.email || null,
      swimmers: byParent.get(p.id) || [],
      blocked: !!p.announcements_blocked,
      subscribed: !!p.newsletter_subscribed,
      hasApp: ['on', 'news'].includes(reachOfFamily.get(p.id) || 'none'),
      push: reachOfFamily.get(p.id) || 'none',
      sms: smsOk(p),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The families an announcement is for, from the desk's choice: all but the
 *  unticked and the blocked, or the picked ones that are not blocked. */
export function resolveAudience(families: AnnFamily[], audience: Audience, picked: string[]): { recipients: string[]; excluded: string[]; reach: string[] } {
  const chosen = new Set(picked)
  const live = families.filter(f => !f.blocked)
  if (audience === 'some') {
    const recipients = live.filter(f => chosen.has(f.id)).map(f => f.id)
    return { recipients, excluded: [], reach: recipients }
  }
  const excluded = families.filter(f => f.blocked || chosen.has(f.id)).map(f => f.id)
  const out = new Set(excluded)
  return { recipients: [], excluded, reach: families.filter(f => !out.has(f.id)).map(f => f.id) }
}

// ---------------------------------------------------------------------------
// Sending

const shortBody = (body: string) => {
  const b = body.replace(/\s+/g, ' ').trim()
  return b.length > 160 ? b.slice(0, 157) + '…' : b
}

/** Push one announcement to the chosen families with the app. Returns how
 *  many phones Firebase accepted it for. */
export async function pushAnnouncement(svc: SupabaseClient, a: Pick<Announcement, 'title' | 'body'>, families: string[], kind: AnnouncementKind, opts: { reminder?: boolean } = {}): Promise<number> {
  const want = new Set(families)
  const { data } = await svc.from('push_devices').select('parent_id').eq('permission', true)
  const withApp = [...new Set(((data || []) as { parent_id: string }[]).map(r => r.parent_id))].filter(p => want.has(p))
  const body = shortBody(a.body)
  let sent = 0
  for (const pid of withApp) {
    sent += await pushFamily(svc, pid, {
      category: kind === 'promo' ? 'news' : 'always',
      kind: 'announcement',
      log: false,
      viewerOk: true,
      url: '/dashboard/chat?tab=notices',
      text: lang => ({ title: opts.reminder ? getT(lang)('ann.reminder', { title: a.title }) : a.title, body }),
    }).catch(() => 0)
  }
  return sent
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

type MailOpts = { id: string; needsAck: boolean; reminder: boolean; test?: boolean }

function renderEmail(a: Pick<Announcement, 'title' | 'body'>, lang: string | null, kind: AnnouncementKind, parentId: string, o: MailOpts) {
  const L = toLocale(lang)
  const t = getT(L)
  const title = o.reminder ? t('ann.reminder', { title: a.title }) : a.title
  let foot = esc(t('ann.email.why'))
  let headers: Record<string, string> | undefined
  if (kind === 'promo') {
    const token = unsubscribeToken(parentId)
    const unsub = token ? unsubscribePageUrl(parentId, token) : `${SITE_URL}/unsubscribe`
    foot = `${esc(t('bday.email.why'))} <a href="${unsub}" style="color:#56647d;text-decoration:underline;">${esc(t('bday.email.unsubscribe'))}</a>`
    headers = token ? unsubscribeHeaders(parentId, token) : undefined
  }
  const body = a.body ? `<p style="color:#16294a;line-height:1.7;white-space:pre-wrap;">${esc(a.body).replace(/\n/g, '<br>')}</p>` : ''
  const href = o.test ? `${SITE_URL}/dashboard/chat?tab=notices` : seenLink(o.id, parentId, o.needsAck, L)
  const html = `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;background:#f6f9fd;"><div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 32px 16px;"><div style="text-align: center; margin-bottom: 24px;"><div style="color: #12254a; font-size: 18px; font-weight: 800; letter-spacing: 0.3em;">MANTA SHARK</div></div><div style="background: white; border-radius: 10px; padding: 28px;"><p style="color:#8a6400;font-size:12px;font-weight:700;letter-spacing:0.08em;margin:0 0 8px;">${esc(t('ann.email.eyebrow'))}</p><h2 style="color: #12254a; margin-top: 0;">${esc(a.title)}</h2>${body}${o.needsAck ? `<p style="color:#56647d;line-height:1.6;">${esc(t('ann.email.ackAsk'))}</p>` : ''}<div style="text-align:center; margin: 28px 0 8px;"><a href="${esc(href)}" style="display: inline-block; background: #f09800; color: #12254a; font-weight: 800; padding: 14px 32px; border-radius: 10px; text-decoration: none;">${esc(t(o.needsAck ? 'ann.email.ack' : 'ann.email.button'))}</a></div></div><div style="color:#8a97ad;font-size:12px;line-height:1.7;text-align:center;margin-top:16px;">${foot}<br>Manta Shark Aquatics &middot; ${esc(SCHOOL_MAILING_ADDRESS)}</div></div></body></html>`
  return { subject: o.test ? `[TEST] ${title}` : title, html, headers }
}

const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Email one announcement to the chosen families: the main account and its
 *  family members for a notice; for a promo only subscribed families, main
 *  account only. Returns how many emails went. Paced for Resend's rate limit. */
export async function emailAnnouncement(svc: SupabaseClient, a: Pick<Announcement, 'title' | 'body'>, families: string[], kind: AnnouncementKind, o: MailOpts): Promise<number> {
  if (families.length === 0) return 0
  if (kind === 'promo' && (!SCHOOL_MAILING_ADDRESS.trim() || !unsubscribeToken('check'))) return 0
  const want = new Set(families)
  const [pars, gs] = await Promise.all([
    allRows(() => svc.from('parents').select('id, email, preferred_language, newsletter_subscribed, deletion_requested_at').order('id')),
    kind === 'notice'
      ? allRows(() => svc.from('parent_guardians').select('id, parent_id, email').is('removed_at', null).not('accepted_at', 'is', null).order('id'))
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ])
  const extra = new Map<string, string[]>()
  for (const g of gs.data as { parent_id: string; email: string | null }[]) {
    if (g.email) extra.set(g.parent_id, [...(extra.get(g.parent_id) || []), g.email])
  }
  let sent = 0
  type P = { id: string; email: string | null; preferred_language: string | null; newsletter_subscribed: boolean | null; deletion_requested_at: string | null }
  for (const p of pars.data as P[]) {
    if (!want.has(p.id) || p.deletion_requested_at || !p.email) continue
    if (kind === 'promo' && !p.newsletter_subscribed) continue
    const mail = renderEmail(a, p.preferred_language, kind, p.id, o)
    const to = [...new Set([p.email.toLowerCase(), ...(extra.get(p.id) || []).map(e => e.toLowerCase())])]
    for (const addr of to) {
      if (await sendRawEmail({ to: addr, subject: mail.subject, html: mail.html, headers: mail.headers })) sent++
      await pause(250)
    }
  }
  return sent
}

// ---------------------------------------------------------------------------
// Who saw it

/** Text a school notice to the families that can be texted, one message per
 *  phone number. Returns how many Twilio accepted. Paced lightly: Twilio's
 *  messaging service queues what it cannot send at once. */
export async function textAnnouncement(svc: SupabaseClient, a: Pick<Announcement, 'title' | 'body'>, families: AnnFamily[]): Promise<number> {
  const ids = families.filter(f => f.sms && !f.blocked).map(f => f.id)
  if (!ids.length) return 0
  const { data } = await svc.from('parents').select('id, phone, sms_terms_version').in('id', ids)
  const msg = smsText(a.title, a.body)
  const seen = new Set<string>()
  let sent = 0
  for (const p of (data || []) as { id: string; phone: string | null; sms_terms_version: string | null }[]) {
    if (!smsOk(p)) continue
    const to = p.phone!.trim()
    if (seen.has(to)) continue
    seen.add(to)
    const r = await sendSms(to, msg)
    if (r.ok && r.sid) sent++
    else if (!r.ok) console.warn('[announcements] text not sent', p.id, r.code ?? '')
    await pause(120)
  }
  return sent
}

/** A test text to the school's own phone (ADMIN_ALERT_PHONE). */
export async function textTest(a: Pick<Announcement, 'title' | 'body'>): Promise<{ ok: boolean; to: string | null }> {
  const to = process.env.ADMIN_ALERT_PHONE?.trim() || null
  if (!to) return { ok: false, to: null }
  const r = await sendSms(to, '[TEST] ' + smsText(a.title, a.body))
  return { ok: r.ok, to }
}

/** The school's test phone, shown as its last four digits. */
export function testPhoneHint(): string | null {
  const d = (process.env.ADMIN_ALERT_PHONE || '').replace(/\D/g, '')
  return d.length >= 4 ? '•••' + d.slice(-4) : null
}

function linkSecret(): string | null {
  return process.env.UNSUBSCRIBE_SECRET || process.env.CRON_SECRET || null
}
function linkSig(id: string, parentId: string): string {
  const key = linkSecret()
  return key ? createHmac('sha256', key).update(`ann:${id}:${parentId}`).digest('base64url').slice(0, 24) : ''
}
export function verifySeenLink(id: string, parentId: string, sig: string): boolean {
  if (!linkSecret() || !id || !parentId || !sig) return false
  const a = Buffer.from(linkSig(id, parentId))
  const b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}
/** The email's button: records that this family saw it (and pressed 收到,
 *  when asked), then shows the announcement. Signed so a guessed link
 *  cannot mark another family. */
function seenLink(id: string, parentId: string, ack: boolean, lang: string): string {
  const sig = linkSig(id, parentId)
  if (!sig) return `${SITE_URL}/dashboard/chat?tab=notices`
  return `${SITE_URL}/api/announcements/seen?a=${encodeURIComponent(id)}&p=${encodeURIComponent(parentId)}&s=${sig}${ack ? '&ack=1' : ''}&l=${encodeURIComponent(lang)}`
}

export type SeenVia = 'app' | 'web' | 'email'

/** The 通知 list was opened: every announcement it showed this family is seen
 *  by this person. Quiet when the table is not there yet. */
export async function recordSeen(svc: SupabaseClient, parentId: string, who: string, via: SeenVia): Promise<void> {
  const ids = (await activeAnnouncements(svc, parentId)).map(a => a.id)
  if (ids.length === 0) return
  const { error } = await svc.from('announcement_reads')
    .upsert(ids.map(id => ({ announcement_id: id, parent_id: parentId, who, via })), { onConflict: 'announcement_id,parent_id,who', ignoreDuplicates: true })
  if (error) console.warn('[announcements] seen not saved', error.message)
}

/** One announcement seen (the email's button), and 收到 pressed when `ack`. */
export async function recordOne(svc: SupabaseClient, id: string, parentId: string, who: string, via: SeenVia, ack: boolean): Promise<boolean> {
  const row: Record<string, unknown> = { announcement_id: id, parent_id: parentId, who, via }
  if (ack) row.acked_at = new Date().toISOString()
  const { error } = await svc.from('announcement_reads')
    .upsert(row, { onConflict: 'announcement_id,parent_id,who', ignoreDuplicates: !ack })
  if (error) { console.warn('[announcements] read not saved', error.message); return false }
  return true
}

/** The announcements this family pressed 收到 on (anyone in the family). */
export async function ackedBy(svc: SupabaseClient, parentId: string): Promise<string[]> {
  const { data, error } = await svc.from('announcement_reads').select('announcement_id')
    .eq('parent_id', parentId).not('acked_at', 'is', null)
  if (error) return []
  return [...new Set((data || []).map((r: { announcement_id: string }) => r.announcement_id))]
}

/** The families an existing announcement is for, among today's families. */
export function reachOf(a: Reach, families: AnnFamily[]): AnnFamily[] {
  return families.filter(f => meantFor(a, f.id))
}

export type FamilyRead = { seen_at: string; via: SeenVia[]; acked_at: string | null }

/** For each family that saw any of these announcements: first seen, how, 收到. */
export async function readsFor(svc: SupabaseClient, ids: string[]): Promise<Map<string, Map<string, FamilyRead>>> {
  const out = new Map<string, Map<string, FamilyRead>>()
  if (ids.length === 0) return out
  const { data, error } = await allRows(() => svc.from('announcement_reads')
    .select('announcement_id, parent_id, who, via, seen_at, acked_at').in('announcement_id', ids).order('announcement_id').order('parent_id').order('who'))
  if (error) return out
  for (const r of data as { announcement_id: string; parent_id: string; via: SeenVia; seen_at: string; acked_at: string | null }[]) {
    const m = out.get(r.announcement_id) || new Map<string, FamilyRead>()
    const cur = m.get(r.parent_id)
    if (!cur) m.set(r.parent_id, { seen_at: r.seen_at, via: [r.via], acked_at: r.acked_at })
    else {
      if (r.seen_at < cur.seen_at) cur.seen_at = r.seen_at
      if (!cur.via.includes(r.via)) cur.via.push(r.via)
      if (r.acked_at && (!cur.acked_at || r.acked_at < cur.acked_at)) cur.acked_at = r.acked_at
    }
    out.set(r.announcement_id, m)
  }
  return out
}

/** Remind the families an announcement is for who have not seen it (or, when
 *  it asks for 收到, have not pressed it). Logged on the announcement. */
export async function remindUnread(svc: SupabaseClient, id: string, opts: { push: boolean; email: boolean; auto: boolean }): Promise<{ families: number; pushed: number | null; emailing: boolean; sendEmails: () => Promise<number> } | null> {
  const { data: a } = await svc.from('announcements').select(DESK_COLS).eq('id', id).is('deleted_at', null).maybeSingle()
  if (!a) return null
  const ann = a as unknown as DeskAnnouncement
  const families = await announcementFamilies(svc)
  const reads = (await readsFor(svc, [id])).get(id) || new Map<string, FamilyRead>()
  const todo = reachOf(ann, families).filter(f => !f.blocked)
    .filter(f => { const r = reads.get(f.id); return !r || (ann.needs_ack && !r.acked_at) })
    .map(f => f.id)
  const kind: AnnouncementKind = ann.kind === 'promo' ? 'promo' : 'notice'
  const pushed = opts.push && todo.length ? await pushAnnouncement(svc, ann, todo, kind, { reminder: true }) : opts.push ? 0 : null
  const emailing = opts.email && todo.length > 0
  const log: Reminder = { at: new Date().toISOString(), auto: opts.auto, push: pushed, email: emailing, families: todo.length }
  await svc.from('announcements').update({ reminders: [...(ann.reminders || []), log] }).eq('id', id)
  const sendEmails = async () => (emailing ? emailAnnouncement(svc, ann, todo, kind, { id, needsAck: !!ann.needs_ack, reminder: true }) : 0)
  return { families: todo.length, pushed, emailing, sendEmails }
}

/** The cron's pass: announcements whose automatic reminder is due. Each is
 *  stamped before sending, so two runs cannot remind twice. */
export async function remindDueAnnouncements(svc: SupabaseClient): Promise<number> {
  const { data, error } = await svc.from('announcements')
    .select('id, created_at, remind_after_hours, expires_at, pushed_at, emailed_at')
    .is('deleted_at', null).eq('pending', false).is('auto_reminded_at', null).not('remind_after_hours', 'is', null).limit(50)
  if (error) return 0
  const now = Date.now()
  let n = 0
  for (const a of (data || []) as { id: string; created_at: string; remind_after_hours: number; expires_at: string | null; pushed_at: string | null; emailed_at: string | null }[]) {
    if (Date.parse(a.created_at) + a.remind_after_hours * 3600000 > now) continue
    if (a.expires_at && Date.parse(a.expires_at) < now) continue
    const { data: claimed } = await svc.from('announcements').update({ auto_reminded_at: new Date().toISOString() })
      .eq('id', a.id).is('auto_reminded_at', null).select('id')
    if (!claimed || claimed.length === 0) continue
    await remindUnread(svc, a.id, { push: !!a.pushed_at, email: !!a.emailed_at, auto: true })
      .then(r => r?.sendEmails())
      .catch(e => console.error('[announcements] auto reminder', e instanceof Error ? e.message : e))
    n++
  }
  return n
}

// ---------------------------------------------------------------------------
// Sending one, now or when its time comes

/** Push and email an announcement that has just become visible, to the
 *  families it is for that are not blocked now. Push is done before this
 *  returns; the emails are handed back to run after the answer. */
export async function dispatchAnnouncement(svc: SupabaseClient, id: string, opts: { push: boolean; email: boolean; sms?: boolean }): Promise<{ reach: number; pushed: number | null; emailing: boolean; texting: boolean; sendLater: () => Promise<void> } | null> {
  const { data } = await svc.from('announcements').select(DESK_COLS).eq('id', id).maybeSingle()
  if (!data) return null
  const a = data as unknown as DeskAnnouncement
  const families = await announcementFamilies(svc)
  const live = reachOf(a, families).filter(f => !f.blocked)
  const reach = live.map(f => f.id)
  const kind: AnnouncementKind = a.kind === 'promo' ? 'promo' : 'notice'
  // Never an offer; never at night (a scheduled one released late, say).
  const texting = !!opts.sms && kind === 'notice' && smsHourOk() && live.some(f => f.sms)
  if (opts.sms && !texting) await svc.from('announcements').update({ texted_at: new Date().toISOString(), sms_count: 0 }).eq('id', id)
  let pushed: number | null = null
  if (opts.push && reach.length) {
    pushed = await pushAnnouncement(svc, a, reach, kind)
    await svc.from('announcements').update({ pushed_at: new Date().toISOString(), push_count: pushed }).eq('id', id)
  }
  const emailing = opts.email && reach.length > 0
  const sendEmails = async () => {
    if (!emailing) return
    const n = await emailAnnouncement(svc, a, reach, kind, { id, needsAck: !!a.needs_ack, reminder: false }).catch(e => {
      console.error('[announcements] email', e instanceof Error ? e.message : e)
      return 0
    })
    await svc.from('announcements').update({ emailed_at: new Date().toISOString(), email_count: n }).eq('id', id)
  }
  const sendTexts = async () => {
    if (!texting) return
    const n = await textAnnouncement(svc, a, live).catch(e => {
      console.error('[announcements] text', e instanceof Error ? e.message : e)
      return 0
    })
    await svc.from('announcements').update({ texted_at: new Date().toISOString(), sms_count: n }).eq('id', id)
  }
  const sendLater = async () => { await Promise.all([sendTexts(), sendEmails()]) }
  return { reach: reach.length, pushed, emailing, texting, sendLater }
}

/** Make a waiting announcement visible now and send it. Claimed with
 *  pending=true in the update, so the cron and "send now" cannot both send. */
export async function releaseAnnouncement(svc: SupabaseClient, id: string) {
  const { data: claimed } = await svc.from('announcements')
    .update({ pending: false, created_at: new Date().toISOString() })
    .eq('id', id).eq('pending', true).is('deleted_at', null).select('id, want_push, want_email')
  const row = (claimed || [])[0] as { id: string; want_push: boolean; want_email: boolean } | undefined
  if (!row) return null
  const { data: t } = await svc.from('announcements').select('want_sms').eq('id', id).maybeSingle()
  return dispatchAnnouncement(svc, id, { push: row.want_push, email: row.want_email, sms: !!(t as { want_sms?: boolean } | null)?.want_sms })
}

/** The cron's pass: scheduled announcements whose time has come. */
export async function sendDueAnnouncements(svc: SupabaseClient): Promise<number> {
  const { data, error } = await svc.from('announcements').select('id')
    .eq('pending', true).is('deleted_at', null).lte('send_at', new Date().toISOString()).order('send_at').limit(20)
  if (error) return 0
  let n = 0
  for (const { id } of (data || []) as { id: string }[]) {
    const r = await releaseAnnouncement(svc, id).catch(e => { console.error('[announcements] scheduled send', e instanceof Error ? e.message : e); return null })
    if (!r) continue
    await r.sendLater()
    n++
  }
  return n
}

/** A test copy to the desk's own address: marked [TEST], its button opens
 *  the 通知 list, nothing is recorded. */
export async function emailTest(to: string, a: Pick<Announcement, 'title' | 'body'>, lang: string, kind: AnnouncementKind, needsAck: boolean): Promise<boolean> {
  const mail = renderEmail(a, lang, kind, 'test', { id: 'test', needsAck, reminder: false, test: true })
  return sendRawEmail({ to, subject: mail.subject, html: mail.html })
}

// ---------------------------------------------------------------------------
// What the desk can filter the families by

export type FamilyTags = { levels: number[]; coaches: string[]; team: boolean; fixed: boolean; soon: boolean }

/** For each family: its swimmers' levels, the coaches it had or has lessons
 *  with (60 days back, everything ahead), Swim Team, a running fixed class,
 *  a lesson in the next 14 days. And the coaches' names. */
export async function familyTags(svc: SupabaseClient): Promise<{ tags: Map<string, FamilyTags>; coaches: { id: string; name: string }[] }> {
  const today = getTodayLA()
  const shift = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  const from = shift(today, -60), soon = shift(today, 14)
  const [studs, books, team, fixed, coaches] = await Promise.all([
    allRows(() => svc.from('students').select('id, parent_id, current_level').order('id')),
    allRows(() => svc.from('bookings').select('id, parent_id, cs:class_sessions!bookings_class_session_id_fkey!inner(session_date, coach_id)')
      .in('status', ['confirmed', 'completed']).gte('cs.session_date', from).order('id')),
    allRows(() => svc.from('team_memberships').select('id, student_id').in('status', ['active', 'past_due', 'trialing']).order('id')),
    allRows(() => svc.from('fixed_classes').select('id, parent_id').eq('status', 'active').order('id')),
    svc.from('coaches').select('id, first_name, last_name').order('first_name'),
  ])
  const tags = new Map<string, FamilyTags>()
  const get = (pid: string) => { let t = tags.get(pid); if (!t) { t = { levels: [], coaches: [], team: false, fixed: false, soon: false }; tags.set(pid, t) } return t }
  const parentOf = new Map<string, string>()
  for (const s of studs.data as { id: string; parent_id: string | null; current_level: number | null }[]) {
    if (!s.parent_id) continue
    parentOf.set(s.id, s.parent_id)
    const t = get(s.parent_id)
    if (s.current_level && !t.levels.includes(s.current_level)) t.levels.push(s.current_level)
  }
  for (const b of books.data as { parent_id: string | null; cs: { session_date: string; coach_id: string | null } | null }[]) {
    if (!b.parent_id || !b.cs) continue
    const t = get(b.parent_id)
    if (b.cs.coach_id && !t.coaches.includes(b.cs.coach_id)) t.coaches.push(b.cs.coach_id)
    if (b.cs.session_date >= today && b.cs.session_date <= soon) t.soon = true
  }
  for (const m of team.data as { student_id: string }[]) { const pid = parentOf.get(m.student_id); if (pid) get(pid).team = true }
  for (const f of fixed.data as { parent_id: string | null }[]) { if (f.parent_id) get(f.parent_id).fixed = true }
  const used = new Set([...tags.values()].flatMap(t => t.coaches))
  const names = ((coaches.data || []) as { id: string; first_name: string | null; last_name: string | null }[])
    .filter(c => used.has(c.id))
    .map(c => ({ id: c.id, name: `${c.first_name || ''} ${c.last_name || ''}`.trim() || '—' }))
  return { tags, coaches: names }
}
