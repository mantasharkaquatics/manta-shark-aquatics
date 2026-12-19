'use client'

import { useState } from 'react'
import { useLocale, useT } from '@/lib/i18n/provider'
import { joinList } from '@/lib/i18n'
import { createClient } from '@/lib/supabase/client'
import { myParentId } from '@/lib/my-parent'
import { openChat } from '@/lib/chat-open'
import { BRAND } from '@/lib/brand'
import { ZELLE_EMAIL, ZELLE_NAME, ZELLE_QR_SRC } from '@/lib/zelle'

/**
 * "Or pay by Zelle" (owner, 2026-10-21). Zelle is cash sent remotely: nothing
 * here is automatic, the front desk adds the points by hand once the bank has
 * the money (app/admin/zelle). Callers show it only to a family with an
 * assessed swimmer -- the same families the card checkout sells points to.
 *
 * `price` is the amount picked on the Points page. The dashboard's points
 * sheet has nothing picked, and the family types the amount into their bank's
 * Zelle anyway (owner), so it leaves the amount step out.
 *
 * Laid out for the narrowest place it lives (the dashboard's points sheet,
 * ~430px): QR beside who to pay, the email on its own row with Copy beside
 * it, the steps full width underneath. The email only breaks at the @. Styles are scoped to the `zp-` classes below so the
 * component reads the same on both pages.
 */
const CSS = `
.zp { margin-top: 16px; border: 1px solid #dbe4f0; border-radius: 12px; background: #f7faff; }
.zp > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 12px 14px; font-weight: 700; font-size: 14px; color: ${BRAND.navy}; }
.zp > summary::-webkit-details-marker { display: none; }
.zp > summary:focus-visible { outline: 3px solid ${BRAND.amber}; outline-offset: 2px; border-radius: 12px; }
.zp-mark { flex: none; width: 26px; height: 26px; border-radius: 7px; background: #6d1ed4; color: #fff; display: grid; place-items: center; font-size: 15px; font-weight: 800; }
.zp-chev { margin-left: auto; transition: transform .2s; color: ${BRAND.mute}; }
.zp[open] .zp-chev { transform: rotate(180deg); }
.zp-body { padding: 2px 14px 14px; }
.zp-top { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 12px 14px; align-items: center; background: #fff; border: 1px solid #e3eaf4; border-radius: 10px; padding: 12px; }
.zp-qr { width: 112px; height: auto; display: block; border-radius: 6px; }
/* On a phone the QR is on the screen the bank app would need to scan: the
   email and its copy button lead there instead (2026-11-04). */
@media (max-width: 600px), (pointer: coarse) and (max-width: 900px) { .zp-qr { display: none; } .zp-top { grid-template-columns: minmax(0, 1fr); } .zp-s1-desk { display: none; } .zp-s1-phone { display: inline !important; } }
/* No QR on a phone, so step 1 says copy and paste instead (50-role test, 2026-11-05). */
.zp-s1-phone { display: none; }
.zp-label { font-size: 11px; letter-spacing: .06em; color: ${BRAND.mute}; margin: 0 0 2px; }
.zp-name { font-size: 15px; font-weight: 800; color: ${BRAND.navy}; margin: 0; line-height: 1.3; }
.zp-email { grid-column: 1 / -1; display: flex; flex-wrap: wrap; row-gap: 8px; align-items: center; gap: 10px; min-width: 0; padding-top: 10px; border-top: 1px solid #eef2f8; }
/* Breaks only after the @ (its <wbr>); 複製 drops below if need be (J95). */
.zp-email span { flex: 1 1 min-content; min-width: 0; font-size: 13.5px; font-weight: 600; color: ${BRAND.navy};  line-height: 1.45; overflow-wrap: normal; word-break: keep-all; }
@media (max-width: 340px) { .zp-email span { overflow-wrap: anywhere } }
.zp-copy { flex: none; font: inherit; font-size: 12px; font-weight: 700; color: ${BRAND.blue}; background: #eef3fb; border: 1px solid #cfdcef; border-radius: 999px; padding: 4px 10px; cursor: pointer; }
.zp-copy[data-done="1"] { color: #1f7a57; background: #e6f4ee; border-color: #b7e0cc; }
.zp-steps { list-style: none; margin: 14px 0 0; padding: 0; display: grid; gap: 10px; }
.zp-steps li { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13.5px; line-height: 1.55; color: #26324a; }
.zp-steps b { width: 22px; height: 22px; border-radius: 50%; background: ${BRAND.navy}; color: #fff; display: grid; place-items: center; font-size: 11.5px; font-weight: 700; margin-top: 1px; }
.zp-names { font-weight: 800; color: ${BRAND.navy}; }
.zp-steps .zp-copy { margin-left: 6px; vertical-align: 1px; }
.zp-sent { display: block; width: 100%; margin: 14px 0 0; min-height: 46px; padding: 11px 14px; border-radius: 12px; border: 1.5px solid ${BRAND.amber}; background: #fff; color: ${BRAND.navy}; font: inherit; font-size: 14.5px; font-weight: 800; cursor: pointer; }
.zp-sent-hint { margin: 6px 0 0; font-size: 12px; color: ${BRAND.mute}; text-align: center; }
.zp-note { margin: 12px 0 0; padding-top: 10px; border-top: 1px dashed #d5deeb; font-size: 12px; line-height: 1.6; color: ${BRAND.mute}; }
@media (max-width: 360px) { .zp-top { grid-template-columns: 1fr; justify-items: center; text-align: center; } .zp-email { justify-content: center; } }
@media (prefers-reduced-motion: reduce) { .zp-chev { transition: none; } }
`

