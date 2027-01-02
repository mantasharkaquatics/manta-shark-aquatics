'use client'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useT, useLocale } from '@/lib/i18n/provider'
import { localePath } from '@/lib/i18n/paths'
import { useFamilyStatus, isSignedInNow } from '@/lib/use-family-status'
import { BRAND } from '@/lib/brand'
import { activeLocations, isTeamOnlyPool, locationMapUrl, poolCity, PUBLIC_POOLS, type Location } from '@/lib/locations'
import { placeName } from '@/lib/location-place'
import { PUBLIC_COACHES } from '@/lib/public-coaches'
import { GROUP_CLASSES_OPEN } from '@/lib/points'
import OpenTimes, { useOpenWeek } from '@/components/home/OpenTimes'
import SwimmerStage from '@/components/home/SwimmerStage'

/* The home page (owner, 2027-01-02, "A 泳者", chosen from three directions
   after the long page of the day before was "too long and messy"). One screen:
   the 3D swimmer, and the five things parents ask -- who teaches, is it safe,
   where, when, how much -- one answer at a time in one place. Under it, the
   kinds of lesson, a line each. That is the whole page: a new thing to say
   replaces something here or goes on its own page, never under the last one.
   No amount is shown (prices live on /plans), and nothing is claimed that the
   other pages do not already say. */

const TABS = ['coaches', 'safety', 'pool', 'times', 'price'] as const
const POOL_TAB = TABS.indexOf('pool')

// Figtree (app/layout.tsx), the face of the phone app's own screens.
const FACE = 'var(--font-sans), var(--cjk), sans-serif'

const css = `
  .h-root { font-family: ${FACE}; color: ${BRAND.ink}; background: #fff; }
  .h-root h1, .h-root h2, .h-root p, .h-root ul { margin: 0; padding: 0; }
  .h-root h1, .h-root h2 { font-family: ${FACE}; }
  .h-one { --hs-top: 100px; position: relative; display: grid; grid-template-rows: minmax(0, 1fr) auto; box-sizing: border-box;
    height: 100vh; height: 100dvh; min-height: 720px; max-height: 1000px; margin-top: calc(-1 * var(--nav-space, 0px)); padding-top: var(--nav-space, 0px);
    background: ${BRAND.blue}; overflow: hidden; }
  .h-stage { position: relative; min-width: 0; color: #fff; }
  .h-say1 { position: absolute; z-index: 2; left: max(16px, 4vw); right: max(16px, 4vw); top: 12px; pointer-events: none; }
  .h-say1 h1 { font-size: clamp(32px, 8.9vw, 62px); line-height: 1; font-weight: 800; letter-spacing: -.025em; color: #fff; }
  .zh .h-say1 h1 { font-size: clamp(28px, 7.9vw, 62px); line-height: 1.15; letter-spacing: 0; }
  .h-say1 p { margin-top: 8px; font-size: clamp(13.5px, 3.85vw, 17px); font-weight: 600; line-height: 1.35; }

  .h-panel { position: relative; z-index: 4; min-width: 0; box-sizing: border-box; padding: 4px max(16px, 4vw) 20px; background: #fff; border-radius: 22px 22px 0 0; }
  .h-tabs { display: flex; justify-content: space-between; border-bottom: 1px solid ${BRAND.line}; overflow-x: auto; scrollbar-width: none; }
  .h-tabs::-webkit-scrollbar { display: none; }
  .h-tabs button { flex: none; min-height: 50px; padding: 0 7px; border: 0; border-bottom: 3px solid transparent; background: none; font: inherit; font-size: 16px; font-weight: 700; color: ${BRAND.mute}; white-space: nowrap; cursor: pointer; }
  .h-tabs button:focus-visible { outline-offset: -3px !important; }
  .h-tabs [aria-selected=true] { color: ${BRAND.navy}; border-color: ${BRAND.amber}; }
  /* The five answers lie on one another, so the panel is as tall as the
     longest and never jumps, in any language or text size. */
  .h-ans { display: grid; margin: 14px 0 12px; }
  .h-ans > div { grid-area: 1 / 1; min-width: 0; visibility: hidden; }
  .h-ans > div.on { visibility: visible; }
  .h-ans h2 { font-size: 21px; line-height: 1.22; font-weight: 800; letter-spacing: -.01em; text-wrap: balance; }
  .zh .h-ans h2 { letter-spacing: 0; }
  .h-ans p { margin-top: 6px; font-size: 16px; line-height: 1.45; color: ${BRAND.mute}; }
  .h-link { display: inline-flex; align-items: center; min-height: 44px; margin-right: 20px; padding: 0; border: 0; background: none; font: inherit; font-size: 16px; font-weight: 800; color: ${BRAND.blue};
    text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 4px; cursor: pointer; }
  .h-who { list-style: none; }
  .h-who li { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 12px; align-items: baseline; padding: 7px 0; }
  .h-who li.pic { grid-template-columns: 52px minmax(0, 1fr); align-items: center; }
  .h-who li + li { border-top: 1px solid ${BRAND.line}; }
  .h-who b { font-size: 21px; font-weight: 800; letter-spacing: -.01em; }
  .h-who span { font-size: 15px; line-height: 1.35; color: ${BRAND.mute}; }
  .h-who li.pic b { display: block; font-size: 17px; }
  .h-who img { width: 52px; height: 52px; border-radius: 10px; object-fit: cover; }
  .h-cta { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 54px; padding: 0 22px; border: 0; border-radius: 12px; background: ${BRAND.amber}; color: ${BRAND.navy};
    font: inherit; font-size: 17px; font-weight: 800; cursor: pointer; }
  @media (hover: hover) { .h-cta:hover { background: ${BRAND.amberHover}; } }
  /* The chat button (56px, 20px from the corner) sits beside the action, not on it. */
  .h-acts { padding-right: 68px; }
  .h-in { text-align: center; font-size: 15px; color: ${BRAND.mute}; }
  .h-in a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 800; color: ${BRAND.navy}; text-underline-offset: 3px; }

  .h-kinds { padding: 30px max(16px, 4vw) 44px; }
  .h-kinds a { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 15px 0; border-bottom: 1px solid ${BRAND.line}; color: inherit; text-decoration: none; font-size: 21px; font-weight: 800; letter-spacing: -.01em; }
  .h-kinds b { flex: none; font-weight: inherit; }
  .h-kinds small { font-size: 15px; font-weight: 600; letter-spacing: 0; line-height: 1.35; color: ${BRAND.mute}; text-align: right; }
  @media (hover: hover) { .h-kinds a:hover b { color: ${BRAND.blue}; } }

  @media (prefers-reduced-motion: no-preference) {
    .h-ans > div.on { animation: h-in .3s cubic-bezier(.2,.7,.2,1); }
    @keyframes h-in { from { opacity: 0; transform: translateY(8px); } }
  }
  @media (min-width: 600px) { .h-one { --hs-top: 158px; } }
  @media (min-width: 900px) {
    .h-one { --hs-top: 136px; grid-template: minmax(0, 1fr) / minmax(0, 1fr) 440px; min-height: 660px; max-height: 920px; }
    .h-say1 { top: 26px; }
    .h-say1 h1, .zh .h-say1 h1 { font-size: clamp(36px, 3.9vw, 62px); }
    .h-say1 p { margin-top: 10px; }
    .h-panel { display: flex; flex-direction: column; justify-content: center; padding: 26px 32px; border-radius: 0; }
    .h-acts { display: flex; flex-direction: column-reverse; gap: 6px; padding-right: 0; }
    .h-ans { margin: 22px 0; }
    .h-ans h2 { font-size: 25px; }
    .h-who li { padding: 12px 0; }
    .h-kinds { display: grid; grid-template-columns: 1fr 1fr; column-gap: 56px; padding-top: 44px; padding-bottom: 64px; }
  }
`

