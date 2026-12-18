'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// Before paint, so the new number never flashes before it runs up.
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/* A number that runs up to its new value (owner, 2026-12-18, third batch
   item 1: after a top-up or points coming back, the family sees them arrive).
   The last value this phone showed is kept per `id` (localStorage
   msa_count:<id>, cleared on sign-out); a higher one runs up from it over
   0.8s with a small "+N" rising beside it. A lower one, the first visit, or
   reduced motion: the number as it is. */
const D = 800

export default function CountUp({ value, id, fmt = n => n.toLocaleString(), plusClass }: {
  value: number; id: string; fmt?: (n: number) => string; plusClass?: string
}) {
  const [shown, setShown] = useState(value)
  const [plus, setPlus] = useState(0)
  const raf = useRef(0)
  useBeforePaint(() => {
    const key = 'msa_count:' + id
    let from: number | null = null
    try { const s = localStorage.getItem(key); if (s !== null && s !== '') from = Number(s) } catch {}
    const keep = () => { try { localStorage.setItem(key, String(value)) } catch {} }
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (from === null || !Number.isFinite(from) || from >= value || still) { keep(); setShown(value); setPlus(0); return }
    const start = from
    setPlus(value - start)
    setShown(start)
    const t0 = performance.now()
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / D))
      setShown(Math.round(start + (value - start) * (1 - Math.pow(1 - k, 3))))
      // Kept only once it has run: an effect undone half way (React runs
      // them twice in development) starts again from the old number.
      if (k < 1) raf.current = requestAnimationFrame(step); else keep()
    }
    raf.current = requestAnimationFrame(step)
    const off = setTimeout(() => setPlus(0), 1300)
    return () => { cancelAnimationFrame(raf.current); clearTimeout(off) }
  }, [value, id])
  return (
    <>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(shown)}</span>
      {plus > 0 && <span className={'msa-count-plus ' + (plusClass || '')} aria-hidden="true">+{fmt(plus)}</span>}
    </>
  )
}
