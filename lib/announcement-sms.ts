import { SMS_COMPLIANCE_SUFFIX } from '@/lib/sms-compliance'

/* A school notice by text message (owner, 2026-12-25: "push, email and SMS,
   with clear buttons, and nobody can send by mistake"). Shared by the desk's
   page (the preview and the count) and the server (what goes out).

   - Only kind 'notice'. Events and offers are marketing, and the SMS terms
     say we send no marketing texts -- they are never texted.
   - Only to the main account's phone (texts always go there), and only to
     families who agreed to "School notices" in the SMS terms: parents.
     sms_terms_version on or after LEGAL_VERSIONS.sms, written at sign-up.
     A number that replied STOP is refused by Twilio itself.
   - Only between 8 AM and 9 PM Los Angeles time (the hours the law allows
     texts in); a scheduled one must be set for 8:00 to 8:30 PM, as the cron
     may send it up to 15 minutes late.
   - The words are the title and the start of the text, as typed. */

export const SMS_HOURS = { from: 8, to: 21 } as const
/** The latest a scheduled text may be set for, in minutes after midnight. */
export const SMS_LAST_SCHEDULE_MIN = 20 * 60 + 30
/** Title plus text, at most this many characters, before the closing line. */
export const SMS_WORDS_MAX = 180

/** Hour and minute in Los Angeles for a moment. */
export function laClock(d: Date): { h: number; m: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(d)
  const n = (k: string) => Number(parts.find(p => p.type === k)?.value || 0)
  return { h: n('hour') % 24, m: n('minute') }
}

/** May a text go out at this moment? */
export function smsHourOk(d: Date = new Date()): boolean {
  const { h } = laClock(d)
  return h >= SMS_HOURS.from && h < SMS_HOURS.to
}

/** May a text be scheduled for this moment (8:00 to 8:30 PM, LA)? */
export function smsScheduleOk(d: Date): boolean {
  const { h, m } = laClock(d)
  const min = h * 60 + m
  return min >= SMS_HOURS.from * 60 && min <= SMS_LAST_SCHEDULE_MIN
}

/** The text message exactly as it goes out. */
export function smsText(title: string, body: string): string {
  const t = title.replace(/\s+/g, ' ').trim()
  const b = body.replace(/\s+/g, ' ').trim()
  let words = b ? `${t}: ${b}` : t
  if (words.length > SMS_WORDS_MAX) words = words.slice(0, SMS_WORDS_MAX - 1).trimEnd() + '…'
  return `Manta Shark Aquatics: ${words}${SMS_COMPLIANCE_SUFFIX}`
}

// Characters of the GSM alphabet that cost one; the extension ones cost two.
const GSM = /^[A-Za-z0-9 \n\r@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà]$/
const GSM_EXT = /^[\^{}\\[~\]|€]$/

/** How many parts a carrier splits this text into (each is billed). */
export function smsSegments(text: string): number {
  const chars = [...text]
  if (chars.every(c => GSM.test(c) || GSM_EXT.test(c))) {
    const len = chars.reduce((n, c) => n + (GSM_EXT.test(c) ? 2 : 1), 0)
    return len <= 160 ? 1 : Math.ceil(len / 153)
  }
  const units = text.length // UTF-16 code units
  return units <= 70 ? 1 : Math.ceil(units / 67)
}
