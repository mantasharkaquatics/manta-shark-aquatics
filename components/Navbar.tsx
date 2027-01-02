'use client'
import Link from 'next/link'
import { Fragment, useState, useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useT, useLocale, useSetLocale, rememberExplicitLocale, readExplicitLocale, clearExplicitLocale } from '@/lib/i18n/provider'
import { LOCALES, isLocale, type Locale } from '@/lib/i18n'
import { localePath } from '@/lib/i18n/paths'
import { BRAND } from '@/lib/brand'
import { myParentId, myFamilyRole } from '@/lib/my-parent'
import ClosureBanner from '@/components/ClosureBanner'
import { APP_SET_LOCALE_EVENT, appLook } from '@/lib/native-app'
import { clearAccountData } from '@/lib/local-account-data'
import { GROUP_CLASSES_OPEN } from '@/lib/points'

/* The Rivian-style bar the owner picked (2026-09-26): a white bar floating a few
   pixels inside the window, the name set as a wordmark instead of the round logo,
   the links in the middle, and on the right the one amber action plus two round
   buttons -- language and account.

   It is fixed, so the page scrolls underneath it. Pages that open on a dark hero
   slide that hero up under the bar (BrandStyles pulls .b-hero up by
   --nav-space); every other page gets the navy spacer rendered below, so its
   content starts where it always did. It stays in place while the page
   scrolls (owner, 2026-09-26: always visible, a little taller). Terms & Policies moved into the account menu and the footer: the
   middle holds only the five pages a new parent is choosing between. */

const navLinks = [
  { labelKey: 'page.assessment', href: '/assessment' },
  { labelKey: 'page.programs', href: '/programs' },
  { labelKey: 'page.levels', href: '/levels' },
  { labelKey: 'page.plans', href: '/plans' },
  { labelKey: 'page.about', href: '/about' },
  { labelKey: 'page.faq', href: '/faq' },
]

/* The Programs menu (owner, 2026-09-28): the four kinds of lesson, each with
   its own page and its own open times. */
const PROGRAM_ITEMS = ([
  { key: 'private', href: '/programs/private' },
  { key: 'group', href: '/programs/group' },
  { key: 'adaptive', href: '/adaptive-swim' },
  { key: 'team', href: '/programs/team' },
] as const).filter(it => GROUP_CLASSES_OPEN || it.key !== 'group') // 1-on-4 closed (lib/points)

/* The Locations link (owner, 2027-01-01): beside Programs, for the public pools
   that are open (the layouts pass what the footer gets). One pool: its own
   page. More: a menu of them, its heading going to the home page's list.
   None, or a page that does not pass them: no link. */
const LOCATIONS = '/#locations'
type NavPool = { id: string; name: string; city?: string }
type NavKid = { key: string; href: string; label: string; sub?: string }

/* What the round language button says: the language you are in now. */
const LOCALE_SHORT: Record<Locale, string> = { en: 'EN', 'zh-Hant': '繁', 'zh-Hans': '简' }

