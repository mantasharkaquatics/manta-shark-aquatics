'use client'

import { useEffect } from 'react'

/* Dialogs and sheets fade out instead of vanishing (owner, 2026-12-18,
   preview item 7). Every pop-up on the site is a `.msa-dlg-back` or a
   `.msa-sheet-back` that its page simply stops drawing, and there are dozens
   of them, each closed its own way. Rather than teach each one to wait, this
   watches for one leaving the page and puts a lifeless copy of it in its
   place for a fifth of a second (`.msa-popup-ghost`, app/globals.css), which
   fades the dim area and lets the dialog shrink or the sheet drop away.

   The copy takes no taps, is hidden from screen readers and has no ids, so
   nothing can reach it; it is gone after the animation whatever happens. No
   copy when a new pop-up arrived in the same change (one replaced another:
   two dims would flash), when the closed one was already hidden, or with
   reduced motion. Mounted once, in the (public) layout beside SheetSwipe. */
const SEL = '.msa-dlg-back, .msa-sheet-back'

export default function PopupExit() {
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    const obs = new MutationObserver(records => {
      if (still.matches) return
      const gone: HTMLElement[] = []
      let arrived = false
      for (const r of records) {
        r.addedNodes.forEach(n => {
          if (n instanceof HTMLElement && !n.classList.contains('msa-popup-ghost') && (n.matches(SEL) || n.querySelector(SEL))) arrived = true
        })
        r.removedNodes.forEach(n => {
          if (!(n instanceof HTMLElement) || n.classList.contains('msa-popup-ghost')) return
          if (n.matches(SEL)) gone.push(n)
          else n.querySelectorAll<HTMLElement>(SEL).forEach(e => gone.push(e))
        })
      }
      if (arrived || gone.length === 0) return
      for (const el of gone) {
        if (el.getAttribute('aria-hidden') === 'true' || el.style.display === 'none') continue
        const ghost = el.cloneNode(true) as HTMLElement
        ghost.classList.add('msa-popup-ghost')
        ghost.setAttribute('aria-hidden', 'true')
        ghost.setAttribute('inert', '')
        ghost.removeAttribute('id')
        ghost.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'))
        document.body.appendChild(ghost)
        // An empty copy (a sheet whose content had not drawn) is not worth showing.
        const box = ghost.firstElementChild as HTMLElement | null
        if (!box || box.getBoundingClientRect().height === 0) { ghost.remove(); continue }
        const done = () => ghost.remove()
        ghost.addEventListener('animationend', e => { if (e.target === ghost) done() })
        setTimeout(done, 400)
      }
    })
    obs.observe(document.body, { childList: true, subtree: true })
    return () => obs.disconnect()
  }, [])
  return null
}
