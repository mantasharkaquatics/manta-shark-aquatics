'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { appLook } from '@/lib/native-app'
import { tabOfPath } from '@/lib/tab-panel'
import { askRefresh } from '@/lib/refresh'

/* Pull down to read again (owner, 2026-12-18, next-batch item 1), in the app
   on 首頁, 課表, 訊息 and 我的. The page itself does not move -- iOS already gives
   its own bounce at the top -- a small ring comes down under the top bar,
   turns with the finger, and past PULL spins while the page on screen
   reloads (lib/refresh). Only from the very top of the window and of
   anything scrolled inside it, only for a drag that is clearly downward
   (the tab swipe takes sideways ones), never with a sheet or dialog open
   or the keyboard up. */
const PULL = 72
// The same list TabPager's swipe checks (換造型 is open when its scrim is .on).
const OPEN = '.msa-sheet-back, .msa-dlg-back, .mst-back, .msa-lsheet-wrap, .pc-view, .sw-scrim.on, [aria-modal="true"]:not([aria-hidden="true"])'

// A sheet kept mounted while closed (aria-hidden) does not count; neither
// does one inside a tab waiting off screen.
const sheetOpen = () => [...document.querySelectorAll<HTMLElement>(OPEN)]
  .some(e => e.getAttribute('aria-hidden') !== 'true' && !e.closest('.ts-off'))

export default function PullRefresh() {
  const path = usePathname()
  const ring = useRef<HTMLDivElement>(null)
  const pathRef = useRef(path)
  pathRef.current = path
  useEffect(() => {
    let x0 = 0, y0 = 0, dy = 0, live = false, busy = false
    const el = () => ring.current
    const show = (d: number) => {
      const r = el(); if (!r) return
      const k = Math.min(1, d / PULL)
      r.style.opacity = String(k)
      r.style.translate = `0 ${Math.min(PULL, d) * 0.6}px`
      r.style.rotate = `${d * 3}deg`
      r.classList.toggle('ready', d >= PULL)
    }
    const hide = () => { const r = el(); if (!r) return; r.classList.remove('spin', 'ready'); r.style.opacity = '0'; r.style.translate = '0 0' }
    const scrolledInside = (t: Element | null) => {
      for (let n = t; n && n !== document.body; n = n.parentElement) {
        if (n instanceof HTMLElement && n.scrollTop > 0 && n.scrollHeight > n.clientHeight) return true
      }
      return false
    }
    const tab = () => tabOfPath(pathRef.current)
    const onStart = (e: TouchEvent) => {
      live = false
      if (busy || !appLook() || e.touches.length !== 1) return
      const k = tab()
      if (k !== 'home' && k !== 'schedule' && k !== 'chat' && k !== 'me') return
      if (window.scrollY > 0 || document.documentElement.classList.contains('msa-kb')) return
      if (sheetOpen()) return
      const t = e.target as Element | null
      if (t?.closest('input, textarea, select, [data-no-tab-swipe], .sw-hold') || scrolledInside(t)) return
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dy = 0; live = true
    }
    const onMove = (e: TouchEvent) => {
      if (!live) return
      const dx = e.touches[0].clientX - x0
      dy = e.touches[0].clientY - y0
      if (dy < 0 || Math.abs(dx) * 1.3 > dy || window.scrollY > 0) { if (dy < 0 || Math.abs(dx) > 10) { live = false; hide() } return }
      show(dy * 0.8)
    }
    const onEnd = () => {
      if (!live) return
      live = false
      if (dy * 0.8 < PULL) { hide(); return }
      busy = true
      const r = el()
      if (r) { r.classList.add('spin'); r.style.rotate = '0deg' }
      askRefresh()
      setTimeout(() => { busy = false; hide() }, 900)
    }
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: true })
    document.addEventListener('touchend', onEnd, { passive: true })
    document.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
    }
  }, [])
  return <div ref={ring} className="msa-ptr" aria-hidden="true"><i /></div>
}