const css = `
  /* --nav-space: the room a page leaves at its top for the bar.
     --nav-cover: how far down the bar reaches -- sticky things on a page (the
     levels and FAQ side menus, the booking week header) sit below it. */
  /* --closure-h: the pool-closed banner under the bar (components/ClosureBanner),
     0px when there is none. */
  :root { --nav-space: calc(90px + var(--closure-h, 0px)); --nav-cover: calc(86px + var(--closure-h, 0px)); }
  @media (max-width: 1179px) { :root { --nav-space: calc(76px + var(--closure-h, 0px)); --nav-cover: calc(74px + var(--closure-h, 0px)); } }

  .rn-space { height: var(--nav-space); background: ${BRAND.navy}; }
  .rn { position: fixed; top: 12px; left: 12px; right: 12px; z-index: 50; }
  /* One white bar (owner, 2026-09-26, after trying cuts in it): the site's
     tension lives in the wake at the bottom of each dark page top instead, and
     the bar carries only the small chevron after the name. */
  .rn-bar { height: 66px; display: flex; align-items: stretch; background: #fff; border-radius: 10px;
    box-shadow: 0 6px 24px rgba(10,22,48,.16); }
  .rn-piece { display: flex; align-items: center; }
  .rn-p1 { padding: 0 20px 0 28px; }
  .rn-p2 { flex: 1; min-width: 0; justify-content: center; }
  .rn-p3 { padding: 0 12px 0 14px; }
  .rn-mark { width: 9px; height: 12px; margin-left: 10px; flex-shrink: 0; color: ${BRAND.blue}; vertical-align: -1px; }
  .rn-short { display: none; }
  .rn-word { justify-self: start; display: inline-flex; align-items: center; font-weight: 800; font-size: 16px; letter-spacing: .34em; color: ${BRAND.navy};
    text-decoration: none; white-space: nowrap; padding: 8px 0; }
  .rn-links { display: flex; gap: 6px; }
  .rn-links a { font-size: 15px; font-weight: 700; color: ${BRAND.ink}; text-decoration: none; padding: 8px 12px;
    border-radius: 8px; transition: background .15s, color .15s; }
  .rn-links a:hover { background: #eef3fa; }
  /* Six links since Adaptive Swim joined (2026-09-28). A label must never
     wrap onto two lines in the bar, so they tighten up on narrower screens
     before the bar hands over to the menu button. */
  .rn-links a { white-space: nowrap; }
  @media (max-width: 1350px) { .rn-links { gap: 0; } .rn-links a { padding: 8px 7px; font-size: 14px; } }
  @media (max-width: 1180px) { .rn-links a { padding: 8px 5px; font-size: 13.5px; } }
  .rn-links a[aria-current="page"] { color: ${BRAND.blue}; box-shadow: inset 0 -2px 0 ${BRAND.blue}; border-radius: 0; }
  /* Programs drop-down: opens on hover or keyboard focus. The padding-top is
     an invisible bridge, so the pointer can travel from the label down to the
     menu without it closing on the way. */
  .rn-dd { position: relative; display: flex; }
  .rn-dd > a { display: inline-flex; align-items: center; }
  .rn-dd > a svg { margin-left: 5px; flex-shrink: 0; transition: transform .15s; }
  .rn-dd:hover > a svg, .rn-dd:focus-within > a svg { transform: rotate(180deg); }
  .rn-ddm { display: none; position: absolute; left: 50%; top: 100%; transform: translateX(-50%); padding-top: 12px; z-index: 5; }
  .rn-dd:hover .rn-ddm, .rn-dd:focus-within .rn-ddm { display: block; }
  .rn-dd.shut .rn-ddm { display: none; }
  .rn-ddm .box { width: 290px; background: #fff; border-radius: 14px; box-shadow: 0 16px 40px rgba(10,22,48,.22); padding: 8px; }
  .rn-links .rn-ddm a { display: block; white-space: normal; padding: 10px 12px; border-radius: 10px; font-size: 15px; box-shadow: none; }
  .rn-links .rn-ddm a b { display: block; font-weight: 800; color: ${BRAND.navy}; }
  .rn-links .rn-ddm a span { display: block; margin-top: 2px; font-size: 12.5px; font-weight: 600; color: ${BRAND.mute}; }
  .rn-links .rn-ddm a:hover { background: #f0f4fa; }
  .rn-links .rn-ddm a:hover b, .rn-links .rn-ddm a[aria-current="page"] b { color: ${BRAND.blue}; }
  .rn-links .rn-ddm a[aria-current="page"] { background: #f0f4fa; }
  .rn-links .rn-ddm hr { border: 0; border-top: 1px solid ${BRAND.line}; margin: 6px 6px; }
  .rn-links .rn-ddm a.all { font-size: 13.5px; font-weight: 800; color: ${BRAND.blue}; }
  .rn-right { justify-self: end; display: flex; align-items: center; gap: 8px; }
  .rn-cta { display: inline-flex; align-items: center; height: 42px; padding: 0 20px; border-radius: 999px;
    background: ${BRAND.amber}; color: ${BRAND.navy}; font-weight: 800; font-size: 14.5px; text-decoration: none; white-space: nowrap;
    transition: background .15s; }
  .rn-cta:hover { background: ${BRAND.amberHover}; }
  .rn-ic { width: 42px; height: 42px; border-radius: 50%; border: 0; background: #eef1f6; color: ${BRAND.navy};
    display: grid; place-items: center; font-family: inherit; font-weight: 800; font-size: 14px; line-height: 1; cursor: pointer; transition: background .15s; }
  .rn-ic:hover { background: #e2e8f1; }
  .rn-ic.me { background: ${BRAND.navy}; color: #fff; }
  .rn-ic.me:hover { background: #1d3f7c; }
  .rn-ic:focus-visible, .rn-cta:focus-visible, .rn-links a:focus-visible, .rn-word:focus-visible, .rn-menu a:focus-visible,
  .rn-menu button:focus-visible { outline: 2px solid ${BRAND.blue}; outline-offset: 2px; }
  .rn-pop { position: relative; }
  .rn-menu { position: absolute; right: 0; top: calc(100% + 10px); min-width: 220px; background: #fff; border-radius: 12px;
    box-shadow: 0 16px 40px rgba(10,22,48,.22); padding: 8px; }
  .rn-menu .who { font-size: 12.5px; font-weight: 700; color: ${BRAND.mute}; padding: 8px 12px 6px; }
  .rn-menu a, .rn-menu button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%;
    padding: 10px 12px; border-radius: 8px; border: 0; background: none; text-align: left; font-family: inherit; font-weight: 700; font-size: 15px; line-height: 1.3;
    color: ${BRAND.ink}; text-decoration: none; cursor: pointer; }
  .rn-menu a:hover, .rn-menu button:hover { background: #f0f4fa; }
  .rn-menu .out { color: #c0392b; }
  .rn-menu .on { color: ${BRAND.blue}; }
  .rn-menu hr { border: 0; border-top: 1px solid ${BRAND.line}; margin: 6px 4px; }
  .rn-burger { display: none; }
  .rn-drawer { display: none; }

  @media (max-width: 1179px) {
    .rn { top: 8px; left: 8px; right: 8px; }
    .rn-bar { height: 60px; }
    .rn-p1 { padding: 0 10px 0 18px; }
    .rn-p2 { display: none; }
    .rn-p3 { flex: 1; justify-content: flex-end; padding: 0 8px; }
    .rn-mark { margin-left: 8px; }
    .rn-full { display: none; }
    .rn-short { display: inline; }
    .rn-links, .rn-right .rn-pop { display: none; }
    .rn-word { font-size: 13.5px; letter-spacing: .26em; }
    .rn-cta { height: 40px; padding: 0 14px; font-size: 14px; }
    .rn-ic { width: 40px; height: 40px; }
    .rn-burger { display: grid; }
    .rn-scrim { position: fixed; inset: 0; background: rgba(10,22,48,.45); z-index: -1; }
    .rn-drawer { display: block; margin-top: 8px; background: #fff; border-radius: 12px; box-shadow: 0 16px 40px rgba(10,22,48,.25);
      padding: 6px 12px; max-height: calc(100dvh - 88px); overflow-y: auto; }
    .rn-drawer a, .rn-drawer button.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%;
      min-height: 44px; border: 0; border-bottom: 1px solid ${BRAND.line}; background: none; padding: 0 10px; text-align: left;
      font-family: inherit; font-weight: 700; font-size: 16px; line-height: 1.3; color: ${BRAND.ink}; text-decoration: none; cursor: pointer; }
    .rn-drawer a[aria-current="page"] { color: ${BRAND.blue}; }
    /* Everything fits on one phone screen without scrolling (owner,
       2026-09-28): the four programmes are a 2x2 grid of buttons, sign-in
       is a real button, and Terms / Sign out are small links at the foot. */
    .rn-drawer .kids { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 6px 10px 10px; border-bottom: 1px solid ${BRAND.line}; }
    .rn-drawer .kids.acct { grid-template-columns: repeat(3, 1fr); padding-top: 10px; }
    .rn-drawer .kids a { min-height: 38px; justify-content: center; text-align: center; padding: 0 8px; border: 1px solid ${BRAND.line};
      border-radius: 10px; background: ${BRAND.paper}; font-size: 14px; font-weight: 700; color: ${BRAND.navy}; }
    .rn-drawer .kids a[aria-current="page"] { border-color: ${BRAND.blue}; color: ${BRAND.blue}; }
    .rn-drawer a.signin { justify-content: center; min-height: 44px; margin: 10px 10px 0; width: auto; border: 1.5px solid ${BRAND.navy};
      border-radius: 12px; color: ${BRAND.navy}; font-weight: 800; }
    .rn-drawer .foot { display: flex; justify-content: center; align-items: center; gap: 6px; padding: 10px 0 6px; }
    .rn-drawer .foot a, .rn-drawer .foot button { min-height: 32px; width: auto; border: 0; padding: 0 8px; font-size: 13px; font-weight: 600;
      color: ${BRAND.mute}; background: none; font-family: inherit; cursor: pointer; display: inline-flex; align-items: center; }
    .rn-drawer .foot button.out { color: #c0392b; }
    .rn-drawer .foot i { color: ${BRAND.line}; font-style: normal; }
    .rn-drawer .lang { display: flex; gap: 8px; padding: 12px 10px; border-bottom: 1px solid ${BRAND.line}; }
    .rn-drawer .lang button { flex: 1; min-height: 40px; border-radius: 10px; border: 1.5px solid ${BRAND.line}; background: #fff;
      font-family: inherit; font-weight: 700; font-size: 15px; line-height: 1; color: ${BRAND.ink}; cursor: pointer; }
    .rn-drawer .lang button[aria-pressed="true"] { border-color: ${BRAND.navy}; background: ${BRAND.navy}; color: #fff; }
  }
  @media (max-width: 380px) {
    .rn-word { letter-spacing: .18em; }
  }
`

