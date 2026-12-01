'use client'

import { useEffect, useRef } from 'react'
import { isNativeApp } from '@/lib/native-app'

/* Going to Stripe (owner, 2026-12-01, 決定 1 選項 A).

   In a browser the page simply leaves for Stripe and comes back to the
   success page. Inside the app, Capacitor hands an outside address to
   Safari; the page never leaves, the button stayed on "going to payment…"
   and Safari, not signed in, showed the login page after paying. Now the
   app opens Stripe in its own browser sheet (@capacitor/browser:
   SFSafariViewController / a Chrome Custom Tab) over the page; the server
   sends the family back to /api/app-return, which opens the app again
   (mantashark://open?next=...), and AppBridge closes the sheet and shows
   that page. Builds without the Browser plugin keep going to Safari.

   Either way the page is still there underneath, so every page that pays
   resets its busy button and reads the balance again when the family is
   back: usePayReturn. */

interface BrowserPlugin {
  open(opts: { url: string; presentationStyle?: 'fullscreen' | 'popover'; toolbarColor?: string }): Promise<void>
  close(): Promise<void>
  addListener(event: string, fn: (e: unknown) => void): unknown
}

export function browserPlugin(): BrowserPlugin | null {
  if (!isNativeApp()) return null
  const c = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor
  const b = c?.Plugins?.Browser as BrowserPlugin | undefined
  return b && typeof b.open === 'function' ? b : null
}

/** Fired when the family is back from paying (the sheet closed, the app came
 *  back to the front, or the page was shown again from the back cache). */
export const PAY_RETURN_EVENT = 'msa:pay-return'

/** Sends the family to a Stripe page. 'sheet' = opened over this page (the
 *  app); 'page' = this page is leaving. */
export async function openPayment(url: string): Promise<'sheet' | 'page'> {
  const b = browserPlugin()
  if (b) {
    try {
      await b.open({ url, presentationStyle: 'fullscreen', toolbarColor: '#ffffff' })
      return 'sheet'
    } catch { /* fall through to the old way */ }
  }
  window.location.href = url
  return 'page'
}

/** Runs `fn` whenever the family may be back from a payment page or a bank
 *  app: the sheet closed, the app or tab came back to the front, or the page
 *  came back from the browser's back cache. */
export function usePayReturn(fn: () => void) {
  const ref = useRef(fn)
  useEffect(() => { ref.current = fn })
  useEffect(() => {
    const run = () => ref.current()
    const vis = () => { if (document.visibilityState === 'visible') run() }
    const show = (e: PageTransitionEvent) => { if (e.persisted) run() }
    window.addEventListener(PAY_RETURN_EVENT, run)
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('pageshow', show)
    return () => {
      window.removeEventListener(PAY_RETURN_EVENT, run)
      document.removeEventListener('visibilitychange', vis)
      window.removeEventListener('pageshow', show)
    }
  }, [])
}
