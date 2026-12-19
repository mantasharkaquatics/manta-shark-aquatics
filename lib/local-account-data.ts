/* What this device keeps for the signed-in family, cleared when they sign
   out (14-role test 2, J06: the chat draft, the swimmers' check-in codes and
   the calendar's device code stayed for whoever signed in next). Settings
   that belong to the device, not the account -- the language, the swimmer
   spin hint -- stay. Never throws. */
import { forgetFamilyRole } from '@/lib/my-parent'

const SESSION_KEYS = ['msa_chat_draft', 'msa_chat_open', 'msa_chat_about', 'msa_suggest_draft', 'msa.booking.resume', 'msa.booking.family.resume', 'msa_safety_draft']
const SESSION_PREFIXES = ['msa_scroll:']
/* Not msa_cal_device (20-role test, 2026-12-01): the iPhone calendar's
   device code stays with the phone. The server keeps one link per device AND
   person (lib/calendar-feed deviceFeedToken), so someone else signing in
   gets their own; the same parent signing in again gets the same link back
   with its ✓ -- forgetting it made a second subscription, every lesson twice. */
const LOCAL_KEYS = ['msa_cal_card_seen', 'msa_celebrated', 'msa_monthly_seen', 'msa_me_seen']
const LOCAL_PREFIXES = ['msa_qr_v1:', 'msa_times_seen:', 'msa_count:']

function sweep(store: Storage, keys: string[], prefixes: string[]) {
  for (const k of keys) store.removeItem(k)
  const all: string[] = []
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k) all.push(k) }
  for (const k of all) if (prefixes.some(p => k.startsWith(p))) store.removeItem(k)
}

export function clearAccountData() {
  try { sweep(window.sessionStorage, SESSION_KEYS, SESSION_PREFIXES) } catch {}
  try { sweep(window.localStorage, LOCAL_KEYS, LOCAL_PREFIXES) } catch {}
  forgetFamilyRole()
}
