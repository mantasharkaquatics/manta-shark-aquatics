'use client'

import Link from 'next/link'
import { useT, useLocale } from '@/lib/i18n/provider'
import { localePath } from '@/lib/i18n/paths'
import { isTeamOnlyPool, locationMapUrl, poolCity, PUBLIC_POOLS, type Location } from '@/lib/locations'
import { dayHours, type Slot } from '@/lib/slots'
import { BRAND } from '@/lib/brand'
import { useFamilyStatus } from '@/lib/use-family-status'
import Icon from '@/components/ui/Icon'
import BrandRoot from '@/components/brand/BrandRoot'
import ProgramCards from '@/app/(public)/programs/ProgramCards'

/* One pool's page (/locations/[id], and its /zh-Hant and /zh-Hans twins).

   It exists for a PUBLIC pool the desk has opened (PUBLIC_POOLS in
   lib/locations.ts); the page files return notFound() otherwise. It says
   where the pool is and what runs there -- lessons, or Swim Team practices
   only -- and hands the family to the booking page already set to this pool
   (?location=), or to the squads. */

const css = `
  .lc-hero { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr); gap: 56px; align-items: center; }
  .lc-visit { background: #fff; color: ${BRAND.ink}; border-radius: 18px; padding: 26px 28px; box-shadow: 0 30px 60px rgba(0,0,0,0.35); }
  .lc-visit h2 { margin: 0 0 16px; font-size: 18px; line-height: 1.3; }
  .lc-row { display: grid; grid-template-columns: 34px 1fr; gap: 14px; padding: 13px 0; border-top: 1px solid ${BRAND.line}; font-size: 15px; line-height: 1.5; }
  .lc-row > i { width: 34px; height: 34px; border-radius: 50%; background: #e8f0fb; color: ${BRAND.blue}; display: grid; place-items: center; font-size: 17px; }
  .lc-row b { display: block; }
  .lc-row span { display: block; font-size: 14px; color: ${BRAND.mute}; }
  .lc-row .d { display: grid; grid-template-columns: max-content 1fr; gap: 0 12px; }
  .lc-row .d + .d { margin-top: 4px; }
  .lc-row .d span { white-space: nowrap; }
  .lc-visit .b-btn { width: 100%; box-sizing: border-box; margin-top: 10px; }
  @media (max-width: 900px) { .lc-hero { grid-template-columns: minmax(0, 1fr); gap: 30px; } .lc-visit { padding: 24px; } }
  @media (max-width: 520px) { .lc-hero .b-ctas .b-btn { flex: 1 1 auto; } }
  .lc-name { margin: 0 0 4px; font-size: 18px; font-weight: 800; color: #fff; }
  .lc-coaches { display: flex; flex-wrap: wrap; gap: 10px; }
  .lc-coaches span { background: #fff; border: 1px solid ${BRAND.line}; border-radius: 999px; padding: 9px 18px;
    font-size: 15px; font-weight: 700; color: ${BRAND.navy}; }
  .lc-others { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .lc-other { display: flex; flex-direction: column; gap: 6px; text-decoration: none; color: inherit; transition: border-color .15s; }
  .lc-other:hover { border-color: ${BRAND.blue}; }
  .lc-other:focus-visible { outline: 3px solid ${BRAND.yellow}; outline-offset: 2px; }
  .lc-other .go { margin-top: 8px; font-size: 14px; font-weight: 800; color: ${BRAND.blue}; }
  @media (prefers-reduced-motion: reduce) { .lc-other { transition: none; } }
`

