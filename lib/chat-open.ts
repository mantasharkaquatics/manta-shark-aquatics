// One chat widget is mounted by the page layouts (components/GlobalChat); a
// page that wants it -- the FAQ's "ask us", the adaptive-swim button -- asks it
// to open instead of mounting a second one. The text, if any, is put in the
// box but NOT sent: putting words in a parent's mouth and firing them off is
// not ours to do.
export const CHAT_OPEN_EVENT = 'msa:chat-open'

// The widget mounts only once GlobalChat knows who is signed in (a network
// round trip or more), so a request made before that -- /adaptive-swim?chat=1
// asks on page load, and a quick tap on "Ask us in chat" on a slow phone --
// had no listener and was lost (found 2026-10-08). The last request is kept
// here as well, and the widget takes it when it mounts. A minute old, it is
// stale: the visitor has moved on.
const PENDING_KEY = '__msaChatOpenPending'
const PENDING_MAX_AGE_MS = 60_000
type Pending = { text: string; at: number; toTeam?: boolean; about?: string }
// Set by the widget (reportChatOpen below): is the panel open.
const OPEN_KEY = '__msaChatIsOpen'

/** opts.about: what the family is asking about -- one lesson, as a line
 *  ("11月5日（四）3:35 PM · 一對四團體班 · CC"). The chat offers it above the
 *  box and puts it at the head of the message, so the desk (and the
 *  assistant) know which lesson without asking (owner, 2026-11-04). */
export function openChat(text?: string, opts: { toTeam?: boolean; about?: string } = {}) {
  if (typeof window === 'undefined') return
  const toTeam = !!opts.toTeam
  const about = opts.about || ''
  ;(window as unknown as Record<string, Pending | null>)[PENDING_KEY] = { text: text || '', at: Date.now(), toTeam, about }
  window.dispatchEvent(new CustomEvent(CHAT_OPEN_EVENT, { detail: { text: text || '', toTeam, about } }))
}

/* Straight to a person (owner, 2026-11-04, 問題 15 選項 A: the families of the
   adaptive-swim programme want a teacher, not the assistant). A visitor gets
   the "ask the team" form with the text filled in; a signed-in family's
   message goes to the desk through /api/chat/to-team and the assistant does
   not answer it. */
export const openChatToTeam = (text?: string) => openChat(text, { toTeam: true })

/** The open request not yet handled, if any; clears it. */
export function takePendingChatOpen(): { text: string; toTeam?: boolean; about?: string } | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as Record<string, Pending | null>
  const p = w[PENDING_KEY]
  w[PENDING_KEY] = null
  if (!p || Date.now() - p.at > PENDING_MAX_AGE_MS) return null
  // The widget opens on it now; count it open until the widget says so itself.
  ;(window as unknown as Record<string, boolean | undefined>)[OPEN_KEY] = true
  return { text: p.text, toTeam: !!p.toTeam, about: p.about || '' }
}

/* Whether the chat panel is open, or about to be (found 2026-10-15): the
   dashboard's low-balance notice opened under the chat that a ?chat=1 email
   link had opened -- full-screen on a phone -- and was then recorded as seen.
   The widget reports each change; before it has mounted, a request still
   waiting (openChat above) or a panel the widget will restore from this tab's
   last page (msa_chat_open) counts as open. */
export const CHAT_STATE_EVENT = 'msa:chat-state'

export function reportChatOpen(open: boolean) {
  if (typeof window === 'undefined') return
  ;(window as unknown as Record<string, boolean | undefined>)[OPEN_KEY] = open
  window.dispatchEvent(new Event(CHAT_STATE_EVENT))
}

export function chatIsOpen(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as Record<string, unknown>
  const p = w[PENDING_KEY] as Pending | null | undefined
  if (p && Date.now() - p.at <= PENDING_MAX_AGE_MS) return true
  const known = w[OPEN_KEY] as boolean | undefined
  if (known !== undefined) return known
  try { return sessionStorage.getItem('msa_chat_open') === '1' } catch { return false }
}

export function onChatStateChange(cb: () => void) {
  window.addEventListener(CHAT_STATE_EVENT, cb)
  window.addEventListener(CHAT_OPEN_EVENT, cb)
  return () => { window.removeEventListener(CHAT_STATE_EVENT, cb); window.removeEventListener(CHAT_OPEN_EVENT, cb) }
}

// The notice posted when the desk hands a conversation back to the assistant
// (app/api/admin/chat-handoff). Stored with metadata.key so the widget can
// show it in the family's language; the English body is what the admin
// screen shows, and what rows written before the key existed carry.
export const CHAT_HANDBACK_KEY = 'handback'
export const CHAT_HANDBACK_EN = 'Front desk session has ended. Our AI assistant will continue to help you here.'
// Posted when the desk has been quiet for 30 minutes and the family writes
// again (lib/chat-handback.ts): the AI answers from here.
export const CHAT_HANDBACK_AUTO_KEY = 'handback_auto'
export const CHAT_HANDBACK_AUTO_EN = 'The front desk has not replied for 30 minutes, so our AI assistant is answering here. The desk can still see this conversation.'

// Fired by the chat widget when the assistant changed the family's account
// this turn (cancelled a lesson, held an assessment). The dashboard listens and
// reads the account again, so the lesson does not sit there with its Cancel
// button and the old balance until a reload (found 2026-10-08).
export const ACCOUNT_CHANGED_EVENT = 'msa:account-changed'

/* The school's unread replies, for the app's 訊息 tab (components/AppShell):
   the chat widget reports its count, the tab shows it. */
export const CHAT_UNREAD_EVENT = 'msa:chat-unread'
const UNREAD_KEY = '__msaChatUnread'
export function reportChatUnread(n: number) {
  if (typeof window === 'undefined') return
  ;(window as unknown as Record<string, number>)[UNREAD_KEY] = n
  window.dispatchEvent(new Event(CHAT_UNREAD_EVENT))
}
export function chatUnread(): number {
  if (typeof window === 'undefined') return 0
  return (window as unknown as Record<string, number | undefined>)[UNREAD_KEY] || 0
}

/** 訊息's bell (owner, 2026-11-17): the app's top bar (components/AppShell)
 *  asks the 訊息 screen to open its list of school news and notices, and the
 *  screen says when that list was looked at, so the red number goes. */
export const INBOX_OPEN_EVENT = 'msa:inbox-open'
export const INBOX_SEEN_EVENT = 'msa:inbox-seen'
/** The conversation was read on the server: the 訊息 tab's number and the
 *  icon's drop at once, not at the next minute's count (20-role test). */
export const CHAT_READ_EVENT = 'msa:chat-read'
