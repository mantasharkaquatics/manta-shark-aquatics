'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useT, useLocale } from '@/lib/i18n/provider'
import { LOCALES, type Locale } from '@/lib/i18n'
import { appLook, coverViewport, appBadgePlugin, APP_SET_LOCALE_EVENT } from '@/lib/native-app'
import { myFamilyRole } from '@/lib/my-parent'
import { useMeSeen } from '@/lib/me-seen'
import { useFamilyRole } from '@/lib/use-viewer'
import { chatIsOpen, onChatStateChange, chatUnread, CHAT_UNREAD_EVENT, CHAT_READ_EVENT, INBOX_OPEN_EVENT, INBOX_SEEN_EVENT } from '@/lib/chat-open'
import { BRAND, FONT_BODY } from '@/lib/brand'

/* The phone app's own frame (owner, 2026-10-27): a top bar and five tabs --
   首頁 /dashboard, 預約 /booking, 課表 /dashboard/schedule, 訊息
   /dashboard/chat (the chat, school news and notices), 我的 /dashboard/me.
   Only inside the app (lib/native-app.ts appLook); in a
   browser this renders nothing and the site keeps its own bar and footer.
   What the app hides of the website is in app/globals.css (html.msa-app).

   The tabs are for a signed-in family; a view-only member has no 預約 (they
   cannot book).

   The look (owner, 2026-10-28): the top bar is the website's phone bar -- a
   floating white card with MANTA SHARK and its chevron -- without the book
   button and the menu; a language button sits on the right, and on any page
   that is not a tab a back arrow before the name. It never moves. The tabs
   float as a white capsule above the bottom edge, icons with their names,
   like Instagram's; scrolling down folds the names away and narrows it. */

const noSubscribe = () => () => {}

const SCROLL_KEY = 'msa_scroll:'
const TAB_ROOTS = new Set(['/dashboard', '/booking', '/dashboard/schedule', '/dashboard/chat', '/dashboard/me'])

/* What the round language button says: the language you are in now (as the
   website bar's, components/Navbar.tsx). */
const LOCALE_SHORT: Record<Locale, string> = { en: 'EN', 'zh-Hant': '繁', 'zh-Hans': '简' }

type Tab = { key: string; href: string; icon: React.ReactNode }