/** "4:00 PM – 7:35 PM", from the lesson table's 24-hour times. */
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}\u00a0${h < 12 ? 'AM' : 'PM'}`
}
const span = (s: Slot) => `${clock(s.start)} – ${clock(s.end)}`

/** The street address worth printing: none, or one that only repeats the pool's name. */
function addressOf(loc: Location): string | null {
  const a = (loc.address || '').trim()
  return a && a.toLowerCase() !== loc.name.trim().toLowerCase() ? a : null
}

export default function LocationContent({ location, others, coaches }: {
  location: Location
  others: Location[]
  coaches: string[]
}) {
  const t = useT()
  const locale = useLocale()
  const name = location.name
  const team = isTeamOnlyPool(location.id)
  const address = addressOf(location)
  // A search for the bare town name is no help finding the pool: offer the
  // map only for a real address or a link the desk set by hand.
  const mapUrl = location.map_url || (address ? locationMapUrl(location) : null)
  const water = PUBLIC_POOLS[location.id]?.water
  // When lessons run here (lib/slots.ts). Practices are not on that table.
  const hours = team ? [] : ([['location.days.weekdays', 1], ['location.days.weekend', 6]] as const)
    .map(([key, day]) => ({ key, at: dayHours(day, location.id) })).filter(d => d.at.length > 0)
  // Booking already set to this pool. A signed-out visitor registers first and
  // is carried on there (the home page does the same).
  const { signedIn } = useFamilyStatus()
  const bookTo = '/booking?location=' + encodeURIComponent(location.id)
  const bookHref = team ? localePath('/programs/team', locale) : signedIn === false ? '/register?next=' + encodeURIComponent(bookTo) : bookTo

  return (
    <BrandRoot>
      <style>{css}</style>

      <header className="b-hero">
        <div className="b-wrap lc-hero">
          <div>
          <p className="b-eyebrow">{t('location.eyebrow')}</p>
          <h1>{t(team ? 'location.titleTeam' : 'location.title', { name: poolCity(location) })}</h1>
          <p className="lc-name">{name}</p>
          <p className="b-lead">{t(team ? 'location.teamLead' : 'location.same')}</p>
          <div className="b-ctas">
            <Link className="b-btn gold" href={bookHref}>{team ? t('home.locations.team') : t('home.locations.book')} →</Link>
            <Link className="b-btn ghost" href={localePath('/plans', locale)}>{t('adapt.cta.prices')}</Link>
          </div>
          </div>

          {/* What a parent needs to come here (owner, 2027-01-01). */}
          {(address || mapUrl || hours.length > 0 || water) && (
            <aside className="lc-visit">
              <h2>{t(team ? 'location.visitTeam' : 'location.visit')}</h2>
              {address && (
                <div className="lc-row"><i aria-hidden><Icon name="pin" /></i><div>
                  <b>{address.split(/,\s*/)[0]}</b>
                  {address.includes(',') && <span>{address.replace(/^[^,]*,\s*/, '')}</span>}
                </div></div>
              )}
              {hours.length > 0 && (
                <div className="lc-row"><i aria-hidden><Icon name="clock" /></i><div>
                  <b>{t('location.hours')}</b>
                  {hours.map(d => (
                    <span className="d" key={d.key}>
                      <span>{t(d.key)}</span>
                      <span>{d.at.map(s => <span key={s.start}>{span(s)}</span>)}</span>
                    </span>
                  ))}
                </div></div>
              )}
              {water && (
                <div className="lc-row"><i aria-hidden><Icon name="waves" /></i><div>
                  <b>{t('location.water.' + water.kind)}</b>
                  <span>{t(water.ownParking ? 'location.water.tempParking' : 'location.water.temp', { temp: water.tempF })}</span>
                </div></div>
              )}
              {mapUrl && <a className="b-btn line" href={mapUrl} target="_blank" rel="noopener noreferrer"><Icon name="pin" /> {t('location.map')}</a>}
            </aside>
          )}
        </div>
      </header>

      <section className="b-sec b-paper">
        <div className="b-wrap">
          <div className="b-head">
            <p className="b-eyebrow">{t('page.programs')}</p>
            <h2>{t('location.programs.title', { name })}</h2>
            {!team && <p>{t('location.programs.sub')}</p>}
          </div>
          <ProgramCards {...(team ? { only: 'team' as const } : { except: 'team' as const })} />
          {!team && <p className="b-body" style={{ marginTop: 22 }}>{t('home.programs.note')}</p>}
        </div>
      </section>

      {coaches.length > 0 && (
        <section className="b-sec">
          <div className="b-wrap">
            <div className="b-head">
              <h2>{t('location.coaches.title', { name })}</h2>
              <p>{t('location.coaches.sub')}</p>
            </div>
            <div className="lc-coaches">
              {coaches.map(c => <span key={c}>{c}</span>)}
            </div>
          </div>
        </section>
      )}

      {others.length > 0 && (
        <section className={'b-sec' + (coaches.length > 0 ? ' b-paper' : '')}>
          <div className="b-wrap">
            <div className="b-head">
              <h2>{t('location.others.title')}</h2>
            </div>
            <div className="lc-others">
              {others.map(o => (
                <Link key={o.id} className="b-card lc-other" href={localePath('/locations/' + o.id, locale)}>
                  <h3>{o.name}</h3>
                  {addressOf(o) && <p style={{ margin: 0 }}>{addressOf(o)}</p>}
                  <span className="go">{t('location.others.view', { name: o.name })} →</span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="b-final">
        <div className="b-wrap">
          <h2>{t('location.final.title', { name })}</h2>
          {!team && <p>{t('location.final.body')}</p>}
          <div className="b-ctas">
            <Link className="b-btn gold" href={bookHref}>{team ? t('home.locations.team') : t('home.locations.book')} →</Link>
          </div>
        </div>
      </section>
    </BrandRoot>
  )
}
