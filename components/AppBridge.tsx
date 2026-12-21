'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { handleAppBack } from '@/lib/app-back'
import { createClient } from '@/lib/supabase/client'
import { useLocale } from '@/lib/i18n/provider'
import { browserPlugin, PAY_RETURN_EVENT } from '@/lib/pay-redirect'
import { APP_CLASS, TEXT_SIZE_FN, applyPhoneTextSize, appPlatform, appPlugin, pushPlugin, rememberToken, rememberedToken, type NativeListenable } from '@/lib/native-app'
import { clearAccountData } from '@/lib/local-account-data'
import { PUSH_ANSWERED_EVENT } from '@/lib/push-ask'
import { sanitizeNext } from '@/lib/safe-next'

/* Push notifications inside the phone app (owner, 2026-10-27; lib/push.ts).
   Renders nothing, and does nothing in a browser.

   When someone is signed in on the app: get the phone's Firebase token and
   tell the server who it belongs to (/api/push/device). It never opens the
   phone's own question: components/PushAsk.tsx says first what the notices
   are for (owner, 2026-12-21). Again each time the app comes
   back to the front, so the server knows the family still uses it. Signing
   out forgets the phone, so the next person's notices are not the last one's.
   Tapping a notification opens the page it names. */

export default function AppBridge() {
  const locale = useLocale()
  // The language the server writes this phone's notices in; sent again the
  // next time the app comes to the front.
  const localeRef = useRef(locale)
  // Tells the server again when the language changes. The first report goes
  // out from the sign-in page, which opens in the phone's language; the
  // family's own (the cookie, the dashboard) arrives a moment later, and both
  // test phones were left registered as English (2026-10-27).
  const resync = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (localeRef.current === locale) return
    localeRef.current = locale
    resync.current?.()
  }, [locale])

  // The app look, for a build the <head> script missed (lib/native-app.ts).
  useEffect(() => {
    if (appPlatform()) document.documentElement.classList.add(APP_CLASS)
  }, [])

  // The Android back button (lib/app-back.ts).
  const router = useRouter()
  useEffect(() => {
    const app = appPlugin()
    if (!app || appPlatform() !== 'android') return
    let handle: unknown = null
    try {
      handle = app.addListener('backButton', e => {
        const canGoBack = !!(e as { canGoBack?: boolean } | null)?.canGoBack
        handleAppBack({
          canGoBack,
          goHome: () => router.push('/dashboard'),
          minimize: () => { try { (app as { minimizeApp?: () => unknown }).minimizeApp?.() } catch { /* older build */ } },
        })
      })
    } catch { /* no listener: the build's own back stays */ }
    return () => {
      Promise.resolve(handle).then(h => { try { (h as { remove?: () => unknown } | null)?.remove?.() } catch { /* gone */ } }).catch(() => {})
    }
  }, [router])

  // Back from paying (lib/pay-redirect.ts, lib/app-return.ts): the browser
  // sheet closed by hand, or /api/app-return opened mantashark://open?next=…
  // -- then the sheet is closed here and the page to show is opened. Builds
  // that paid in Safari come back the same way, minus the sheet.
  useEffect(() => {
    const app = appPlugin()
    if (!app) return
    const handles: unknown[] = []
    const back = () => window.dispatchEvent(new Event(PAY_RETURN_EVENT))
    const on = (p: NativeListenable | null, ev: string, fn: (e: unknown) => void) => {
      if (!p) return
      try { handles.push(p.addListener(ev, fn)) } catch { /* older build */ }
    }
    on(app, 'appUrlOpen', e => {
      const url = (e as { url?: string } | null)?.url || ''
      if (!url.startsWith('mantashark://')) return
      const b = browserPlugin()
      if (b) b.close().catch(() => {})
      let next: string | null = null
      try { next = new URL(url.replace('mantashark://', 'https://x/')).searchParams.get('next') } catch { /* bad link */ }
      // Our own pages only. Any app or web page can open mantashark://, so
      // `next` is untrusted: the same check as the login page's ?next= (a
      // bare startsWith('/') let "/\\evil.com" through, which a URL parser
      // reads as //evil.com; review 2026-12-09).
      const safe = sanitizeNext(next)
      if (safe) router.push(safe)
      back()
    })
    // Opened from a long-press shortcut on the app icon (owner, 2026-12-18):
    // on a cold start the link came before this page could listen, so read
    // it once. Kept per tab session, so a reload does not open it again.
    try {
      const get = (app as unknown as { getLaunchUrl?: () => Promise<{ url?: string } | undefined> }).getLaunchUrl
      if (get && !sessionStorage.getItem('msa_launch_seen')) {
        sessionStorage.setItem('msa_launch_seen', '1')
        get.call(app).then(r => {
          const url = r?.url || ''
          if (!url.startsWith('mantashark://open')) return
          let next: string | null = null
          try { next = new URL(url.replace('mantashark://', 'https://x/')).searchParams.get('next') } catch { /* bad link */ }
          const safe = sanitizeNext(next)
          if (safe && safe !== window.location.pathname + window.location.search) router.push(safe)
        }).catch(() => {})
      }
    } catch { /* older build */ }
    on(browserPlugin() as NativeListenable | null, 'browserFinished', back)
    return () => {
      handles.forEach(h => Promise.resolve(h).then(x => { try { (x as { remove?: () => unknown } | null)?.remove?.() } catch { /* gone */ } }).catch(() => {}))
    }
  }, [router])

  // The iOS app shortens the page to the keyboard's top (html.msa-kb,
  // SceneDelegate.swift, 2026-11-10) instead of pushing it up, so the box
  // being typed in is brought into sight here if the shorter page hides it.
  useEffect(() => {
    if (appPlatform() !== 'ios') return
    const html = document.documentElement
    const show = () => {
      if (!html.classList.contains('msa-kb')) return
      const el = document.activeElement as HTMLElement | null
      if (!el || !el.matches('input, textarea, select, [contenteditable="true"]')) return
      const r = el.getBoundingClientRect()
      if (r.bottom > window.innerHeight - 8 || r.top < 0) el.scrollIntoView({ block: 'center' })
    }
    window.addEventListener('resize', show)
    return () => window.removeEventListener('resize', show)
  }, [])

  // The phone's text size may have been changed while the app was away (lib/native-app.ts).
  useEffect(() => {
    if (!appPlatform()) return
    // A build whose <head> script never ran still follows the phone.
    const w = window as unknown as { __msaTextSize?: unknown }
    if (typeof w.__msaTextSize !== 'function') {
      try { new Function('window.__msaTextSize=' + TEXT_SIZE_FN)() } catch {}
    }
    applyPhoneTextSize()
    const on = () => { if (document.visibilityState === 'visible') applyPhoneTextSize() }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])

  useEffect(() => {
    const fm = pushPlugin()
    const platform = appPlatform()
    if (!fm || !platform) return
    const supabase = createClient()
    const removers: (() => void)[] = []
    let busy = false
    let again = false

    const sync = async (freshToken?: string) => {
      // One at a time; a call that comes in meanwhile runs once more after,
      // so a language change during the first report is not lost.
      if (busy) { again = true; return }
      busy = true
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return
        const perm = (await fm.checkPermissions()).receive
        const granted = perm === 'granted'
        // Without permission there may be no token to fetch; the one from
        // before is then reported as switched off.
        const token = freshToken || (granted ? (await fm.getToken()).token : rememberedToken())
        if (!token) return
        rememberToken(token)
        await fetch('/api/push/device', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, platform, permission: granted, lang: localeRef.current }),
        })
      } catch {
        // A push is extra; nothing on the page depends on it.
      } finally {
        busy = false
        if (again) { again = false; sync() }
      }
    }
    resync.current = () => { sync() }
    removers.push(() => { resync.current = null })

    const forget = () => {
      const token = rememberedToken()
      if (!token) return
      rememberToken(null)
      fetch('/api/push/device', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {})
    }

    /* Listen to a native event without trusting the bridge's return value.
       Inside the app the plugins are reached through Capacitor's raw bridge
       (lib/native-app.ts), whose addListener does NOT return a promise; the
       first build called .then on it, and that uncaught error took the whole
       page down to "This page couldn't load" (found on the first Android
       run, 2026-10-27). A push is extra: nothing here may break the site. */
    const listen = (plugin: NativeListenable | null, event: string, fn: (e: unknown) => void) => {
      if (!plugin) return
      try {
        const handle = plugin.addListener(event, fn)
        Promise.resolve(handle).then(h => {
          const remove = (h as { remove?: () => unknown } | null)?.remove
          if (typeof remove === 'function') removers.push(() => { try { remove.call(h) } catch { /* gone */ } })
        }).catch(() => {})
      } catch { /* no listener, no crash */ }
    }

    sync()
    const answered = () => { sync() }
    window.addEventListener(PUSH_ANSWERED_EVENT, answered)
    removers.push(() => window.removeEventListener(PUSH_ANSWERED_EVENT, answered))
    listen(fm, 'tokenReceived', e => {
      const token = (e as { token?: string } | null)?.token
      if (token) sync(token)
    })
    listen(fm, 'notificationActionPerformed', e => {
      const url = (e as { notification?: { data?: Record<string, unknown> } } | null)?.notification?.data?.url
      // Our own pages only.
      if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) window.location.assign(url)
    })
    listen(appPlugin(), 'appStateChange', e => { if ((e as { isActive?: boolean } | null)?.isActive) sync() })

    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_IN') sync()
      if (event === 'SIGNED_OUT') { forget(); clearAccountData() }
    })
    removers.push(() => subscription.unsubscribe())

    return () => removers.forEach(r => r())
  }, [])

  return null
}
