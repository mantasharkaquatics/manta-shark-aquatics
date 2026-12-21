import { applyPoints, DuplicateLedgerEntry } from '@/lib/points-wallet'
import { BIRTHDAY_GIFT_ON, BIRTHDAY_GIFT_POINTS } from '@/lib/points'
import { allRows, allRowsIn } from '@/lib/db-paging'
import { getT, toLocale, dateTag, type Locale } from '@/lib/i18n/all'
import { sendRawEmail } from '@/lib/email'
import { pushBirthdayGift } from '@/lib/push-text'
import { CONTACT_EMAIL, SCHOOL_MAILING_ADDRESS, SITE_URL } from '@/lib/site-config'
import { unsubscribeToken, unsubscribePageUrl, unsubscribeHeaders } from '@/lib/unsubscribe'
import { addDaysYMD, formatDateLA, laWallTimeToUtcMs } from '@/lib/date'
import { ADULT_AGE, accountHolderOf, missingHolderColumn, type HolderRow } from '@/lib/account-holder'

/* BIRTHDAY CARDS (owner, 2026-10-14) AND THE BIRTHDAY GIFT (2026-12-21).

   Every morning at 8 (Pacific, cron-job.org -> /api/cron/birthday-cards) each
   swimmer whose birthday it is gets a card by email, in the family's language,
   and -- apart from the card -- a gift of points when they swim with us.

   - The card, who: every swimmer, taking lessons or not, child or adult, whose family is
     subscribed to the newsletter and has an email. The card carries a gift and
     a booking button, which makes it marketing mail; the newsletter switch is
     the family's consent, and the footer has a one-click unsubscribe link.
   - Nothing goes to families while SCHOOL_MAILING_ADDRESS is empty: US law
     wants a postal address in marketing mail. Test cards to staff still go.
   - Three versions: a child taking lessons ("active": a lesson in the last 60
     days or one booked ahead), a child who is not ("returning": the button
     books a lesson and the text says come back), and an adult, 18 or over
     ("adult": no age number, and spoken to directly when the account holder
     is the swimmer).
   - The gift: one 1-on-1 lesson's worth of granted points, good for three
     months, to every swimmer who had a lesson in the last twelve months (not
     only the Swim Assessment) or is on the Swim Team. A new account or a
     swimmer added for the points has neither. **Never tied to the newsletter
     or to push**: Apple does not allow a reward for turning push on (App
     Store 5.1.2(i)). A family that takes offers by push hears of it at once;
     every family with the app finds it in the 通知 list and the statement.
   - One card and one gift per swimmer per year: birthday_cards has
     (student_id, year) unique, and the ledger has a unique index on swimmer
     and year, so a second run, or a birthday corrected later, gives nothing
     again. A card whose email failed is tried again by the next few days'
     runs (LOOKBACK_DAYS).
   - Born on 29 February: the card comes on 28 February in other years. */

type Svc = any

export { BIRTHDAY_GIFT_ON, BIRTHDAY_GIFT_POINTS }
// Also written out in the terms (Section 3, "three months"): change both together.
export const BIRTHDAY_GIFT_MONTHS = 3
export { ADULT_AGE }
const ACTIVE_WINDOW_DAYS = 60
/** The gift asks for a lesson this recently. In the terms (Section 3) too. */
const GIFT_LESSON_DAYS = 365

export type CardKind = 'active' | 'returning' | 'adult'

