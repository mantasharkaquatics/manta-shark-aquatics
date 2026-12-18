'use client'

import { useEffect, useRef } from 'react'

/* "Read it again now" (owner, 2026-12-18, next-batch items 1 and 3): sent
   by the app's pull-down (components/PullRefresh) and when the connection
   comes back (components/OfflineBar). Each page that can reload listens
   with useOnRefresh. In the app every tab stays mounted (TabPager), so only
   the page on screen answers: pass `active` (useTabPanel()?.active ?? true). */
export const REFRESH_EVENT = 'msa:refresh'

export function askRefresh() {
  window.dispatchEvent(new Event(REFRESH_EVENT))
}

export function useOnRefresh(fn: () => void, active = true) {
  const f = useRef(fn)
  f.current = fn
  const on = useRef(active)
  on.current = active
  useEffect(() => {
    const h = () => { if (on.current) f.current() }
    window.addEventListener(REFRESH_EVENT, h)
    return () => window.removeEventListener(REFRESH_EVENT, h)
  }, [])
}