// Two pools (2026-10-09): `locations` is every public pool, read by the page
// on the server; only the open ones are named (lib/location-place.ts).
export default function HomeContent({ locations = [] }: { locations?: Location[] }) {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const id = useId()
  const { signedIn, allAssessed } = useFamilyStatus()
  const week = useOpenWeek()
  const pools = activeLocations(locations)
  // Null until a family picks one: the first answer shows, and the swimmer's dots.
  const [tab, setTab] = useState<number | null>(null)
  const shown = tab ?? 0

  // The menu's Locations link (more than one open pool) is /#locations.
  useEffect(() => {
    const look = () => { if (window.location.hash === '#locations') setTab(POOL_TAB) }
    look()
    window.addEventListener('hashchange', look)
    return () => window.removeEventListener('hashchange', look)
  }, [])

  // Booking lives behind the login: a signed-out visitor registers first and is
  // carried on to booking; a signed-in one goes straight there. A press before
  // the sign-in check has answered waits for it, rather than sending a
  // signed-in parent to a blank register form (found 2026-10-08).
  const book = async () => {
    const inNow = signedIn ?? await isSignedInNow()
    router.push(inNow ? '/booking' : '/register?next=/booking')
  }

  const onKey = (e: React.KeyboardEvent) => {
    const to = { ArrowRight: shown + 1, ArrowLeft: shown - 1, Home: 0, End: TABS.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const i = (to + TABS.length) % TABS.length
    setTab(i)
    document.getElementById(id + 't' + i)?.focus()
  }

  // Water facts come from PUBLIC_POOLS; the dot says them only for one pool.
  const water = pools.length === 1 ? PUBLIC_POOLS[pools[0].id]?.water : undefined
  const temp = water?.tempF
  const dots = useMemo(() => [t('home.swim.dot.coach'), t('home.swim.dot.seat'), temp ? t('home.swim.dot.water', { temp }) : t('home.swim.tab.pool')], [t, temp])

  const answers: Record<(typeof TABS)[number], ReactNode> = {
    coaches: (
      <>
        <ul className="h-who">
          {PUBLIC_COACHES.map(c => c.photo
            // eslint-disable-next-line @next/next/no-img-element
            ? <li key={c.slug} className="pic"><img src={c.photo} alt="" width={52} height={52} /><span><b>{c.name}</b>{t('home.swim.coach.' + c.slug)}</span></li>
            : <li key={c.slug}><b>{c.name}</b><span>{t('home.swim.coach.' + c.slug)}</span></li>)}
        </ul>
        <Link className="h-link" href={localePath('/about', locale)}>{t('home.coaches.more')}</Link>
      </>
    ),
    safety: (
      <>
        <h2>{t('home.swim.safety.title')}</h2>
        <p>{t('home.swim.safety.body')}</p>
      </>
    ),
    pool: pools.length === 0 ? (
      <>
        <h2>{placeName(locations, t)}</h2>
        <p>{t('home.swim.pool.none')}</p>
      </>
    ) : pools.length === 1 ? (() => {
      const l = pools[0], w = PUBLIC_POOLS[l.id]?.water, map = locationMapUrl(l), addr = (l.address || '').trim()
      return (
        <>
          <h2>{l.name}</h2>
          <p>{addr || poolCity(l)}{w && <><br />{t('location.water.' + w.kind)}{t('home.swim.dotSep')}{t(w.ownParking ? 'location.water.tempParking' : 'location.water.temp', { temp: w.tempF })}</>}</p>
          <Link className="h-link" href={localePath('/locations/' + l.id, locale)}>{t('home.locations.view')}</Link>
          {map && <a className="h-link" href={map} target="_blank" rel="noopener noreferrer">{t('home.locations.map')}</a>}
        </>
      )
    })() : (
      <ul className="h-who">
        {pools.map(l => (
          <li key={l.id} style={{ display: 'block' }}>
            <Link className="h-link" href={localePath('/locations/' + l.id, locale)}>{l.name}</Link>
            <span>{poolCity(l)}{isTeamOnlyPool(l.id) && t('home.swim.dotSep') + t('home.program.team.name')}</span>
          </li>
        ))}
      </ul>
    ),
    times: <OpenTimes week={week} signedIn={signedIn === true} />,
    price: (
      <>
        <h2>{t('home.swim.price.title')}</h2>
        <p>{t('home.swim.price.body')}</p>
        <Link className="h-link" href={localePath('/plans', locale)}>{t('home.hero.prices')}</Link>
      </>
    ),
  }

  // 1-on-4 shows only while group classes are open (lib/points GROUP_CLASSES_OPEN).
  const kinds = [
    { k: 'private', href: '/programs/private' },
    { k: 'semi', href: '/programs/private' },
    ...(GROUP_CLASSES_OPEN ? [{ k: 'group', href: '/programs/group' }] : []),
    { k: 'team', href: '/programs/team' },
  ]

  return (
    <div className={'h-root' + (locale.startsWith('zh') ? ' zh' : '')}>
      <style>{css}</style>
      <section className="h-one" id="locations">
        <div className="h-stage">
          <div className="h-say1">
            <h1>{t('home.hero.title1')} <br />{t('home.hero.title2')}</h1>
            <p>{t('home.swim.sub', { place: placeName(locations, t) })}</p>
          </div>
          <SwimmerStage tab={tab} labels={dots} onPick={setTab} />
        </div>
        <div className="h-panel">
          <div className="h-tabs" role="tablist" aria-label={t('home.swim.tabs')} onKeyDown={onKey}>
            {TABS.map((k, i) => (
              <button key={k} id={id + 't' + i} type="button" role="tab" className="tap-auto" aria-selected={i === shown} aria-controls={id + 'p' + i} tabIndex={i === shown ? 0 : -1}
                onClick={() => setTab(i)}>{t('home.swim.tab.' + k)}</button>
            ))}
          </div>
          <div className="h-ans">
            {TABS.map((k, i) => <div key={k} id={id + 'p' + i} role="tabpanel" aria-labelledby={id + 't' + i} className={i === shown ? 'on' : undefined}>{answers[k]}</div>)}
          </div>
          <div className="h-acts">
            {/* The first launch is for families who already swim with us
                (100-role review, 2026-12-19: Sign in was two taps away). */}
            <p className="h-in">{signedIn
              ? <Link href="/dashboard">{t('common.ctaMyAccount')}</Link>
              : <>{t('home.signInLine')} <Link href="/login">{t('home.signInLink')}</Link></>}</p>
            {/* Every swimmer already has a level: the next thing is a lesson, not
                the assessment (same rule as /plans). */}
            <button type="button" className="h-cta tap-auto" onClick={book}>{allAssessed ? t('common.ctaBookLesson') : t('home.hero.cta')}</button>
          </div>
        </div>
      </section>

      <nav className="h-kinds" aria-label={t('home.programs.eyebrow')}>
        {kinds.map(x => <Link key={x.k} href={localePath(x.href, locale)}><b>{t(`home.program.${x.k}.name`)}</b><small>{t(`home.swim.kind.${x.k}`)}</small></Link>)}
        <Link href={localePath('/adaptive-swim', locale)}><b>{t('nav.prog.adaptive')}</b><small>{t('home.swim.kind.adaptive')}</small></Link>
      </nav>
    </div>
  )
}
