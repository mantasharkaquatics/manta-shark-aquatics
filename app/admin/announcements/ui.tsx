'use client'

import { createPortal } from 'react-dom'
import { useEffect, useRef, type ReactNode, type ButtonHTMLAttributes } from 'react'
import Icon from '@/components/ui/Icon'

/* The building blocks of Admin > 公告 (owner, 2026-12-21: "every button
   clear and easy"). The back office's navy and gold, kept; what changed is
   that a CHOICE never looks like an ACTION:
   - a choice is a card (ChoiceCards) or a switch row (SwitchRow) or a
     segmented row (Segmented): framed, with a ring / knob that says on;
   - an action is a Btn: solid gold (primary), outlined (secondary), red
     outline (danger); every one with an icon and at least 44px tall.
   Kept in this folder: nothing else in the back office uses them yet. */

export const C = { bg: '#0d1529', card: '#111d38', line: '#1e3a6e', gold: '#c9a84c', goldSoft: 'rgba(201,168,76,.12)' }

export const inputCls = 'w-full rounded-xl border border-[#2a4a80] bg-[#0b1324] px-4 py-3 text-white text-[15px] placeholder:text-gray-500 focus:outline-none focus:border-[#c9a84c] focus:ring-2 focus:ring-[#c9a84c]/30'

