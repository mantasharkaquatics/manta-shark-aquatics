'use client'

/* Skeleton screens (owner, 2026-12-02, "一道光由左往右掃過"): grey blocks
   in the shape of what is loading, so the page is already there and only
   its words are coming. Styles in app/globals.css (.sk). A screen reader
   hears "載入中…" once (role=status); the blocks themselves are hidden. */

import type { CSSProperties, ReactNode } from 'react'
import { useT } from '@/lib/i18n/provider'

/** One grey block. Sizes are CSS lengths or px numbers. */
export function Bone({ w = '100%', h = 14, r = 8, dark = false, style }: {
  w?: number | string; h?: number | string; r?: number | string; dark?: boolean; style?: CSSProperties
}) {
  return <span className={'sk' + (dark ? ' sk-dark' : '')} aria-hidden="true" style={{ width: w, height: h, borderRadius: r, ...style }} />
}

/** The area that is loading: says so once to a screen reader. */
export function SkeletonArea({ children, style, className }: { children: ReactNode; style?: CSSProperties; className?: string }) {
  const t = useT()
  return (
    <div role="status" aria-busy="true" className={className} style={style}>
      <span className="sk-sr">{t('common.loading')}</span>
      {children}
    </div>
  )
}

/** A list of rows: a round or square mark, two lines of text. */
export function SkeletonRows({ n = 3, mark = 40, card = true }: { n?: number; mark?: number | false; card?: boolean }) {
  return (
    <SkeletonArea style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={card ? 'sk-card' : undefined} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, display: 'flex' }}>
          {mark !== false && <Bone w={mark} h={mark} r={12} />}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Bone w={i % 2 ? '55%' : '70%'} h={14} />
            <Bone w={i % 2 ? '35%' : '45%'} h={11} />
          </div>
        </div>
      ))}
    </SkeletonArea>
  )
}

/** Times to pick, as the booking page lays them out: 上午 left, 下午 right. */
export function SkeletonTimes({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonArea style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, padding: '4px 0' }}>
      {[0, 1].map(c => (
        <div key={c} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Bone w={44} h={12} />
          {Array.from({ length: rows - c }, (_, i) => <Bone key={i} h={44} r={12} />)}
        </div>
      ))}
    </SkeletonArea>
  )
}

/** Big choice cards, one under another (the booking page's 要怎麼上). */
export function SkeletonCards({ n = 2, h = 92 }: { n?: number; h?: number }) {
  return (
    <SkeletonArea style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="sk-card" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: h, boxSizing: 'border-box' }}>
          <Bone w={44} h={44} r={12} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 9 }}>
            <Bone w={i ? '45%' : '58%'} h={16} />
            <Bone w={i ? '70%' : '80%'} h={12} />
          </div>
        </div>
      ))}
    </SkeletonArea>
  )
}

/** A conversation loading: bubbles left (the school) and right (the family). */
export function SkeletonBubbles() {
  const rows: [boolean, string, number][] = [[false, '62%', 54], [true, '48%', 40], [false, '70%', 72], [true, '36%', 40]]
  return (
    <SkeletonArea style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 0' }}>
      {rows.map(([mine, w, h], i) => (
        <div key={i} style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', alignItems: 'flex-end', gap: 8 }}>
          {!mine && <Bone w={30} h={30} r={99} />}
          <Bone w={w} h={h} r={18} style={mine ? { background: '#d5e0f0' } : undefined} />
        </div>
      ))}
    </SkeletonArea>
  )
}