export type BirthdaySwimmer = {
  studentId: string
  parentId: string
  fullName: string
  firstName: string
  dob: string
  /** The age reached on this year's birthday. */
  age: number
  /** This year's birthday, YYYY-MM-DD (28 Feb for a 29 Feb birthday in a common year). */
  date: string
  kind: CardKind
  /** Had a lesson lately or has one booked: decides the button and the closing line. */
  active: boolean
  /** Taking lessons now, took them before, or has never had one (the text
   *  must not say "welcome back" to someone who has not been yet). */
  history: 'active' | 'returning' | 'new'
  /** An adult swimmer who is the account holder: spoken to as "you". */
  self: boolean
  parentFirstName: string
  email: string | null
  lang: Locale
  subscribed: boolean
  /** Gets the gift: a lesson in the last twelve months, or on the Swim Team. */
  gift: boolean
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

/** This year's birthday for a date of birth. */
export function birthdayIn(year: number, dob: string): string {
  const md = dob.slice(5, 10)
  if (md === '02-29' && !isLeap(year)) return `${year}-02-28`
  return `${year}-${md}`
}

const firstWord = (name: string) => (name || '').trim().split(/\s+/)[0] || ''

function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * Every swimmer whose birthday falls between `from` and `to` (YYYY-MM-DD,
 * inclusive, same year), with what their card would be. Subscribed or not:
 * the admin list shows everyone, the sender filters.
 */
export async function birthdaysBetween(svc: Svc, from: string, to: string, today: string): Promise<BirthdaySwimmer[]> {
  const year = Number(from.slice(0, 4))
  // Not a swimmer the desk deactivated (found 2026-10-15): a duplicate
  // record was paid a second gift, and a removed child still got a card.
  // The same filter the booking page and Admin > Booking use.
  // is_account_holder is read when the column exists
  // (docs/migration-account-holder-swimmer.sql); before that SQL runs the read
  // is made again without it and the name match decides.
  const readStudents = (cols: string) => allRows(() => svc.from('students')
    .select(cols).not('date_of_birth', 'is', null)
    .eq('is_active', true).order('id'))
  let { data: students, error } = await readStudents('id, full_name, date_of_birth, parent_id, is_account_holder')
  if (error && missingHolderColumn(error)) ({ data: students, error } = await readStudents('id, full_name, date_of_birth, parent_id'))
  if (error) throw new Error('students: ' + (error.message || error))
  // Every active swimmer by family: who the account holder is depends on the
  // family's other swimmers too (lib/account-holder.ts accountHolderOf).
  const familyOf = new Map<string, HolderRow[]>()
  for (const st of (students || []) as (HolderRow & { parent_id: string })[]) {
    if (!st.parent_id) continue
    familyOf.set(st.parent_id, [...(familyOf.get(st.parent_id) || []), st])
  }
  const due = (students || []).map((s: any) => ({ s, date: birthdayIn(year, String(s.date_of_birth)) }))
    .filter((x: any) => x.date >= from && x.date <= to && String(x.s.date_of_birth).slice(0, 4) < String(year))
  if (due.length === 0) return []

  // Every read here throws on error (found 2026-10-15). A failed parents read
  // used to leave every family with no email, so the whole day was counted
  // "not subscribed", the run said 200 and nobody got a card that year.
  const parentIds = [...new Set(due.map((x: any) => x.s.parent_id).filter(Boolean))] as string[]
  const parents = new Map<string, any>()
  const { data: fams, error: famErr } = await allRowsIn(parentIds, chunk => svc.from('parents')
    .select('id, first_name, last_name, email, preferred_language, newsletter_subscribed, deletion_requested_at').in('id', chunk).order('id'))
  if (famErr) throw new Error('parents: ' + (famErr.message || famErr))
  for (const p of fams) parents.set(p.id, p)

  // Lessons in the last 60 days or ahead, for the "active" test. Paged, with
  // the date embedded (found 2026-10-15): one unpaged read stopped at 1,000
  // rows in no fixed order, so the admin month view could drop a swimmer's
  // recent lessons and show them the "come back" card.
  const studentIds = due.map((x: any) => x.s.id)
  const active = new Set<string>()
  const ever = new Set<string>()
  const swims = new Set<string>()
  const giftSince = addDays(today, -GIFT_LESSON_DAYS)
  const since = addDays(today, -ACTIVE_WINDOW_DAYS)
  const { data: rows, error: bookErr } = await allRowsIn(studentIds, chunk => svc.from('bookings')
    .select('id, student_id, is_trial, cs:class_sessions!bookings_class_session_id_fkey(session_date)')
    .in('student_id', chunk).in('status', ['confirmed', 'completed']).order('id'))
  if (bookErr) throw new Error('bookings: ' + (bookErr.message || bookErr))
  for (const r of rows) {
    const d: string | undefined = r.cs?.session_date
    if (d && d >= since) active.add(r.student_id)
    if (d && d < today) ever.add(r.student_id)
    // A lesson already had, not one booked ahead: that could be cancelled again.
    if (d && d < today && d >= giftSince && !r.is_trial) swims.add(r.student_id)
  }
  const { data: team, error: teamErr } = await allRowsIn(studentIds, chunk => svc.from('team_memberships')
    .select('id, student_id').in('student_id', chunk).in('status', ['active', 'past_due', 'trialing']).order('id'))
  if (teamErr) throw new Error('team_memberships: ' + (teamErr.message || teamErr))
  for (const m of team) swims.add(m.student_id)

  return due.map(({ s, date }: any): BirthdaySwimmer => {
    const p = parents.get(s.parent_id) || {}
    const dob = String(s.date_of_birth)
    const age = Number(date.slice(0, 4)) - Number(dob.slice(0, 4))
    const firstName = firstWord(s.full_name)
    const adult = age >= ADULT_AGE
    const isActive = active.has(s.id)
    return {
      studentId: s.id, parentId: s.parent_id, fullName: s.full_name || '', firstName, dob, age, date,
      kind: adult ? 'adult' : isActive ? 'active' : 'returning',
      active: isActive,
      history: isActive ? 'active' : ever.has(s.id) ? 'returning' : 'new',
      // Is this adult the account holder: marked true, or -- only when nobody
      // in the family is marked, this one is unmarked and the only adult --
      // the whole-name match. As of the birthday itself.
      self: adult && accountHolderOf(familyOf.get(s.parent_id) || [], p.first_name, p.last_name, date) === s.id,
      parentFirstName: p.first_name || '',
      email: p.email || null,
      lang: toLocale(p.preferred_language),
      subscribed: !!p.newsletter_subscribed,
      gift: BIRTHDAY_GIFT_ON && !!p.id && !p.deletion_requested_at && swims.has(s.id),
    }
  }).sort((a: BirthdaySwimmer, b: BirthdaySwimmer) => a.date.localeCompare(b.date) || a.fullName.localeCompare(b.fullName))
}

// ---------------------------------------------------------------------------
// The card. Table layout and inline styles: what Gmail, Outlook and Apple Mail
// render alike. Images are PNGs on the site (public/email). The media query
// only tightens the margins and stacks the footer on phones; clients that
// ignore it still get a card that reads.

const NAVY = '#12254a', ORANGE = '#f09800', INK = '#16294a', MUTED = '#5d6f8f'
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang TC', 'Microsoft JhengHei', Helvetica, Arial, sans-serif"
const SERIF = "Georgia, 'Times New Roman', 'PingFang TC', 'Songti TC', serif"

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

function ordinal(n: number): string {
  const v = n % 100
  if (v >= 11 && v <= 13) return n + 'th'
  return n + (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th')
}

export function renderBirthdayCard(sw: BirthdaySwimmer, opts: { points: number; expiresAt: string; parentId: string; test?: boolean }) {
  const L = sw.lang
  const t = getT(L)
  const name = esc(sw.firstName || sw.fullName)
  const site = SITE_URL
  const adult = sw.kind === 'adult'
  const expires = new Date(opts.expiresAt).toLocaleDateString(dateTag(L, 'en-US'), { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'long', day: 'numeric' })

  const subject = (opts.test ? '[TEST] ' : '') + (adult
    ? t('bday.email.subjectAdult', { name: sw.firstName })
    : t('bday.email.subject', { name: sw.firstName, age: sw.age, ord: ordinal(sw.age) }))
  const title = adult ? t('bday.email.titleAdult', { name }) : t('bday.email.title', { name, age: sw.age })
  const hero = adult
    ? `<div style="font-family:${SERIF};font-size:54px;line-height:1.1;font-weight:700;color:${ORANGE};">${t('bday.email.heroAdult')}</div>`
    : `<div class="big" style="font-family:${SERIF};font-size:150px;line-height:.9;font-weight:700;color:${ORANGE};">${sw.age}</div>`

  // The words follow the swimmer's age (owner, 2026-10-14): 0-17 playful and
  // spoken to the child; 18-30 drive and training; 31-40 staying active and
  // healthy; 41+ health and learning for life. p1 carries the age band, p2
  // how they stand with the school -- someone who has never had a lesson is
  // not "welcomed back". Adults are spoken to as "you" when they hold the
  // account, otherwise the parent reads about them by name.
  const band = !adult ? 'kid' : sw.age <= 30 ? '18' : sw.age <= 40 ? '31' : '41'
  const h = sw.history
  const who = sw.self ? 'Self' : 'Other'
  const hi = band === 'kid' ? t('bday.email.dearKid', { name })
    : sw.self ? t('assess.email.hi', { name: esc(sw.parentFirstName) || name }) : t('assess.email.hi', { name: esc(sw.parentFirstName || '') })
  const sub = t(band === 'kid' ? 'bday.email.sub' : `bday.email.sub${band}`)
  const p1 = band === 'kid' ? t('bday.email.p1Kid') : t(`bday.email.p1Adult${band}${who}`, { name })
  const hk = h === 'active' ? 'Active' : h === 'returning' ? 'Returning' : 'New'
  const p2 = band === 'kid' ? t(`bday.email.p2Kid${hk}`) : t(`bday.email.p2Adult${hk}${who}`, { name })
  // One main button, about what the reader has just read (owner, 2026-12-21):
  // spend the gift; else see the lessons they have; else book one. Booking
  // links carry the swimmer, so 幫誰 is already answered. Signed out, proxy.ts
  // sends the family to sign in and then on to the same page.
  const sid = encodeURIComponent(sw.studentId)
  const lessons = { label: sw.self ? t('bday.email.btnMine') : t('bday.email.btnLessons', { name }), href: `${site}/dashboard/schedule` }
  const main = opts.points > 0 ? { label: t('bday.email.btnGift', { n: opts.points }), href: `${site}/booking?student=${sid}` }
    : sw.active ? lessons
    : { label: t('bday.email.btnBook'), href: `${site}/booking?student=${sid}` }
  // The quieter second one, only beside a gift: a swimmer in lessons has
  // something to look at.
  const second = !(opts.points > 0 && sw.active) ? null
    : sw.self ? lessons
    : { label: t('bday.email.btnProgress', { name }), href: `${site}/dashboard?records=${sid}` }
  // The colour is on the cell as well as the link, and the whole width is the
  // link, so it is a full-size button in Outlook too (which ignores padding on
  // an inline link).
  const button = (b: { label: string; href: string }, quiet = false) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${quiet ? '#ffffff' : NAVY}" style="border-radius:12px;background:${quiet ? '#ffffff' : NAVY};border:2px solid ${NAVY};"><a href="${b.href}" style="display:block;padding:14px 16px;color:${quiet ? NAVY : '#ffffff'};font-size:17px;line-height:22px;font-weight:800;text-decoration:none;border-radius:10px;">${b.label}</a></td></tr></table>`

  // A test card goes to staff: its link must not be able to unsubscribe the
  // family it was made from, so it points at the page without a token.
  const token = opts.test ? null : unsubscribeToken(opts.parentId)
  const unsub = token ? unsubscribePageUrl(opts.parentId, token) : `${site}/unsubscribe`
  const address = SCHOOL_MAILING_ADDRESS.trim() || (opts.test ? '(mailing address not set yet)' : '')

  const lane = `<img src="${site}/email/lane-rope.png" width="600" alt="" style="display:block;width:100%;height:auto;border:0;">`
  // The gift ticket only when this swimmer got a gift: what it is, what it is
  // worth, the last day, and the button that uses it, all in one box. Navy on
  // the amber throughout -- white and brown on it were hard to read.
  const ticket = opts.points > 0 ? `<tr><td class="pad" style="background:#ffffff;padding:26px 36px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${ORANGE}" style="background:${ORANGE};border-radius:16px;color:${NAVY};">
   <tr><td align="center" style="padding:22px 20px 18px;">
     <div style="font-size:15px;line-height:1.4;font-weight:800;">${t('bday.email.ticket', { name })}</div>
     <div class="pts" style="font-size:46px;line-height:1.15;font-weight:900;margin-top:2px;">${t('bday.email.points', { n: opts.points })}</div>
     <div style="font-size:19px;line-height:1.4;font-weight:800;margin-top:4px;">${t('bday.email.ticketLine').replace('1-on-1', '<span style="white-space:nowrap;">1-on-1</span>')}</div></td></tr>
   <tr><td align="center" style="padding:16px 20px 20px;border-top:3px dashed #ffffff;">
     <div style="font-size:18px;line-height:1.4;font-weight:800;">${t('bday.email.valid', { date: expires })}</div>
     <div style="font-size:15px;line-height:1.5;margin:4px 0 16px;">${t('bday.email.ticketBody')}</div>
     ${button(main)}</td></tr>
  </table></td></tr>
` : ''
  const under = opts.points > 0 ? second : main
  const preheader = opts.points > 0 ? t('bday.email.preheader', { n: opts.points, date: expires }) : sub
  const html = `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="format-detection" content="address=no,telephone=no,date=no"><title>${esc(subject)}</title>
<style>a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}@media only screen and (max-width:480px){.big{font-size:112px!important}.h1m{font-size:28px!important}.pad{padding-left:22px!important;padding-right:22px!important}.pts{font-size:42px!important}.ftl{display:block!important;width:112px!important;margin:0 auto!important;padding:0!important}.ftr{display:block!important;border-left:0!important;padding:14px 0 0!important;text-align:center!important}}</style></head>
<body style="margin:0;padding:0;background:#fdf3e1;">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:#fdf3e1;">${preheader}${'&#8199;&#847; '.repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fdf3e1;font-family:${FONT};"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr><td style="background:#ffffff;border-radius:18px 18px 0 0;padding:0;"><img src="${site}/email/birthday-bunting.png" width="600" alt="" style="display:block;width:100%;height:auto;border:0;border-radius:18px 18px 0 0;"></td></tr>
<tr><td style="background:#ffffff;padding:0 36px;" align="center">
  ${hero}
  <div class="h1m" style="color:${NAVY};font-size:34px;line-height:1.15;font-weight:800;margin-top:10px;">${title}</div>
  <div style="color:${MUTED};font-size:17px;margin-top:8px;">${sub}</div></td></tr>
<tr><td style="background:#ffffff;padding:22px 0 0;">${lane}</td></tr>
<tr><td class="pad" style="background:#ffffff;padding:22px 36px 6px;">
  <p style="margin:0 0 12px;color:${INK};font-size:16px;line-height:1.7;">${hi}</p>
  <p style="margin:0 0 12px;color:${INK};font-size:16px;line-height:1.7;">${p1}</p>
  <p style="margin:0;color:${INK};font-size:16px;line-height:1.7;">${p2}</p></td></tr>
<tr><td class="pad" style="background:#ffffff;padding:16px 36px 0;"><div style="font-family:${SERIF};font-style:italic;color:${NAVY};font-size:19px;">&mdash; ${t('bday.email.sign')}</div></td></tr>
${ticket}${under ? `<tr><td class="pad" style="background:#ffffff;padding:${opts.points > 0 ? 14 : 26}px 36px 0;">${button(under, opts.points > 0)}</td></tr>
` : ''}<tr><td style="background:#ffffff;height:30px;line-height:30px;font-size:1px;">&nbsp;</td></tr>
<tr><td style="padding:0;">${lane}</td></tr>
<tr><td class="pad" style="background:${NAVY};padding:26px 36px 24px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td class="ftl" width="112" valign="middle" style="padding-right:18px;">
      <a href="${site}" style="display:block;background:#ffffff;border-radius:12px;padding:8px;"><img src="${site}/email-logo.png" width="96" alt="Manta Shark Aquatics" style="display:block;width:96px;height:auto;border:0;"></a></td>
    <td class="ftr" valign="middle" style="border-left:1px solid #2c4475;padding-left:18px;color:#ffffff;font-size:14px;line-height:1.6;">
      <div style="font-weight:700;">${t('bday.email.foot')}</div>
      <a href="mailto:${CONTACT_EMAIL}" style="display:block;padding:10px 0;color:#f0b44d;font-size:15px;line-height:24px;text-decoration:underline;">${CONTACT_EMAIL}</a>
      <a href="${site}" style="display:block;padding:10px 0;color:#f0b44d;font-size:15px;line-height:24px;text-decoration:underline;">${site.replace(/^https?:\/\//, '')}</a></td>
  </tr></table>
  <div style="height:1px;background:#2c4475;margin:22px 0 16px;line-height:1px;font-size:1px;">&nbsp;</div>
  <div style="color:#a9b7d3;font-size:13px;line-height:1.6;text-align:center;">${t('bday.email.why')}<br><a href="${unsub}" style="display:inline-block;padding:11px 20px;color:#ffffff;font-size:14px;line-height:22px;text-decoration:underline;">${t('bday.email.unsubscribe')}</a>${address ? `<br><span style="color:#a9b7d3;text-decoration:none;">Manta Shark Aquatics &middot; ${esc(address).replace(/ /, '&#8203; ')}</span>` : ''}</div>
</td></tr>
</table></td></tr></table></body></html>`

  return { subject, html, headers: token ? unsubscribeHeaders(opts.parentId, token) : undefined }
}

// ---------------------------------------------------------------------------

/** The end of the day (Pacific) three months on. It used to be the same hour
 *  as the gift, so points "good until March 21" were gone at 8 that morning
 *  (found 2026-12-21). */
function threeMonthsFrom(now: Date): string {
  const d = new Date(formatDateLA(now) + 'T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + BIRTHDAY_GIFT_MONTHS)
  const next = addDaysYMD(d.toISOString().slice(0, 10), 1)
  return new Date(laWallTimeToUtcMs(next, '00:00') - 1000).toISOString()
}

/** Why a swimmer whose birthday it is gets no card, or null when they do. */
export function skipReason(sw: BirthdaySwimmer): 'not_subscribed' | 'no_email' | null {
  if (!sw.email) return 'no_email'
  if (!sw.subscribed) return 'not_subscribed'
  return null
}

export type RunResult = {
  date: string
  skipped?: 'no_mailing_address' | 'no_unsubscribe_secret'
  sent: number
  /** Gifts of points added by this run. */
  gifts: number
  alreadyDone: number
  notSubscribed: number
  failed: string[]
}

/** How many days back a run also looks (found 2026-10-15): a card whose email
 *  failed, or a day cron-job.org missed, used to be lost for the year because
 *  each run read only today's birthdays. sendOne does each step once per
 *  swimmer per year, so looking back sends what is still owed and nothing
 *  twice. */
export const LOOKBACK_DAYS = 3

/** Today's cards, plus any of the last few days' still unsent. Safe to run
 *  again: each step is done once per swimmer per year. */
export async function sendBirthdayCards(svc: Svc, today: string, now: Date = new Date()): Promise<RunResult> {
  const out: RunResult = { date: today, sent: 0, gifts: 0, alreadyDone: 0, notSubscribed: 0, failed: [] }
  // What marketing mail needs; the gift is not mail and is given regardless.
  if (!SCHOOL_MAILING_ADDRESS.trim()) out.skipped = 'no_mailing_address'
  else if (!unsubscribeToken('check')) out.skipped = 'no_unsubscribe_secret'

  const year = Number(today.slice(0, 4))
  // Not back past 1 January: birthdaysBetween reads within one year, and last
  // year's cards are rows of last year.
  const back = addDays(today, -LOOKBACK_DAYS)
  const from = back.slice(0, 4) === today.slice(0, 4) ? back : `${today.slice(0, 4)}-01-01`
  const swimmers = await birthdaysBetween(svc, from, today, today)
  for (const sw of swimmers) {
    // The counts describe today; an earlier day's swimmer only counts when
    // this run sends or fails their card.
    const isToday = sw.date === today
    try {
      const gift = sw.gift ? await giveGift(svc, sw, year, now) : null
      if (gift?.fresh) out.gifts++
      if (out.skipped) continue
      if (skipReason(sw)) { if (isToday) out.notSubscribed++; continue }
      const r = await sendOne(svc, sw, year, now, gift)
      if (r === 'done') { if (isToday) out.alreadyDone++ }
      else if (r === 'sent') out.sent++
      else out.failed.push(`${sw.studentId}: email not sent`)
    } catch (e: any) {
      console.error(`birthday card ${sw.studentId}:`, e?.message || e)
      out.failed.push(`${sw.studentId}: ${e?.message || e}`)
    }
  }
  return out
}

type Gift = { ledgerId: string; points: number; expiresAt: string | null; fresh: boolean }

/** The year's gift, once per swimmer: looked for in the ledger, then given.
 *  Two overlapping runs can both pass the look (found 2026-10-15); the unique
 *  index on the ledger (swimmer, year) refuses the second, applyPoints has
 *  already undone its wallet change, and the first one's row is used. */
async function giveGift(svc: Svc, sw: BirthdaySwimmer, year: number, now: Date): Promise<Gift> {
  const find = async (): Promise<Gift | null> => {
    const { data, error } = await svc.from('point_ledger').select('id, delta_granted, granted_expires_at')
      .eq('parent_id', sw.parentId).eq('reason', 'birthday_gift')
      .contains('pricing', { kind: 'birthday', studentId: sw.studentId, year }).limit(1)
    if (error) throw new Error('point_ledger: ' + error.message)
    const l = data?.[0]
    return l ? { ledgerId: l.id, points: Number(l.delta_granted), expiresAt: l.granted_expires_at, fresh: false } : null
  }
  const had = await find()
  if (had) return had
  try {
    const res = await applyPoints(svc, {
      parentId: sw.parentId, reason: 'birthday_gift', points: BIRTHDAY_GIFT_POINTS,
      toGranted: true, grantedExpiresAt: threeMonthsFrom(now), actor: 'system',
      note: `Birthday gift for ${sw.fullName}`,
      pricing: { kind: 'birthday', studentId: sw.studentId, year },
    })
    await pushBirthdayGift(svc, { parentId: sw.parentId, who: sw.firstName, points: BIRTHDAY_GIFT_POINTS, expiresAt: res.grantedExpiresAt || threeMonthsFrom(now) })
    return { ledgerId: res.ledgerId, points: BIRTHDAY_GIFT_POINTS, expiresAt: res.grantedExpiresAt, fresh: true }
  } catch (e) {
    if (!(e instanceof DuplicateLedgerEntry)) throw e
    const won = await find()
    if (!won) throw e
    return won
  }
}

async function sendOne(svc: Svc, sw: BirthdaySwimmer, year: number, now: Date, gift: Gift | null): Promise<'sent' | 'done' | 'email_failed'> {
  // 1. The row for this swimmer and year: made once, then only moved forward.
  let { data: row } = await svc.from('birthday_cards').select('id, status').eq('student_id', sw.studentId).eq('year', year).maybeSingle()
  if (row?.status === 'sent') return 'done'
  if (!row) {
    const { data: made, error } = await svc.from('birthday_cards').insert({
      student_id: sw.studentId, parent_id: sw.parentId, year, kind: sw.kind, status: 'pending', email_to: sw.email,
      ledger_id: gift?.ledgerId ?? null, points: gift?.points ?? 0,
    }).select('id, status').single()
    if (error) {
      if (/duplicate|unique/i.test(error.message)) return 'done' // another run has it
      throw new Error('birthday_cards insert: ' + error.message)
    }
    row = made
  }

  // 2. The card, with the gift on it when there was one.
  const card = renderBirthdayCard(sw, { points: gift?.points ?? 0, expiresAt: gift?.expiresAt || threeMonthsFrom(now), parentId: sw.parentId })
  const ok = await sendRawEmail({ to: sw.email!, subject: card.subject, html: card.html, headers: card.headers })
  await svc.from('birthday_cards').update(ok
    ? { status: 'sent', sent_at: new Date().toISOString(), email_to: sw.email, error: null }
    : { status: 'email_failed', error: 'email not sent' }).eq('id', row.id)
  return ok ? 'sent' : 'email_failed'
}

/** A test card to a member of staff: no points, no record. */
export async function sendTestCard(sw: BirthdaySwimmer, to: string, now: Date = new Date()): Promise<boolean> {
  const card = renderBirthdayCard(sw, { points: sw.gift ? BIRTHDAY_GIFT_POINTS : 0, expiresAt: threeMonthsFrom(now), parentId: sw.parentId, test: true })
  return sendRawEmail({ to, subject: card.subject, html: card.html })
}
