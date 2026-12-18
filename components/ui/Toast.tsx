'use client'

import { useEffect, useRef, useState } from 'react'
import Icon from '@/components/ui/Icon'

/* One short line at the foot of the screen after something is done (owner,
   2026-12-18, fourth batch item 2): "已取消，65 點已退回" instead of a
   完成了 sheet that had to be closed. It goes by itself after 5 seconds (7
   with a button); a tap on it puts it away. In the app it sits over the
   tabs. Anything that needs a decision stays a dialog. */
export type ToastMsg = { text: string; sub?: string | null; action?: { label: string; onClick: () => void } }
const EVENT = 'msa:toast'

export function showToast(m: ToastMsg) {
  window.dispatchEvent(new CustomEvent<ToastMsg>(EVENT, { detail: m }))
}

export function Toaster() {
  const [msg, setMsg] = useState<(ToastMsg & { n: number }) | null>(null)
  const [out, setOut] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const n = useRef(0)
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent<ToastMsg>).detail
      if (!m?.text) return
      clearTimeout(timer.current)
      setOut(false)
      setMsg({ ...m, n: ++n.current })
      timer.current = setTimeout(() => setOut(true), m.action ? 7000 : 5000)
    }
    window.addEventListener(EVENT, on)
    return () => { window.removeEventListener(EVENT, on); clearTimeout(timer.current) }
  }, [])
  if (!msg) return null
  return (
    <div key={msg.n} className={'msa-toast' + (out ? ' out' : '')} role="status" aria-live="polite"
      onClick={() => setOut(true)} onAnimationEnd={() => { if (out) setMsg(null) }}>
      <span className="ok" aria-hidden="true"><Icon name="check" /></span>
      <span className="tx">{msg.text}{msg.sub && <small>{msg.sub}</small>}</span>
      {msg.action && (
        <button type="button" className="go tap-auto" onClick={e => { e.stopPropagation(); setOut(true); msg.action!.onClick() }}>
          {msg.action.label} ›
        </button>
      )}
    </div>
  )
}