/** One numbered step of the form. */
export function Step({ n, title, hint, children, aside }: { n: number; title: string; hint?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#1e3a6e] bg-[#111d38] p-5 md:p-6">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#c9a84c] text-[#0d1529] text-sm font-bold">{n}</span>
          <div>
            <h2 className="text-white text-lg font-semibold leading-7">{title}</h2>
            {hint && <p className="text-gray-400 text-sm mt-0.5">{hint}</p>}
          </div>
        </div>
        {aside}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

export type Choice<V extends string | number> = { value: V; label: string; desc?: string; icon?: string; meta?: string }

/** Pick one: framed cards with a ring that fills when chosen. */
export function ChoiceCards<V extends string | number>({ options, value, onChange, label, cols = 2 }: { options: Choice<V>[]; value: V; onChange: (v: V) => void; label: string; cols?: 2 | 3 }) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid gap-3 grid-cols-1 ${cols === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
      {options.map(o => {
        const on = o.value === value
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.value)}
            className={`group relative flex items-start gap-3 rounded-xl border-2 p-4 text-left transition-colors min-h-[64px]
              ${on ? 'border-[#c9a84c] bg-[#c9a84c]/10' : 'border-[#1e3a6e] bg-[#0d1529] hover:border-[#3a5a90]'}`}>
            {o.icon && (
              <span className={`mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-[#c9a84c] text-[#0d1529]' : 'bg-[#1a2a4d] text-gray-300'}`}>
                <Icon name={o.icon} size={20} />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className={`block text-[15px] font-semibold ${on ? 'text-white' : 'text-gray-200'}`}>{o.label}</span>
              {o.desc && <span className="block text-[13px] leading-5 text-gray-400 mt-0.5">{o.desc}</span>}
              {o.meta && <span className={`block text-[13px] mt-1 font-medium ${on ? 'text-[#e6c76a]' : 'text-gray-500'}`}>{o.meta}</span>}
            </span>
            <span aria-hidden="true" className={`mt-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#c9a84c] bg-[#c9a84c]' : 'border-gray-500'}`}>
              {on && <span className="h-2 w-2 rounded-full bg-[#0d1529]" />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** On / off: the whole row is the switch. */
export function SwitchRow({ checked, onChange, label, desc, meta, icon, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc?: string; meta?: string; icon?: string; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className={`rounded-xl border ${checked && !disabled ? 'border-[#c9a84c]/60 bg-[#c9a84c]/[.06]' : 'border-[#1e3a6e] bg-[#0d1529]'} ${disabled ? 'opacity-50' : ''}`}>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className="flex w-full items-center gap-3 p-4 text-left min-h-[60px] disabled:cursor-not-allowed">
        {icon && (
          <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${checked && !disabled ? 'bg-[#c9a84c]/20 text-[#e6c76a]' : 'bg-[#1a2a4d] text-gray-300'}`}>
            <Icon name={icon} size={20} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-white">{label}</span>
          {desc && <span className="block text-[13px] leading-5 text-gray-400 mt-0.5">{desc}</span>}
        </span>
        {meta && <span className="hidden sm:block shrink-0 text-[13px] text-gray-400">{meta}</span>}
        <span aria-hidden="true" className={`relative inline-flex h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? 'bg-[#c9a84c]' : 'bg-[#2a3a5c]'}`}>
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
        </span>
      </button>
      {checked && children && <div className="px-4 pb-4 -mt-1">{children}</div>}
    </div>
  )
}

/** A few short choices side by side. */
export function Segmented<V extends string | number>({ options, value, onChange, label, disabled }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void; label: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex flex-wrap rounded-xl border border-[#1e3a6e] bg-[#0b1324] p-1 gap-1 ${disabled ? 'opacity-50' : ''}`}>
      {options.map(o => {
        const on = o.value === value
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.value)}
            className={`min-h-[40px] rounded-lg px-4 text-sm font-semibold transition-colors ${on ? 'bg-[#c9a84c] text-[#0d1529]' : 'text-gray-300 hover:bg-[#1a2a4d]'} disabled:cursor-not-allowed`}>
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A filter that is on or off, with a tick when on. */
export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors
        ${on ? 'border-[#c9a84c] bg-[#c9a84c]/15 text-[#f0d98a]' : 'border-[#2a4a80] text-gray-300 hover:border-[#3a5a90]'}`}>
      {on && <Icon name="check" size={16} />}
      {children}
    </button>
  )
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'quiet'; icon?: string; size?: 'md' | 'lg' | 'sm' }

/** An action. */
export function Btn({ variant = 'secondary', icon, size = 'md', className = '', children, ...rest }: BtnProps) {
  const v = {
    primary: 'bg-[#c9a84c] text-[#0d1529] font-bold shadow-[0_4px_14px_rgba(201,168,76,.25)] hover:bg-[#d8b85a] disabled:bg-[#3a3a2e] disabled:text-[#8b8566] disabled:shadow-none',
    secondary: 'border-2 border-[#3a5a90] text-white font-semibold hover:border-[#c9a84c] hover:text-[#f0d98a] disabled:border-[#1e3a6e] disabled:text-gray-500',
    danger: 'border-2 border-red-400/60 text-red-300 font-semibold hover:bg-red-500/10 disabled:opacity-40',
    quiet: 'text-gray-300 font-medium hover:text-white hover:bg-[#1a2a4d] disabled:opacity-40',
  }[variant]
  const s = { sm: 'min-h-[40px] px-3.5 text-sm rounded-lg', md: 'min-h-[44px] px-4 text-[15px] rounded-xl', lg: 'min-h-[52px] px-6 text-base rounded-xl' }[size]
  return (
    <button type="button" {...rest} className={`inline-flex items-center justify-center gap-2 transition-colors disabled:cursor-not-allowed ${v} ${s} ${className}`}>
      {icon && <Icon name={icon} size={size === 'lg' ? 20 : 18} />}
      {children}
    </button>
  )
}

/** One way of reaching families (push, email, text): what it does, how many
 *  it reaches, its switch, and -- when it cannot be used -- why, in words. */
export function ChannelRow({ checked, onChange, label, desc, count, icon, blockedWhy, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc: string; count: string; icon: string; blockedWhy?: string | null; children?: ReactNode }) {
  const off = !!blockedWhy
  const on = checked && !off
  return (
    <div className={`rounded-xl border-2 transition-colors ${on ? 'border-[#c9a84c] bg-[#c9a84c]/[.07]' : 'border-[#1e3a6e] bg-[#0d1529]'}`}>
      <button type="button" role="switch" aria-checked={on} disabled={off} onClick={() => onChange(!checked)}
        className="flex w-full items-center gap-3 p-4 text-left min-h-[72px] disabled:cursor-not-allowed">
        <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${on ? 'bg-[#c9a84c] text-[#0d1529]' : 'bg-[#1a2a4d] text-gray-300'} ${off ? 'opacity-50' : ''}`}>
          <Icon name={icon} size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-base font-semibold ${off ? 'text-gray-400' : 'text-white'}`}>{label}</span>
          <span className="block text-[13px] leading-5 text-gray-400 mt-0.5">{desc}</span>
          {off
            ? <span className="mt-1 flex items-center gap-1.5 text-[13px] font-medium text-amber-300"><Icon name="ban" size={14} />{blockedWhy}</span>
            : <span className={`mt-1 block text-[13px] font-semibold ${on ? 'text-[#e6c76a]' : 'text-gray-300'}`}>{count}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-center gap-1">
          <span aria-hidden="true" className={`relative inline-flex h-8 w-14 rounded-full transition-colors ${on ? 'bg-[#c9a84c]' : 'bg-[#2a3a5c]'} ${off ? 'opacity-40' : ''}`}>
            <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-7' : 'translate-x-1'}`} />
          </span>
          <span aria-hidden="true" className={`text-[11px] font-bold tracking-wide ${on ? 'text-[#e6c76a]' : 'text-gray-500'}`}>{on ? 'ON' : 'OFF'}</span>
        </span>
      </button>
      {on && children && <div className="px-4 pb-4 -mt-1">{children}</div>}
    </div>
  )
}

/** A small label on a family's row. */
export function Tag({ tone, icon, children }: { tone: 'ok' | 'gold' | 'warn' | 'dim'; icon?: string; children: ReactNode }) {
  const c = { ok: 'bg-emerald-500/12 text-emerald-300', gold: 'bg-[#c9a84c]/15 text-[#e6c76a]', warn: 'bg-amber-500/12 text-amber-300', dim: 'bg-gray-500/15 text-gray-400' }[tone]
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium ${c}`}>{icon && <Icon name={icon} size={12} />}{children}</span>
}

/** A centred decision over the page: the way out on the left, the action on
 *  the right. Esc and the dim area close it. */
export function Dialog({ title, children, onClose, actions, labelledBy = 'ann-dlg-title' }: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode; labelledBy?: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => back?.focus?.()
  }, [])
  // Drawn into <body>, so nothing on the page (the sticky send bar) sits over it.
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={labelledBy} className="outline-none w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#2a4a80] bg-[#111d38] p-5 md:p-6 shadow-2xl">
        <h2 id={labelledBy} className="text-white text-xl font-bold">{title}</h2>
        <div className="mt-4 space-y-4">{children}</div>
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">{actions}</div>
      </div>
    </div>,
    document.body,
  )
}
