'use client'

/* A family's Swim Team places: the squad, the practice times, the state of
   the membership, invoices, and the way to manage it. Shared by the
   dashboard's sheets and 我的 (20-role test, 2026-12-01: 我的's team card
   went to 首頁 to show this, and closing it stayed there -- the owner wants
   我的's sheets over 我的, 2026-11-04). */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale, useT } from '@/lib/i18n/provider'
import { tDb, dateTag } from '@/lib/i18n'
import { errorKey } from '@/lib/i18n/errors'
import { fmtDate } from '@/lib/fmt-date'
import { DEFAULT_LOCATION_ID } from '@/lib/locations'
import { BRAND } from '@/lib/brand'
import NoticeModal from '@/components/NoticeModal'
import { openPayment } from '@/lib/pay-redirect'
import ReceiptSheet, { receiptOpensInApp } from '@/components/ReceiptSheet'

const GOLD = BRAND.blue
const INTL_LOCALE: Record<string, string> = { en: 'en-US', 'zh-Hant': 'zh-TW', 'zh-Hans': 'zh-CN' }
const intlOf = (locale: string) => INTL_LOCALE[locale] || 'en-US'
const CARD_BRAND: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', jcb: 'JCB', diners: 'Diners Club', unionpay: 'UnionPay' }

