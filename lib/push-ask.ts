import { pushPlugin, type PushPermission } from '@/lib/native-app'

/* Asking a family to turn on push (owner, 2026-12-21; components/PushAsk.tsx).
   The phone's own question is only ever opened from our screen: the iPhone
   asks once in the life of the app, so it is not spent before the family has
   read what it is for. AppBridge only reports what was answered. */

/** Sent after the phone's question was answered, so AppBridge tells the server at once. */
export const PUSH_ANSWERED_EVENT = 'msa:push-answered'

/** School news (off unless a family says yes, Apple 4.5.4) is asked about once per phone: here or in the bell's list. */
const NEWS_ASKED = 'msa_news_push_asked'
export function newsAsked(): boolean {
  try { return localStorage.getItem(NEWS_ASKED) === '1' } catch { return false }
}
export function markNewsAsked() {
  try { localStorage.setItem(NEWS_ASKED, '1') } catch { /* private */ }
}
/** Turns the school-news switch on. False when it was not saved. */
export async function turnOnNews(): Promise<boolean> {
  try {
    const r = await fetch('/api/push/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ news: true }) })
    return r.ok
  } catch { return false }
}

/** What the phone says now; null outside the app or when it does not answer. */
export async function pushPermission(): Promise<PushPermission | null> {
  try { return (await pushPlugin()?.checkPermissions())?.receive ?? null } catch { return null }
}

/** Opens the phone's own question; null when it could not be opened. */
export async function askPushPermission(): Promise<PushPermission | null> {
  try {
    const p = (await pushPlugin()?.requestPermissions())?.receive ?? null
    window.dispatchEvent(new Event(PUSH_ANSWERED_EVENT))
    return p
  } catch { return null }
}