function Chevron() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" style={{ color: '#9aa6ba', flexShrink: 0 }} aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

function PersonIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </svg>
  )
}

export default function Navbar({ locations = [] }: { locations?: NavPool[] }) {
  const [open, setOpen] = useState<null | 'lang' | 'acct' | 'drawer'>(null)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [firstName, setFirstName] = useState('')
  const [fullName, setFullName] = useState('')
  const [parentId, setParentId] = useState<string | null>(null)
  // A view-only family member (owner, 2026-10-23) books nothing: no Book button.
  const [viewOnly, setViewOnly] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()
  const t = useT()
  const locale = useLocale()
  const setLocale = useSetLocale()
  const navRef = useRef<HTMLElement>(null)
  const langBtnRef = useRef<HTMLButtonElement>(null)
  const acctBtnRef = useRef<HTMLButtonElement>(null)
  const burgerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const urlNamesLocale = () => {
      const seg = (window.location.pathname.split('/')[1] || '')
      return isLocale(seg) && seg !== 'en'
    }
    async function applyUser(userId: string | undefined) {
      // parentId too: with the effect now living for the whole mount, a
      // sign-out must not leave the old family's id for changeLocale to write to.
      if (!userId) { setIsLoggedIn(false); setFirstName(''); setFullName(''); setParentId(null); setViewOnly(false); return }
      setIsLoggedIn(true)
      const [familyId, role] = await Promise.all([myParentId(supabase, userId), myFamilyRole(supabase)])
      setViewOnly(role === 'viewer')
      if (!familyId) return
      const { data: parent } = await supabase
        .from('parents')
        .select('id, auth_user_id, first_name, last_name, preferred_language')
        .eq('id', familyId)
        .single()
      if (!parent) return
      /* A second guardian (owner 2026-10-22) is greeted by their own name,
         kept on their login, and their language switch stays theirs: the
         family's language is what the family's emails are written in. */
      const guardian = parent.auth_user_id !== userId
      const meta = guardian ? ((await supabase.auth.getSession()).data.session?.user?.user_metadata || {}) : {}
      const first = guardian ? String(meta.first_name || '') : parent.first_name
      const last = guardian ? String(meta.last_name || '') : (parent.last_name || '')
      setFirstName(first)
      setFullName(`${first} ${last}`.trim())
      setParentId(guardian ? null : parent.id)
      const chosen = readExplicitLocale()
      if (chosen) {
        setLocale(chosen)
        if (guardian) return
        clearExplicitLocale()
        await supabase.from('parents').update({ preferred_language: chosen }).eq('id', parent.id)
      } else if (isLocale(parent.preferred_language) && !urlNamesLocale()) {
        // A /zh-Hant/... or /zh-Hans/... address says which language it is,
        // and the page renders that on the server. Swapping in the account's
        // language afterwards left a Simplified title over Traditional text.
        // Owner's rule (2026-09-29): the address wins; bare paths follow the account.
        setLocale(parent.preferred_language)
      }
    }
    /* Once per mount (found 2026-10-05). This ran on every navigation --
       a getUser round trip plus a parents query -- and onAuthStateChange
       repeated it, since subscribing replays INITIAL_SESSION. The bar stays
       mounted across pages within a layout, and the subscription alone covers
       the first answer (INITIAL_SESSION) and every sign-in or sign-out after
       it. TOKEN_REFRESHED changes nothing shown here, so it is skipped.
       setTimeout: Supabase warns that calling the client from inside this
       callback can deadlock on its auth lock. */
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') return
      const userId = session?.user?.id
      setTimeout(async () => {
        await applyUser(userId)
        if (event === 'INITIAL_SESSION') setAuthLoading(false)
      }, 0)
    })
    return () => subscription.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Any navigation closes whatever was open.
  useEffect(() => { setOpen(null) }, [pathname])
  // In the app this bar is hidden but for the closure notice it carries: it
  // is no menu there, so it is no navigation landmark either (50-role test,
  // 2026-11-05: VoiceOver found an empty "main menu" first).
  useEffect(() => { if (appLook()) navRef.current?.setAttribute('role', 'none') }, [])

  // A click anywhere else, or Escape, closes a menu. Escape hands focus back
  // to the button that opened it (found 2026-10-15): the item that had focus
  // is unmounted with the menu, and focus used to fall to the page.
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpen(null)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      const a = document.activeElement
      const inside = !a || a === document.body || !!navRef.current?.contains(a)
      const trigger = open === 'lang' ? langBtnRef : open === 'acct' ? acctBtnRef : burgerRef
      setOpen(null)
      if (inside) trigger.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  // The phone app's own language button (components/AppShell) asks here.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const next = (e as CustomEvent).detail
      if (isLocale(next)) changeLocale(next)
    }
    window.addEventListener(APP_SET_LOCALE_EVENT, onAsk)
    return () => window.removeEventListener(APP_SET_LOCALE_EVENT, onAsk)
  })

  async function changeLocale(next: Locale) {
    setOpen(null)
    setLocale(next)
    goToLocalisedUrl(next)
    if (!isLoggedIn || !parentId) { rememberExplicitLocale(next); return }
    clearExplicitLocale()
    const { error } = await supabase.from('parents').update({ preferred_language: next }).eq('id', parentId)
    if (error) console.error('[i18n] failed to save preferred_language', error)
  }

  /* On /zh-Hant/... the locale comes from the URL segment, and the layout hands
     it to the provider as a fixed prop -- which beats anything the switcher puts
     in state or in the cookie. So the switcher has to move the visitor, in both
     directions, so the address bar and the words on the page never disagree.
     Pages with no localised route stay where they are (localePath returns them
     unchanged) and the cookie drives those. */
  function goToLocalisedUrl(next: Locale) {
    const seg = pathname.split('/')[1] || ''
    const bare = isLocale(seg) && seg !== 'en' ? pathname.slice(seg.length + 1) || '/' : pathname
    // Inside the app every page stays on its bare path and the cookie carries
    // the language: /zh-Hant/... pages are the website's, without the app's
    // bars (50-role test, 2026-11-05: switching on 儲值 left the app).
    if (appLook()) { if (bare !== pathname) router.replace(bare); return }
    const target = localePath(bare, next)
    if (target !== pathname) router.push(target)
  }

  async function handleSignOut() {
    setOpen(null)
    // This device only (found 2026-10-08): the default scope is 'global', so
    // one parent signing out on the home computer signed the other parent out
    // of the same family account on their phone too.
    clearAccountData()
    await supabase.auth.signOut({ scope: 'local' })
    setIsLoggedIn(false)
    setFirstName('')
    setFullName('')
    router.push('/')
  }

  const bare = (() => {
    const seg = pathname.split('/')[1] || ''
    return isLocale(seg) && seg !== 'en' ? pathname.slice(seg.length + 1) || '/' : pathname
  })()
  const poolLinks: NavKid[] = locations.map(l => ({ key: l.id, href: '/locations/' + l.id, label: l.name, sub: l.city }))
  // What opens under a link; a page listed there keeps its parent lit in the bar.
  const kids: Record<string, NavKid[]> = {
    '/programs': PROGRAM_ITEMS.map(it => ({ key: it.key, href: it.href, label: t('nav.prog.' + it.key), sub: t('nav.prog.' + it.key + 'Sub') })),
    ...(poolLinks.length > 1 ? { [LOCATIONS]: poolLinks } : {}),
  }
  const links = navLinks.flatMap(l => l.href === '/programs' && poolLinks.length > 0
    ? [l, { labelKey: 'page.locations', href: poolLinks.length > 1 ? LOCATIONS : poolLinks[0].href }]
    : [l])
  const linkTo = (href: string) => href === LOCATIONS ? localePath('/', locale) + '#locations' : localePath(href, locale)
  const current = (href: string) =>
    (bare === href || kids[href]?.some(k => k.href === bare) ? 'page' as const : undefined)
  const toggle = (which: 'lang' | 'acct' | 'drawer') => setOpen(o => (o === which ? null : which))
  // The bar stays mounted across pages, so a hover menu would stay open under
  // the pointer after a pick; this shuts it until the pointer leaves.
  const [ddShut, setDdShut] = useState(false)
  const closeDd = () => { setDdShut(true); (document.activeElement as HTMLElement | null)?.blur() }

  // Signed in, the button takes a family home to their Dashboard -- except on
  // the Dashboard itself, where "go home" would do nothing and the next thing
  // they want is to book (owner's call, 2026-09-28).
  const cta = authLoading ? null : isLoggedIn ? (
    bare === '/dashboard' ? (viewOnly ? null :
      <Link href="/booking" className="rn-cta">
        <span className="rn-full">{t('quick.book')}</span><span className="rn-short">{t('nav.bookShort')}</span>
      </Link>
    ) : (
      <Link href="/dashboard" className="rn-cta">
        <span className="rn-full">{t('nav.myPage')}</span><span className="rn-short">{t('nav.myPage')}</span>
      </Link>
    )
  ) : (
    <Link href="/register" className="rn-cta">
      <span className="rn-full">{t('nav.createAccount')}</span><span className="rn-short">{t('nav.signUpShort')}</span>
    </Link>
  )

  return (
    <>
      <style>{css}</style>
      {/* Skip link (found 2026-10-15): a keyboard parent tabbed through the
          logo, every Programs item, language and account on every page before
          reaching it. Hidden until focused; the layouts give the page its
          <main id="main-content">. */}
      <a href="#main-content" className="skip-link">
        {t('nav.skipToContent')}
      </a>
      <div className="rn-space" aria-hidden="true" />
      <nav ref={navRef} className="rn" aria-label={t('nav.mainAria')}>
        {open === 'drawer' && <div className="rn-scrim" onClick={() => setOpen(null)} />}
        <div className="rn-bar">
          <div className="rn-piece rn-p1">
            <Link href={localePath('/', locale)} className="rn-word">
              MANTA SHARK
              <svg className="rn-mark" viewBox="0 0 12 14" aria-hidden="true">
                <path d="M2.5 1.5 L9 7 L2.5 12.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>

          <div className="rn-piece rn-p2">
            <div className="rn-links">
              {links.map(link => kids[link.href] ? (
                <div key={link.href} className={'rn-dd' + (ddShut ? ' shut' : '')} onMouseLeave={() => setDdShut(false)}>
                  <Link href={linkTo(link.href)} aria-current={current(link.href)}>
                    {t(link.labelKey)}
                    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
                      <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Link>
                  <div className="rn-ddm">
                    {/* Plain links, not role="menu" (found 2026-10-15): a menu
                        role makes NVDA and JAWS expect arrow keys, which these
                        three pop-ups never had. Tab and Shift+Tab move through
                        them, the disclosure pattern; the triggers keep
                        aria-expanded. */}
                    <div className="box">
                      {kids[link.href].map(it => (
                        <Link key={it.key} href={localePath(it.href, locale)} aria-current={current(it.href)} onClick={closeDd}>
                          <b>{it.label}</b>{it.sub && <span>{it.sub}</span>}
                        </Link>
                      ))}
                      {link.href === '/programs' && (
                        <>
                          <hr />
                          <Link className="all" href={localePath('/programs', locale)} onClick={closeDd}>{t('nav.prog.all')} →</Link>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <Link key={link.href} href={linkTo(link.href)} aria-current={current(link.href)}>
                  {t(link.labelKey)}
                </Link>
              ))}
            </div>
          </div>

          <div className="rn-piece rn-p3 rn-right">
            {cta}

            <div className="rn-pop">
              <button ref={langBtnRef} type="button" className="rn-ic" aria-label={t('nav.language')} aria-expanded={open === 'lang'}
                onClick={() => toggle('lang')}>
                {LOCALE_SHORT[locale]}
              </button>
              {open === 'lang' && (
                <div className="rn-menu" role="group" aria-label={t('nav.language')}>
                  {LOCALES.map(l => (
                    <button key={l} type="button" aria-pressed={l === locale}
                      className={l === locale ? 'on' : ''} onClick={() => changeLocale(l)}>
                      {t('locale.' + l + '.native')}{l === locale && <span aria-hidden="true">✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rn-pop">
              <button ref={acctBtnRef} type="button" className={`rn-ic${isLoggedIn ? ' me' : ''}`} aria-label={t('nav.account')}
                aria-expanded={open === 'acct'} onClick={() => toggle('acct')}>
                {authLoading ? null : isLoggedIn && firstName ? firstName.charAt(0).toUpperCase() : <PersonIcon />}
              </button>
              {open === 'acct' && (
                <div className="rn-menu">
                  {isLoggedIn ? (
                    <>
                      {fullName && <div className="who">{fullName}</div>}
                      <Link href="/dashboard">{t('nav.myPage')}</Link>
                      <Link href="/dashboard/account">{t('nav.dashboard')}</Link>
                      {!viewOnly && <Link href="/dashboard/partnerships">{t('quick.partnerships')}</Link>}
                      <Link href="/policies">{t('page.policies')}</Link>
                      <hr />
                      <button type="button" className="out" onClick={handleSignOut}>{t('nav.signOut')}</button>
                    </>
                  ) : (
                    <>
                      <Link href="/login">{t('nav.signIn')}</Link>
                      <Link href="/register">{t('nav.createAccount')}</Link>
                      <hr />
                      <Link href="/policies">{t('page.policies')}</Link>
                    </>
                  )}
                </div>
              )}
            </div>

            <button ref={burgerRef} type="button" className="rn-ic rn-burger" aria-label={t('nav.menu')} aria-expanded={open === 'drawer'}
              onClick={() => toggle('drawer')}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
                strokeLinecap="round" aria-hidden="true">
                {open === 'drawer' ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
              </svg>
            </button>
          </div>
        </div>

        {open === 'drawer' && (
          /* Any link closes the menu. The route change closes it too, but a
             tap on the page you are already on changes nothing, so the menu
             stayed open over it (owner, 2026-09-28); that tap now also takes
             you back to the top of the page. */
          <div className="rn-drawer" onClick={e => {
            const a = (e.target as HTMLElement).closest('a')
            if (!a) return
            setOpen(null)
            if (a.pathname === window.location.pathname && !a.hash) window.scrollTo({ top: 0 })
          }}>
            {/* Signed in: the family's own three pages as one row of buttons. */}
            {isLoggedIn && (
              <div className="kids acct">
                <Link href="/dashboard" aria-current={current('/dashboard')} onClick={() => setOpen(null)}>{t('nav.myPage')}</Link>
                <Link href="/dashboard/account" onClick={() => setOpen(null)}>{t('nav.dashboard')}</Link>
                {!viewOnly && <Link href="/dashboard/partnerships" onClick={() => setOpen(null)}>{t('quick.partnerships')}</Link>}
              </div>
            )}
            {links.map(link => (
              <Fragment key={link.href}>
                <Link href={linkTo(link.href)} aria-current={current(link.href)}>
                  <span>{t(link.labelKey)}</span><Chevron />
                </Link>
                {kids[link.href] && (
                  <div className="kids">
                    {kids[link.href].map(it => (
                      <Link key={it.key} href={localePath(it.href, locale)} aria-current={current(it.href)} onClick={() => setOpen(null)}>
                        {it.label}
                      </Link>
                    ))}
                  </div>
                )}
              </Fragment>
            ))}
            {/* Language as three side-by-side buttons: always visible, but each is
                a deliberate target rather than a row a scrolling thumb can catch. */}
            <div className="lang" role="group" aria-label={t('nav.language')}>
              {LOCALES.map(l => (
                <button key={l} type="button" aria-pressed={l === locale} onClick={() => changeLocale(l)}>
                  {t('locale.' + l + '.native')}
                </button>
              ))}
            </div>
            {!isLoggedIn && <Link href="/login" className="signin">{t('nav.signIn')}</Link>}
            <div className="foot">
              <Link href="/policies">{t('page.policies')}</Link>
              {isLoggedIn && (
                <>
                  <i aria-hidden="true">·</i>
                  <button type="button" className="out" onClick={handleSignOut}>{t('nav.signOut')}</button>
                </>
              )}
            </div>
          </div>
        )}
        <ClosureBanner />
      </nav>
    </>
  )
}
