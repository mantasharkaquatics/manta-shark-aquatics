'use client'

import Link from 'next/link'
import { useT, useLocale } from '@/lib/i18n/provider'
import { localePath } from '@/lib/i18n/paths'
import { BRAND, FONT_DISPLAY } from '@/lib/brand'
import { PUBLIC_COACHES } from '@/lib/public-coaches'
import Icon from '@/components/ui/Icon'

/* Who teaches, and what every one of them is certified in, on the home page
   (owner, 2027-01-01). One line each; /about has the rest. */

const css = `
  .hc { display: grid; grid-template-columns: repeat(${PUBLIC_COACHES.length}, 1fr); gap: 16px; }
  .hc-c { display: flex; gap: 16px; align-items: center; background: #fff; border: 1px solid ${BRAND.line}; border-radius: 16px; padding: 20px; }
  .hc-c i, .hc-c img { flex: none; width: 64px; height: 64px; border-radius: 50%; }
  .hc-c img { object-fit: cover; }
  .hc-c i { display: grid; place-items: center; color: #fff; font-style: normal; font-family: ${FONT_DISPLAY}; font-size: 22px; font-weight: 900; }
  .hc-c h3 { margin: 0; font-size: 19px; font-weight: 800; color: ${BRAND.navy}; }
  .hc-c p { margin: 3px 0 0; font-size: 14.5px; line-height: 1.55; color: ${BRAND.mute}; }
  .hc-k { list-style: none; margin: 18px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .hc-k li { display: inline-flex; align-items: center; gap: 6px; padding: 7px 13px; border-radius: 999px; background: #e8f0fb; color: ${BRAND.blue}; font-size: 13.5px; font-weight: 800; }
  @media (max-width: 900px) { .hc { grid-template-columns: 1fr; gap: 12px; } .hc-c { padding: 16px; } }
`

export default function HomeCoaches() {
  const t = useT()
  const locale = useLocale()
  return (
    <>
      <style>{css}</style>
      <div className="hc">
        {PUBLIC_COACHES.map(c => (
          <div className="hc-c" key={c.slug}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {c.photo ? <img src={c.photo} alt={c.name} width={64} height={64} loading="lazy" /> : <i aria-hidden style={{ background: c.accent }}>{c.initials}</i>}
            <div><h3>{c.name}</h3><p>{t('home.coach.' + c.slug)}</p></div>
          </div>
        ))}
      </div>
      <ul className="hc-k" aria-label={t('about.team.certs')}>
        {(['cpr', 'firstAid', 'lifeguard'] as const).map(k => <li key={k}><Icon name="shield" />{t(`about.team.cert.${k}`)}</li>)}
        <li><Icon name="chat" />{t('home.hero.fact3')}</li>
      </ul>
      <p className="h-note"><Link href={localePath('/about', locale)}>{t('home.coaches.more')}</Link></p>
    </>
  )
}
