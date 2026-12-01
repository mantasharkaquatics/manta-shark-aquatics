import { LOCALE_COOKIE, toLocale } from '@/lib/i18n'

/* Paying from inside the phone app (owner, 2026-12-01, 決定 1 選項 A).
   The app opens Stripe in its own browser sheet (SFSafariViewController /
   Chrome Custom Tab, lib/pay-redirect.ts), or -- builds before that -- in
   Safari. Neither is signed in: the website's own pages (the dashboard, the
   success page) would show the login form there. So a checkout started from
   the app comes back to /api/app-return instead, which only says "paid, go
   back to the app" and opens it (mantashark://open?next=...). The app then
   closes the sheet and shows `next` (components/AppBridge.tsx). */

const APP_UA = 'MantaSharkApp'

/** The request came from the app's web view (its user agent; mobile/capacitor.config.json). */
export const fromApp = (req: Request) => (req.headers.get('user-agent') || '').includes(APP_UA)

export type ReturnKind = 'points' | 'team' | 'trial' | 'portal'

/** The page's language: the cookie the app's web view sent with this request. */
function langOf(req: Request) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([^;]+)`))
  return toLocale(m ? decodeURIComponent(m[1]) : 'en')
}

/** Where Stripe sends a family who paid (or left) from the app.
    `{CHECKOUT_SESSION_ID}` is filled in by Stripe, so it stays unencoded. */
export function appReturnUrl(req: Request, kind: ReturnKind, state: 'paid' | 'cancel') {
  const base = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin
  const sid = state === 'paid' && (kind === 'points' || kind === 'team') ? '&session_id={CHECKOUT_SESSION_ID}' : ''
  return `${base}/api/app-return?k=${kind}&s=${state}&lang=${langOf(req)}${sid}`
}

/** The page the app shows once it is open again. Only our own paths. */
export function appNext(kind: string, state: string, sessionId: string | null): string | null {
  const sid = sessionId && /^cs_[A-Za-z0-9_]+$/.test(sessionId) ? sessionId : null
  if (kind === 'trial') return state === 'paid' ? '/dashboard?trial=success' : '/dashboard?trial=cancelled'
  if (state !== 'paid' || !sid) return null
  if (kind === 'points') return `/checkout/success?session_id=${sid}`
  if (kind === 'team') return `/checkout/success?session_id=${sid}&team=1`
  return null
}
