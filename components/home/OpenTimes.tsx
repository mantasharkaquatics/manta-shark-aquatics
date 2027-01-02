'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useT, useLocale } from '@/lib/i18n/provider'
import { localePath } from '@/lib/i18n/paths'
import { BRAND } from '@/lib/brand'
import { formatTime12h } from '@/lib/date'
import { openChat } from '@/lib/chat-open'
import { Bone, SkeletonArea } from '@/components/ui/Skeleton'

/* The next open 1-on-1 times on the home page (owner, 2027-01-01): a family
   sees there is room before signing up. The same public preview the programme
   pages read (/api/public/schedule): no coach names, nothing held. */

type Week = { from: string; days: { date: string; times?: string[] }[]; location?: string }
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

const openCount = (w: Week) => w.days.reduce((n, d) => n + (d.times?.length || 0), 0)
/** Six to start from: at most two a day, so they are not all one afternoon. */
const SHOWN = 6
const nextTimes = (w: Week) => w.days.flatMap(d => (d.times || []).slice(0, 2).map(time => ({ date: d.date, time }))).slice(0, SHOWN)

const css = `
  .ho-ts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
  .ho-t { min-height: 48px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; padding: 5px 10px; border: 1.5px solid ${BRAND.navy}; border-radius: 10px;
    color: ${BRAND.navy}; font-size: 16px; font-weight: 800; line-height: 1.2; text-decoration: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .ho-t small { font-size: 13px; font-weight: 600; color: ${BRAND.mute}; }
  @media (hover: hover) { .ho-t:hover { background: ${BRAND.navy}; color: #fff; } .ho-t:hover small { color: #fff; } }
`

export default function OpenTimes({ week, signedIn }: { week: WeekState; signedIn: boolean }) {
  const t = useT()
  const locale = useLocale()
  if (week === undefined) return (
    <SkeletonArea>
      <style>{css}</style>
      <Bone w={180} h={24} r={6} />
      <div className="ho-ts">{Array.from({ length: SHOWN }, (_, i) => <Bone key={i} h={48} r={10} />)}</div>
    </SkeletonArea>
  )
  const n = week ? openCount(week) : 0
  if (!week || n === 0) return (
    <>
      <p>{t(week === null ? 'programs.week.error' : 'programs.week.empty')}</p>
      <button type="button" className="h-link tap-auto" onClick={() => openChat()}>{t('programs.week.ask')}</button>
    </>
  )
  const day = (ds: string) => new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'numeric', day: 'numeric' }).format(new Date(ds + 'T12:00:00'))
  // As on the programme pages: a signed-in family lands on that day and time,
  // a new one on the Swim Assessment, where every swimmer starts.
  const href = (date: string, time: string) => (signedIn
    ? '/booking?' + new URLSearchParams({ course: '1on1', date, time: time.slice(0, 5), ...(week.location ? { location: week.location } : {}) }).toString()
    : localePath('/assessment', locale))
  return (
    <>
      <style>{css}</style>
      <h2>{t('home.swim.times.title', { n })}</h2>
      <div className="ho-ts">
        {nextTimes(week).map(x => <Link key={x.date + x.time} className="ho-t" href={href(x.date, x.time)}>{formatTime12h(x.time)}<small>{day(x.date)}</small></Link>)}
      </div>
      <Link className="h-link" href={localePath('/programs/private', locale)}>{t('home.swim.times.all')}</Link>
    </>
  )
}
