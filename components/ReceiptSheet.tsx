'use client'

/* A receipt inside the app (owner, 2026-12-19, version A of two). Tapping a
   receipt in the app used to open the receipt page in Safari, which is not
   signed in. Now it rises as a sheet: the amount, the period, when and how it
   was paid, the number. 存成 PDF opens the full receipt page -- the one with
   "Print / Save as PDF" -- in the app's own browser through a short-lived
   signed link (/api/parent/receipt, lib/receipt-link.ts); 完成 brings the
   family back. The website keeps opening the page in a new tab.
   Used by the team card and 點數明細; `receiptOpensInApp()` says which. */

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Sheet from '@/components/ui/Sheet'
import LoadFailed from '@/components/LoadFailed'
import { SkeletonRows } from '@/components/ui/Skeleton'
import { useLocale, useT } from '@/lib/i18n/provider'
import { dateTag } from '@/lib/i18n'
import { fmtDate } from '@/lib/fmt-date'
import { isNativeApp } from '@/lib/native-app'
import { browserPlugin } from '@/lib/pay-redirect'

type Receipt = { number: string; issued_at: string; amount: number; status: string; method: string; student_name: string
  items: { name: string; quantity: number; unit_price: number }[]; period_end: string | null; link: string | null }

const METHOD: Record<string, string> = { stripe: 'card', stripe_terminal: 'terminal', 'credit card (terminal)': 'terminal', cash: 'cash', zelle: 'zelle' }

/** Inside the app a receipt opens this sheet; on the website, the page. */
export function receiptOpensInApp(): boolean {
  return typeof window !== 'undefined' && isNativeApp()
}

export default function ReceiptSheet({ id, title, onClose }: { id: string; title?: string; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [r, setR] = useState<Receipt | null>(null)
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)
  const load = useCallback(() => {
    fetch(`/api/parent/receipt?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(12000) })
      .then(res => res.ok ? res.json() : Promise.reject(new Error(String(res.status))))
      .then(setR)
      .catch(() => setFailed(true))
  }, [id])
  useEffect(() => { load() }, [load])
  const day = (d: string, wd = false) => fmtDate(new Date(d), dateTag(locale), { month: 'short', day: 'numeric', ...(wd ? { weekday: 'short' } : {}), timeZone: 'America/Los_Angeles' })
  const money = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const openPdf = async () => {
    // Fetched again so the link is fresh, however long the sheet was open.
    setOpening(true)
    try {
      const res = await fetch(`/api/parent/receipt?id=${encodeURIComponent(id)}`)
      const j: Receipt | null = res.ok ? await res.json() : null
      const url = j?.link ? new URL(j.link, window.location.origin).toString() : null
      if (!url) { setFailed(true); return }
      const b = browserPlugin()
      if (b) { try { await b.open({ url, presentationStyle: 'popover', toolbarColor: '#ffffff' }); return } catch { /* below */ } }
      // A build without the in-app browser: Safari, still without signing in.
      window.open(url, '_blank', 'noopener')
    } finally { setOpening(false) }
  }
  const m = r ? METHOD[r.method] || 'other' : 'other'
  const sheet = (
    <Sheet title={title || t('receipt.title')} onClose={onClose} className="rc-sheet">
      {failed && !r ? <LoadFailed onRetry={() => { setFailed(false); load() }} compact />
        : !r ? <SkeletonRows n={4} mark={false} card={false} />
        : <div className="rc">
            <div className="rc-top">
              <span className="rc-who">{r.student_name}</span>
              <span className="tm-pill" data-tone="g">{t('receipt.paid')}</span>
            </div>
            <div className="rc-amt">{money(r.amount)}</div>
            {r.period_end && <div className="rc-per">{day(r.issued_at)} – {day(r.period_end)}</div>}
            <div className="tm-rows">
              <div className="tm-row"><span>{t('receipt.row.paidOn')}</span><b>{day(r.issued_at, true)}</b></div>
              <div className="tm-row"><span>{t('receipt.row.method')}</span><b>{t('receipt.method.' + m)}</b></div>
              {r.items.length > 0 && (
                <div className="tm-row"><span>{t('receipt.row.items')}</span>
                  <div className="tm-val">{r.items.map((it, i) => <div key={i}>{it.name}{it.quantity > 1 ? ` × ${it.quantity}` : ''}</div>)}</div>
                </div>
              )}
              <div className="tm-row"><span>{t('receipt.row.number')}</span><b>{r.number}</b></div>
            </div>
            {r.link && (
              <div className="tm-acts">
                <button type="button" className="tm-btn" disabled={opening} onClick={openPdf}>{opening ? '…' : t('receipt.pdf')}</button>
              </div>
            )}
          </div>}
    </Sheet>
  )
  return typeof document === 'undefined' ? null : createPortal(sheet, document.body)
}

type ListRow = { id: string; number: string; issued_at: string; amount: number; what: string; student_name: string }

/** Every receipt of the family in one list (owner, 2026-12-19: on the
 *  statement they were spread over its pages). The 收據 button beside the
 *  balance on 點數明細 opens it; a row opens the receipt -- the sheet in the
 *  app, the page in a new tab on the website. */
export function ReceiptListSheet({ onClose }: { onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [rows, setRows] = useState<ListRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(() => {
    fetch('/api/parent/receipt', { signal: AbortSignal.timeout(12000) })
      .then(res => res.ok ? res.json() : Promise.reject(new Error(String(res.status))))
      .then(j => setRows(j.receipts || []))
      .catch(() => setFailed(true))
  }, [])
  useEffect(() => { load() }, [load])
  // The year is the group's heading, so not on each row.
  const day = (d: string) => fmtDate(new Date(d), dateTag(locale), { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' })
  const yearOf = (d: string) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }).slice(0, 4)
  const groups = (list: ListRow[]) => {
    const m = new Map<string, ListRow[]>()
    for (const r of list) { const y = yearOf(r.issued_at); m.set(y, [...(m.get(y) || []), r]) }
    return [...m.entries()]
  }
  const money = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const sheet = (
    <Sheet title={t('receipt.list.title')} onClose={onClose} className="rc-sheet">
      {failed && !rows ? <LoadFailed onRetry={() => { setFailed(false); load() }} compact />
        : !rows ? <SkeletonRows n={4} mark={false} card={false} />
        : rows.length === 0 ? <p className="rc-none">{t('receipt.list.none')}</p>
        // By year, each with what was paid in it (audit 2026-12-19 #11: the
        // year's total is what a family asks for at tax or claim time).
        : groups(rows).map(([year, list]) => (
          <section key={year} aria-label={year}>
          <div className="rc-year"><b>{year}</b><span>{t('receipt.list.total', { amount: money(list.reduce((a, r) => a + r.amount, 0)) })}</span></div>
          <div className="rc-list">
            {list.map(r => (
              <a key={r.id} href={`/api/invoices/${r.id}/pdf`} target="_blank" rel="noopener noreferrer" className="rc-li"
                onClick={e => { if (receiptOpensInApp()) { e.preventDefault(); setOpen(r.id) } }}>
                <span className="rc-li-l">
                  <b>{day(r.issued_at)}</b>
                  <span>{r.what || r.number}</span>
                </span>
                <span className="rc-li-r">{money(r.amount)} <span aria-hidden="true">›</span></span>
              </a>
            ))}
          </div>
          </section>
        ))}
    </Sheet>
  )
  return typeof document === 'undefined' ? null : <>
    {createPortal(sheet, document.body)}
    {open && <ReceiptSheet id={open} onClose={() => setOpen(null)} />}
  </>
}
