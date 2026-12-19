'use client'

import { useEffect, useRef, useState } from 'react'
import { useT } from '@/lib/i18n/provider'
import { errorKey } from '@/lib/i18n/errors'
import { BRAND } from '@/lib/brand'
import { createClient } from '@/lib/supabase/client'
import PasswordField from '@/components/ui/PasswordField'
import { passwordIssue, PASSWORD_ISSUE_KEY } from '@/lib/password-rules'

/* 修改密碼 on My Account (100-role review, 2026-12-19: a signed-in parent had
   to sign out and use "forgot password"). The current password first -- a
   phone left unlocked must not be enough -- then the new one twice, under the
   same rule as sign-up and the reset page (lib/password-rules). A short form,
   so a centred dialog like ContactChange (決定 9). Other sessions of this
   login are signed out, as on the reset page. */

const FIELD = 'w-full bg-white border border-[#d5e0ef] rounded-lg px-4 py-3 text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 transition-colors'

export default function PasswordChange({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useT()
  const [current, setCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  useEffect(() => {
    createClient().auth.getSession().then(({ data }) => setEmail(data.session?.user.email || '')).catch(() => {})
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])

  const issue = passwordIssue(pw, email || null)
  const ready = !!current && !!pw && !issue && pw === pw2

  async function save() {
    if (!ready || busy) return
    setBusy(true); setErr(null)
    const supabase = createClient()
    try {
      const { error: inErr } = await supabase.auth.signInWithPassword({ email, password: current })
      if (inErr) { setErr(t('account.pw.wrongCurrent')); setBusy(false); return }
      const { error: uErr } = await supabase.auth.updateUser({ password: pw })
      if (uErr) { const k = errorKey(uErr.message); setErr(k ? t(k) : t('account.pw.failed')); setBusy(false); return }
      try { await supabase.auth.signOut({ scope: 'others' }) } catch {}
      onDone(); onClose()
    } catch { setErr(t('cart.err.network')) }
    setBusy(false)
  }

  return (
    <div className="msa-dlg-back" onClick={() => !busy && onClose()}>
      <div ref={box} tabIndex={-1} className="msa-dlg" role="dialog" aria-modal="true" aria-labelledby="pc-title" onClick={e => e.stopPropagation()}
        style={{ maxWidth: 440, outline: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <h2 id="pc-title" style={{ margin: 0, fontSize: 20, fontWeight: 800, color: BRAND.navy }}>{t('account.pw.title')}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label={t('common.close')} className="msa-sheet-x tap-auto"><span aria-hidden="true">✕</span></button>
        </div>
        <div style={{ display: 'grid', gap: 12, marginTop: 16, textAlign: 'left' }}>
          <div>
            <label htmlFor="pc-cur" style={{ display: 'block', fontSize: 14, color: BRAND.mute, marginBottom: 6 }}>{t('account.pw.current')}</label>
            <PasswordField id="pc-cur" value={current} onChange={setCurrent} autoComplete="current-password" className={FIELD} />
          </div>
          <div>
            <label htmlFor="pc-new" style={{ display: 'block', fontSize: 14, color: BRAND.mute, marginBottom: 6 }}>{t('reset.newPassword')}</label>
            <PasswordField id="pc-new" value={pw} onChange={setPw} autoComplete="new-password" describedBy="pc-hint" invalid={!!pw && !!issue}
              className={FIELD + (pw && issue ? ' !border-red-500' : '')} />
            <p id="pc-hint" aria-live="polite" style={{ fontSize: 12, margin: '6px 0 0', color: pw && issue ? '#c0392b' : pw ? '#1f7a57' : BRAND.mute }}>
              {pw && issue && issue !== 'short' ? t(PASSWORD_ISSUE_KEY[issue]) : pw && !issue ? '✓ ' + t('register.passwordOk') : t('register.passwordHint')}
            </p>
          </div>
          <div>
            <label htmlFor="pc-new2" style={{ display: 'block', fontSize: 14, color: BRAND.mute, marginBottom: 6 }}>{t('register.passwordConfirm')}</label>
            <PasswordField id="pc-new2" value={pw2} onChange={setPw2} onEnter={save} autoComplete="new-password"
              className={FIELD + (pw2 && pw2 !== pw ? ' !border-red-500' : '')} />
            {pw2 && pw2 !== pw && <p style={{ fontSize: 12, margin: '6px 0 0', color: '#c0392b' }}>{t('register.err.passwordMismatch')}</p>}
          </div>
          {err && <p role="alert" style={{ fontSize: 13, color: '#c0392b', margin: 0 }}>{err}</p>}
          <button type="button" onClick={save} disabled={busy || !ready} aria-busy={busy || undefined}
            style={{ padding: 12, borderRadius: 10, border: 'none', background: BRAND.amber, color: BRAND.navy, fontWeight: 800, cursor: 'pointer', opacity: busy || !ready ? 0.6 : 1 }}>
            {busy ? t('reset.saving') : t('reset.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
