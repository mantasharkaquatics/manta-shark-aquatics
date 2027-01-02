'use client'

import { useEffect, useRef, useState } from 'react'
import type { Engine, Point } from '@/components/swimmer/engine'
import type { SwimmerLook } from '@/lib/swimmer-look'

/* The swimmer on the website's home page (owner, 2027-01-02, direction A):
   the app's own 3D swimmer in its pool. Each of the five questions has its
   own camera place, and three of them a dot on what they are about.

   The picture (public/home/swimmer.webp) is there from the first paint and is
   drawn from the same place, so the live one takes over without a jump. A
   browser with no WebGL, or a family saving data, keeps the picture; the tabs
   beside it work either way. To redraw it: scripts/swimmer/README.md. */

const LOOK: SwimmerLook = {
  gender: 'boy', skin: '#dca27c', hair: 'short', hairColor: '#2b1d16', suit: 'jammer', suitColor: '#12254a',
  goggles: 'forehead', goggleColor: '#ffffff', cap: true, capColor: '#f09800', fins: false, finColor: '#16a37a',
}
type Shot = [pos: Point, lookAt: Point]
const HOME: Shot = [[0, 2.5, 7.9], [0, 0.88, 0]]
/** One per tab: coaches (the face), safety (the seat), pool (the water), times, price. */
const SHOTS: Shot[] = [
  [[0.5, 2.1, 5.6], [0, 1.34, 0]],
  [[-3.2, 3.1, 6.4], [-0.3, 0.84, 0]],
  [[-1.6, 5, 6.6], [0, 0.82, 0]],
  [[2.6, 2.3, 7.2], [0, 0.92, 0]],
  HOME,
]
/** What each dot sits on: the cap, the pool's edge, the water. */
const AT: Point[] = [[0.42, 1.95, 0], [-1.55, 0.05, -1.3], [-0.9, 0, 1.2]]

const css = `
  .hs { position: absolute; inset: var(--hs-top) 0 -14px; container-type: size; touch-action: pan-y; cursor: grab; user-select: none; -webkit-user-select: none; }
  .hs:active { cursor: grabbing; }
  /* The live view keeps the swimmer's height until the card is narrower than
     0.883 of it, then the pool's width (engine.ts size()); so does this. */
  .hs-pic { position: absolute; left: 50%; top: 50%; height: min(100cqh, calc(100cqw / 0.883)); width: auto; max-width: none; transform: translate(-50%, -50%);
    transition: opacity .3s; pointer-events: none; }
  .hs-live { position: absolute; inset: 0; opacity: 0; transition: opacity .3s; }
  .hs.ready .hs-live { opacity: 1; }
  .hs.ready .hs-pic { opacity: 0; }
  .hs-dot { position: absolute; left: 0; top: 0; z-index: 3; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0; border: 0; background: none;
    color: #fff; font: inherit; font-weight: 700; font-size: 15px; white-space: nowrap; cursor: pointer; visibility: hidden; opacity: 0; transition: opacity .25s, visibility .25s; will-change: transform; }
  .hs-dot i { width: 26px; height: 26px; margin: 0 9px; border-radius: 50%; background: #fff; display: grid; place-items: center; box-shadow: 0 0 0 6px rgba(255,255,255,.25); }
  .hs-dot i::after { content: ''; width: 9px; height: 9px; border-radius: 50%; background: #2050a0; }
  .hs-dot span { padding: 5px 10px; border-radius: 8px; background: rgba(18,37,74,.88); }
  .hs-dot.up { flex-direction: column-reverse; gap: 10px; }
  .hs.ready.ask .hs-dot { visibility: visible; opacity: 1; }
  @media (prefers-reduced-motion: reduce) { .hs-pic, .hs-live, .hs-dot { transition: none; } }
`

type Net = { saveData?: boolean }

