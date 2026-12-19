import { createHmac, timingSafeEqual } from 'crypto'

/* A receipt opened from the app (owner, 2026-12-19, version A). The app's
   receipt sheet has 存成 PDF, which opens the full receipt page in the app's
   own browser (SFSafariViewController / a Chrome Custom Tab). That browser
   does not share the app's sign-in, so /api/invoices/<id>/pdf would ask the
   family to sign in again. The sheet's API therefore hands out a link signed
   for that one receipt, good for RECEIPT_LINK_MINUTES; the page accepts it
   in place of a session. */

export const RECEIPT_LINK_MINUTES = 10

function secret(): string | null {
  return process.env.RECEIPT_LINK_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || null
}

function sign(id: string, exp: number, key: string): string {
  return createHmac('sha256', key).update(`receipt:${id}:${exp}`).digest('base64url')
}

/** The query string (`e=…&s=…`) that opens this receipt without a session, or
 *  null when no secret is configured. */
export function receiptLinkQuery(id: string, now = Date.now()): string | null {
  const key = secret()
  if (!key) return null
  const exp = Math.floor(now / 1000) + RECEIPT_LINK_MINUTES * 60
  return `e=${exp}&s=${sign(id, exp, key)}`
}

export function verifyReceiptLink(id: string, e: string | null, s: string | null, now = Date.now()): boolean {
  const key = secret()
  if (!key || !id || !e || !s || !/^\d{1,12}$/.test(e)) return false
  const exp = Number(e)
  if (exp * 1000 < now) return false
  const a = Buffer.from(sign(id, exp, key))
  const b = Buffer.from(s)
  return a.length === b.length && timingSafeEqual(a, b)
}
