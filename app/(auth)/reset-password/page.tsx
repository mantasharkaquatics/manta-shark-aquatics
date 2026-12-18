'use client'
import { Suspense, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import HomeLink from '@/components/brand/HomeLink'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useT } from '@/lib/i18n/provider'
import { errorKey } from '@/lib/i18n/errors'
import PasswordField from '@/components/ui/PasswordField'
import { passwordIssue, PASSWORD_ISSUE_KEY } from '@/lib/password-rules'

/* Step two of "forgot password": the page the emailed link opens.

   The token in the link is only spent when the parent presses Save -- not when
   the page loads -- so a mail scanner that opens links to check them, or a
   parent who opens the email twice, does not use it up before they get here.
   Once it has been spent the browser holds a signed-in session, so if the new
   password is then refused (too short, say) they can fix it and save again
   without needing a new link. */
function ResetForm() {
  const t = useT()
  const router = useRouter()
  const supabase = createClient()
  const tokenHash = useSearchParams().get('token_hash') || ''
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [verified, setVerified] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(!tokenHash)
  const [done, setDone] = useState(false)
  // The account's address, once the link is verified: a password equal to it is refused.
  const [email, setEmail] = useState('')
  const pwIssue = passwordIssue(password, email || null)

  async function save() {
    setError('')
    if (!password || !password2) { setError(t('reset.err.empty')); return }
    // Said under the boxes already: the button only does not go on.
    if (pwIssue || password !== password2) return
    setSaving(true)
    let who = email
    if (!verified) {
      const { data: vData, error: vErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
      if (vErr) { setExpired(true); setSaving(false); return }
      setVerified(true)
      who = vData.user?.email || ''
      setEmail(who)
    }
    if (passwordIssue(password, who) === 'email') { setError(t(PASSWORD_ISSUE_KEY.email)); setSaving(false); return }
    const { error: uErr } = await supabase.auth.updateUser({ password })
    if (uErr) {
      const k = errorKey(uErr.message)
      setError(k ? t(k) : uErr.message)
      setSaving(false)
      return
    }
    /* Every other session of this login ends here (2026-10-12). Someone who
       signed up first with this email -- before its owner -- keeps their
       session through a password change, and the owner is about to finish the
       registration on that same login (/register?finish=1). This tab stays
       signed in. A failure is logged and does not stop them going on. */
    try {
      const { error: soErr } = await supabase.auth.signOut({ scope: 'others' })
      if (soErr) console.error('reset-password: other sessions not signed out:', soErr.message)
    } catch (e) {
      console.error('reset-password: other sessions not signed out:', e)
    }
    setDone(true)
    // Where they land matches signing in: staff to their portal, families home.
    const { data: { user } } = await supabase.auth.getUser()
    let dest = '/dashboard'
    if (user) {
      const { data: admin } = await supabase.from('admins').select('id').eq('auth_user_id', user.id).maybeSingle()
      if (admin) dest = '/admin'
      else {
        // A login whose registration never finished (found 2026-10-08) has no
        // family row yet: straight to the form that adds it, not the dashboard.
        const { data: famId, error: famErr } = await supabase.rpc('my_parent_id')
        if (!famErr && !famId) {
          const { data: fam, error: oldErr } = await supabase.from('parents').select('id').eq('auth_user_id', user.id).limit(1)
          if (!oldErr && fam && fam.length === 0) dest = '/register?finish=1'
        }
      }
    }
    setTimeout(() => router.push(dest), 1500)
  }

  const field = "w-full bg-white border border-[#d5e0ef] rounded-lg px-4 py-3 text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 transition-colors"

  return (
    <div className="auth-shell auth-bg min-h-dvh flex items-center justify-center px-4 py-10">
      <div className="auth-card bg-white rounded-2xl p-7 sm:p-8 w-full max-w-md">
        <div className="text-center mb-8">
          <HomeLink href="/" className="inline-block">
            <Image src="/logo.png" alt="Manta Shark Aquatics" width={204} height={106} className="mx-auto mb-2 object-cover" style={{ width: 204, height: 106 }} priority />
          </HomeLink>
          <h1 className="text-2xl font-bold text-[#12254a] auth-title">{t('reset.title')}</h1>
          <p className="text-[#56647d] mt-2 text-sm">{expired ? t('reset.expiredSub') : done ? t('reset.doneSub') : t('reset.subtitle')}</p>
        </div>

        {expired ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#f5c2bd] bg-[#fdecea] px-4 py-3 text-sm text-[#b3261e] leading-relaxed">{t('reset.expired')}</div>
            <Link href="/forgot-password"
              className="block text-center w-full bg-[#f09800] hover:bg-[#d98900] text-[#12254a] font-bold py-3 rounded-lg text-sm transition">
              {t('reset.newLink')}
            </Link>
          </div>
        ) : done ? (
          <div role="status" className="rounded-lg border border-[#b7e0cc] bg-[#e6f4ee] px-4 py-3 text-sm text-[#1f7a57] font-semibold text-center">
            ✓ {t('reset.done')}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label htmlFor="reset-password" className="block text-sm font-medium text-[#16294a] mb-1.5">{t('reset.newPassword')}</label>
              <PasswordField id="reset-password" value={password} onChange={setPassword} autoComplete="new-password"
                describedBy="reset-pw-hint" invalid={!!password && !!pwIssue}
                className={field + (password && pwIssue ? ' !border-red-500' : '')} />
              {/* The rule before saving, and why a password is refused as it is
                  typed (14-role test 2, J39), as on sign-up. */}
              <p id="reset-pw-hint" aria-live="polite" className={`text-xs mt-1.5 ${password && pwIssue ? 'text-red-600' : password ? 'text-green-700' : 'text-[#56647d]'}`}>
                {password && pwIssue && pwIssue !== 'short' ? t(PASSWORD_ISSUE_KEY[pwIssue]) : password && !pwIssue ? '✓ ' + t('register.passwordOk') : t('register.passwordHint')}
              </p>
            </div>
            <div>
              <label htmlFor="reset-password2" className="block text-sm font-medium text-[#16294a] mb-1.5">{t('register.passwordConfirm')}</label>
              <PasswordField id="reset-password2" value={password2} onChange={setPassword2} onEnter={save} autoComplete="new-password"
                className={field + (password2 && password2 !== password ? ' !border-red-500' : '')} />
              {password2 && (password2 === password
                ? (!pwIssue && <p className="text-green-700 text-xs mt-1.5">✓ {t('register.passwordMatch')}</p>)
                : <p className="text-red-600 text-xs mt-1.5">{t('register.err.passwordMismatch')}</p>)}
            </div>
            {/* role="alert": read out when it appears; focus stays on the button (found 2026-10-15). */}
            {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
            <button onClick={save} disabled={saving} aria-busy={saving || undefined}
              className="w-full bg-[#f09800] hover:bg-[#d98900] text-[#12254a] font-bold py-3 rounded-lg text-sm transition disabled:opacity-50">
              {saving ? t('reset.saving') : t('reset.save')}
            </button>
          </div>
        )}

        {!done && (
          <p className="text-center text-sm text-[#56647d] mt-6">
            <Link href="/login" className="text-[#2050a0] hover:underline font-bold">← {t('forgot.backToLogin')}</Link>
          </p>
        )}
      </div>
    </div>
  )
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="auth-shell auth-bg min-h-dvh" />}>
      <ResetForm />
    </Suspense>
  )
}
