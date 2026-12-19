'use client'

import { emailTypoFix, looksLikeEmail } from '@/lib/email-typo'
import { MedicalQuestion, EmergencyContactFields, safetyErrorKey } from '@/components/SafetyFields'
import { contactProblem, medicalToStore, type EmergencyContact, type MedicalAnswer } from '@/lib/safety-info'
import { useState, useRef, useEffect } from 'react'
import Image from 'next/image'
import Icon from '@/components/ui/Icon'
import DobSelect from '@/components/DobSelect'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import HomeLink from '@/components/brand/HomeLink'
import { useT, useLocale } from '@/lib/i18n/provider'
import { errorKey } from '@/lib/i18n/errors'
import { dateTag } from '@/lib/i18n'
import PasswordField from '@/components/ui/PasswordField'
import { getTodayLA } from '@/lib/date'
import { safeNext, withNext } from '@/lib/safe-next'
import { REFERRAL_POINTS } from '@/lib/points'
import { isAdultOn } from '@/lib/account-holder'
import { passwordIssue, PASSWORD_ISSUE_KEY } from '@/lib/password-rules'
import { CONTACT_EMAIL } from '@/lib/site-config'
import { APP_BACK_EVENT } from '@/lib/app-back'

// A friend's link is remembered for 30 days (owner, 2026-09-29): families
// often open it, look around, and come back later from the home page. Kept in
// this browser only; the server still checks the code when it is used.
const REF_KEY = 'msa_ref'
const REF_DAYS = 30
function rememberReferral(code: string) {
  try { localStorage.setItem(REF_KEY, JSON.stringify({ code, exp: Date.now() + REF_DAYS * 864e5 })) } catch {}
}
function readRememberedReferral(): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(REF_KEY) || 'null')
    if (v && typeof v.code === 'string' && v.exp > Date.now()) return v.code
    localStorage.removeItem(REF_KEY)
  } catch {}
  return null
}
function forgetReferral() {
  try { localStorage.removeItem(REF_KEY) } catch {}
}



const MAX_STUDENTS = 3

const US_STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY']

