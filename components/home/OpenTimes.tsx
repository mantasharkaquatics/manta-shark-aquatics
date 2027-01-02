'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useT, useLocale } from '@/lib/i18n/provider'
import { localePath } from '@/lib/i18n/paths'
import { BRAND } from '@/lib/brand'
import { formatTime12h } from '@/lib/date'
import { openChat } from '@/lib/chat-open'
import { Bone, SkeletonArea } from '@/components/ui/Skeleton'

/* The week's open 1-on-1 times on the home page (owner, 2027-01-01): a family
   sees there is room before signing up. The same public preview the programme
   pages read (/api/public/schedule): no coach names, nothing held. */

export type Week = { from: string; days: { date: string; times?: string[] }[]; location?: string; locations?: { id: string; name: string }[] }
/** undefined while loading, null when it could not be read. */
export type WeekState = Week | null | undefined

export function useOpenWeek(): WeekState {
  const [week, setWeek] = useState<WeekState>(undefined)
  useEffect(() => {
    let live = true
    fetch('/api/public/schedule?kind=private', { signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then((d: Week) => { if (live) setWeek(Array.isArray(d?.days) ? d : null) })
      .catch(() => { if (live) setWeek(null) })
    return () => { live = false }
  }, [])
  return week
}

export const openCount = (w: WeekState) => (w ? w.days.reduce((n, d) => n + (d.times?.length || 0), 0) : 0)

const css = `
  .ho-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; }
  .ho-d { min-height: 76px; border: 1px solid ${BRAND.line}; border-radius: 12px; background: #fff; color: ${BRAND.mute}; font: inherit; font-size: 12.5px;
    line-height: 1.35; padding: 8px 2px; text-align: center; cursor: pointer; }
  .ho-d b { display: block; font-size: 18px; color: ${BRAND.navy}; }
  .ho-d i { font-style: normal; font-weight: 800; color: #1f7a57; }
  .ho-d[aria-pressed="true"] { background: ${BRAND.navy}; border-color: ${BRAND.navy}; color: rgba(255,255,255,.8); }
  .ho-d[aria-pressed="true"] b { color: #fff; }
  .ho-d[aria-pressed="true"] i { color: ${BRAND.yellow}; }
  .ho-d:disabled { background: ${BRAND.paper}; opacity: .6; cursor: default; }
  .ho-ts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  .ho-t { min-height: 44px; display: inline-flex; align-items: center; padding: 0 15px; border: 1px solid #b9c8e2; border-radius: 10px; background: #fff;
    color: ${BRAND.blue}; font-size: 15px; font-weight: 800; text-decoration: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
  @media (hover: hover) { .ho-t:hover { border-color: ${BRAND.blue}; background: ${BRAND.paper}; } }
  .ho-msg { margin: 0; padding: 22px; border: 1px solid ${BRAND.line}; border-radius: 14px; background: #fff; color: ${BRAND.mute}; font-size: 15px; line-height: 1.65; }
  .ho-msg .h-btn { display: flex; width: fit-content; margin-top: 14px; }
  @media (max-width: 520px) { .ho-days { gap: 5px; } .ho-d { font-size: 12px; } }
`

export default function OpenTimes({ week, signedIn }: { week: WeekState; signedIn: boolean }) {
  const t = useT()
  const locale = useLocale()
  const [picked, setPicked] = useState<string | null>(null)

  if (week === undefined) return (
    <SkeletonArea>
      <style>{css}</style>
      <div className="ho-days">{Array.from({ length: 7 }, (_, i) => <Bone key={i} h={76} r={12} />)}</div>
      <div className="ho-ts">{Array.from({ length: 5 }, (_, i) => <Bone key={i} w={92} h={44} r={10} />)}</div>
    </SkeletonArea>
  )
  if (week === null || openCount(week) === 0) return (
    <div className="ho-msg">
      <style>{css}</style>
      {t(week === null ? 'programs.week.error' : 'programs.week.empty')}
      <button type="button" className="h-btn gold tap-auto" onClick={() => openChat()}>{t('programs.week.ask')}</button>
    </div>
  )

  const date = (ds: string) => new Date(ds + 'T12:00:00')
  const short = (ds: string) => new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date(ds))
  const long = (ds: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }).format(date(ds))
  const day = week.days.find(d => d.date === picked) ?? week.days.find(d => d.times?.length)!
  // As on the programme pages: a signed-in family lands on that day and time,
  // a new one on the Swim Assessment, where every swimmer starts.
  const href = (time: string) => (signedIn
    ? '/booking?' + new URLSearchParams({ course: '1on1', date: day.date, time: time.slice(0, 5), ...(week.location ? { location: week.location } : {}) }).toString()
    : localePath('/assessment', locale))

  return (
    <div>
      <style>{css}</style>
      <div className="ho-days" role="group" aria-label={t('programs.week.eyebrow')}>
        {week.days.map(d => {
          const n = d.times?.length || 0
          return (
            <button key={d.date} type="button" className="ho-d tap-auto" disabled={n === 0} aria-pressed={d.date === day.date}
              aria-label={long(d.date) + ', ' + (n ? t('home.times.open', { n }) : t('programs.week.none'))} onClick={() => setPicked(d.date)}>
              {short(d.date)}<b>{date(d.date).getDate()}</b>{n ? <i>{n}</i> : '–'}
            </button>
          )
        })}
      </div>
      <div className="ho-ts" role="group" aria-label={long(day.date)}>
        {(day.times || []).map(x => <Link key={x} className="ho-t" href={href(x)}>{formatTime12h(x)}</Link>)}
      </div>
      <p className="h-note">{t(signedIn ? 'programs.week.member' : 'programs.week.guest')}</p>
    </div>
  )
}
