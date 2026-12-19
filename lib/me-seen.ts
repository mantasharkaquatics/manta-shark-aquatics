'use client'
import { useMemo, useSyncExternalStore } from 'react'

/* The 我的 tab's red dot clears once the family has looked (owner,
   2026-12-19: "a dot that never goes away is annoying"). Each thing that
   needs the family has a key from /api/parent/attention -- voucher:<id>,
   team:<membership id>, renew:<class id>:<last date>, owe:<points> -- and
   the card on 我的 that shows it carries the same red dot until it is
   tapped. A new voucher, a new failed charge or a different amount owed is
   a new key, so it lights the dot again. Kept on this device
   (localStorage), cleared on sign-out (lib/local-account-data.ts). */

const KEY = 'msa_me_seen'
export const ME_SEEN_EVENT = 'msa:me-seen'

export function meSeen(): Set<string> {
  try { return new Set(JSON.parse(window.localStorage.getItem(KEY) || '[]') as string[]) } catch { return new Set() }
}

export function markMeSeen(keys: string[]) {
  if (!keys.length) return
  const seen = meSeen()
  let changed = false
  for (const k of keys) if (!seen.has(k)) { seen.add(k); changed = true }
  if (!changed) return
  // Only the newest 200: old keys are for things long gone.
  try { window.localStorage.setItem(KEY, JSON.stringify([...seen].slice(-200))) } catch {}
  window.dispatchEvent(new Event(ME_SEEN_EVENT))
}

const subscribe = (fn: () => void) => {
  window.addEventListener(ME_SEEN_EVENT, fn)
  window.addEventListener('storage', fn)
  return () => { window.removeEventListener(ME_SEEN_EVENT, fn); window.removeEventListener('storage', fn) }
}
const raw = () => { try { return window.localStorage.getItem(KEY) || '[]' } catch { return '[]' } }

/** The keys already looked at, kept current as cards are tapped. */
export function useMeSeen(): Set<string> {
  const r = useSyncExternalStore(subscribe, raw, () => '[]')
  return useMemo(() => { try { return new Set(JSON.parse(r) as string[]) } catch { return new Set<string>() } }, [r])
}
