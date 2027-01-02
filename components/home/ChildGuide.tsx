'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useT, useLocale } from '@/lib/i18n/provider'
import { localePath } from '@/lib/i18n/paths'
import { BRAND } from '@/lib/brand'

/* "Which sounds like your child?" (owner, 2027-01-01: show a parent what they
   came for, one thing at a time). Five situations; opening one closes the
   last, so only the answer that matters to this family is on screen. */

const KIDS: { k: string; href?: string }[] = [
  { k: 'afraid' },
  { k: 'new' },
  { k: 'strokes' },
  { k: 'team', href: '/programs/team' },
  { k: 'needs', href: '/adaptive-swim' },
]

const css = `
  .hk { background: #fff; border: 1px solid ${BRAND.line}; border-radius: 16px; overflow: hidden; }
  .hk h3 { margin: 0; font: inherit; }
  .hk-i + .hk-i { border-top: 1px solid ${BRAND.line}; }
  .hk-q { width: 100%; min-height: 56px; display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 15px 20px;
    border: 0; background: none; color: ${BRAND.navy}; font: inherit; font-size: 16.5px; font-weight: 800; text-align: left; cursor: pointer; }
  .hk-q:focus-visible { outline-offset: -3px; }
  .hk-q svg { flex: none; color: ${BRAND.blue}; transition: transform .2s; }
  .hk-q[aria-expanded="true"] svg { transform: rotate(180deg); }
  @media (hover: hover) { .hk-q:hover { background: ${BRAND.paper}; } }
  .hk-a { padding: 0 20px 20px; }
  .hk-a p { margin: 0; max-width: 60ch; font-size: 15px; line-height: 1.65; color: ${BRAND.mute}; }
  .hk-a .fit { display: block; margin: 10px 0 14px; color: ${BRAND.navy}; font-weight: 800; }
  .hk-a .h-btn { padding: 12px 18px; }
  @media (prefers-reduced-motion: reduce) { .hk-q svg { transition: none; } }
`

export default function ChildGuide({ bookLabel, onBook }: { bookLabel: string; onBook: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [open, setOpen] = useState<string | null>('afraid')
  return (
    <div className="hk">
      <style>{css}</style>
      {KIDS.map(({ k, href }) => {
        const on = open === k
        return (
          <div className="hk-i" key={k}>
            <h3>
              <button type="button" className="hk-q tap-auto" id={'hk-q-' + k} aria-expanded={on} aria-controls={'hk-a-' + k} onClick={() => setOpen(on ? null : k)}>
                {t(`home.kid.${k}.q`)}
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
            </h3>
            <div className="hk-a" id={'hk-a-' + k} role="region" aria-labelledby={'hk-q-' + k} hidden={!on}>
              <p>{t(`home.kid.${k}.a`)}</p>
              <p className="fit">{t(`home.kid.${k}.fit`)}</p>
              {href
                ? <Link className="h-btn gold tap-auto" href={localePath(href, locale)}>{t(k === 'team' ? 'home.locations.team' : 'adapt.home.cta')} <span className="fx-arrow">→</span></Link>
                : <button type="button" className="h-btn gold tap-auto" onClick={onBook}>{bookLabel} <span className="fx-arrow">→</span></button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
