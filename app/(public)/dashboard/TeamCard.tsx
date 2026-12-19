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

const GOLD = BRAND.blue
const INTL_LOCALE: Record<string, string> = { en: 'en-US', 'zh-Hant': 'zh-TW', 'zh-Hans': 'zh-CN' }
const intlOf = (locale: string) => INTL_LOCALE[locale] || 'en-US'
function formatDateNum(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d) : d
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}/${date.getFullYear()}`
}

export default function TeamCard({ memberships, viewer = false, mainName = '', pool, openAll = false }: { viewer?: boolean; mainName?: string
  /** The pool line of a practice time (the dashboard's PoolLink); none elsewhere. */
  pool?: (id: string) => React.ReactNode
  /** Opened for one swimmer: the practice times shown at once. */
  openAll?: boolean
  memberships: { id: string; student_name: string; tier_name: string; team_tier_id?: string; monthly_price_cents?: number; status: string; cancels_at?: string | null; expires_at?: string | null; is_prepaid?: boolean
    /** For a view-only member (no dates or money): lapsed, past_due or active (決定 11). */
    state?: 'lapsed' | 'past_due' | 'active'; weekly_slots?: { weekday: number; start_time: string; end_time: string; coach_name: string; location_id?: string | null }[]; invoices?: { date: string; period_end: string | null; url: string | null }[] }[] }) {
  const locale = useLocale()
  const [portalLoading, setPortalLoading] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Good news after a cancellation (a voucher added or given back) -- not an
  // error, so not the "something went wrong" notice.
  const [doneMsg, setDoneMsg] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [schedOpen, setSchedOpen] = useState<Record<string, boolean>>(() => (openAll ? Object.fromEntries(memberships.map(m => [m.id, true])) : {}))
  const t = useT()
  if (memberships.length === 0) return null
  const RED = '#e05a4a'
  const AMBER_BTN = '#f0a000'
  // Weekday names in the reader's language (were hard-coded English -- found
  // 2026-10-05). 2026-01-04 is a Sunday, so +weekday gives that day.
  const day3 = (wd: number) => fmtDate(new Date(2026, 0, 4 + wd), dateTag(locale), { weekday: 'short' })
  const daySep = locale === 'en' ? ', ' : '、'
  const t12tc = (v: string) => { const [h, m] = String(v).slice(0, 5).split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12; return `${h12}:${String(m).padStart(2, '0')} ${ap}` }
  // Grouped by pool too: the same hours at Brea and at Monrovia are two lines.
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
  const openPortal = async (id: string, card = false) => {
    setPortalLoading(id)
    try {
      const r = await fetch('/api/team/portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ membership_id: id, card }) })
      const j = await r.json()
      if (r.ok && j.url) { await openPayment(j.url); return }
      const k = errorKey(j.error)
      setNotice(k ? t(k) : (j.error || t('team.portalError')))
    } finally { setPortalLoading(null) }
  }
  return (
    <div style={{ background: '#fff', borderRadius: '14px', border: `1px solid ${RED}55`, padding: '20px' }}>
      <NoticeModal title={t('common.noticeTitle')} message={notice} closeLabel={t('common.close')} onClose={() => setNotice(null)} />
      <NoticeModal title={t('dash.cancelDone.title')} message={doneMsg} closeLabel={t('common.close')} onClose={() => setDoneMsg(null)} />
      <div style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '1.5px', textTransform: 'uppercase', color: RED, marginBottom: '8px' }}>{t('team.title')}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {memberships.map((m, mi) => (
          <div key={m.id} style={{ borderTop: mi > 0 ? '1px solid #e3ebf6' : 'none', marginTop: mi > 0 ? '16px' : 0, paddingTop: mi > 0 ? '16px' : 0 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#16294a' }}>{m.student_name}</div>
              <div style={{ fontSize: '11px', color: '#56647d' }}>{m.team_tier_id ? tDb(locale, 'team_tiers', m.team_tier_id, m.tier_name) : m.tier_name}{viewer ? '' : ' · '}{viewer ? '' : m.is_prepaid ? t('team.prepaid') : m.monthly_price_cents ? t('dash.team.perMonth', { price: '$' + (m.monthly_price_cents / 100).toLocaleString() }) : ''}</div>
              {/* When the next month is charged: the latest paid invoice's end
                  (14-role test 2, J20). Not once a cancel is set. */}
              {!viewer && !m.is_prepaid && !m.cancels_at && m.status === 'active' && m.invoices?.[0]?.period_end && (
                <div style={{ fontSize: '11px', color: '#56647d' }}>{t('team.nextCharge', { date: fmtDate(new Date(m.invoices[0].period_end), intlOf(locale), { month: 'short', day: 'numeric' }) })}</div>
              )}
              <div style={{ fontSize: '11px', color: '#56647d' }}>{t('team.unlimited')}</div>
              {/* A view-only member is told when it has lapsed or a payment
                  failed, and whom to ask (owner, 2026-12-01, 決定 11). */}
              {viewer && (m.state === 'lapsed' || m.state === 'past_due') && (
                <div role="status" style={{ marginTop: 6, fontSize: '12.5px', fontWeight: 700, color: '#c0392b' }}>
                  {t(m.state === 'lapsed' ? 'team.viewer.lapsed' : 'team.viewer.pastDue', { name: mainName || t('team.viewer.main') })}
                </div>
              )}
              {(m.weekly_slots || []).length > 0 && (
                <div style={{ marginTop: '8px' }}>
                  <button onClick={() => setSchedOpen(prev => ({ ...prev, [m.id]: !prev[m.id] }))}
                    style={{ background: 'none', border: 'none', padding: 0, fontSize: '11px', color: '#56647d', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', letterSpacing: '0.5px' }}>
                    <span style={{ fontSize: '9px' }}>{schedOpen[m.id] ? '\u25b2' : '\u25bc'}</span>
                    {t(schedOpen[m.id] ? 'team.hideSchedule' : 'team.showSchedule')}
                  </button>
                  {schedOpen[m.id] && (
                    <div style={{ marginTop: '8px', borderLeft: `2px solid ${RED}55`, paddingLeft: '10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      {practiceLines(m.weekly_slots || []).map((ln, li) => (
                        <div key={li} style={{ fontSize: '11px', lineHeight: 1.5 }}>
                          <span style={{ color: '#16294a', fontWeight: 600 }}>{ln.days}</span>
                          <span style={{ color: '#56647d' }}> · {ln.time}{ln.coach ? ` · ${t('dash.up.coach', { name: ln.coach })}` : ''}{pool?.(ln.loc)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {!viewer && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flexShrink: 0 }}>
            {m.is_prepaid ? (() => {
              const exp = m.expires_at ? new Date(m.expires_at) : null
              const expired = exp ? exp.getTime() < Date.now() : false
              const label = exp ? t(expired ? 'team.expired' : 'team.paidThru', { date: fmtDate(exp, intlOf(locale), { month: 'short', day: 'numeric' }) }) : t('team.prepaid')
              const c = expired ? '#c0392b' : '#1f7a57'
              const bg = expired ? '#fdecea' : '#e6f4ee'
              const bd = expired ? '1px solid #f5c2bd' : '1px solid #b7e0cc'
              return <>
                <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: c, background: bg, border: bd, borderRadius: '20px', padding: '3px 10px', whiteSpace: 'nowrap' }}>{label}</span>
                {/* Ran out: how to go on (20-role test: a red date and nothing else). */}
                {expired && <>
                  <span style={{ fontSize: '11.5px', color: '#56647d', textAlign: 'right', maxWidth: 180, lineHeight: 1.45 }}>{t('team.prepaidOver')}</span>
                  <Link href="/checkout?plan=team" style={{ fontSize: '12px', fontWeight: 800, color: GOLD, textDecoration: 'underline', minHeight: 32, display: 'inline-flex', alignItems: 'center' }}>{t('team.toMonthly')} ›</Link>
                </>}
              </>
            })() : m.cancels_at ? <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: '#c2621a', background: '#fdf1e6', border: '1px solid #f3cfae', borderRadius: '20px', padding: '3px 10px' }}>{t('team.cancels', { date: fmtDate(new Date(m.cancels_at), intlOf(locale), { month: 'short', day: 'numeric' }) })}</span> : <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: m.status === 'active' ? '#1f7a57' : '#c2621a', background: m.status === 'active' ? '#e6f4ee' : '#fdf1e6', border: m.status === 'active' ? '1px solid #b7e0cc' : '1px solid #f3cfae', borderRadius: '20px', padding: '3px 10px' }}>{m.status === 'active' ? t('team.active') : t('team.pastDue')}</span>}
            {!m.is_prepaid && (
            m.status === 'past_due' ? (
              /* A failed charge says what to do (100-role review, 2026-12-19). */
              <button onClick={() => openPortal(m.id, true)} disabled={portalLoading === m.id} className="tap-auto"
                style={{ minHeight: '36px', padding: '6px 14px', borderRadius: '8px', border: 'none', background: AMBER_BTN, color: '#16294a', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {portalLoading === m.id ? '...' : t('team.updateCard')}
              </button>
            ) : (
            <button onClick={() => openPortal(m.id)} disabled={portalLoading === m.id}
              style={{ padding: '5px 12px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#56647d', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
              {portalLoading === m.id ? '...' : t('team.manage')}
            </button>
            )
            )}
            </div>}
          </div>
          {(m.invoices || []).length > 0 && (
            <div style={{ marginTop: '10px' }}>
              <button onClick={() => setExpanded(prev => ({ ...prev, [m.id]: !prev[m.id] }))}
                style={{ background: 'none', border: 'none', padding: 0, fontSize: '11px', color: '#56647d', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', letterSpacing: '0.5px' }}>
                <span style={{ fontSize: '9px' }}>{expanded[m.id] ? '\u25b2' : '\u25bc'}</span>
                {t(`team.${expanded[m.id] ? 'hide' : 'show'}Invoice${(m.invoices || []).length === 1 ? '' : 's'}`, { n: (m.invoices || []).length })}
              </button>
              {expanded[m.id] && (
                <div style={{ marginTop: '12px', borderTop: '1px solid #e3ebf6', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {(m.invoices || []).map((iv, i) => {
                    const dateStr = formatDateNum(iv.date)
                    const expStr = iv.period_end ? formatDateNum(iv.period_end) : null
                    return (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px 8px', flexWrap: 'wrap', paddingBottom: i < (m.invoices || []).length - 1 ? '8px' : 0, borderBottom: i < (m.invoices || []).length - 1 ? '1px solid #e3ebf6' : 'none' }}>
                        <div style={{ fontSize: '11px', color: '#56647d', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{dateStr}{expStr && <span style={{ color: '#56647d' }}> · {t('credit.expPrefix')} {expStr}</span>}</div>
                        {iv.url && (
                          <a href={iv.url} target="_blank" rel="noopener noreferrer" title={t('credit.downloadInvoiceFull')}
                            style={{ fontSize: '11px', fontWeight: 700, color: GOLD, background: '#eef4fc', border: '1px solid #c9d8ee', padding: '3px 7px', borderRadius: 6, textDecoration: 'none', whiteSpace: 'nowrap' }}>
                            {t('credit.downloadInvoice')}
                          </a>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
          </div>
        ))}
      </div>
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