export default function RegisterClient() {
  const t = useT()
  const locale = useLocale()
  const supabase = createClient()
  const router = useRouter()
  const [step, setStep] = useState(1)
  const [badField, setBadField] = useState<string | null>(null)
  // Android back on the second step goes to the first, keeping everything
  // typed and verified, as 上一步 does (14-role test 2, J21: it left for the
  // sign-in page and the form came back empty).
  const stepNow = useRef(step)
  useEffect(() => { stepNow.current = step }, [step])
  // Changing step swaps the whole form, so the button that was pressed is gone
  // and focus fell to the page. It goes to the "Step n" line instead, which a
  // screen reader then reads (found 2026-10-15). Not on the first render.
  const stepRef = useRef<HTMLOListElement>(null)
  const stepShownRef = useRef(step)
  useEffect(() => {
    if (stepShownRef.current === step) return
    stepShownRef.current = step
    stepRef.current?.focus()
  }, [step])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const on = (e: Event) => {
      if (e.defaultPrevented || stepNow.current !== 2) return
      e.preventDefault(); setStep(1); setError(''); setBadField(null); window.scrollTo(0, 0)
    }
    window.addEventListener(APP_BACK_EVENT, on)
    return () => window.removeEventListener(APP_BACK_EVENT, on)
  }, [])

  const tErr = (raw?: string | null, fallbackKey?: string): string => {
    const k = errorKey(raw)
    if (k) return t(k)
    if (raw) return raw
    return fallbackKey ? t(fallbackKey) : ''
  }

  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  // Typed twice so a slip on a phone keyboard does not lock a family out of
  // the account they are creating (owner, 2026-09-25).
  const [password2, setPassword2] = useState('')
  const pwIssue = passwordIssue(password, email)
  const pwShown = !!pwIssue
  const [addressLine1, setAddressLine1] = useState('')
  const [addressLine2, setAddressLine2] = useState('')
  const [city, setCity] = useState('')
  // California by default: the school's families are here (20-role test); still changeable.
  const [state, setState] = useState('CA')
  const [zipCode, setZipCode] = useState('')

  const [emailOtpSent, setEmailOtpSent] = useState(false)
  const [emailOtpCode, setEmailOtpCode] = useState('')
  const [emailVerified, setEmailVerified] = useState(false)
  const [emailSending, setEmailSending] = useState(false)
  const [emailVerifying, setEmailVerifying] = useState(false)
  const [emailError, setEmailError] = useState('')
  const [emailCooldown, setEmailCooldown] = useState(0)

  const [phoneOtpSent, setPhoneOtpSent] = useState(false)
  const [phoneOtpCode, setPhoneOtpCode] = useState('')
  const [phoneVerified, setPhoneVerified] = useState(false)
  const [phoneSending, setPhoneSending] = useState(false)
  const [phoneVerifying, setPhoneVerifying] = useState(false)
  const [phoneError, setPhoneError] = useState('')
  const [phoneCooldown, setPhoneCooldown] = useState(0)

  /* Finishing an interrupted registration (found 2026-10-05). The auth user
     is created first and the parents row second, both from this browser; if
     the second step failed the family had a login with no family record --
     registering again said "already registered", and signing in bounced off
     the dashboard. Now a signed-in user with no parent, coach or admin record
     lands here (the login page sends them) and the form only adds the missing
     rows. The email is the account's own and cannot be changed, and the
     password already exists.

     The email still needs a code here (changed 2026-10-05): the family row
     is now created by /api/auth/complete-registration, which refuses
     without a recent verified code for the login's email -- otherwise a
     login made straight through the auth API with a stranger's address
     could be "finished" without ever proving it.

     The same mode is entered without a reload when signUp worked but the
     family row did not save: a second press of "Create account" must not
     sign up again. */
  const [finish, setFinish] = useState<{ userId: string; email: string } | null>(null)
  // signUp said the email already has a login (see handleSubmit).
  const [unfinishedLogin, setUnfinishedLogin] = useState(false)
  const emailOk = emailVerified
  // ?next= is only readable in the browser; set after mount so the server
  // and client render the same href.
  const [signInHref, setSignInHref] = useState('/login')
  useEffect(() => {
    setSignInHref(withNext('/login'))
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      const u = session?.user
      if (!u?.email) return
      for (const table of ['parents', 'admins', 'coaches'] as const) {
        const { data, error } = await supabase.from(table).select('id').eq('auth_user_id', u.id).limit(1)
        // A family that already has its account gets nothing from a blank
        // sign-up form (found 2026-10-08): carry on to where they were going.
        if (table === 'parents' && !error && data && data.length > 0) {
          const next = safeNext()
          router.replace(next && !next.startsWith('/register') ? next : '/dashboard')
          return
        }
        if (error || (data && data.length > 0)) return
      }
      setFinish({ userId: u.id, email: u.email })
      setEmail(u.email)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // `me`: "this swimmer is me" (F15). Offered only for an adult swimmer
  // (lib/account-holder.ts), and only one per family: ticking one unticks the rest.
  // medical: the safety question each swimmer must answer (owner, 2026-10-22).
  const [students, setStudents] = useState<{ fullName: string; dateOfBirth: string; me: boolean; medical: MedicalAnswer | null }[]>([{ fullName: '', dateOfBirth: '', me: false, medical: null }])
  const [emergency, setEmergency] = useState<EmergencyContact>({ name: '', relation: '', phone: '' })
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [waiverAccepted, setWaiverAccepted] = useState(false)
  const [mediaAccepted, setMediaAccepted] = useState(false)
  const [newsletter, setNewsletter] = useState(true)
  // Referral code: prefilled from ?ref= when the family arrived by a shared
  // link, checked as it is typed, and bound to the new account by the server
  // once the account exists. It cannot be added after registration.
  //
  // Shown at the top of step 1 (owner, 2026-09-29): a family that came by a
  // friend's link sees at once that the invitation is applied and what it
  // earns, instead of discovering it -- or not -- on step 2.
  const [referralCode, setReferralCode] = useState('')
  const [referral, setReferral] = useState<{ valid: boolean; referrer?: string } | null>(null)
  const [referralChecking, setReferralChecking] = useState(false)
  // The check itself failed (network, bad answer): the code is let through
  // rather than blocked as "not found" (found 2026-10-15 in review).
  const [referralLookupFailed, setReferralLookupFailed] = useState(false)
  // The input is hidden until asked for: most families have no referrer, and a
  // family whose link already applied one only needs it to change it.
  const [referralOpen, setReferralOpen] = useState(false)
  // A code that came from a link (or was remembered) and turned out not to
  // exist gets its own message: the family never typed anything.
  const [referralLinkBad, setReferralLinkBad] = useState(false)
  const referralFromLinkRef = useRef(false)
  // "Applied automatically" only while the code is the one the link brought.
  const [referralAuto, setReferralAuto] = useState(false)
  // The field takes the friend's 6-character code only. A phone number used
  // to work too; the owner removed that on 2026-09-29.
  const cleanReferral = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref')
    const code = ref ? ref.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) : readRememberedReferral()
    if (ref && code) rememberReferral(code)
    if (code) { referralFromLinkRef.current = true; setReferralAuto(true); setReferralCode(code) }
  }, [])
  useEffect(() => {
    const code = referralCode.trim()
    setReferralChecking(false)
    setReferralLookupFailed(false)
    if (!code) { setReferral(null); return }
    const ready = code.length === 6
    if (!ready) { setReferral(null); return }
    setReferralChecking(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/referrals/check', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
        })
        // Not an answer (a server failure): not "invalid" either -- the code
        // is kept and sent; the server checks it again (20-role test).
        if (!res.ok) throw new Error('lookup ' + res.status)
        const r = await res.json()
        setReferral(r)
        if (!r?.valid && referralFromLinkRef.current) {
          // A dead link: forget it, and open the field so the code can be
          // typed instead.
          forgetReferral(); setReferralLinkBad(true); setReferralOpen(true)
        }
      } catch { setReferral(null); setReferralLookupFailed(true) }
      referralFromLinkRef.current = false
      setReferralChecking(false)
    }, 350)
    return () => clearTimeout(timer)
  }, [referralCode])

  useEffect(() => {
    if (emailCooldown <= 0) return
    const t = setTimeout(() => setEmailCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [emailCooldown])

  useEffect(() => {
    if (phoneCooldown <= 0) return
    const t = setTimeout(() => setPhoneCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [phoneCooldown])

  useEffect(() => { setEmailVerified(false); setEmailOtpSent(false); setEmailOtpCode(''); setEmailError('') }, [email])
  useEffect(() => { setPhoneVerified(false); setPhoneOtpSent(false); setPhoneOtpCode(''); setPhoneError('') }, [phone])

  const addressInputRef = useRef<HTMLInputElement>(null)
  const [suggestions, setSuggestions] = useState<any[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const suggestTimer = useRef<any>(null)

  async function fetchSuggestions(input: string) {
    if (input.length < 3) { setSuggestions([]); return }
    try {
      const res = await fetch('/api/places/autocomplete?input=' + encodeURIComponent(input))
      const data = await res.json()
      setSuggestions(data.suggestions || [])
      setShowSuggestions(true)
    } catch {}
  }

  function handleAddressInput(val: string) {
    setAddressLine1(val)
    clearTimeout(suggestTimer.current)
    suggestTimer.current = setTimeout(() => fetchSuggestions(val), 300)
  }

  async function selectSuggestion(placeId: string, description: string) {
    setShowSuggestions(false)
    try {
      const res = await fetch('/api/places/details?place_id=' + encodeURIComponent(placeId))
      const data = await res.json()
      if (data.address_line1) setAddressLine1(data.address_line1)
      if (data.city) setCity(data.city)
      if (data.state) setState(data.state)
      if (data.zip) setZipCode(data.zip)
    } catch {
      setAddressLine1(description)
    }
  }

  function addStudent() {
    if (students.length < MAX_STUDENTS) setStudents([...students, { fullName: '', dateOfBirth: '', me: false, medical: null }])
  }

  function updateStudent(i: number, field: string, value: string) {
    const updated = [...students]
    updated[i] = { ...updated[i], [field]: value }
    // A birthday that makes the swimmer a child takes the box away, ticked or not.
    if (field === 'dateOfBirth' && !isAdultOn(value, getTodayLA())) updated[i].me = false
    setStudents(updated)
  }

  function setMe(i: number, on: boolean) {
    setStudents(students.map((s, j) => ({ ...s, me: j === i ? on : (on ? false : s.me) })))
  }

  async function sendEmailOtp() {
    if (!email.trim()) { setEmailError(t('register.err.enterEmail')); return }
    // Caught before a code is sent to an address that cannot exist (2026-11-04:
    // "jane@gmial" got a code and a 60-second wait).
    const addr = email.trim().toLowerCase()
    if (!looksLikeEmail(addr)) { setEmailError(t('register.err.emailFormat')); return }
    const fix = emailTypoFix(addr)
    if (fix) { setEmailError(t('register.err.emailTypo', { email: fix })); return }
    setEmailSending(true); setEmailError('')
    try {
      const res = await fetch('/api/auth/send-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, context: 'register', lang: locale }),
      })
      const data = await res.json()
      if (!res.ok) {
        // The hourly cap has its own wording; the 60s cooldown maps through
        // errorKey like the phone one does.
        setEmailError(data?.code === 'EMAIL_OTP_HOURLY_CAP' ? t('register.err.emailTooManyCodes') : tErr(data.error, 'register.err.sendFailed'))
        setEmailSending(false); return
      }
      setEmailOtpSent(true)
      setEmailCooldown(60)
    } catch {
      setEmailError(t('register.err.sendFailedRetry'))
    }
    setEmailSending(false)
  }

  async function verifyEmailOtp() {
    if (!emailOtpCode.trim()) { setEmailError(t('register.err.enterCode')); return }
    setEmailVerifying(true); setEmailError('')
    try {
      const res = await fetch('/api/auth/verify-email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp_code: emailOtpCode.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setEmailError(tErr(data.error, 'register.err.verifyFailed')); setEmailVerifying(false); return }
      setEmailVerified(true)
    } catch {
      setEmailError(t('register.err.verifyFailedRetry'))
    }
    setEmailVerifying(false)
  }

  async function sendPhoneOtp() {
    if (!phone.trim()) { setPhoneError(t('register.err.enterPhone')); return }
    setPhoneSending(true); setPhoneError('')
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, context: 'register' }),
      })
      const data = await res.json()
      if (!res.ok) { setPhoneError(tErr(data.error, 'register.err.sendFailed')); setPhoneSending(false); return }
      setPhoneOtpSent(true)
      setPhoneCooldown(60)
    } catch {
      setPhoneError(t('register.err.sendFailedRetry'))
    }
    setPhoneSending(false)
  }

  async function verifyPhoneOtp() {
    if (!phoneOtpCode.trim()) { setPhoneError(t('register.err.enterCode')); return }
    setPhoneVerifying(true); setPhoneError('')
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otp_code: phoneOtpCode.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { setPhoneError(tErr(data.error, 'register.err.verifyFailed')); setPhoneVerifying(false); return }
      setPhoneVerified(true)
    } catch {
      setPhoneError(t('register.err.verifyFailedRetry'))
    }
    setPhoneVerifying(false)
  }

  function handleContinue() {
    // Finishing: the account already has a password, so none is asked for.
    // The first empty field, in the page's order, marked and brought into
    // view (20-role test: only "please fill in everything").
    const missing = !firstName ? 'reg-first' : !lastName ? 'reg-last' : !email ? 'reg-email' : !phone ? 'reg-phone'
      : !addressLine1 ? 'reg-addr1' : !city ? 'reg-city' : !zipCode ? 'reg-zip' : !state ? 'reg-state'
      : !finish && !password ? 'reg-password' : !finish && !password2 ? 'reg-password2' : null
    if (missing) { fail(t('register.err.fillAll'), missing); return }
    if (!finish && password !== password2) { setError(t('register.err.passwordMismatch')); return }
    // Checked here, on the page that has the password boxes (found
    // 2026-10-08): it used to surface only from signUp on step 2, which has
    // no password field to fix. Same minimum as Supabase's (lib/password-rules).
    if (!finish && pwIssue) { setError(t(PASSWORD_ISSUE_KEY[pwIssue])); return }
    if (!/^\d{5}(-\d{4})?$/.test(zipCode.trim())) { setError(t('register.err.zip')); return }
    if (!emailOk) { setError(t('register.err.verifyEmail')); return }
    if (!phoneVerified) { setError(t('register.err.verifyPhone')); return }
    // A referral code that is not a found one is not dropped in silence
    // (found 2026-10-15): it went as null at the end and the reward cannot be
    // added later. The parent finishes it or clears it. Mid-check is let
    // through; the check finishes long before step 2 is sent.
    if (referralCode && !referralChecking && !referral?.valid && !referralLookupFailed) {
      setReferralOpen(true)
      setError(t(referralCode.length < 6 ? 'register.ref.tooShort' : 'register.referralBad')); return
    }
    setError(''); setStep(2)
  }

  // A code that expired (or was used) while the form was filled in: back to
  // step 1 with that field open again, rather than a dead end. True when it
  // handled the answer.
  function proofExpired(data: { code?: string; error?: string } | null): boolean {
    if (data?.code === 'EMAIL_NOT_VERIFIED') {
      setEmailVerified(false); setEmailOtpSent(false); setEmailOtpCode('')
      setStep(1); setError(tErr(data.error, 'register.err.verifyEmail')); setLoading(false); return true
    }
    if (data?.code === 'PHONE_NOT_VERIFIED') {
      setPhoneVerified(false); setPhoneOtpSent(false); setPhoneOtpCode('')
      setStep(1); setError(tErr(data.error, 'register.err.verifyPhone')); setLoading(false); return true
    }
    return false
  }

  /* The first thing wrong, in the order the page shows it: said under the
     button, marked on its field, and the field brought into view with focus
     (14-role test 2, J37: one message at the foot, the field off screen). */
  function fail(msg: string, fieldId: string) {
    setError(msg); setBadField(fieldId)
    const el = document.getElementById(fieldId)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const f = el?.matches('input, select, textarea') ? el : el?.querySelector<HTMLElement>('input, select, textarea')
    f?.focus({ preventScroll: true })
  }
  async function handleSubmit() {
    setUnfinishedLogin(false); setBadField(null)
    if (!students[0].fullName.trim()) return fail(t('register.err.studentName'), 'reg-student-0')
    // A later card with a birthday or an answer but no name is not dropped in
    // silence (20-role test): name it, or remove the card.
    const nameless = students.findIndex((s, i) => i > 0 && !s.fullName.trim() && (s.dateOfBirth || s.medical))
    if (nameless > 0) return fail(t('register.err.studentNameN', { n: nameless + 1 }), `reg-student-${nameless}`)
    // The birthday is required: the database will not store a swimmer without
    // one, and this page used to create the account and then lose the child in
    // silence when the birthday was left blank.
    const noDob = students.findIndex(s => s.fullName.trim() && !s.dateOfBirth)
    if (noDob >= 0) return fail(t('register.err.studentDob'), `reg-dobbox-${noDob}`)
    const future = students.findIndex(s => s.dateOfBirth && s.dateOfBirth > getTodayLA())
    if (future >= 0) return fail(t('register.err.dobFuture'), `reg-dobbox-${future}`)
    // Safety information (owner, 2026-10-22): every swimmer answers the
    // medical question, and the family names an emergency contact who is not
    // the parent's own number. The server checks the same.
    const unanswered = students.findIndex(s => s.fullName.trim() && medicalToStore(s.medical) === undefined)
    if (unanswered >= 0) {
      const u = students[unanswered]
      // "有" with nothing written: what to write, and the box to write it in.
      if (u.medical?.none === false) { fail(t('safety.err.medicalNotes', { name: u.fullName.trim() }), `reg-medbox-${unanswered}`); setTimeout(() => document.getElementById(`reg-med-${unanswered}-notes`)?.focus(), 0); return }
      return fail(t('safety.err.medicalFor', { name: u.fullName.trim() }), `reg-medbox-${unanswered}`)
    }
    const contactErr = contactProblem(emergency, phone)
    if (contactErr) return fail(t(safetyErrorKey(contactErr)), contactErr === 'name' ? 'reg-emergency-name' : contactErr === 'relation' ? 'reg-emergency-rel' : 'reg-emergency-phone')
    if (!termsAccepted || !waiverAccepted) return fail(t('register.err.acceptTerms'), 'reg-terms')
    setLoading(true); setError('')
    // The login first, from the browser, so the session cookies are set
    // exactly as before. Once it exists the page is in "finish" mode: a retry
    // goes straight to the family record and never signs up twice.
    if (!finish) {
      // Codes first, login second (found 2026-10-08): a code that expired
      // while step 2 was filled in used to surface only after signUp had made
      // the login, and a family who left then had a login with no family row.
      // Now they go back to step 1 before anything is created. A failure of
      // this check itself does not block: complete-registration checks again.
      try {
        const pre = await fetch('/api/auth/check-registration-proof', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, phone }),
        })
        const pd = await pre.json().catch(() => null)
        if (proofExpired(pd)) return
      } catch {}
      const { data: authData, error: authError } = await supabase.auth.signUp({ email, password })
      if (authError || !authData.user) {
        // A password problem can only be fixed on step 1, where the boxes are.
        if (errorKey(authError?.message) === 'err.passwordShort') setStep(1)
        // The address passed step 1's "already has an account" check, so this
        // login has no family row: a registration left unfinished earlier
        // (found 2026-10-08). Point them at "Forgot password?" -- after the
        // reset, signing in opens this form to finish it.
        if (errorKey(authError?.message) === 'err.userExists') { setUnfinishedLogin(true); setLoading(false); return }
        setError(tErr(authError?.message, 'register.err.signupFailed')); setLoading(false); return
      }
      setFinish({ userId: authData.user.id, email })
    }
    // Then the family record, on the server (found 2026-10-05): it checks the
    // email and phone codes itself, so they cannot be skipped from the
    // console. Parents, swimmers and the referral are all written there.
    let data: any = null
    try {
      const res = await fetch('/api/auth/complete-registration', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: firstName, last_name: lastName, phone,
          address_line1: addressLine1, address_line2: addressLine2 || null,
          city, state, zip_code: zipCode,
          terms_accepted: termsAccepted, waiver_accepted: waiverAccepted,
          media_release_accepted: mediaAccepted, newsletter_subscribed: newsletter,
          preferred_language: locale,
          students: students.filter(s => s.fullName.trim()).map(s => ({ full_name: s.fullName.trim(), date_of_birth: s.dateOfBirth,
            is_account_holder: s.me && isAdultOn(s.dateOfBirth, getTodayLA()), medical: s.medical })),
          emergency_contact: emergency,
          // Best effort on the server: a code that fails must not block the
          // account. lib/referrals re-checks everything.
          referral_code: referralCode.trim() && (referral?.valid || referralLookupFailed) ? referralCode.trim() : null,
        }),
      })
      data = await res.json().catch(() => null)
      if (!res.ok && !data) data = { error: '' }
    } catch {
      data = { error: '' }
    }
    if (!data?.ok) {
      if (proofExpired(data)) return
      // Anything else is shown through our own wording, never raw server or
      // database text.
      console.error('register: complete-registration failed', data)
      setError(t('register.err.createFailed') + t(errorKey(data?.error) || 'err.generic'))
      setLoading(false); return
    }
    // A failed swimmer insert used to be ignored, so the family landed on a
    // dashboard with no child and no word about it. Now they are told, and the
    // account -- which already exists -- can add the swimmer from My Account.
    const studentFailed = !!data.student_failed
    // Registered: a remembered link has done its job either way.
    forgetReferral()
    setLoading(false)
    // A swimmer did not save: open My Account with the add form ready, rather
    // than a dashboard that silently has one child fewer than they entered.
    if (studentFailed) {
      // Kept for the add form, which fills itself in and says why (20-role test).
      try { sessionStorage.setItem('msa_reg_kid', JSON.stringify({ name: students[0].fullName.trim(), dob: students[0].dateOfBirth })) } catch {}
    }
    router.push(studentFailed ? '/dashboard/account?add=1&failed=1' : (safeNext() || '/dashboard'))
  }

  return (
    <div className="auth-shell auth-bg min-h-dvh flex items-center justify-center py-10 px-4">
      <div className="auth-card bg-white rounded-2xl w-full max-w-lg p-6 sm:p-8">
        <div className="text-center mb-8">
          <HomeLink href="/" className="inline-block">
            <Image src="/logo.png" alt="Manta Shark Aquatics" width={204} height={106} className="mx-auto mb-2 object-cover" style={{ width: 204, height: 106 }} priority />
          </HomeLink>
          <h1 className="text-2xl font-bold text-[#12254a] auth-title">{t('register.title')}</h1>
          {/* The two steps by name (owner, 2026-11-04, 問題 11): 步驟 1 / 2 left
              families wondering what the second one was. */}
          <ol ref={stepRef} tabIndex={-1} aria-label={t('register.step', { n: step })} className="flex gap-2 mt-3 focus:outline-none" style={{ listStyle: 'none', padding: 0 }}>
            {(['register.step1', 'register.step2'] as const).map((k, i) => (
              <li key={k} aria-current={step === i + 1 ? 'step' : undefined}
                className={'flex-1 pb-1.5 text-[13.5px] font-extrabold border-b-[3px] ' + (step === i + 1 ? 'text-[#16294a] border-[#f09800]' : step > i + 1 ? 'text-[#56647d] border-[#9fb3d3]' : 'text-[#8a97ad] border-[#d3deec]')}>
                {i + 1} {t(k)}
              </li>
            ))}
          </ol>
        </div>

        {step === 1 && (
          <div className="space-y-4">
            {finish && (
              <p className="rounded-xl border border-[#f3dfb4] bg-[#fff7e6] px-4 py-3 text-sm text-[#16294a] leading-relaxed">{t('register.finish.notice')}</p>
            )}
            {referral?.valid ? (
              <div className="rounded-xl border border-[#9fd8b8] bg-[#effaf3] px-4 py-3.5">
                <p className="font-bold text-[15px] text-[#14683f]">
                  <span aria-hidden="true" className="mr-1.5"><Icon name="gift" style={{ verticalAlign: '-2px' }} /></span>{!referral.referrer ? t('register.ref.found') : t('register.ref.invitedBy', { name: referral.referrer })}
                </p>
                {referralCode && (
                  <p className="text-[13px] text-[#2f5a44] mt-1.5">
                    {t(referralAuto ? 'register.ref.applied' : 'register.ref.code')}{' '}
                    <span className="font-mono font-bold tracking-[0.2em] bg-white border border-dashed border-[#7cc49c] rounded px-2 py-0.5 text-[#14683f]">{referralCode}</span>
                  </p>
                )}
                <p className="text-[13px] text-[#2f5a44] mt-1.5 leading-relaxed">{t('register.ref.reward', { n: REFERRAL_POINTS })}</p>
                <p className="text-xs text-[#5b7a69] mt-2">{t('register.ref.fine')}</p>
                {!referralOpen && (
                  <button type="button" onClick={() => setReferralOpen(true)} className="tap-auto text-xs text-[#2050a0] underline mt-2">
                    {t('register.ref.change')}
                  </button>
                )}
              </div>
            ) : referralChecking && !referralOpen ? (
              <p className="text-sm text-[#56647d]">{t('register.ref.checking')}</p>
            ) : !referralOpen ? (
              <button type="button" onClick={() => setReferralOpen(true)} className="tap-auto tap-pad text-sm font-bold text-[#2050a0]">
                {t('register.ref.ask')}
              </button>
            ) : null}
            {referralOpen && (
              <div>
                <label htmlFor="reg-referral" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.referral')}</label>
                <input id="reg-referral" value={referralCode} onChange={e => { setReferralLinkBad(false); setReferralAuto(false); setReferralCode(cleanReferral(e.target.value)) }}
                  placeholder={t('register.referralPlaceholder')} autoCapitalize="characters" autoComplete="off"
                  className={`w-full bg-white border text-[#16294a] placeholder-gray-400 focus:outline-none rounded-lg px-3 py-2.5 text-base tracking-[0.2em] ${referral?.valid ? 'border-green-600' : referral && !referral.valid ? 'border-red-500' : 'border-[#d5e0ef] focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15'}`} />
                {referralLinkBad ? (
                  <p className="text-xs text-red-600 mt-1.5">{t('register.ref.linkBad')}</p>
                ) : referral && !referral.valid ? (
                  <p className="text-xs text-red-600 mt-1.5">{t('register.referralBad')}</p>
                ) : referralCode && referralCode.length < 6 ? (
                  // Under six it is not checked at all, so it said nothing.
                  <p className="text-xs text-[#56647d] mt-1.5">{t('register.ref.tooShort')}</p>
                ) : null}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="reg-first" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.firstName')} <span className="text-red-600">*</span></label>
                <input id="reg-first" value={firstName} onChange={e => setFirstName(e.target.value)} autoComplete="given-name"
                  className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
              </div>
              <div>
                <label htmlFor="reg-last" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.lastName')} <span className="text-red-600">*</span></label>
                <input id="reg-last" value={lastName} onChange={e => setLastName(e.target.value)} autoComplete="family-name"
                  className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
              </div>
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.email')} <span className="text-red-600">*</span></label>
              {/* "Send Verification Code" will not wrap, so beside it the email
                  field was squeezed to about a third of a phone screen -- you
                  could not see the address you were typing. Stacked below sm. */}
              <div className="flex flex-col sm:flex-row gap-2">
                <input id="reg-email" type="email" value={email} onChange={e => {
                  setEmail(e.target.value)
                  // A new address starts over: no waiting out the old one's timer.
                  if (emailOtpSent && !emailOk) { setEmailOtpSent(false); setEmailCooldown(0); setEmailError('') }
                }} disabled={emailOk || !!finish}
                  autoComplete="email" inputMode="email"
                  aria-invalid={!!emailError && !emailOtpSent} aria-describedby={emailError ? 'reg-email-err' : undefined}
                  className="flex-1 bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base disabled:opacity-60" />
                {emailOk ? (
                  <span className="flex items-center px-3 text-green-700 text-sm font-medium whitespace-nowrap">{t('register.verified')}</span>
                ) : (
                  <button type="button" onClick={sendEmailOtp} disabled={emailSending || emailCooldown > 0 || !email.trim()}
                    className="px-4 min-h-11 bg-[#12254a] text-white rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-50 whitespace-nowrap">
                    {emailCooldown > 0 ? t('register.cooldown', { n: emailCooldown }) : emailSending ? t('register.sending') : emailOtpSent ? t('register.resendCode') : t('register.sendCode')}
                  </button>
                )}
              </div>
              {emailOtpSent && !emailOk && (
                <div className="flex gap-2 mt-2">
                  <input
                    type="text" inputMode="numeric" maxLength={6} autoComplete="one-time-code"
                    aria-label={t('register.emailCodePh')}
                    aria-invalid={!!emailError} aria-describedby={emailError ? 'reg-email-err' : undefined}
                    value={emailOtpCode}
                    onChange={e => setEmailOtpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder={t('register.emailCodePh')}
                    className="flex-1 bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base tracking-widest" />
                  <button type="button" onClick={verifyEmailOtp} disabled={emailVerifying || emailOtpCode.length !== 6}
                    className="px-4 min-h-11 bg-[#f09800] hover:bg-[#d98900] text-[#12254a] rounded-lg text-sm font-bold hover:opacity-90 disabled:opacity-50 whitespace-nowrap">
                    {emailVerifying ? t('register.verifying') : t('register.verify')}
                  </button>
                </div>
              )}
              {/* Read out when it appears, and tied to the field it is about (found 2026-10-15). */}
              {emailError && <p id="reg-email-err" role="alert" className="text-red-600 text-xs mt-1">{emailError}</p>}
            </div>

            <div>
              <label htmlFor="reg-phone" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.phone')} <span className="text-red-600">*</span></label>
              {/* "Send Verification Code" will not wrap, so beside it the email
                  field was squeezed to about a third of a phone screen -- you
                  could not see the address you were typing. Stacked below sm. */}
              <div className="flex flex-col sm:flex-row gap-2">
                <input id="reg-phone" type="tel" value={phone} onChange={e => setPhone(e.target.value)} disabled={phoneVerified}
                  autoComplete="tel"
                  aria-invalid={!!phoneError && !phoneOtpSent} aria-describedby={phoneError ? 'reg-phone-err' : undefined}
                  placeholder="(555) 123-4567"
                  className="flex-1 bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base disabled:opacity-60" />
                {phoneVerified ? (
                  <span className="flex items-center px-3 text-green-700 text-sm font-medium whitespace-nowrap">{t('register.verified')}</span>
                ) : (
                  <button type="button" onClick={sendPhoneOtp} disabled={phoneSending || phoneCooldown > 0 || !phone.trim()}
                    className="px-4 min-h-11 bg-[#12254a] text-white rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-50 whitespace-nowrap">
                    {phoneCooldown > 0 ? t('register.cooldown', { n: phoneCooldown }) : phoneSending ? t('register.sending') : phoneOtpSent ? t('register.resendCode') : t('register.sendCode')}
                  </button>
                )}
              </div>
              {phoneOtpSent && !phoneVerified && (
                <div className="flex gap-2 mt-2">
                  <input
                    type="text" inputMode="numeric" maxLength={6} autoComplete="one-time-code"
                    aria-label={t('register.smsCodePh')}
                    aria-invalid={!!phoneError} aria-describedby={phoneError ? 'reg-phone-err' : undefined}
                    value={phoneOtpCode}
                    onChange={e => setPhoneOtpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder={t('register.smsCodePh')}
                    className="flex-1 bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base tracking-widest" />
                  <button type="button" onClick={verifyPhoneOtp} disabled={phoneVerifying || phoneOtpCode.length !== 6}
                    className="px-4 min-h-11 bg-[#f09800] hover:bg-[#d98900] text-[#12254a] rounded-lg text-sm font-bold hover:opacity-90 disabled:opacity-50 whitespace-nowrap">
                    {phoneVerifying ? t('register.verifying') : t('register.verify')}
                  </button>
                </div>
              )}
              {phoneError && <p id="reg-phone-err" role="alert" className="text-red-600 text-xs mt-1">{phoneError}</p>}
              <p className="text-xs text-[#56647d] mt-2 leading-relaxed">{t('register.sms.body', { email: CONTACT_EMAIL })}<a href="/privacy-policy" target="_blank" className="underline hover:text-[#2050a0]">{t('register.sms.privacy')}</a>{t('register.sms.mid')}<a href="/sms-terms" target="_blank" className="underline hover:text-[#2050a0]">{t('register.sms.terms')}</a>{t('register.sms.end')}</p>
            </div>

            <div className="border-t border-[#d5e0ef] pt-4">
              <p className="text-xs font-semibold text-[#2050a0] uppercase tracking-wider mb-3">{t('register.addrHeading')}</p>
              <div className="space-y-3">
                <div>
                  <label htmlFor="reg-addr1" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.addr1')} <span className="text-red-600">*</span></label>
                  <div className="relative">
                    <input
                      id="reg-addr1" autoComplete="address-line1"
                      ref={addressInputRef}
                      value={addressLine1}
                      onChange={e => handleAddressInput(e.target.value)}
                      onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                      placeholder={t('register.addrPh')}
                      className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
                    {showSuggestions && suggestions.length > 0 && (
                      <ul className="absolute z-50 w-full bg-white border border-[#d5e0ef] rounded-lg shadow-lg mt-1 max-h-56 overflow-y-auto">
                        {suggestions.map((s: any) => (
                          <li key={s.place_id}
                            onMouseDown={() => selectSuggestion(s.place_id, s.description)}
                            className="px-3 py-2.5 text-sm text-[#16294a] hover:bg-[#f6f9fd] cursor-pointer">
                            {s.description}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
                <div>
                  <label htmlFor="reg-addr2" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.addr2')} <span className="text-[#56647d] font-normal">{t('register.optional')}</span></label>
                  <input id="reg-addr2" autoComplete="address-line2" value={addressLine2} onChange={e => setAddressLine2(e.target.value)}
                    placeholder={t('register.aptPh')}
                    className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-city" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.city')} <span className="text-red-600">*</span></label>
                    <input id="reg-city" autoComplete="address-level2" value={city} onChange={e => setCity(e.target.value)}
                      className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
                  </div>
                  <div>
                    <label htmlFor="reg-zip" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.zip')} <span className="text-red-600">*</span></label>
                    <input id="reg-zip" autoComplete="postal-code" inputMode="numeric" value={zipCode} onChange={e => setZipCode(e.target.value)}
                      placeholder="90210" maxLength={10}
                      className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
                  </div>
                </div>
                <div>
                  <label htmlFor="reg-state" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.state')} <span className="text-red-600">*</span></label>
                  <select id="reg-state" autoComplete="address-level1" value={state} onChange={e => setState(e.target.value)}
                    className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base">
                    <option value="">{t('register.selectState')}</option>
                    {US_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* Side by side on a computer, one under the other on a phone.
                Not shown when finishing: the account already has a password. */}
            {!finish && <div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="reg-password" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.password')} <span className="text-red-600">*</span></label>
                  <PasswordField id="reg-password" value={password} onChange={setPassword} autoComplete="new-password"
                    describedBy="reg-pw-hint" invalid={!!password && pwShown}
                    className={"w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" + (password && pwShown ? ' !border-red-500' : '')} />
                  {/* Under its own box (14-role test 2, J40): the rule before
                      typing, why a password is refused, a tick when it is fine. */}
                  <p id="reg-pw-hint" aria-live="polite" className={`text-xs mt-1.5 ${password && pwShown ? 'text-red-600' : password && !pwIssue ? 'text-green-700' : 'text-[#56647d]'}`}>
                    {password && pwIssue && pwIssue !== 'short' ? t(PASSWORD_ISSUE_KEY[pwIssue]) : password && !pwIssue ? '✓ ' + t('register.passwordOk') : t('register.passwordHint')}
                  </p>
                </div>
                <div>
                  <label htmlFor="reg-password2" className="block text-sm font-medium text-[#16294a] mb-1">{t('register.passwordConfirm')} <span className="text-red-600">*</span></label>
                  <PasswordField id="reg-password2" value={password2} onChange={setPassword2} autoComplete="new-password"
                    describedBy="reg-pw2-hint" invalid={!!password2 && password2 !== password}
                    className={"w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" + (password2 && password2 !== password ? ' !border-red-500' : '')} />
                  <p id="reg-pw2-hint" aria-live="polite" className="text-xs mt-1.5">
                    {password2 && (password2 === password
                      ? <span className="text-green-700">✓ {t('register.passwordMatch')}</span>
                      : <span className="text-red-600">{t('register.err.passwordMismatch')}</span>)}
                  </p>
                </div>
              </div>
            </div>}
            {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
            <button
              onClick={handleContinue}
              disabled={!emailOk || !phoneVerified}
              className="w-full bg-[#f09800] hover:bg-[#d98900] text-[#12254a] py-3 rounded-lg font-bold hover:opacity-90 transition text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {(!emailOk || !phoneVerified) ? t('register.verifyFirst') : t('register.toKids')}
            </button>
            <p className="text-center text-sm text-[#56647d]">
              {t('register.haveAccount')} <Link href={signInHref} className="tap-pad text-[#2050a0] hover:underline font-semibold">{t('register.signIn')}</Link>
            </p>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            {students.map((s, i) => (
              // Each child is a named group, so "Full name" and the birthday are
              // heard as Student 1's or Student 2's (found 2026-10-15). A group
              // role rather than <fieldset>: a legend is drawn in the border.
              <div key={i} role="group" aria-labelledby={`reg-student-h-${i}`} className="border border-[#d5e0ef] rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p id={`reg-student-h-${i}`} className="text-sm font-semibold text-[#16294a]">{t('register.student', { n: i + 1 })} {i === 0 && <span className="text-red-600" aria-hidden="true">*</span>}</p>
                  {/* A card added by mistake can go (20-role test: it could not). */}
                  {i > 0 && <button type="button" className="text-sm font-semibold text-[#56647d] underline px-2" style={{ minHeight: 44 }}
                    aria-label={t('register.removeStudentN', { n: i + 1 })}
                    onClick={() => { setStudents(students.filter((_, j) => j !== i)); setBadField(null); setError('') }}>{t('register.removeStudent')}</button>}
                </div>
                <div className="space-y-3">
                  <div>
                    <label htmlFor={`reg-student-${i}`} className="block text-sm text-[#56647d] mb-1">{t('register.fullName')} {i === 0 && <span className="text-red-600" aria-hidden="true">*</span>}</label>
                    <input id={`reg-student-${i}`} value={s.fullName} onChange={e => updateStudent(i, 'fullName', e.target.value)}
                      className="w-full bg-white border border-[#d5e0ef] text-[#16294a] placeholder-gray-400 focus:outline-none focus:border-[#2050a0] focus:ring-2 focus:ring-[#2050a0]/15 rounded-lg px-3 py-2.5 text-base" />
                  </div>
                  <div id={`reg-dobbox-${i}`} style={badField === `reg-dobbox-${i}` ? { outline: '2px solid #c0392b', outlineOffset: 4, borderRadius: 8 } : undefined}>
                    <p id={`reg-dob-${i}`} className="block text-sm text-[#56647d] mb-1">{t('register.dob')} <span className="text-red-600" aria-hidden="true">*</span></p>
                    <DobSelect value={s.dateOfBirth} onChange={v => updateStudent(i, 'dateOfBirth', v)} labelledBy={`reg-dob-${i}`} />
                  </div>
                  {/* Only for an adult: a child cannot be the account holder. */}
                  {isAdultOn(s.dateOfBirth, getTodayLA()) && (
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input type="checkbox" checked={s.me} onChange={e => setMe(i, e.target.checked)}
                        className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#d5e0ef] bg-white accent-[#2050a0]" />
                      <span className="text-sm text-[#16294a]">{t('register.isMe')}</span>
                    </label>
                  )}
                  <div id={`reg-medbox-${i}`} style={{ scrollMarginTop: 80 }}>
                    <MedicalQuestion id={`reg-med-${i}`} name={s.fullName.trim()} value={s.medical} invalid={badField === `reg-medbox-${i}`}
                      onChange={v => { setStudents(students.map((x, j) => (j === i ? { ...x, medical: v } : x))); if (badField === `reg-medbox-${i}`) setBadField(null) }} />
                  </div>
                </div>
              </div>
            ))}
            {students.length < MAX_STUDENTS && (
              <button onClick={addStudent} className="w-full border-2 border-dashed border-[#c9d8ee] rounded-xl py-3 text-sm text-[#56647d] hover:border-[#2050a0] hover:text-[#2050a0] transition-colors">
                {t('register.addStudent')}
              </button>
            )}
            <div className="border border-[#d5e0ef] rounded-xl p-4">
              <EmergencyContactFields id="reg-emergency" value={emergency} onChange={setEmergency} />
            </div>
            <div id="reg-terms" className="space-y-3 pt-2">
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={termsAccepted} onChange={e => setTermsAccepted(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#d5e0ef] bg-white accent-[#2050a0]" />
                <span className="text-sm text-[#16294a]">{t('register.terms.pre')}<Link href="/terms" target="_blank" className="text-[#2050a0] hover:underline font-semibold">{t('register.terms.tos')}</Link>{t('register.terms.mid')}<Link href="/policies" target="_blank" className="text-[#2050a0] hover:underline font-semibold">{t('register.terms.policies')}</Link><span className="text-red-600 ml-1">*</span></span>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={waiverAccepted} onChange={e => setWaiverAccepted(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#d5e0ef] bg-white accent-[#2050a0]" />
                <span className="text-sm text-[#16294a]">{t('register.waiver.pre')}<Link href="/waiver" target="_blank" className="text-[#2050a0] hover:underline font-semibold">{t('register.waiver.link')}</Link>{t('register.waiver.post')}<span className="text-red-600 ml-1">*</span></span>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={mediaAccepted} onChange={e => setMediaAccepted(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#d5e0ef] bg-white accent-[#2050a0]" />
                <span className="text-sm text-[#16294a]">{t('register.media.pre')}<Link href="/media-release" target="_blank" className="text-[#2050a0] hover:underline font-semibold">{t('register.media.link')}</Link></span>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={newsletter} onChange={e => setNewsletter(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#d5e0ef] bg-white accent-[#2050a0]" />
                <span className="text-sm text-[#16294a]"><b className="font-semibold">{t('register.newsletter')}</b><span className="block text-xs text-[#56647d] mt-0.5 leading-relaxed">{t('register.newsletterDesc')}</span></span>
              </label>
            </div>
            {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
            {unfinishedLogin && (
              <p className="rounded-xl border border-[#f3dfb4] bg-[#fff7e6] px-4 py-3 text-sm text-[#16294a] leading-relaxed">
                {t('register.err.unfinishedLogin')}{' '}
                <Link href="/forgot-password" className="text-[#2050a0] underline font-semibold">{t('register.err.unfinishedLoginLink')}</Link>
              </p>
            )}
            <div className="flex gap-3 pt-2">
              <button onClick={() => { setStep(1); setError('') }}
                className="flex-1 border border-[#d5e0ef] text-[#16294a] py-3 rounded-lg font-semibold hover:bg-[#f6f9fd] transition-colors text-sm">{t('register.back')}</button>
              <button onClick={handleSubmit} disabled={loading} aria-busy={loading || undefined}
                className="flex-1 bg-[#f09800] hover:bg-[#d98900] text-[#12254a] py-3 rounded-lg font-bold hover:opacity-90 transition text-sm disabled:opacity-50">
                {loading ? t('register.creating') : t('register.createAccount')}
              </button>
            </div>
            <p className="text-center text-sm text-[#56647d]">
              {t('register.haveAccount')} <Link href={signInHref} className="tap-pad text-[#2050a0] hover:underline font-semibold">{t('register.signIn')}</Link>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