export default function TeamCard({ memberships, viewer = false, mainName = '', pool, openAll = false }: { viewer?: boolean; mainName?: string
  /** The pool line of a practice time (the dashboard's PoolLink); none elsewhere. */
  pool?: (id: string) => React.ReactNode
  /** Inside a sheet that names the swimmer: no 泳隊 heading of its own. */
  openAll?: boolean
  memberships: { id: string; student_name: string; tier_name: string; team_tier_id?: string; monthly_price_cents?: number; status: string; cancels_at?: string | null; expires_at?: string | null; is_prepaid?: boolean
    /** For a view-only member (no dates or money): lapsed, past_due or active (決定 11). */
    state?: 'lapsed' | 'past_due' | 'active'
    /** From Stripe (team-memberships route): the card charged and the next charge. */
    card?: { brand: string; last4: string } | null; next_charge?: string | null; weekly_slots?: { weekday: number; start_time: string; end_time: string; coach_name: string; location_id?: string | null }[]; invoices?: { id?: string; date: string; period_end: string | null; url: string | null }[] }[] }) {
  const locale = useLocale()
  const [portalLoading, setPortalLoading] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Good news after a cancellation (a voucher added or given back) -- not an
  // error, so not the "something went wrong" notice.
  const [doneMsg, setDoneMsg] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // The receipt open in the app's sheet (owner, 2026-12-19: it went to Safari).
  const [receipt, setReceipt] = useState<string | null>(null)
  const t = useT()
  if (memberships.length === 0) return null
  // Weekday names in the reader's language (were hard-coded English -- found
  // 2026-10-05). 2026-01-04 is a Sunday, so +weekday gives that day.
  const day3 = (wd: number) => fmtDate(new Date(2026, 0, 4 + wd), dateTag(locale), { weekday: 'short' })
  const daySep = locale === 'en' ? ', ' : '、'
  const t12tc = (v: string) => { const [h, m] = String(v).slice(0, 5).split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12; return `${h12}:${String(m).padStart(2, '0')} ${ap}` }
  // Grouped by pool too: the same hours at Pasadena and at Monrovia are two lines.
  const practiceLines = (slots: { weekday: number; start_time: string; end_time: string; coach_name: string; location_id?: string | null }[]) => {
    const g: Record<string, { days: number[]; st: string; en: string; coach: string; loc: string }> = {}
    for (const s of slots) {
      const loc = s.location_id || DEFAULT_LOCATION_ID
      const k = s.start_time + '|' + s.end_time + '|' + s.coach_name + '|' + loc
      ;(g[k] ||= { days: [], st: s.start_time, en: s.end_time, coach: s.coach_name, loc }).days.push(s.weekday)
    }
    // 週一至週五 rather than five names, as on 課表's line (owner, 2026-12-01).
    const dayText = (nums: number[]) => {
      const wds = [...new Set(nums)].sort((a, b) => a - b)
      if (wds.length === 7) return t('dash.team.everyDay')
      const out: string[] = []
      for (let i = 0; i < wds.length;) {
        let j = i
        while (j + 1 < wds.length && wds[j + 1] === wds[j] + 1) j++
        if (j - i >= 2) out.push(t('dash.team.dayRange', { a: day3(wds[i]), b: day3(wds[j]) }))
        else for (let k = i; k <= j; k++) out.push(day3(wds[k]))
        i = j + 1
      }
      return out.join(daySep)
    }
    return Object.values(g).map(x => ({ days: dayText(x.days), time: `${t12tc(x.st)} – ${t12tc(x.en)}`, coach: x.coach, loc: x.loc }))
  }
  const openPortal = async (id: string, flow?: 'card' | 'cancel') => {
    setPortalLoading(id)
    try {
      const r = await fetch('/api/team/portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ membership_id: id, flow }) })
      const j = await r.json()
      if (r.ok && j.url) { await openPayment(j.url); return }
      const k = errorKey(j.error)
      setNotice(k ? t(k) : (j.error || t('team.portalError')))
    } finally { setPortalLoading(null) }
  }
  const dShort = (d: string | Date) => fmtDate(new Date(d), intlOf(locale), { month: 'short', day: 'numeric' })
  const dWeek = (d: string | Date) => fmtDate(new Date(d), dateTag(locale), { month: 'short', day: 'numeric', weekday: 'short' })
  /* Version C (owner, 2026-12-19): the card looks like the app's other cards
     -- white, no red frame, no capitals -- and says what a family opened
     Stripe's page for: the next charge, the card, the receipts. Two plain
     buttons open Stripe at that one step (換卡, 取消續訂) instead of a vague
     管理 that opened Stripe's whole page. Styles: .tm-* in app/globals.css. */
  return (
    <div className="tm-card">
      <NoticeModal title={t('common.noticeTitle')} message={notice} closeLabel={t('common.close')} onClose={() => setNotice(null)} />
      <NoticeModal title={t('dash.cancelDone.title')} message={doneMsg} closeLabel={t('common.close')} onClose={() => setDoneMsg(null)} />
      {receipt && <ReceiptSheet id={receipt} onClose={() => setReceipt(null)} />}
      {!openAll && <div className="tm-h">{t('team.title')}</div>}
      {memberships.map((m, mi) => {
        const tier = m.team_tier_id ? tDb(locale, 'team_tiers', m.team_tier_id, m.tier_name) : m.tier_name
        const price = viewer ? '' : m.is_prepaid ? t('team.prepaid') : m.monthly_price_cents ? t('dash.team.perMonth', { price: '$' + (m.monthly_price_cents / 100).toLocaleString() }) : ''
        const exp = m.is_prepaid && m.expires_at ? new Date(m.expires_at) : null
        const expired = exp ? exp.getTime() < Date.now() : false
        // The state, in the app's own pill: green running, amber ending or
        // failed, red run out.
        const pill: [string, 'g' | 'a' | 'r'] | null = viewer ? null
          : m.is_prepaid ? (exp ? [t(expired ? 'team.expired' : 'team.paidThru', { date: dShort(exp) }), expired ? 'r' : 'g'] : [t('team.prepaid'), 'g'])
          : m.cancels_at ? [t('team.cancels', { date: dShort(m.cancels_at) }), 'a']
          : m.status === 'active' ? [t('team.active'), 'g'] : m.status === 'past_due' ? [t('team.pastDue'), 'r'] : null
        // When the next month is charged: Stripe's own date, else the latest
        // paid receipt's end (14-role test 2, J20). Not once a cancel is set.
        const next = !viewer && !m.is_prepaid && !m.cancels_at && m.status === 'active' ? (m.next_charge || m.invoices?.[0]?.period_end || null) : null
        const lines = practiceLines(m.weekly_slots || [])
        const inv = m.invoices || []
        const busy = portalLoading === m.id
        return (
          <div key={m.id} className={'tm' + (mi > 0 ? ' tm-more' : '')}>
            <div className="tm-top">
              <span className="tm-tier">{tier}{price ? ' · ' + price : ''}</span>
              {pill && <span className="tm-pill" data-tone={pill[1]}>{pill[0]}</span>}
            </div>
            <div className="tm-kid">{m.student_name}</div>
            <div className="tm-sub">{t('team.unlimited')}</div>
            {/* A view-only member is told when it has lapsed or a payment
                failed, and whom to ask (owner, 2026-12-01, 決定 11). */}
            {viewer && (m.state === 'lapsed' || m.state === 'past_due') && (
              <div role="status" className="tm-warn">
                {t(m.state === 'lapsed' ? 'team.viewer.lapsed' : 'team.viewer.pastDue', { name: mainName || t('team.viewer.main') })}
              </div>
            )}
            <div className="tm-rows">
              {next && <div className="tm-row"><span>{t('team.row.next')}</span><b>{dWeek(next)}</b></div>}
              {lines.length > 0 && (
                <div className="tm-row"><span>{t('team.row.practice')}</span>
                  <div className="tm-val">{lines.map((ln, li) => (
                    <div key={li}><b>{ln.days}</b> {ln.time}{ln.coach ? ` · ${t('dash.up.coach', { name: ln.coach })}` : ''}{pool?.(ln.loc)}</div>
                  ))}</div>
                </div>
              )}
              {!viewer && m.card && m.card.last4 && (
                <div className="tm-row"><span>{t('team.row.card')}</span><b>{CARD_BRAND[m.card.brand] || m.card.brand} •••• {m.card.last4}</b></div>
              )}
              {!viewer && inv.length > 0 && <>
                <div className="tm-row"><span>{t('team.row.receipts')}</span>
                  <button type="button" className="tm-link tap-auto" aria-expanded={!!expanded[m.id]} onClick={() => setExpanded(prev => ({ ...prev, [m.id]: !prev[m.id] }))}>
                    {t(inv.length === 1 ? 'team.row.receiptsNOne' : 'team.row.receiptsN', { n: inv.length })} <span aria-hidden="true" className={'tm-chev' + (expanded[m.id] ? ' on' : '')}>›</span>
                  </button>
                </div>
                {expanded[m.id] && (
                  <div className="tm-inv">
                    {inv.map((iv, i) => (
                      <div key={i} className="tm-inv-row">
                        <span>{dShort(iv.date)}{iv.period_end ? ` – ${dShort(iv.period_end)}` : ''}</span>
                        {iv.url && <a href={iv.url} target="_blank" rel="noopener noreferrer" title={t('credit.downloadInvoiceFull')}
                          onClick={e => { if (iv.id && receiptOpensInApp()) { e.preventDefault(); setReceipt(iv.id) } }}>{t('credit.downloadInvoice')}</a>}
                      </div>
                    ))}
                  </div>
                )}
              </>}
            </div>
            {/* Prepaid and run out: how to go on (20-role test). */}
            {!viewer && expired && (
              <div className="tm-over">
                <span>{t('team.prepaidOver')}</span>
                <Link href="/checkout?plan=team" style={{ color: GOLD }}>{t('team.toMonthly')} ›</Link>
              </div>
            )}
            {!viewer && !m.is_prepaid && (m.status === 'active' || m.status === 'past_due') && (
              <div className="tm-acts">
                {m.status === 'past_due' ? (
                  /* A failed charge says what to do (100-role review, 2026-12-19). */
                  <button type="button" className="tm-btn amber" disabled={busy} onClick={() => openPortal(m.id, 'card')}>{busy ? '…' : t('team.updateCard')}</button>
                ) : m.cancels_at ? (
                  // Ending: Stripe's page is where it can be renewed again.
                  <button type="button" className="tm-btn" disabled={busy} onClick={() => openPortal(m.id)}>{busy ? '…' : t('team.resume')}</button>
                ) : <>
                  <button type="button" className="tm-btn" disabled={busy} onClick={() => openPortal(m.id, 'card')}>{t('team.changeCard')}</button>
                  <button type="button" className="tm-btn quiet" disabled={busy} onClick={() => openPortal(m.id, 'cancel')}>{t('team.cancelRenew')}</button>
                </>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Every swimmer's team card in one sheet, a swipe apart (owner, 2026-12-01:
 *  "泳隊，格子一個就好了，點進去左右滑動可以顯示所有有資料"). The heading names
 *  the swimmer on screen; the dots under it jump to the others. One swimmer:
 *  just the card. Native scroll-snap, so the finger feels like the phone's own. */
export function TeamSwipe({ ids, names, start, title, card, onAt }: { ids: string[]; names: string[]; start: string
  title: (name: string) => React.ReactNode; card: (id: string) => React.ReactNode
  /** The swimmer on screen, for a sheet that draws its own heading (我的). */
  onAt?: (name: string) => void }) {
  const t = useT()
  const row = useRef<HTMLDivElement>(null)
  const first = Math.max(0, ids.indexOf(start))
  const [at, setAt] = useState(first)
  useEffect(() => { onAt?.(names[at] || '') }, [at, names, onAt])
  // Opens on the swimmer that was tapped, without a visible slide to it.
  useLayoutEffect(() => {
    const el = row.current
    if (el) el.scrollLeft = first * el.clientWidth
  }, [first])
  const go = (i: number) => {
    const el = row.current
    if (!el) return
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ left: i * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
  }
  if (ids.length < 2) return <>{title(names[0] || '')}{card(ids[0])}</>
  return (
    <>
      {title(names[at] || '')}
      <div className="tsw-dots" role="group" aria-label={t('team.title')}>
        {ids.map((id, i) => (
          <button key={id} type="button" className="tap-auto" aria-label={names[i]} aria-current={i === at ? 'true' : undefined} onClick={() => go(i)} />
        ))}
      </div>
      <div ref={row} className="tsw-row" data-no-tab-swipe
        onScroll={e => { const el = e.currentTarget; const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth)); if (i !== at) setAt(i) }}>
        {ids.map((id, i) => (
          <div key={id} className="tsw-slide" aria-hidden={i !== at ? true : undefined} inert={i !== at ? true : undefined}>{card(id)}</div>
        ))}
      </div>
      <style>{`
.tsw-row { display: flex; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; overscroll-behavior-x: contain; scrollbar-width: none; -webkit-overflow-scrolling: touch }
.tsw-row::-webkit-scrollbar { display: none }
.tsw-slide { flex: 0 0 100%; min-width: 0; scroll-snap-align: start; scroll-snap-stop: always; align-self: flex-start }
.tsw-dots { display: flex; justify-content: center; gap: 8px; margin: -4px 0 12px }
.tsw-dots button { position: relative; width: 8px; height: 8px; min-height: 0; padding: 0; border: 0; border-radius: 99px; background: #b7c5da; cursor: pointer; transition: width .25s, background .25s }
.tsw-dots button[aria-current="true"] { width: 24px; background: #2050a0 }
.tsw-dots button::before { content: ''; position: absolute; left: -4px; right: -4px; top: -18px; bottom: -18px }
@media (prefers-reduced-motion: reduce) { .tsw-dots button { transition: none } }
`}</style>
    </>
  )
}
