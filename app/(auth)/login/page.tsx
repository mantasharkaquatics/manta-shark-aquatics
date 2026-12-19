'use client'
import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import HomeLink from '@/components/brand/HomeLink'
import { safeNext, withNext } from '@/lib/safe-next'
import { useT } from '@/lib/i18n/provider'
import { errorKey } from '@/lib/i18n/errors'
import PasswordField from '@/components/ui/PasswordField'
import { looksLikeEmail } from '@/lib/email-typo'

// There is no Navbar over the (auth) pages, so this card is the whole of the
// brand a parent sees while signing in -- hence the logo. Palette B (2026-09):
// the page is the site's dark top (navy gradient, see .auth-bg in
// globals.css) and the form is a white card on it, amber for the one button.
export default function LoginPage() {
  const t = useT()
  const tErr = (raw?: string | null): string => {
    const k = errorKey(raw)
    return k ? t(k) : (raw || t('login.err.failed'))
  }
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  // Which box was wrong, and a counter that restarts its shake (owner,
  // 2026-12-18, preview item 4): the box turns red and gives one small
  // shake, as the iPhone's passcode does; typing in it clears the red.
  const [bad, setBad] = useState<'email' | 'password' | null>(null)
  const [shake, setShake] = useState(0)
  const wrong = (box: 'email' | 'password', msg: string) => { setBad(box); setShake(n => n + 1); setError(msg) }
  const emailBox = useRef<HTMLDivElement>(null)
  const pwBox = useRef<HTMLDivElement>(null)
  // Restarted by hand rather than by remounting the box, which would take
  // the focus (and the phone's keyboard) away from it.
  useEffect(() => {
    const el = (bad === 'email' ? emailBox : bad === 'password' ? pwBox : null)?.current
    if (!el || !shake) return
    el.classList.remove('msa-shake'); void el.offsetWidth; el.classList.add('msa-shake')
    const off = setTimeout(() => el.classList.remove('msa-shake'), 450)
    return () => clearTimeout(off)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shake])
  const router = useRouter()
  const supabase = createClient()

  // Built after mount: ?next= is only readable in the browser, and computing
  // it during render would make the server and client hrefs disagree.
  const [signUpHref, setSignUpHref] = useState('/register')

  /* Found 2026-10-05: if the parents row failed to save after the auth user
     was created, the family was stuck -- the dashboard finds no parent and
     sends them here, and signing in sends them back to the dashboard. A
     signed-in user with no parent, coach or admin record is that family:
     send them to /register to finish the form instead (RegisterClient picks
     the account up and only adds the missing row). */
  async function isUnfinishedFamily(userId: string): Promise<boolean> {
    // A second guardian (owner 2026-10-22) has no parents row of their own.
    const { data: famId, error: famErr } = await supabase.rpc('my_parent_id')
    if (famErr || famId) return false
    for (const table of ['parents', 'admins', 'coaches'] as const) {
      const { data, error } = await supabase.from(table).select('id').eq('auth_user_id', userId).limit(1)
      // A failed lookup is not proof of anything: leave them where they are.
      if (error || (data && data.length > 0)) return false
    }
    return true
  }

  // Arriving here already signed in (the dashboard bounces a user with no
  // parent row to /login): catch the unfinished registration straight away.
  // getSession is local, so a signed-out visitor costs no request. Everyone
  // else who is signed in still just sees the form, as before.
  useEffect(() => {
    setSignUpHref(withNext('/register'))
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session?.user && await isUnfinishedFamily(session.user.id)) router.replace(withNext('/register?finish=1'))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleLogin = async () => {
    // Checked here first: an empty form went to the server and came back in
    // English (14-role test 2, J41).
    const e = email.trim()
    if (!e || !looksLikeEmail(e)) { wrong('email', t('forgot.err.email')); return }
    if (!password) { wrong('password', t('login.err.password')); return }
    setLoading(true)
    setError('')
    setBad(null)
    const { error } = await supabase.auth.signInWithPassword({ email: e, password })
    if (error) {
      // Wrong email or password reads on the password box: that is the one
      // to type again.
      wrong('password', tErr(error.message))
      setLoading(false)
    } else {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setError(t('login.err.failed')); setLoading(false); return }
      if (user) {
        // Staff keep their own home, but a deep link inside it (from the
        // proxy's ?next=) is honoured now too.
        const next = safeNext()
        const { data: admin } = await supabase.from('admins').select('id').eq('auth_user_id', user.id).single()
        if (admin) { router.push(next?.startsWith('/admin') ? next : '/admin'); return }
        const { data: coach } = await supabase.from('coaches').select('id').eq('auth_user_id', user.id).eq('is_active', true).single()
        if (coach) { router.push(next?.startsWith('/coach') ? next : '/coach'); return }
        if (await isUnfinishedFamily(user.id)) { router.push(withNext('/register?finish=1')); return }
        await supabase.from('parents').update({ last_login_at: new Date().toISOString() }).eq('auth_user_id', user.id)
        router.push(next || '/dashboard')
      }
    }
  }

  const field = "w-full bg-white border border-[#d5e0ef] rounded-lg px-4 py-3 text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 transition-colors"

  return (
    <div className="auth-shell auth-bg min-h-dvh flex items-center justify-center px-4 py-10">
      <div className="auth-card bg-white rounded-2xl p-7 sm:p-8 w-full max-w-md">
        <div className="text-center mb-8">
          <HomeLink href="/" className="inline-block">
            {/* The logo is the name (owner, 2026-09-28: the page already said
                "Manta Shark" in the bar, the logo and a heading). logo.png is a
                square with the artwork across its middle, so a wide, short box
                with object-cover trims the empty top and bottom: the artwork
                shows almost twice as large in slightly less height. */}
            <Image src="/logo.png" alt="Manta Shark Aquatics" width={204} height={106} className="mx-auto object-cover" style={{ width: 204, height: 106 }} priority />
          </HomeLink>
          <h1 className="text-[#56647d] mt-2 text-base">{t('login.subtitle')}</h1>
        </div>
        <div className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-[#16294a] mb-1.5">{t('login.email')}</label>
            <div ref={emailBox}>
            <input id="login-email" type="email" value={email} onChange={e => { setEmail(e.target.value); if (bad === 'email') setBad(null) }}
              autoComplete="email" inputMode="email" aria-invalid={bad === 'email' || undefined}
              className={field + (bad === 'email' ? ' msa-bad' : '')}
              placeholder="you@example.com" />
            </div>
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-3 mb-1.5">
              <label htmlFor="login-password" className="block text-sm font-medium text-[#16294a]">{t('login.password')}</label>
              <Link href="/forgot-password" onClick={() => { try { if (email.trim()) sessionStorage.setItem('msa_forgot_email', email.trim()) } catch {} }} className="tap-pad text-sm text-[#2050a0] hover:underline font-semibold">{t('login.forgot')}</Link>
            </div>
            <div ref={pwBox}>
              <PasswordField id="login-password" value={password} onChange={v => { setPassword(v); if (bad === 'password') setBad(null) }} onEnter={handleLogin}
                autoComplete="current-password" className={field + (bad === 'password' ? ' msa-bad' : '')} placeholder="••••••••"
                invalid={bad === 'password'} />
            </div>
          </div>
          {/* role="alert": read out when it appears; focus stays on the button (found 2026-10-15). */}
          {error && <p key={shake} role="alert" className="text-red-600 text-sm msa-fade-in">{error}</p>}
          <button onClick={handleLogin} disabled={loading} aria-busy={loading || undefined}
            className="w-full bg-[#f09800] hover:bg-[#d98900] text-[#12254a] font-bold py-3 rounded-lg text-sm transition disabled:opacity-50">
            {loading ? t('login.signingIn') : t('login.signIn')}
          </button>
        </div>
        <p className="text-center text-sm text-[#56647d] mt-6">
          {t('login.noAccount')}{' '}
          <Link href={signUpHref} className="tap-pad text-[#2050a0] hover:underline font-bold">{t('login.signUp')}</Link>
        </p>
        {/* No coach link here (owner, 2026-10-13): this is the families' page,
            and coaches reach their PIN page from the footer's "Coach login". */}
      </div>
    </div>
  )
}