export default function SwimmerStage({ tab, labels, onPick }: {
  /** The tab picked, null while nothing has been (the dots show then). */
  tab: number | null
  /** What the three dots say. */
  labels: string[]
  onPick: (tab: number) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const live = useRef<HTMLDivElement>(null)
  const engine = useRef<Engine | null>(null)
  const place = useRef<() => void>(() => {})
  const tabNow = useRef(tab)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const host = live.current, root = box.current
    if (!host || !root) return
    if ((navigator as Navigator & { connection?: Net }).connection?.saveData) return
    let gone = false
    let ro: ResizeObserver | null = null
    // After the page has painted and the phone has a moment: three.js and the
    // model are the heaviest things here, and nothing waits for them.
    const start = async () => {
      if (gone) return
      const e = await import('@/components/swimmer/engine').then(m => m.createEngine()).catch(() => null)
      if (gone || !e) { e?.dispose(); return }
      const ch = e.make(LOOK)
      e.mount(ch, host)
      if (!ch.view) { e.dispose(); return }
      engine.current = e
      e.setActive(ch)
      const [pos, at] = tabNow.current === null ? HOME : SHOTS[tabNow.current]
      e.shot(pos, at, true)
      const dots = Array.from(root.querySelectorAll<HTMLElement>('.hs-dot'))
      place.current = () => dots.forEach((d, i) => {
        const p = e.project(AT[i])
        if (!p) return
        const up = d.classList.contains('up')
        // Never past the sides, however narrow the screen or long the words.
        const x = Math.max(4, Math.min(host.clientWidth - d.offsetWidth - 8, p.x - (up ? d.offsetWidth / 2 : 22)))
        d.style.transform = `translate(${Math.round(x)}px, ${Math.round(p.y - (up ? d.offsetHeight - 13 : 22))}px)`
      })
      e.onFrame(() => place.current())
      ro = new ResizeObserver(() => requestAnimationFrame(() => place.current()))
      ro.observe(host)
      place.current()
      setReady(true)
    }
    const w = window as Window & { requestIdleCallback?: (f: () => void, o?: object) => number }
    const wait = () => { if (w.requestIdleCallback) w.requestIdleCallback(start, { timeout: 2000 }); else window.setTimeout(start, 200) }
    if (document.readyState === 'complete') wait(); else window.addEventListener('load', wait, { once: true })
    return () => {
      gone = true
      window.removeEventListener('load', wait)
      ro?.disconnect()
      engine.current?.dispose(); engine.current = null
      place.current = () => {}
    }
  }, [])

  useEffect(() => {
    tabNow.current = tab
    if (tab !== null) engine.current?.shot(...SHOTS[tab])
  }, [tab])
  // Another language, or a late font: the words are another width.
  useEffect(() => { place.current(); document.fonts?.ready.then(() => place.current()) }, [labels, ready])

  // A sideways drag turns the swimmer; up and down still scrolls the page.
  const drag = useRef<{ id: number; x: number; t: number; v: number } | null>(null)
  const end = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    engine.current?.setDragging(false); engine.current?.fling(d.v)
  }
  return (
    <div ref={box} className={'hs' + (ready ? ' ready' : '') + (tab === null ? ' ask' : '')}
      onPointerDown={e => {
        if (!engine.current || (e.target as Element).closest('button')) return
        drag.current = { id: e.pointerId, x: e.clientX, t: e.timeStamp, v: 0 }
        e.currentTarget.setPointerCapture(e.pointerId)
        engine.current.setDragging(true)
      }}
      onPointerMove={e => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const dx = e.clientX - d.x
        d.v = dx / Math.max(1, e.timeStamp - d.t) / 5
        d.x = e.clientX; d.t = e.timeStamp
        engine.current?.spin(dx)
      }}
      onPointerUp={end} onPointerCancel={end}>
      <style>{css}</style>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="hs-pic" src="/home/swimmer.webp" alt="" width={1125} height={900} fetchPriority="high" draggable={false} />
      <div ref={live} className="hs-live" aria-hidden />
      {labels.map((label, i) => (
        <button key={i} type="button" className={'hs-dot tap-auto' + (i === 1 ? ' up' : '')} onClick={() => onPick(i)}><i aria-hidden /><span>{label}</span></button>
      ))}
    </div>
  )
}
