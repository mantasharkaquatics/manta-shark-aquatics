'use client'
import { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import HomeLink from '@/components/brand/HomeLink'
import { useT, useLocale } from '@/lib/i18n/provider'
import { looksLikeEmail, emailTypoFix } from '@/lib/email-typo'

// Step one of "forgot password": the parent gives their email and we send a
// link. The page says the same thing whether or not the address has an
// account, so it cannot be used to find out who our customers are.
export default function ForgotPasswordPage() {
  const t = useT()
  // Sent along so a login with no family record yet (no saved language) still
  // gets the email in the page's language.
  const locale = useLocale()
  const [email, setEmail] = useState('')
  // The address typed on the sign-in page comes along (2026-11-04) -- kept in
  // this tab's storage, not in the address bar.
  useEffect(() => {
    let had = ''
    try { had = sessionStorage.getItem('msa_forgot_email') || ''; sessionStorage.removeItem('msa_forgot_email') } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, on arrival
    if (had) setEmail(had)
  }, [])
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    const e = email.trim()
    if (!e || !looksLikeEmail(e)) { setError(t('forgot.err.email')); return }
    const fix = emailTypoFix(e.toLowerCase())
    if (fix) { setError(t('forgot.err.emailTypo', { email: fix })); return }
    setSending(true)
    setError('')
    try {
      const r = await fetch('/api/auth/forgot-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: e, lang: locale }),
      })
      if (!r.ok) { setError(t('forgot.err.send')); return }
      setSent(true)
    } catch {
      setError(t('forgot.err.send'))
    } finally {
      setSending(false)
    }
  }

  const field = "w-full bg-white border border-[#d5e0ef] rounded-lg px-4 py-3 text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 transition-colors"

  return (
    <div className="auth-shell auth-bg min-h-dvh flex items-center justify-center px-4 py-10">
      <div className="auth-card bg-white rounded-2xl p-7 sm:p-8 w-full max-w-md">
        <div className="text-center mb-8">
          <HomeLink href="/" className="inline-block">
            <Image src="/logo.png" alt="Manta Shark Aquatics" width={204} height={106} className="mx-auto mb-2 object-cover" style={{ width: 204, height: 106 }} priority />
          </HomeLink>
          <h1 className="text-2xl font-bold text-[#12254a] auth-title">{t('forgot.title')}</h1>
          <p className="text-[#56647d] mt-2 text-sm">{sent ? t('forgot.sentSub') : t('forgot.subtitle')}</p>
        </div>

        {sent ? (
          <div className="space-y-4">
            <div role="status" className="rounded-lg border border-[#b7e0cc] bg-[#e6f4ee] px-4 py-3 text-sm text-[#1f7a57] leading-relaxed">
              {t('forgot.sent', { email: email.trim() })}
            </div>
            <p className="text-sm text-[#56647d] leading-relaxed">{t('forgot.sentHelp')}</p>
            <button onClick={() => { setSent(false) }}
              className="w-full bg-white border border-[#d5e0ef] hover:border-[#b7c7de] text-[#16294a] font-bold py-3 rounded-lg text-sm transition">
              {t('forgot.tryAgain')}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label htmlFor="fp-email" className="block text-sm font-medium text-[#16294a] mb-1.5">{t('login.email')}</label>
              <input id="fp-email" type="email" value={email} onChange={e => setEmail(e.target.value)}
                data-enter="go"
                onKeyDown={e => { if (e.key === 'Enter') submit() }}
                autoComplete="email" inputMode="email" className={field} placeholder="you@example.com" />
            </div>
            {/* role="alert": read out when it appears; focus stays on the button (found 2026-10-15). */}
            {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
            <button onClick={submit} disabled={sending} aria-busy={sending || undefined}
              className="w-full bg-[#f09800] hover:bg-[#d98900] text-[#12254a] font-bold py-3 rounded-lg text-sm transition disabled:opacity-50">
              {sending ? t('forgot.sending') : t('forgot.send')}
            </button>
          </div>
        )}

        <p className="text-center text-sm text-[#56647d] mt-6">
          <Link href="/login" className="text-[#2050a0] hover:underline font-bold">← {t('forgot.backToLogin')}</Link>
        </p>
      </div>
    </div>
  )
}