const I = (d: React.ReactNode) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
)
const ICONS = {
  home: I(<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />),
  book: I(<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M12 13v5M9.5 15.5h5" /></>),
  schedule: I(<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M7 14h3M7 17h3M13 14h4" /></>),
  chat: I(<path d="M4 5h16v11H9l-5 4z" />),
  me: I(<><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></>),
}

const css = `
  /* The top bar: the website's floating white card (Navbar .rn-bar, phone size). */
  .msa-ab { position: fixed; top: 8px; left: 8px; right: 8px; z-index: 60; height: 56px; display: flex; align-items: center; gap: 4px;
    padding: 0 8px 0 16px; background: #fff; border-radius: 10px; box-shadow: 0 6px 24px rgba(10,22,48,.16); font-family: ${FONT_BODY};
    transition: transform .55s cubic-bezier(.25,.8,.25,1), opacity .45s ease, box-shadow .45s ease; will-change: transform; }
  /* Scrolling down hides it; any scroll up brings it back (owner, 2026-11-01),
     on the same signal that shrinks the tabs. Slow and eased, fading as it
     goes, both ways (owner: "it went too fast -- smooth out and smooth in"). */
  html.msa-tabs-small .msa-ab { transform: translateY(calc(-100% - 16px)); opacity: 0; box-shadow: none; pointer-events: none; }
  /* Back while the keyboard is in it, so focus is never on something hidden (J77). */
  html.msa-tabs-small .msa-ab:focus-within { transform: none; opacity: 1; pointer-events: auto; box-shadow: 0 6px 24px rgba(10,22,48,.16); }
  .msa-ab.sub { padding-left: 4px; }
  .msa-ab-word { flex: 1; min-width: 0; display: inline-flex; align-items: center; font-weight: 800; font-size: 13.5px; letter-spacing: .26em;
    color: ${BRAND.navy}; text-decoration: none; white-space: nowrap; padding: 8px 0; }
  .msa-ab-word svg { width: 9px; height: 12px; margin-left: 8px; flex-shrink: 0; color: ${BRAND.blue}; }
  .msa-ab-back { width: 40px; height: 40px; min-height: 0; border: 0; background: none; color: ${BRAND.navy}; flex-shrink: 0;
    display: grid; place-items: center; cursor: pointer; border-radius: 10px; }
  .msa-ab-lang { position: relative; flex-shrink: 0; }
  .msa-ab-lang > button { width: 40px; height: 40px; min-height: 0; border-radius: 50%; border: 0; background: #eef1f6; color: ${BRAND.navy};
    display: grid; place-items: center; font: inherit; font-weight: 800; font-size: 14px; line-height: 1; cursor: pointer; }
  .msa-ab-menu { position: absolute; right: 0; top: calc(100% + 10px); min-width: 200px; background: #fff; border-radius: 12px;
    box-shadow: 0 16px 40px rgba(10,22,48,.22); padding: 8px; }
  .msa-ab-menu button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 44px;
    padding: 10px 12px; border-radius: 8px; border: 0; background: none; text-align: left; font: inherit; font-weight: 700; font-size: 15px;
    color: ${BRAND.ink}; cursor: pointer; }
  .msa-ab-menu button[aria-pressed="true"] { color: ${BRAND.blue}; }
  .msa-ab-back:focus-visible, .msa-ab-word:focus-visible, .msa-ab-lang button:focus-visible, .msa-ab-bell:focus-visible { outline: 2px solid ${BRAND.blue}; outline-offset: 2px; }
  /* 訊息's bell (owner, 2026-11-17, 樣本 B): school news and every notice, a
     red number while some are new. */
  .msa-ab-bell { position: relative; flex-shrink: 0; width: 40px; height: 40px; min-height: 0; border-radius: 50%; border: 0; background: #eef1f6;
    color: ${BRAND.navy}; display: grid; place-items: center; cursor: pointer; }
  .msa-ab-bell i { position: absolute; top: -2px; right: -3px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #e5484d;
    color: #fff; font-style: normal; font-size: 11px; font-weight: 800; line-height: 18px; text-align: center; box-shadow: 0 0 0 2px #fff; }

  /* The tabs: a floating white capsule (owner, 2026-10-28, "like Instagram",
     with the names kept). Small while the page is scrolled down, full size
     again on the way up: the names fold away and the capsule narrows. */
  /* Where Instagram puts its own: 22px over the screen's edge on an iPhone,
     over the home-indicator band rather than above it (owner, 2026-10-28,
     comparing the two side by side). 8px where there is no band. */
  .msa-tb { position: fixed; left: 12px; right: 12px; bottom: var(--app-tab-gap); z-index: 60; height: 64px;
    display: flex; align-items: stretch; padding: 6px; border-radius: 32px; font-family: ${FONT_BODY};
    background: rgba(255,255,255,.92); -webkit-backdrop-filter: blur(16px) saturate(1.4); backdrop-filter: blur(16px) saturate(1.4);
    border: 1px solid rgba(227,235,246,.9); box-shadow: 0 8px 28px rgba(10,22,48,.18);
    transition: left .22s ease, right .22s ease, height .22s ease, bottom .22s ease; }
  html.msa-tabs-small .msa-tb { left: 56px; right: 56px; height: 56px; bottom: var(--app-tab-gap); }
  /* On a narrow phone the small capsule kept 56px each side and its icons crowded (20-role test). */
  @media (max-width: 360px) { html.msa-tabs-small .msa-tb { left: 20px; right: 20px; } }
  /* One line each, cut rather than run into the next tab at large text (50-role test, 2026-11-05). */
  /* A cap in px, not em: em stayed at the design size while the phone's large
     text grew the letters, and cut them in half (14-role test 2, J25). */
  .msa-tb .lb { display: block; line-height: 1.3; max-height: 24px; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; transition: max-height .22s ease, opacity .18s ease; }
  .msa-tb .ic { transition: transform .22s ease; }
  html.msa-tabs-small .msa-tb .lb { max-height: 0; opacity: 0; }
  html.msa-tabs-small .msa-tb .ic { transform: scale(.9); }
  @media (prefers-reduced-motion: reduce) { .msa-ab, .msa-tb, .msa-tb .lb, .msa-tb .ic { transition: none; } }
  .msa-tb a { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
    border-radius: 26px; padding: 0 2px; font-size: 10.5px; font-weight: 800; color: #56647d; text-decoration: none;
    cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background .15s; }
  .msa-tb [aria-current="page"] { color: ${BRAND.navy}; background: #e6edf8; }
  .msa-tb a:focus-visible { outline: 2px solid ${BRAND.blue}; outline-offset: -2px; }
  .msa-tb .ic { position: relative; display: block; width: 24px; height: 24px; }
  .msa-tb .bd.dot { min-width: 10px; min-height: 0; width: 10px; height: 10px; padding: 0; top: -2px; right: -4px; border: 2px solid #fff; box-sizing: content-box; }
  .msa-tb .bd { position: absolute; top: -4px; right: -9px; min-width: 16px; min-height: 16px; padding: 0 4px; border-radius: 999px; box-sizing: border-box;
    background: #d13438; color: #fff; font-size: 10px; line-height: 1.6; text-align: center; font-style: normal; }
`

export default function AppShell() {
  const t = useT()
  const pathname = usePathname() || '/'
  const router = useRouter()
  // The class is on <html> before paint; the server cannot know, so its
  // render (and hydration) says false.
  const app = useSyncExternalStore(noSubscribe, appLook, () => false)
  const [signedIn, setSignedIn] = useState(false)
  // Known for the tab once asked (J08): 預約 is added once the role is known
  // to be one that books, so a view-only member never sees it flash.
  const role = useFamilyRole()
  const [chatOpen, setChatOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const locale = useLocale()
  const [langOpen, setLangOpen] = useState(false)
  const langRef = useRef<HTMLDivElement>(null)
  const langBtnRef = useRef<HTMLButtonElement>(null)

  // The language menu closes on a tap elsewhere, on Escape and on a new page.
  useEffect(() => {
    if (!langOpen) return
    const onDown = (e: PointerEvent) => { if (langRef.current && !langRef.current.contains(e.target as Node)) setLangOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setLangOpen(false); langBtnRef.current?.focus() } }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [langOpen])
  useEffect(() => { const id = setTimeout(() => setLangOpen(false), 0); return () => clearTimeout(id) }, [pathname])

  /* The website bar (components/Navbar) stays mounted, hidden, inside the
     app and already knows how to change the language -- the main account's
     saved language, a guardian's choice kept on the phone, the localised
     address. It is asked to, rather than copied. */
  const pickLocale = (l: Locale) => {
    setLangOpen(false)
    window.dispatchEvent(new CustomEvent(APP_SET_LOCALE_EVENT, { detail: l }))
  }

  useEffect(() => {
    if (!app) return
    const supabase = createClient()
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      setSignedIn(!!session)
      // Not inside this callback: Supabase warns it can deadlock.
      if (session) setTimeout(() => { myFamilyRole(supabase).catch(() => {}) }, 0)
    })
    const sync = () => { setChatOpen(chatIsOpen()); setUnread(chatUnread()) }
    sync()
    const off = onChatStateChange(sync)
    window.addEventListener(CHAT_UNREAD_EVENT, sync)
    return () => { subscription.unsubscribe(); off(); window.removeEventListener(CHAT_UNREAD_EVENT, sync) }
  }, [app])

  /* The 訊息 tab's red mark (owner, 2026-10-28): a number for unread chat
     replies, else a dot when 通知 has something newer than the last look.
     Asked of the server on every page, when the app comes back to the
     front, and every minute; the chat widget's own count is used too. */
  const [inbox, setInbox] = useState<{ notices: boolean; count: number; chat: number }>({ notices: false, count: 0, chat: 0 })
  // The server has answered at least once: until then the icon's number is left alone.
  const [inboxRead, setInboxRead] = useState(false)
  useEffect(() => {
    if (!app || !signedIn) return
    let live = true
    const ask = () => {
      if (document.visibilityState === 'hidden') return
      fetch('/api/app/inbox?summary=1', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
        .then(d => { if (live && d) { setInbox({ notices: !!d.notices, count: Number(d.count) || (d.notices ? 1 : 0), chat: Number(d.chat) || 0 }); setInboxRead(true) } }).catch(() => {})
    }
    ask()
    const id = setInterval(ask, 60000)
    document.addEventListener('visibilitychange', ask)
    // The bell's list was opened (app/(public)/dashboard/chat): all read.
    const seen = () => setInbox(i => ({ ...i, notices: false, count: 0 }))
    const read = () => setInbox(i => ({ ...i, chat: 0 }))
    window.addEventListener(INBOX_SEEN_EVENT, seen)
    window.addEventListener(CHAT_READ_EVENT, read)
    return () => { live = false; clearInterval(id); document.removeEventListener('visibilitychange', ask); window.removeEventListener(INBOX_SEEN_EVENT, seen); window.removeEventListener(CHAT_READ_EVENT, read) }
  }, [app, signedIn, pathname])

  /* The 我的 tab's red dot (audit 2026-12-19 #6): money that needs the family
     -- owed points, a failed Swim Team charge, a voucher about to run out, a
     fixed class open for renewal. Asked when a page opens and when the app
     comes back to the front, at most once a minute; not on the timer, since
     these change only when the family or the desk does something. A
     view-only member gets 401 and no dot. */
  const [meItems, setMeItems] = useState<string[]>([])
  // Once looked at on 我的, a thing no longer lights the dot (lib/me-seen.ts).
  const meSeenKeys = useMeSeen()
  const meDot = meItems.some(k => !meSeenKeys.has(k))
  const meAsked = useRef(0)
  // Leaving 我的, where the family may have just settled it: ask again.
  const wasMe = useRef(false)
  useEffect(() => {
    const onMe = pathname === '/dashboard/me'
    if (wasMe.current && !onMe) meAsked.current = 0
    wasMe.current = onMe
  }, [pathname])
  useEffect(() => {
    if (!app || !signedIn) return
    let live = true
    const ask = () => {
      if (document.visibilityState === 'hidden' || Date.now() - meAsked.current < 60000) return
      meAsked.current = Date.now()
      fetch('/api/parent/attention', { cache: 'no-store' }).then(r => (r.ok ? r.json() : r.status === 401 ? { items: [] } : null))
        .then(d => { if (live && d) setMeItems(Array.isArray(d.items) ? d.items : []) }).catch(() => {})
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => { live = false; document.removeEventListener('visibilitychange', ask) }
  }, [app, signedIn, pathname])

  /* The number on the app's icon (owner, 2026-11-19: "the same as in the
     app"): the bell's new ones plus the unread replies -- what the bell and
     the 訊息 tab show. A push sets it (lib/push.ts); this keeps it true as
     things are read here, and clears it on signing out. iPhone builds from
     2026-11-19 on (AppBadge.swift); others have no plugin and skip this. */
  const iconCount = inbox.count + Math.max(unread, inbox.chat)
  useEffect(() => {
    if (!app) return
    const badge = appBadgePlugin()
    if (!badge) return
    if (!signedIn) { badge.set({ count: 0 }).catch(() => {}); return }
    if (!inboxRead) return
    badge.set({ count: iconCount }).catch(() => {})
  }, [app, signedIn, inboxRead, iconCount])

  /* Down a little: the tabs small and the top bar gone. Up a little, or back
     near the top: both back.
     A few pixels either way are ignored, so a resting thumb does not make
     the bar flicker. Left on <html> (msa-tabs-small) so the booking page's
     bottom bar follows it (app/globals.css). */
  useEffect(() => {
    if (!app) return
    const root = document.documentElement
    let last = window.scrollY
    let ticking = false
    let from: EventTarget | null = null
    // The window, or a tab's own panel inside the app's pager (TabPager):
    // scroll events are heard on their way down (capture), as they do not
    // bubble. The pager's sideways scroll is not a page scroll.
    const onScroll = (e: Event) => {
      const t = e.target
      if (t instanceof HTMLElement && !t.classList.contains('tp-scroll')) return
      if (t !== from) { from = t; last = t instanceof HTMLElement ? t.scrollTop : window.scrollY }
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        ticking = false
        const y = from instanceof HTMLElement ? from.scrollTop : window.scrollY
        const dy = y - last
        if (y < 40) root.classList.remove('msa-tabs-small')
        else if (dy > 8) { root.classList.add('msa-tabs-small'); setLangOpen(false) }
        else if (dy < -8) root.classList.remove('msa-tabs-small')
        if (Math.abs(dy) > 8 || y < 40) last = y
      })
    }
    document.addEventListener('scroll', onScroll, { passive: true, capture: true })
    return () => { document.removeEventListener('scroll', onScroll, { capture: true }); root.classList.remove('msa-tabs-small') }
  }, [app])
  /* Back (the arrow, or a swipe) lands where the family was on that page,
     not at its top (owner, 2026-11-03: 我的 → 課程項目 → ‹ went to the top of
     我的). The place is noted when a link is tapped -- before the next page
     scrolls itself to the top -- and put back once the page is tall enough
     again: 我的 fills in from the server, so its first frame is short. */
  useEffect(() => {
    if (!app) return
    const here = () => location.pathname + location.search
    const root = document.documentElement
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]')
      if (!a || (a as HTMLAnchorElement).origin !== location.origin) return
      try { sessionStorage.setItem(SCROLL_KEY + here(), String(Math.round(window.scrollY))) } catch {}
    }
    // Started from the back event itself, not from a render: the router can
    // draw the earlier page before this listener hears the event.
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = true
    const stop = () => { stopped = true }
    const onPop = () => {
      clearTimeout(timer)
      let y = 0
      try { y = Number(sessionStorage.getItem(SCROLL_KEY + here())) || 0 } catch {}
      if (y <= 0) return
      const key = here(), started = Date.now()
      let steady = 0
      stopped = false
      const tick = () => {
        if (stopped || here() !== key) return
        if (root.scrollHeight - window.innerHeight >= y - 2 && Math.abs(window.scrollY - y) > 2) window.scrollTo(0, y)
        steady = Math.abs(window.scrollY - y) <= 2 ? steady + 1 : 0
        // Bar and tabs full size on arrival, as on any page.
        root.classList.remove('msa-tabs-small')
        if (steady < 4 && Date.now() - started < 2500) timer = setTimeout(tick, 60)
      }
      timer = setTimeout(tick, 0)
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('popstate', onPop)
    for (const ev of ['touchstart', 'wheel', 'keydown']) window.addEventListener(ev, stop, { passive: true })
    return () => {
      clearTimeout(timer)
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('popstate', onPop)
      for (const ev of ['touchstart', 'wheel', 'keydown']) window.removeEventListener(ev, stop)
    }
  }, [app])

  // A new page starts with the bar at full size -- and, should a page change
  // have rewritten the viewport tag, still covering the whole screen.
  useEffect(() => {
    document.documentElement.classList.remove('msa-tabs-small')
    if (app) coverViewport()
  }, [pathname, app])

  // The website's home page is not part of the app (owner, 2026-11-03): a
  // move to it inside the page (signing out, a link) goes to the 首頁 tab,
  // which sends a signed-out family on to the login page. A full load is
  // caught before paint by APP_DETECT_SCRIPT.
  const home = /^\/(zh-Hant|zh-Hans)?\/?$/.test(pathname)
  useEffect(() => { if (app && home) router.replace('/dashboard') }, [app, home, router])

  /* Each tab names itself in the page title, in the reader's language
     (50-role test, 2026-11-05: every app page had the website's English title). */
  const titleKey = (() => {
    const bare = pathname.replace(/^\/zh-Han[ts](?=\/|$)/, '') || '/'
    if (bare === '/dashboard') return 'home'
    if (bare.startsWith('/booking')) return 'book'
    if (bare === '/dashboard/schedule') return 'schedule'
    if (bare === '/dashboard/chat') return 'chat'
    if (bare.startsWith('/dashboard/me')) return 'me'
    return null
  })()
  useEffect(() => {
    if (app && titleKey) document.title = t('app.tab.' + titleKey) + ' · Manta Shark'
  }, [app, titleKey, t])

  /* A label too long for its tab (English at large text) shrinks to fit
     rather than ending in "…" (owner, 2026-12, 20-role test, decision 12).
     Measured again whenever the screen or the phone's text size changes
     (applyPhoneTextSize sends a resize). */
  useEffect(() => {
    if (!app || !signedIn) return
    let raf = 0
    const fit = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        document.querySelectorAll<HTMLElement>('.msa-tb .lb').forEach(el => {
          el.style.fontSize = ''
          const room = el.clientWidth, need = el.scrollWidth
          if (room > 0 && need > room + 0.5) {
            // The computed size already carries the iPhone's text-size-adjust,
            // and a size written here is enlarged by it again: divide it out
            // first (100-role review, 2026-12-19: "Schedule" grew from 14.7px
            // to 20px at 140% instead of shrinking).
            const adj = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('-webkit-text-size-adjust'))
            const f = adj > 0 ? adj / 100 : 1
            const px = parseFloat(getComputedStyle(el).fontSize) / f
            el.style.fontSize = Math.max(8 / f, Math.floor(px * room / need * 10) / 10) + 'px'
          }
        })
      })
    }
    fit()
    window.addEventListener('resize', fit)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', fit) }
  }, [app, signedIn, locale])

  /* 訊息 has both bars like every tab (owner, 2026-11-12, 版本 1 of five):
     its page sits between them (chat/page.tsx, html.msa-app .ib), so a swipe
     changes nothing about the bars. */
  if (!app || home) return null

  const isRoot = TAB_ROOTS.has(pathname)
  const chatCount = Math.max(unread, inbox.chat)
  const back = () => {
    if (window.history.length > 1) router.back()
    else router.push('/dashboard')
  }

  const tabs: Tab[] = [
    { key: 'home', href: '/dashboard', icon: ICONS.home },
    ...(role === 'main' || role === 'full' ? [{ key: 'book', href: '/booking', icon: ICONS.book }] : []),
    { key: 'schedule', href: '/dashboard/schedule', icon: ICONS.schedule },
    { key: 'chat', href: '/dashboard/chat', icon: ICONS.chat },
    { key: 'me', href: '/dashboard/me', icon: ICONS.me },
  ]
  // 我的 also covers the pages it opens; 首頁 is the dashboard itself.
  const onTab = (k: string) => {
    if (chatOpen || pathname === '/dashboard/chat') return k === 'chat'
    if (k === 'home') return pathname === '/dashboard'
    if (k === 'book') return pathname.startsWith('/booking')
    if (k === 'schedule') return pathname === '/dashboard/schedule'
    // Everything 我的 opens keeps 我的 lit: the money pages (我的 holds all
    // the money) and the school pages too (50-role test, 2026-11-05).
    if (k === 'me') {
      const bare = pathname.replace(/^\/zh-Han[ts](?=\/|$)/, '') || '/'
      return bare.startsWith('/dashboard/me') || bare === '/dashboard/account' || bare === '/dashboard/partnerships'
        || bare === '/plans' || bare.startsWith('/dashboard/fixed-class') || bare === '/checkout'
        || ['/programs', '/levels', '/faq', '/about', '/policies', '/adaptive-swim', '/terms', '/privacy-policy', '/waiver', '/media-release', '/sms-terms'].includes(bare)
    }
    return false
  }

  return (
    <>
      <style>{css}</style>
      <header className={'msa-ab' + (isRoot ? '' : ' sub')}>
        {!isRoot && (
          <button type="button" className="msa-ab-back" onClick={back} aria-label={t('app.back')}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
        )}
        <Link href="/dashboard" className="msa-ab-word">
          MANTA SHARK
          <svg viewBox="0 0 12 14" aria-hidden="true">
            <path d="M2.5 1.5 L9 7 L2.5 12.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
        {signedIn && pathname === '/dashboard/chat' && (
          <button type="button" className="msa-ab-bell tap-auto" onClick={() => window.dispatchEvent(new Event(INBOX_OPEN_EVENT))}
            aria-label={inbox.count > 0 ? t('inbox.bell.n', { n: inbox.count }) : t('inbox.bell')}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
            {inbox.count > 0 && <i aria-hidden="true">{inbox.count > 9 ? '9+' : inbox.count}</i>}
          </button>
        )}
        <div className="msa-ab-lang" ref={langRef}>
          <button ref={langBtnRef} type="button" className="tap-auto" aria-label={t('nav.language')} aria-expanded={langOpen}
            onClick={() => setLangOpen(o => !o)}>
            {LOCALE_SHORT[locale]}
          </button>
          {langOpen && (
            <div className="msa-ab-menu" role="group" aria-label={t('nav.language')}>
              {LOCALES.map(l => (
                <button key={l} type="button" aria-pressed={l === locale} onClick={() => pickLocale(l)}>
                  {t('locale.' + l + '.native')}{l === locale && <span aria-hidden="true">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      {signedIn && (
        <nav className="msa-tb" aria-label={t('app.tabs')}>
          {tabs.map(tab => {
            const label = t('app.tab.' + tab.key)
            const current = onTab(tab.key) ? 'page' as const : undefined
            const inner = (
              <>
                <span className="ic">{tab.icon}{tab.key === 'chat' && (chatCount > 0
                  ? <i className="bd" aria-hidden="true">{chatCount > 9 ? '9+' : chatCount}</i>
                  : inbox.notices && <i className="bd dot" aria-hidden="true" />)}
                  {tab.key === 'me' && meDot && signedIn && <i className="bd dot" aria-hidden="true" />}</span>
                <span className="lb">{label}</span>
              </>
            )
            return (
              <Link key={tab.key} href={tab.href} aria-current={current}
                aria-label={tab.key === 'chat' && chatCount > 0 ? `${label} · ${t('chat.unread', { n: chatCount })}`
                  : tab.key === 'chat' && inbox.notices ? `${label} · ${t('inbox.new')}`
                  : tab.key === 'me' && meDot ? `${label} · ${t('app.me.attention')}` : undefined}>{inner}</Link>
            )
          })}
        </nav>
      )}
    </>
  )
}
