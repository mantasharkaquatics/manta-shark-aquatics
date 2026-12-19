'use client'

import { useEffect, useRef, useState } from 'react'
import Icon from '@/components/ui/Icon'

/* One short line at the foot of the screen after something is done (owner,
   2026-12-18, fourth batch item 2): "已取消，65 點已退回" instead of a
   完成了 sheet that had to be closed. It goes by itself after 5 seconds (7
   with a button); a tap on it puts it away. In the app it sits over the
   tabs. Anything that needs a decision stays a dialog. */
export type ToastMsg = { text: string; sub?: string | null; action?: { label: string; onClick: () => void }
  /** A question on its own line under it, e.g. "Chloe 同天 10:35 也請假？" (100-role review). */
  ask?: { label: string; onClick: () => void } | null }
const EVENT = 'msa:toast'

export function showToast(m: ToastMsg) {
  window.dispatchEvent(new CustomEvent<ToastMsg>(EVENT, { detail: m }))
}

export function Toaster() {
  const [msg, setMsg] = useState<(ToastMsg & { n: number }) | null>(null)
  const [out, setOut] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const n = useRef(0)
  // How long it stays: longer with a button, so a screen-reader user can
  // reach it, and paused while a finger or the keyboard is on it (100-role
  // review, 2026-12-19: 5 seconds was gone before VoiceOver got there).
  const life = (m: ToastMsg) => (m.action || m.ask ? 10000 : 5000)
  const arm = (ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOut(true), ms) }
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent<ToastMsg>).detail
      if (!m?.text) return
      setOut(false)
      setMsg({ ...m, n: ++n.current })
      arm(life(m))
    }
    window.addEventListener(EVENT, on)
    return () => { window.removeEventListener(EVENT, on); clearTimeout(timer.current) }
  }, [])
  const hold = () => clearTimeout(timer.current)
  const resume = () => { if (msg && !out) arm(4000) }
  // The status region is always there, empty until something is said: a
  // region that appears already filled is often not read out.
  return (
    <div role="status" aria-live="polite" className="msa-toast-live">
      {msg && (
        <div key={msg.n} className={'msa-toast' + (msg.ask ? ' has-ask' : '') + (out ? ' out' : '')}
          onClick={() => setOut(true)} onAnimationEnd={() => { if (out) setMsg(null) }}
          onPointerEnter={hold} onPointerLeave={resume} onFocus={hold} onBlur={resume}>
          <span className="ok" aria-hidden="true"><Icon name="check" /></span>
          <span className="tx">{msg.text}{msg.sub && <small>{msg.sub}</small>}</span>
          {msg.action && (
            <button type="button" className="go tap-auto" onClick={e => { e.stopPropagation(); setOut(true); msg.action!.onClick() }}>
              {msg.action.label} ›
            </button>
          )}
          {msg.ask && (
            <button type="button" className="ask tap-auto" onClick={e => { e.stopPropagation(); setOut(true); msg.ask!.onClick() }}>
              {msg.ask.label} ›
            </button>
          )}
        </div>
      )}
    </div>
  )
}