export default function ZellePay({ price, style }: { price?: string; style?: React.CSSProperties }) {
  const t = useT()
  const locale = useLocale()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(ZELLE_EMAIL); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch {}
  }
  // The swimmers' names for the memo, with their own copy button, and a
  // "sent it" button that opens the chat with the amount and names filled in
  // (100-role review, 2026-12-19: families phoned to ask whether it arrived).
  // Read when the box is first opened; without them the steps read as before.
  const [names, setNames] = useState<string[] | null>(null)
  const [namesCopied, setNamesCopied] = useState(false)
  const loadNames = async () => {
    if (names) return
    try {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const fam = await myParentId(supabase, session.user.id)
      if (!fam) return
      const { data } = await supabase.from('students').select('full_name').eq('parent_id', fam).eq('is_active', true).order('full_name')
      setNames(((data || []) as { full_name: string | null }[]).map(k => k.full_name || '').filter(Boolean))
    } catch {}
  }
  const memo = names && names.length ? joinList(locale, names) : ''
  const copyNames = async () => {
    try { await navigator.clipboard.writeText(memo); setNamesCopied(true); setTimeout(() => setNamesCopied(false), 2000) } catch {}
  }
  const amount = price && price !== '—' ? price : ''
  const tellDesk = () => openChat(amount
    ? t('points.zelle.sentMsg', { amount, names: memo || '—' })
    : t('points.zelle.sentMsgNoAmount', { names: memo || '—' }))
  const step3: React.ReactNode = memo
    ? <>{t('points.zelle.step3Names')}<span className="zp-names">{memo}</span>
      <button type="button" className="zp-copy tap-auto" onClick={copyNames} data-done={namesCopied ? '1' : undefined} aria-live="polite">
        {namesCopied ? t('points.zelle.copied') : t('points.zelle.copy')}</button></>
    : t('points.zelle.step3')
  const steps: React.ReactNode[] = [<><span className="zp-s1-desk">{t('points.zelle.step1')}</span><span className="zp-s1-phone">{t('points.zelle.step1Phone')}</span></>, ...(price ? [t('points.zelle.step2', { price })] : []), step3, t('points.zelle.step4')]
  return (
    <details className="zp p-zelle" style={style} onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open) loadNames() }}>
      <style>{CSS}</style>
      <summary>
        <span className="zp-mark" aria-hidden="true">Z</span>
        <span>{t('points.zelle.title')}</span>
        <svg className="zp-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <div className="zp-body">
        <div className="zp-top">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="zp-qr" src={ZELLE_QR_SRC} alt={t('points.zelle.qrAlt', { name: ZELLE_NAME })} width={112} height={149} />
          <div style={{ minWidth: 0 }}>
            <p className="zp-label">{t('points.zelle.to')}</p>
            <p className="zp-name">{ZELLE_NAME}</p>
          </div>
          {/* Full width under both, so the whole address fits on a phone. */}
          <div className="zp-email">
            {/* Breaks only at the @ on a narrow phone, never mid-word. */}
            <span>{ZELLE_EMAIL.split('@')[0]}@<wbr />{ZELLE_EMAIL.split('@')[1]}</span>
            <button type="button" className="zp-copy" onClick={copy} data-done={copied ? '1' : undefined} aria-live="polite">
              {copied ? t('points.zelle.copied') : t('points.zelle.copy')}
            </button>
          </div>
        </div>
        <ol className="zp-steps">
          {steps.map((s, i) => <li key={i}><b aria-hidden="true">{i + 1}</b><span>{s}</span></li>)}
        </ol>
        <button type="button" className="zp-sent tap-auto" onClick={tellDesk}>{t('points.zelle.sent')}</button>
        <p className="zp-sent-hint">{t('points.zelle.sentHint')}</p>
        <p className="zp-note">{t('points.zelle.note')}</p>
      </div>
    </details>
  )
}
