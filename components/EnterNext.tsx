'use client'

import { useEffect } from 'react'

/* The keyboard's return key moves on (owner, 2026-12-18, fourth batch item
   1). Our forms are not <form>s, so on a phone the key read 換行 and did
   nothing. Now a text field followed by another one in the same form, sheet
   or dialog gets enterkeyhint="next" and Enter goes to it; the last one gets
   "done" and Enter puts the keyboard away. A field whose Enter already does
   something -- sends a code, signs in -- says so with data-enter="go" and is
   left alone (the key reads 前往). Never while the Chinese keyboard is
   still choosing characters (isComposing), never in a textarea, never inside
   a real <form>, which submits on Enter by itself. */
const TEXT = 'input:not([type]), input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input[type="password"], input[type="search"], input[type="url"], input[type="date"]'
const TARGET = TEXT + ', textarea'
const SCOPE = '[role="dialog"], .msa-sheet, .msa-dlg, main'

const usable = (el: HTMLElement) =>
  !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly && el.tabIndex >= 0 &&
  el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'

function nextField(el: HTMLInputElement): HTMLElement | null {
  const scope = el.closest(SCOPE) || document.body
  const all = [...scope.querySelectorAll<HTMLElement>(TARGET)]
  const i = all.indexOf(el)
  for (const f of all.slice(i + 1)) if (usable(f)) return f
  return null
}

const own = (el: EventTarget | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.matches(TEXT) && !el.form && el.dataset.enter !== 'go'

export default function EnterNext() {
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const el = e.target
      if (el instanceof HTMLInputElement && el.dataset.enter === 'go') { el.enterKeyHint = 'go'; return }
      if (!own(el) || el.hasAttribute('enterkeyhint')) return
      el.enterKeyHint = nextField(el) ? 'next' : 'done'
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return
      const el = e.target
      if (!own(el)) return
      const hint = el.enterKeyHint
      if (hint === 'next') {
        const n = nextField(el)
        e.preventDefault()
        if (n) n.focus(); else el.blur()
      } else if (hint === 'done') {
        e.preventDefault()
        el.blur()
      }
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('keydown', onKey)
    }
  }, [])
  return null
}
