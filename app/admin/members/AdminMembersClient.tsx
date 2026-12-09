'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import StudentNotesPanel from '@/components/StudentNotesPanel'
import AdminSafetyInfo from '@/components/AdminSafetyInfo'
import AlertModal from '@/components/AlertModal'
import RefundPanel from './RefundPanel'
import { createClient } from '@/lib/supabase/client'
import { getTodayLA, formatTime12h, getNowMinutesLA } from '@/lib/date'
import { allRows, allRowsIn } from '@/lib/db-paging'
import { LEVEL_NAMES, LEVEL_BADGE_CLASSES as LEVEL_COLORS } from '@/lib/levels'
import { useT, useLocale } from '@/lib/i18n/provider'
import { tDb, dateTag } from '@/lib/i18n'
import type { TFunction, Locale } from '@/lib/i18n'
import { isAdultOn, accountHolderOf } from '@/lib/account-holder'

type Student = {
  id: string
  full_name: string
  current_level: string
  is_active: boolean
  date_of_birth: string | null
  created_at: string | null
  added_by_parent: boolean
  legal_full_name: string | null
  uci_number: string | null
  service_code: string | null
  /** "This swimmer is the parent" (F15): true / false as stored; absent when
   *  nobody has said, or before the column exists. */
  is_account_holder?: boolean
}

type Parent = {
  id: string
  first_name: string
  last_name: string
  email: string
  phone: string
  registered_at: string | null
  terms_accepted_at: string | null
  last_login_at: string | null
  newsletter_subscribed: boolean
  media_release_accepted: boolean | null
  media_release_at: string | null
  media_release_version?: string | null
  deletion_requested_at?: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  state: string | null
  zip_code: string | null
  last_activity_at: string | null
  activity_reviewed_at: string | null
  students: Student[]
}

type Booking = {
  lesson_group_id?: string | null
  is_hour?: boolean
  id: string
  session_date: string
  start_time: string
  end_time: string
  course_name: string
  course_type_id?: string | null
  coach_name: string
  status: string
  student_id?: string
  class_session_id?: string
  checked_in?: boolean
}



/* A birthday is a date with no time. new Date('2020-01-15') is midnight UTC,
   which in California is still the 14th -- the list showed every birthday a
   day early. Read the parts, build a local date. */
function localDate(ymd: string): Date {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function calcAge(dob: string | null, t: TFunction): string {
  if (!dob) return '—'
  const birth = localDate(dob)
  const today = new Date()
  let age = today.getFullYear() - birth.getFullYear()
  const m = today.getMonth() - birth.getMonth()
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--
  if (age >= 1) return t('admin.members.ageYrs', { n: age })
  let mo = (today.getFullYear() - birth.getFullYear()) * 12 + (today.getMonth() - birth.getMonth())
  if (today.getDate() < birth.getDate()) mo--
  return mo >= 1 ? t('admin.members.ageMo', { n: mo }) : t('admin.members.ageUnderMo')
}

function formatDate(ts: string | null, locale: Locale): string {
  if (!ts) return '—'
  return new Date(ts).toLocaleDateString(dateTag(locale, 'en-US'), { year: 'numeric', month: 'short', day: 'numeric' })
}

/* Date follows the language, time stays 12-hour English. English keeps the
   exact "Oct 2, 2026, 03:35 PM" it always showed. */
function dateAndTime(d: Date, locale: Locale, dateOpts: Intl.DateTimeFormatOptions, timeOpts: Intl.DateTimeFormatOptions): string {
  return d.toLocaleDateString(dateTag(locale, 'en-US'), dateOpts) + (locale === 'en' ? ', ' : ' ') + d.toLocaleTimeString('en-US', timeOpts)
}

function formatDateTime(ts: string | null, locale: Locale): string {
  if (!ts) return '—'
  return dateAndTime(new Date(ts), locale, { year: 'numeric', month: 'short', day: 'numeric' }, { hour: '2-digit', minute: '2-digit' })
}

function isOnline(p: Parent): boolean {
  if (!p.last_activity_at) return false
  return Date.now() - new Date(p.last_activity_at).getTime() < 5 * 60 * 1000
}

function timeAgo(ts: string | null, t: TFunction, locale: Locale): string {
  if (!ts) return t('admin.members.never')
  const mins = Math.floor((Date.now() - new Date(ts).getTime()) / 60000)
  if (mins < 1) return t('admin.members.justNow')
  if (mins < 60) return t('admin.members.minsAgo', { n: mins })
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t('admin.members.hoursAgo', { n: hours })
  const days = Math.floor(hours / 24)
  if (days < 30) return t('admin.members.daysAgo', { n: days })
  return new Date(ts).toLocaleDateString(dateTag(locale, 'en-GB'), { day: 'numeric', month: 'short', year: 'numeric' })
}

function isUnread(p: Parent): boolean {
  if (!p.last_activity_at) return false
  if (!p.activity_reviewed_at) return true
  return new Date(p.last_activity_at).getTime() > new Date(p.activity_reviewed_at).getTime()
}

function MemberEditPanel({ parent, holderReady }: { parent: any; holderReady: boolean }) {
  const t = useT()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const [emailVal, setEmailVal] = useState(parent.email || '')
  const [phoneVal, setPhoneVal] = useState(parent.phone || '')
  const [pending, setPending] = useState<{ id: string; field: 'email' | 'phone'; sent_to: string } | null>(null)
  const [code, setCode] = useState('')
  const [forceField, setForceField] = useState<'email' | 'phone' | null>(null)
  const [reason, setReason] = useState('')

  const [a1, setA1] = useState(parent.address_line1 || '')
  const [a2, setA2] = useState(parent.address_line2 || '')
  const [city, setCity] = useState(parent.city || '')
  const [stateV, setStateV] = useState(parent.state || '')
  const [zip, setZip] = useState(parent.zip_code || '')

  const [studentEdits, setStudentEdits] = useState<Record<string, { name: string; dob: string }>>(() => {
    const o: Record<string, { name: string; dob: string }> = {}
    for (const s of parent.students || []) o[s.id] = { name: s.full_name || '', dob: (s.date_of_birth || '').slice(0, 10) }
    return o
  })
  // A swimmer added after this panel mounted has no entry above (found
  // 2026-10-15): its boxes showed blank, and editing only its birthday stored
  // { dob } with no name, so saving threw on name.trim() and did nothing.
  // Unedited rows read the swimmer's own values instead.
  const editOf = (s: Pick<Student, 'id' | 'full_name' | 'date_of_birth'>): { name: string; dob: string } =>
    studentEdits[s.id] ?? { name: s.full_name || '', dob: (s.date_of_birth || '').slice(0, 10) }

  const post = async (body: any) => {
    const res = await fetch('/api/admin/members/contact-change', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => null)
    if (!res) return { ok: false, j: { code: 'network' } as any }
    const j = await res.json().catch(() => ({}))
    return { ok: res.ok, j }
  }
  // The route's words are English; each case the desk meets has ours, in the
  // admin's language (found 2026-10-08: "Incorrect code." on a Chinese screen).
  // An unknown code gets the action's own generic message, never the English.
  const contactErr = (j: any, fallbackKey: string) => {
    const key = CONTACT_ERROR_KEYS[String(j?.code || '')]
    return key ? t(key) : t(fallbackKey)
  }
  const flash = (m: string) => { setMsg(m); setErr(null); setTimeout(() => setMsg(null), 4000) }

  const requestCode = async (field: 'email' | 'phone') => {
    setBusy(true); setErr(null); setMsg(null)
    const { ok, j } = await post({ action: 'request_code', parent_id: parent.id, field, new_value: field === 'email' ? emailVal : phoneVal })
    setBusy(false)
    if (!ok) {
      if (j.error === 'no_channel') { setErr(t(field === 'email' ? 'admin.members.err.noChannelPhone' : 'admin.members.err.noChannelEmail')); setForceField(field) }
      else setErr(contactErr(j, 'admin.members.err.sendCode'))
      return
    }
    setPending({ id: j.request_id, field, sent_to: j.sent_to })
    setCode('')
    flash(j.delivered ? t('admin.members.codeSentFlash', { to: j.sent_to ?? '' }) : t('admin.members.codeSentFlashDelayed', { to: j.sent_to ?? '' }))
  }

  const confirmCode = async () => {
    if (!pending) return
    setBusy(true); setErr(null)
    const { ok, j } = await post({ action: 'confirm', request_id: pending.id, code })
    setBusy(false)
    if (!ok) { setErr(contactErr(j, 'admin.members.err.confirmFailed') + (j.attempts_left != null ? ' ' + t('admin.members.attemptsLeft', { n: j.attempts_left }) : '')); return }
    if (pending.field === 'email') { parent.email = j.new_value; setEmailVal(j.new_value) }
    else { parent.phone = j.new_value; setPhoneVal(j.new_value) }
    setPending(null); setCode('')
    flash(pending.field === 'email' ? t('admin.members.emailUpdated') : t('admin.members.phoneUpdated'))
    router.refresh()
  }

  const forceUpdate = async () => {
    if (!forceField) return
    setBusy(true); setErr(null)
    const { ok, j } = await post({ action: 'force_update', parent_id: parent.id, field: forceField, new_value: forceField === 'email' ? emailVal : phoneVal, reason })
    setBusy(false)
    if (!ok) { setErr(contactErr(j, 'admin.members.err.overrideFailed')); return }
    if (forceField === 'email') { parent.email = j.new_value; setEmailVal(j.new_value) }
    else { parent.phone = j.new_value; setPhoneVal(j.new_value) }
    setForceField(null); setReason('')
    flash(t('admin.members.overrideDone'))
    router.refresh()
  }

  const saveAddress = async () => {
    setBusy(true); setErr(null)
    const { ok, j } = await post({ action: 'direct_update', target: 'parent', id: parent.id, fields: { address_line1: a1, address_line2: a2, city, state: stateV, zip_code: zip } })
    setBusy(false)
    if (!ok) { setErr(contactErr(j, 'admin.members.err.saveFailed')); return }
    parent.address_line1 = a1.trim() || null; parent.address_line2 = a2.trim() || null
    parent.city = city.trim() || null; parent.state = stateV.trim() || null; parent.zip_code = zip.trim() || null
    flash(t('admin.members.addressSaved'))
    router.refresh()
  }

  // One button for every swimmer (owner, 2026-10-14): saves only the rows
  // that changed, one request each, and says which failed.
  const saveStudents = async () => {
    const changed = (parent.students || []).filter((s: any) => {
      const e = studentEdits[s.id]
      return e && ((e.name ?? '').trim() !== (s.full_name || '') || (e.dob || '') !== (s.date_of_birth || '').slice(0, 10))
    })
    if (changed.length === 0) { flash(t('admin.members.noStudentChanges')); return }
    setBusy(true); setErr(null)
    const failed: string[] = []
    for (const s of changed) {
      const e = editOf(s)
      const { ok, j } = await post({ action: 'direct_update', target: 'student', id: s.id, fields: { full_name: e.name, date_of_birth: e.dob } })
      if (!ok) { failed.push(`${e.name.trim() || s.full_name}: ${contactErr(j, 'admin.members.err.saveFailed')}`); continue }
      s.full_name = e.name.trim(); s.date_of_birth = e.dob || null
    }
    setBusy(false)
    if (failed.length) setErr(failed.join(' · '))
    if (changed.length > failed.length) flash(t('admin.members.studentsSaved', { n: changed.length - failed.length }))
    router.refresh()
  }

  // "This swimmer is the parent" (F15). The box shows what the birthday card
  // will do (lib/account-holder.ts accountHolderOf): ticked for the swimmer
  // marked true, or for the one the name match picks when nobody is marked.
  // Ticking marks them true (the family's other true becomes false);
  // unticking marks them false, which also overrides a name match. Saved at
  // once, on its own.
  const [marks, setMarks] = useState<Record<string, boolean>>(() => {
    const o: Record<string, boolean> = {}
    for (const s of (parent.students || []) as Student[]) if (typeof s.is_account_holder === 'boolean') o[s.id] = s.is_account_holder
    return o
  })
  const todayLA = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
  const activeFamily = ((parent.students || []) as Student[]).filter(s => s.is_active !== false)
    .map(s => ({ id: s.id, full_name: s.full_name, date_of_birth: s.date_of_birth, is_account_holder: marks[s.id] ?? null }))
  const holder = accountHolderOf(activeFamily, parent.first_name, parent.last_name, todayLA)
  const holderByName = !!holder && marks[holder] !== true
  const saveHolder = async (studentId: string, value: boolean) => {
    setBusy(true); setErr(null)
    const { ok, j } = await post({ action: 'set_account_holder', parent_id: parent.id, student_id: studentId, value })
    setBusy(false)
    if (!ok) { setErr(contactErr(j, 'admin.members.err.saveFailed')); return }
    setMarks(prev => {
      const n = { ...prev }
      if (value) for (const id of Object.keys(n)) if (n[id] === true) n[id] = false
      n[studentId] = value
      return n
    })
    flash(t('admin.members.holderSaved'))
    router.refresh()
  }

  const inputCls = 'w-full bg-[#0d1729] border border-[#1e3a6e] rounded px-2 py-1.5 text-sm text-white'
  const goldBtn = 'bg-[#c9a84c] text-[#1a2744] font-bold text-xs px-3 py-1.5 rounded disabled:opacity-40'
  const ghostBtn = 'border border-[#1e3a6e] text-gray-300 font-semibold text-xs px-3 py-1.5 rounded disabled:opacity-40'
  const label = 'text-gray-500 text-xs uppercase tracking-wider mb-1'

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="text-xs text-gray-400 hover:text-[#c9a84c]">&#9998; {t('admin.members.editDetails')}</button>
    )
  }

  return (
    <div className="border border-[#1e3a6e] rounded-lg p-4 space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-[#c9a84c] text-xs uppercase tracking-wider font-bold">{t('admin.members.editDetails')}</p>
        <button onClick={() => { setOpen(false); setPending(null); setForceField(null); setErr(null) }} className="text-xs text-gray-400">{t('common.close')}</button>
      </div>
      {msg && <p className="text-green-400 text-xs">{msg}</p>}
      {err && <p className="text-red-400 text-xs">{err}</p>}

      <div className="space-y-3">
        <p className="text-gray-400 text-xs">{t('admin.members.contactHint')}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <p className={label}>{t('admin.members.emailLogin')}</p>
            <div className="flex gap-2">
              <input className={inputCls} value={emailVal} onChange={e => setEmailVal(e.target.value)} />
              <button className={ghostBtn} disabled={busy || emailVal === parent.email} onClick={() => requestCode('email')}>{t('admin.members.sendCode')}</button>
            </div>
            <p className="text-gray-500 text-[11px] mt-1">{t('admin.members.codeBySms')}</p>
          </div>
          <div>
            <p className={label}>{t('admin.members.phone')}</p>
            <div className="flex gap-2">
              <input className={inputCls} value={phoneVal} onChange={e => setPhoneVal(e.target.value)} />
              <button className={ghostBtn} disabled={busy || phoneVal === parent.phone} onClick={() => requestCode('phone')}>{t('admin.members.sendCode')}</button>
            </div>
            <p className="text-gray-500 text-[11px] mt-1">{t('admin.members.codeByEmail')}</p>
          </div>
        </div>

        {pending && (
          <div className="border border-[#c9a84c]/40 rounded p-3 space-y-2">
            <p className="text-gray-300 text-xs">{t('admin.members.codeSentPre')} <span className="text-[#c9a84c]">{pending.sent_to}</span> {t('admin.members.codeSentPost')}</p>
            <div className="flex gap-2 items-center">
              <input className={inputCls + ' max-w-[160px] tracking-[4px] text-center'} value={code} onChange={e => setCode(e.target.value)} placeholder="000000" maxLength={6} />
              <button className={goldBtn} disabled={busy || code.length < 6} onClick={confirmCode}>{t('admin.members.confirmChange')}</button>
              <button className={ghostBtn} disabled={busy} onClick={() => requestCode(pending.field)}>{t('admin.members.resend')}</button>
              <button className={ghostBtn} onClick={() => { setPending(null); setCode('') }}>{t('common.cancel')}</button>
            </div>
          </div>
        )}

        {forceField && (
          <div className="border border-red-500/40 rounded p-3 space-y-2">
            <p className="text-red-300 text-xs font-semibold">{t('admin.members.overrideTitle')}</p>
            <p className="text-gray-400 text-[11px]">{t('admin.members.overrideHint')}</p>
            <textarea className={inputCls} rows={2} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('admin.members.overridePlaceholder')} />
            <div className="flex gap-2">
              <button className={goldBtn} disabled={busy || reason.trim().length < 10} onClick={forceUpdate}>{t('admin.members.applyOverride')}</button>
              <button className={ghostBtn} onClick={() => { setForceField(null); setReason('') }}>{t('common.cancel')}</button>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-[#1e3a6e] pt-4 space-y-2">
        <p className={label}>{t('admin.members.address')}</p>
        <input className={inputCls} value={a1} onChange={e => setA1(e.target.value)} placeholder={t('admin.members.addressLine1')} />
        <input className={inputCls} value={a2} onChange={e => setA2(e.target.value)} placeholder={t('admin.members.addressLine2')} />
        <div className="grid grid-cols-3 gap-2">
          <input className={inputCls} value={city} onChange={e => setCity(e.target.value)} placeholder={t('admin.members.city')} />
          <input className={inputCls} value={stateV} onChange={e => setStateV(e.target.value)} placeholder={t('admin.members.state')} />
          <input className={inputCls} value={zip} onChange={e => setZip(e.target.value)} placeholder="ZIP" />
        </div>
        <button className={goldBtn} disabled={busy} onClick={saveAddress}>{t('admin.members.saveAddress')}</button>
      </div>

      {(parent.students || []).length > 0 && (
        <div className="border-t border-[#1e3a6e] pt-4 space-y-3">
          <p className={label}>{t('admin.members.swimmers')}</p>
          {(parent.students || []).map((s: any) => (
            <div key={s.id} className="flex flex-wrap gap-2 items-center">
              <input className={inputCls + ' max-w-[220px]'} value={editOf(s).name}
                onChange={e => setStudentEdits(p => ({ ...p, [s.id]: { ...(p[s.id] ?? editOf(s)), name: e.target.value } }))} />
              <input type="date" className={inputCls + ' max-w-[170px]'} value={editOf(s).dob}
                max={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })}
                onChange={e => setStudentEdits(p => ({ ...p, [s.id]: { ...(p[s.id] ?? editOf(s)), dob: e.target.value } }))} />
              {/* Adults only, as on the family's own form; by the saved birthday. */}
              {holderReady && s.is_active !== false && (isAdultOn(s.date_of_birth, todayLA) || holder === s.id) && (
                <label className="flex items-center gap-1.5 text-xs text-gray-300 cursor-pointer">
                  <input type="checkbox" checked={holder === s.id} disabled={busy}
                    onChange={e => saveHolder(s.id, e.target.checked)} className="accent-[#c9a84c]" />
                  {t('admin.members.isHolder')}
                  {holder === s.id && holderByName && <span className="text-gray-500">{t('admin.members.holderByName')}</span>}
                </label>
              )}
            </div>
          ))}
          <button className={goldBtn} disabled={busy} onClick={saveStudents}>{t('admin.members.saveStudents')}</button>
        </div>
      )}
    </div>
  )
}

function SdpPanel({ student }: { student: Student }) {
  const t = useT()
  const [legalName, setLegalName] = useState(student.legal_full_name || '')
  const [uci, setUci] = useState(student.uci_number || '')
  const [code, setCode] = useState(student.service_code || '')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const save = async () => {
    setSaving(true); setMsg(null)
    const res = await fetch('/api/admin/student-sdp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        student_id: student.id,
        legal_full_name: legalName,
        uci_number: uci,
        service_code: uci.trim() ? (code.trim() || '331') : code,
      }),
    })
    setSaving(false)
    if (res.ok) {
      setMsg('Saved')
      student.legal_full_name = legalName.trim() || null
      student.uci_number = uci.trim() || null
      student.service_code = uci.trim() ? (code.trim() || '331') : (code.trim() || null)
      if (uci.trim() && !code.trim()) setCode('331')
      setTimeout(() => setMsg(null), 2000)
    } else {
      setMsg('Save failed')
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-gray-500 text-xs">{t('admin.members.sdp.hint')}</p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <p className="text-gray-500 text-[10px] uppercase tracking-wider mb-1">{t('admin.members.sdp.legalName')}</p>
          <input value={legalName} onChange={e => setLegalName(e.target.value)} placeholder={t('admin.members.sdp.legalNamePlaceholder')}
            className="w-full bg-[#111d38] border border-[#1e3a6e] rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-[#c9a84c]" />
        </div>
        <div>
          <p className="text-gray-500 text-[10px] uppercase tracking-wider mb-1">{t('admin.members.sdp.uci')}</p>
          <input value={uci} onChange={e => setUci(e.target.value)} placeholder={t('admin.members.sdp.uciPlaceholder')}
            className="w-full bg-[#111d38] border border-[#1e3a6e] rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-[#c9a84c]" />
        </div>
        <div>
          <p className="text-gray-500 text-[10px] uppercase tracking-wider mb-1">{t('admin.members.sdp.serviceCode')}</p>
          <input value={code} onChange={e => setCode(e.target.value)} placeholder={t('admin.members.sdp.serviceCodePlaceholder')}
            className="w-full bg-[#111d38] border border-[#1e3a6e] rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-[#c9a84c]" />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving}
          className="bg-[#c9a84c] hover:bg-[#b8963e] disabled:opacity-50 text-[#111d38] text-xs font-semibold px-4 py-2 rounded-lg transition-all">
          {saving ? t('admin.members.sdp.saving') : t('admin.members.sdp.save')}
        </button>
        {msg && <span className={`text-xs ${msg === 'Saved' ? 'text-green-400' : 'text-red-400'}`}>{msg === 'Saved' ? t('admin.members.sdp.saved') : t('admin.members.sdp.saveFailed')}</span>}
      </div>
    </div>
  )
}

/* Staff can add a swimmer to any family, with no limit -- the three-swimmer
   cap is only for what a parent adds themselves (owner, 2026-09-29). */
function AddStudentForm({ parentId, onAdded }: { parentId: string; onAdded: (s: Student) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [dob, setDob] = useState('')
  const [gender, setGender] = useState<'' | 'male' | 'female'>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })

  async function save() {
    if (!name.trim() || !dob || saving) return
    setSaving(true); setError(null)
    const res = await fetch('/api/admin/students/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: parentId, full_name: name.trim(), date_of_birth: dob, gender: gender || null }),
    }).catch(() => null)
    const data = res ? await res.json().catch(() => ({})) : {}
    setSaving(false)
    if (!res || !res.ok || !data.student) {
      const key = CONTACT_ERROR_KEYS[String(data.code || '')]
      setError(!res ? t('admin.members.err.network') : t(key || 'admin.members.err.notAdded'))
      return
    }
    onAdded(data.student)
    setName(''); setDob(''); setGender(''); setOpen(false)
  }

  if (!open) return (
    <button type="button" onClick={() => setOpen(true)}
      className="mt-2 w-full py-2 rounded-lg border border-dashed border-[#1e3a6e] text-gray-400 text-xs font-semibold hover:border-[#c9a84c]/50 hover:text-[#c9a84c] transition-all">
      + {t('admin.members.addStudent')}
    </button>
  )
  return (
    <div className="mt-2 bg-[#0d1529] rounded-lg p-3 space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input value={name} onChange={e => setName(e.target.value)} placeholder={t('admin.members.fullName')} maxLength={80}
          className="w-full bg-[#111d38] border border-[#1e3a6e] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#c9a84c]" />
        <input type="date" value={dob} max={today} onChange={e => setDob(e.target.value)} aria-label={t('admin.members.dob')} title={t('admin.members.dobRequired')}
          className="w-full bg-[#111d38] border border-[#1e3a6e] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#c9a84c]" />
      </div>
      {/* Boy or girl (owner, 2026-10-29): optional for the desk; the family's
          app card asks if it is left empty. */}
      <div role="radiogroup" aria-label={t('admin.members.gender')} className="flex gap-2">
        {([['male', t('admin.members.genderMale')], ['female', t('admin.members.genderFemale')]] as const).map(([v, label]) => (
          <button key={v} type="button" role="radio" aria-checked={gender === v} onClick={() => setGender(gender === v ? '' : v)}
            className={`flex-1 py-2 rounded-lg border text-xs font-semibold ${gender === v ? 'border-[#c9a84c] text-[#c9a84c] bg-[#c9a84c]/10' : 'border-[#1e3a6e] text-gray-400'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-gray-500 text-[11px]">{t('admin.members.addStudentHint')}</p>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => { setOpen(false); setError(null) }} disabled={saving}
          className="px-3 py-2 rounded-lg border border-[#1e3a6e] text-gray-400 text-xs">{t('common.cancel')}</button>
        <button type="button" onClick={save} disabled={!name.trim() || !dob || saving}
          className="flex-1 py-2 rounded-lg bg-[#c9a84c] text-[#111d38] text-xs font-semibold disabled:opacity-50">
          {saving ? t('admin.members.adding') : t('admin.members.addStudent')}
        </button>
      </div>
    </div>
  )
}

function CopyButton({ value }: { value: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  function handleCopy() {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <button
      onClick={handleCopy}
      className="tap-auto ml-2 p-1.5 -m-1.5 ml-1 inline-flex items-center justify-center text-gray-500 hover:text-[#c9a84c] transition-colors flex-shrink-0"
      title={t('admin.members.copy')}
    >
      {copied
        ? <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5 text-green-400" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 00-1.414 0L8 12.586 4.707 9.293a1 1 0 00-1.414 1.414l4 4a1 1 0 001.414 0l8-8a1 1 0 000-1.414z" clipRule="evenodd" /></svg>
        : <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M8 3a1 1 0 011-1h2a1 1 0 110 2H9a1 1 0 01-1-1z"/><path d="M6 3a2 2 0 00-2 2v11a2 2 0 002 2h8a2 2 0 002-2V5a2 2 0 00-2-2 3 3 0 01-3 3H9a3 3 0 01-3-3z"/></svg>
      }
    </button>
  )
}

type Deactivation = { at: string | null; by: string | null }

export default function AdminMembersClient({ parents: initialParents, deactivations = {}, holderReady = false, appSeen = {} }: { parents: Parent[]; deactivations?: Record<string, Deactivation>; holderReady?: boolean; appSeen?: Record<string, string> }) {
  const t = useT()
  const locale = useLocale()
  // Deactivate / reactivate a swimmer (owner, 2026-10-09): who and when, and
  // which row is asking "are you sure?".
  const [offInfo, setOffInfo] = useState<Record<string, Deactivation>>(deactivations)
  const [confirmingActive, setConfirmingActive] = useState<string | null>(null)
  const [activeBusy, setActiveBusy] = useState<string | null>(null)
  const supabase = createClient()
  const [search, setSearch] = useState('')
  // App / sign-in filter (owner, 2026-12-09): who has the phone app, who
  // has not, who has never signed in at all.
  const [now] = useState(() => Date.now())
  const [show, setShow] = useState<'all' | 'app' | 'noApp' | 'never'>('all')
  const [alertMsg, setAlertMsg] = useState<string | null>(null)

  useEffect(() => {
    const id = setInterval(async () => {
      // Only families active since the last poll (with room to spare): a read
      // of every family stopped at 1,000, so the rest never refreshed (found
      // 2026-10-08). Anyone who did nothing has nothing to update.
      const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
      const { data } = await supabase
        .from('parents')
        .select('id, last_activity_at')
        .gte('last_activity_at', since)
        .order('id')
      if (data) {
        const m = new Map(data.map((r: any) => [r.id, r.last_activity_at]))
        setParents(prev => prev.map(p => m.has(p.id) ? { ...p, last_activity_at: m.get(p.id) ?? p.last_activity_at } : p))
      }
    }, 60 * 1000)
    return () => clearInterval(id)
  }, [supabase])
  const [studentBookings, setStudentBookings] = useState<Record<string, { upcoming: Booking[]; past: Booking[]; loaded: boolean; attError?: boolean }>>({})
  const [expandedBookings, setExpandedBookings] = useState<Record<string, 'upcoming' | 'past' | 'notes' | 'sdp' | null>>({})
  /* Which row is asking "mark absent?" / "mark checked in?", and which way.
     The confirm used to flip whatever the row was, whichever pill was pressed:
     pressing "Checked in" on a checked-in lesson and then "Yes" marked it
     absent and deleted the check-in (found 2026-10-08). */
  const [confirmingAttendance, setConfirmingAttendance] = useState<{ id: string; to: boolean } | null>(null)
  const [noteCounts, setNoteCounts] = useState<Record<string, number>>({})

  useEffect(() => {
    fetch('/api/admin/student-notes?counts=1')
      .then(r => r.json())
      .then(d => setNoteCounts(d.counts || {}))
      .catch(() => {})
  }, [])

  async function loadStudentBookings(studentId: string) {
    // A list whose attendance could not be read is read again on the next open.
    if (studentBookings[studentId]?.loaded && !studentBookings[studentId]?.attError) return
    const today = getTodayLA()
    // Paged, and the sessions read in chunks (found 2026-10-15): a swimmer's
    // whole history in one request stopped at 1,000 rows, and all its session
    // ids in one .in() grew past what the API takes.
    const { data: rawBookings } = await allRows(() => supabase
      .from('bookings')
      .select('id, status, student_id, class_session_id, lesson_group_id')
      .eq('student_id', studentId)
      // A cart item, an unpaid checkout or an invitation the partner has not
      // accepted is not a lesson yet, but was listed (and markable) as one
      // (found 2026-10-04).
      .not('status', 'in', '(cancelled,in_cart,pending_payment,pending_partner)')
      .order('id'))
    if (!rawBookings || rawBookings.length === 0) {
      setStudentBookings(prev => ({ ...prev, [studentId]: { upcoming: [], past: [], loaded: true } }))
      return
    }
    const sessionIds = [...new Set(rawBookings.map((b: any) => b.class_session_id).filter(Boolean))] as string[]
    const { data: sessions } = await allRowsIn(sessionIds, chunk => supabase
      .from('class_sessions')
      .select('id, session_date, start_time, end_time, course_types(id, name), coaches(first_name)')
      .in('id', chunk)
      .order('id'))
    const sessionMap: Record<string, any> = {}
    for (const s of sessions || []) {
      const ct = Array.isArray((s as any).course_types) ? (s as any).course_types[0] : (s as any).course_types
      const coach = Array.isArray((s as any).coaches) ? (s as any).coaches[0] : (s as any).coaches
      sessionMap[s.id] = { ...s, ct, coach }
    }
    const bookings: Booking[] = rawBookings
      .map((b: any) => {
        const cs = sessionMap[b.class_session_id]
        if (!cs) return null
        return { id: b.id, session_date: cs.session_date, start_time: cs.start_time, end_time: cs.end_time, course_name: cs.ct?.name || '', course_type_id: cs.ct?.id || null, coach_name: cs.coach?.first_name || '', status: b.status, student_id: b.student_id, class_session_id: b.class_session_id, lesson_group_id: b.lesson_group_id }
      })
      .filter(Boolean) as Booking[]
    // A 60-minute lesson is two linked bookings. Every other screen shows it as
    // ONE row, so this page must too — and the row has to make clear the family
    // booked a full hour, not a lesson that merely runs long. Attendance still
    // works off the first half's id; the server cascades to the sibling.
    const mergeHours = (list: Booking[]): Booking[] => {
      const byGroup: Record<string, Booking[]> = {}
      const out: Booking[] = []
      for (const b of list) {
        if (!b.lesson_group_id) { out.push(b); continue }
        ;(byGroup[b.lesson_group_id] ||= []).push(b)
      }
      for (const halves of Object.values(byGroup)) {
        if (halves.length === 1) { out.push(halves[0]); continue }
        const sorted = [...halves].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
        out.push({ ...sorted[0], end_time: sorted[sorted.length - 1].end_time, is_hour: true })
      }
      return out
    }
    const merged = mergeHours(bookings)
    const nowMin = getNowMinutesLA()
    const isPast = (b: Booking) => {
      if (b.session_date < today) return true
      if (b.session_date > today) return false
      const [eh, em] = b.end_time.split(':').map(Number)
      return (eh * 60 + em) <= nowMin
    }
    const upcoming = merged.filter(b => !isPast(b)).sort((a, b) => a.session_date.localeCompare(b.session_date))
    let past = merged.filter(isPast).sort((a, b) => b.session_date.localeCompare(a.session_date))
    // 100 ids per request, as the parent dashboard does (found 2026-10-15):
    // every past lesson in one URL grew until the request failed, and a failed
    // read showed every lesson as absent -- inviting the desk to "correct"
    // attendance that was right. A failure now says so and hides the pills.
    let attError = false
    if (past.length > 0) {
      const checkedInSet = new Set<string>()
      for (let i = 0; i < past.length && !attError; i += 100) {
        const ids = past.slice(i, i + 100).map(b => b.id).join(',')
        const res = await fetch('/api/admin/attendance?booking_ids=' + ids).catch(() => null)
        const json = res && res.ok ? await res.json().catch(() => null) : null
        if (!json || !Array.isArray(json.checkedInBookingIds)) { attError = true; break }
        for (const id of json.checkedInBookingIds as string[]) checkedInSet.add(id)
      }
      past = past.map(b => ({ ...b, checked_in: checkedInSet.has(b.id) }))
    }
    setStudentBookings(prev => ({ ...prev, [studentId]: { upcoming, past, loaded: true, attError } }))
  }

  function toggleStudentBookings(studentId: string, type: 'upcoming' | 'past') {
    loadStudentBookings(studentId)
    setExpandedBookings(prev => ({ ...prev, [studentId]: prev[studentId] === type ? null : type }))
  }

  function toggleStudentNotes(studentId: string) {
    const cur = expandedBookings[studentId]
    setExpandedBookings(prev => ({ ...prev, [studentId]: cur === 'notes' ? null : 'notes' }))
  }

  async function setAttendance(studentId: string, booking: Booking, checkedIn: boolean) {
    const res = await fetch('/api/admin/attendance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: booking.id,
        student_id: booking.student_id,
        class_session_id: booking.class_session_id,
        checked_in: checkedIn,
      }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      setAlertMsg((checkedIn ? t('admin.members.err.markCheckedIn') : t('admin.members.err.markAbsent')) + ' ' + (data.error || res.statusText))
      return
    }
    setStudentBookings(prev => {
      const sb = prev[studentId]
      if (!sb) return prev
      return {
        ...prev,
        [studentId]: {
          ...sb,
          // A 60-minute lesson is two linked bookings and the server toggles BOTH.
          // Mirror that locally, or the sibling row keeps its old state until a
          // reload and the operator thinks the cascade failed.
          // Only this swimmer's halves, as on the server.
          past: sb.past.map(b => (b.id === booking.id || (booking.lesson_group_id && b.lesson_group_id === booking.lesson_group_id && b.student_id === booking.student_id)) ? { ...b, checked_in: checkedIn } : b),
        },
      }
    })
    setConfirmingAttendance(null)
  }
  const [expanded, setExpanded] = useState<string | null>(null)
  const [parents, setParents] = useState<Parent[]>(initialParents)

  async function setStudentActive(parentId: string, student: Student, active: boolean) {
    setActiveBusy(student.id)
    try {
      const res = await fetch('/api/admin/students/active', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: student.id, active }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (d.code === 'busy') {
          // Only what is actually in the way: "still has 0 lessons" reads as a bug.
          const items = [
            d.lessons ? t('admin.members.busyLessons', { n: d.lessons }) : '',
            d.fixed ? t('admin.members.busyFixed', { n: d.fixed }) : '',
            d.team ? t('admin.members.busyTeam') : '',
          ].filter(Boolean).join(t('admin.members.listSep'))
          setAlertMsg(t('admin.members.deactivateBusy', { name: student.full_name, items }))
        } else {
          setAlertMsg(t('admin.members.activeFailed'))
        }
        return
      }
      setParents(prev => prev.map(p => p.id !== parentId ? p : { ...p, students: p.students.map(st => st.id === student.id ? { ...st, is_active: active } : st) }))
      setOffInfo(prev => {
        const next = { ...prev }
        if (active) delete next[student.id]
        else next[student.id] = { at: d.deactivated_at ?? new Date().toISOString(), by: d.deactivated_by_name ?? null }
        return next
      })
    } catch {
      setAlertMsg(t('admin.members.activeFailed'))
    } finally {
      setActiveBusy(null)
      setConfirmingActive(null)
    }
  }

  async function markReviewed(parentId: string) {
    await fetch('/api/admin/parents/mark-reviewed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: parentId }),
    })
    setParents(prev => prev.map(p => p.id === parentId ? { ...p, activity_reviewed_at: new Date().toISOString() } : p))
  }

  // Phone too, digits only on both sides, so "(714) 555-0123", "714-555"
  // and "7145550123" all find the same family; from 3 digits, so a name with a
  // stray digit does not match every phone number (found 2026-10-08).
  const searchDigits = search.replace(/\D/g, '')
  const hasApp = (p: Parent) => p.id in appSeen
  const neverIn = (p: Parent) => !p.last_login_at && !p.last_activity_at
  const shown = (p: Parent) => show === 'all' || (show === 'app' ? hasApp(p) : show === 'noApp' ? !hasApp(p) : neverIn(p))
  const filtered = parents.filter(p => shown(p)).filter(p =>
    (p.first_name + ' ' + p.last_name + ' ' + p.email).toLowerCase().includes(search.toLowerCase()) ||
    p.students.some(s => s.full_name.toLowerCase().includes(search.toLowerCase())) ||
    (searchDigits.length >= 3 && String(p.phone || '').replace(/\D/g, '').includes(searchDigits))
  )

  // Newest first by whichever happened last: an admin opening the family
  // (activity_reviewed_at, stamped on every open) or the family signing in
  // (last_login_at, written at the moment of login only, not on every page
  // view). Owner, 2026-10-08. Unread families get no separate priority; their
  // red dot is the reminder. Families with neither sort by first name.
  const touchedAt = (p: Parent) => Math.max(
    p.activity_reviewed_at ? new Date(p.activity_reviewed_at).getTime() : 0,
    p.last_login_at ? new Date(p.last_login_at).getTime() : 0,
  )
  const byRecent = (a: Parent, b: Parent) =>
    touchedAt(b) - touchedAt(a) || a.first_name.localeCompare(b.first_name)
  // The order is taken once, as the page opens, and held for the visit: the
  // family the admin just clicked moves to the top on the next visit, not out
  // from under the pointer now.
  const orderRef = useRef<Map<string, number> | null>(null)
  if (!orderRef.current) orderRef.current = new Map([...parents].sort(byRecent).map((p, i) => [p.id, i]))
  const rank = (p: Parent) => orderRef.current!.get(p.id) ?? Number.MAX_SAFE_INTEGER
  const sortedFiltered = [...filtered].sort((a, b) => rank(a) - rank(b) || byRecent(a, b))

  async function loadAllStudentsForParent(students: Student[]) {
    for (const s of students) {
      loadStudentBookings(s.id)
    }
  }

  async function toggleNewsletter(parentId: string, current: boolean) {
    const newVal = !current
    // The switch moves only once the server has saved it (found 2026-10-15).
    // It used to flip whatever the answer was, so a failed unsubscribe looked
    // done while the family kept getting the birthday marketing mail -- this
    // switch is their consent (lib/birthday.ts).
    const res = await fetch('/api/admin/parents/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: parentId, newsletter_subscribed: newVal }),
    }).catch(() => null)
    if (!res?.ok) { setAlertMsg(t('admin.members.err.newsletter')); return }
    setParents(prev => prev.map(p => p.id === parentId ? { ...p, newsletter_subscribed: newVal } : p))
  }

  return (
    <div>
      <AlertModal message={alertMsg} onClose={() => setAlertMsg(null)} />
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-white font-['Playfair_Display']">{t('admin.nav.members')}</h1>
        <p className="text-gray-400 mt-1">
          {t('admin.members.summary', { families: parents.length, students: parents.reduce((a, p) => a + p.students.filter(s => s.is_active !== false).length, 0) })}
        </p>
      </div>

      <div className="mb-6">
        <input
          type="text"
          placeholder={t('admin.members.searchPlaceholder')}
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full max-w-md bg-[#111d38] border border-[#1e3a6e] rounded-lg px-4 py-2.5 text-white text-sm focus:outline-none focus:border-[#c9a84c] transition-colors placeholder-gray-500"
        />
        <div className="flex flex-wrap gap-2 mt-3" role="group" aria-label={t('admin.members.app.filter')}>
          {([
            ['all', parents.length],
            ['app', parents.filter(hasApp).length],
            ['noApp', parents.filter(p => !hasApp(p)).length],
            ['never', parents.filter(neverIn).length],
          ] as const).map(([k, n]) => (
            <button key={k} type="button" onClick={() => setShow(k)} aria-pressed={show === k}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${show === k ? 'bg-[#c9a84c] text-[#0a1628] border-[#c9a84c]' : 'bg-transparent text-gray-300 border-[#1e3a6e] hover:border-[#c9a84c]'}`}>
              {t('admin.members.app.show.' + k)} · {n}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {sortedFiltered.map(parent => {
          const addressText = [
            parent.address_line1,
            parent.address_line2,
            [parent.city, parent.state, parent.zip_code].filter(Boolean).join(', ')
          ].filter(Boolean).join(', ')

          return (
            <div key={parent.id} className="bg-[#111d38] rounded-xl border border-[#1e3a6e] overflow-hidden">
              {/* Row header */}
              <button
                onClick={() => {
                  const next = expanded === parent.id ? null : parent.id
                  setExpanded(next)
                  if (next) {
                    loadAllStudentsForParent(parent.students)
                    // Every open is stamped: it is what puts this family at
                    // the top of the list next time (and clears the red dot).
                    markReviewed(parent.id)
                  }
                }}
                className="w-full flex items-center justify-between gap-3 p-4 sm:p-5 text-left hover:bg-[#1e3a6e]/30 transition-all"
              >
                {/* This row is an avatar, a name, a long email and three status items.
                    The card is overflow-hidden, so at phone width the right-hand
                    column was being cut off rather than wrapped -- the student count
                    and the expand arrow simply vanished. The email truncates now and
                    the last-seen stamp, the least useful of the three, drops out on
                    phones so the count and the arrow always survive. */}
                <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                  <div className="relative w-10 h-10 rounded-full bg-[#1e3a6e] flex items-center justify-center flex-shrink-0">
                    <span className="text-[#c9a84c] font-bold">{parent.first_name.charAt(0)}</span>
                    {isOnline(parent) && (
                      <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-green-500 border-2 border-[#111d38]" title={t('admin.members.onlineNow')} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-white font-medium truncate">{parent.first_name} {parent.last_name}</p>
                    <p className="text-gray-400 text-sm truncate">{parent.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  {hasApp(parent)
                    ? <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${now - new Date(appSeen[parent.id] || 0).getTime() < 60 * 86400000 ? 'bg-green-500/15 text-green-400' : 'bg-gray-500/15 text-gray-400'}`}
                        title={t('admin.members.app.lastOpened', { when: timeAgo(appSeen[parent.id] || null, t, locale) })}>
                        {t('admin.members.app.on')}<span className="hidden sm:inline"> · {timeAgo(appSeen[parent.id] || null, t, locale)}</span>
                      </span>
                    : <span className="hidden sm:inline text-[11px] text-gray-500 whitespace-nowrap">{t('admin.members.app.none')}</span>}
                  {isUnread(parent) && (
                    <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0" title={t('admin.members.newActivity')} />
                  )}
                  <span className={`hidden sm:inline text-xs ${isOnline(parent) ? 'text-green-400' : 'text-gray-500'}`}>{isOnline(parent) ? t('admin.members.online') : timeAgo(parent.last_activity_at, t, locale)}</span>
                  <span className="text-gray-500 text-sm whitespace-nowrap">{(() => {
                    const on = parent.students.filter(s => s.is_active !== false).length
                    const off = parent.students.length - on
                    return (on !== 1 ? t('admin.members.studentCountPlural', { n: on }) : t('admin.members.studentCount', { n: on })) + (off ? ' · ' + t('admin.members.inactiveCount', { n: off }) : '')
                  })()}</span>
                  <span className="text-gray-500">{expanded === parent.id ? '▲' : '▼'}</span>
                </div>
              </button>

              {/* Expanded content */}
              {expanded === parent.id && (
                <div className="border-t border-[#1e3a6e] p-5 space-y-4">
                  {/* Row 1: Email, Phone, Address */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.email')}</p>
                      <div className="flex items-center">
                        <p className="text-gray-300 text-sm">{parent.email}</p>
                        <CopyButton value={parent.email} />
                      </div>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.phone')}</p>
                      <div className="flex items-center">
                        <p className="text-gray-300 text-sm">{parent.phone || '—'}</p>
                        {parent.phone && <CopyButton value={parent.phone} />}
                      </div>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.address')}</p>
                      {addressText ? (
                        <div className="flex items-start">
                          <p className="text-gray-300 text-sm leading-relaxed min-w-0 break-words">
                            {[parent.address_line1, parent.address_line2, [parent.city, parent.state, parent.zip_code].filter(Boolean).join(', ')].filter(Boolean).join(', ')}
                          </p>
                          <span className="mt-0.5"><CopyButton value={addressText} /></span>
                        </div>
                      ) : (
                        <p className="text-gray-300 text-sm">—</p>
                      )}
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.lastLogin')}</p>
                      <p className="text-gray-300 text-sm">{formatDateTime(parent.last_login_at, locale)}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    {/* What this family sees on their home page: cards, points,
                        make-up vouchers, fixed classes, upcoming lessons. */}
                    <a href={`/admin/members/${parent.id}`}
                      className="text-xs font-semibold rounded-lg px-3 py-1.5 bg-[#c9a84c] text-[#111d38] hover:opacity-90">
                      {t('admin.members.parentView')}
                    </a>
                    <MemberEditPanel parent={parent} holderReady={holderReady} />
                  </div>

                  {/* Row 2: Registered, Terms Accepted, Photo Release, Newsletter */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 border-t border-[#1e3a6e]/40 pt-4">
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.registered')}</p>
                      <p className="text-gray-300 text-sm">{formatDate(parent.registered_at, locale)}</p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.termsAccepted')}</p>
                      <p className="text-sm">
                        {parent.terms_accepted_at
                          ? <span className="text-green-400">✓ {formatDateTime(parent.terms_accepted_at, locale)}</span>
                          : <span className="text-red-400">✗ {t('admin.members.notAccepted')}</span>
                        }
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.photoRelease')}</p>
                      <p className="text-gray-300 text-sm">
                        {parent.media_release_accepted
                          ? <span className="text-green-400">✓ {formatDateTime(parent.media_release_at, locale)}{parent.media_release_version ? ' · ' + t('admin.members.mediaVersion', { v: parent.media_release_version }) : ''}</span>
                          : parent.media_release_at
                            // Turned off on My Account (2026-10-22): when.
                            ? <span className="text-red-400">✗ {t('admin.members.mediaWithdrawn', { date: formatDateTime(parent.media_release_at, locale) })}</span>
                            : <span className="text-red-400">✗ {t('admin.members.notAccepted')}</span>
                        }
                      </p>
                    </div>
                    {parent.deletion_requested_at && (
                      <div>
                        <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.deletionRequested')}</p>
                        <p className="text-red-400 text-sm">{formatDateTime(parent.deletion_requested_at, locale)}</p>
                        <p className="text-gray-500 text-xs mt-1">{t('admin.members.deletionHint')}</p>
                      </div>
                    )}
                    <div>
                      <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">{t('admin.members.newsletter')}</p>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => toggleNewsletter(parent.id, parent.newsletter_subscribed)}
                          className={`tap-auto relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
                            parent.newsletter_subscribed ? 'bg-green-500' : 'bg-gray-600'
                          }`}
                        >
                          <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                            parent.newsletter_subscribed ? 'translate-x-5' : 'translate-x-0'
                          }`} />
                        </button>
                        <span className="text-sm text-gray-400">
                          {parent.newsletter_subscribed ? t('admin.members.subscribed') : t('admin.members.notSubscribed')}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Medical answers and the emergency contact (owner, 2026-10-22). */}
                  <AdminSafetyInfo parentId={parent.id} />

                  {/* Tokens */}
                  <ParentPointsSection parentId={parent.id} />

                  {/* Students */}
                  <div>
                    <p className="text-gray-500 text-xs uppercase tracking-wider mb-3">{t('admin.members.students')}</p>
                    <div className="space-y-2">
                      {parent.students.map(student => {
                        const sb = studentBookings[student.id]
                        const expandedType = expandedBookings[student.id]
                        const displayList = expandedType === 'upcoming' ? sb?.upcoming : expandedType === 'past' ? sb?.past : []
                        return (
                          <div key={student.id} className="bg-[#0d1529] rounded-lg overflow-hidden">
                            {/* Identity on the left, a level pill and four buttons on the
                                right, in one unwrapping row inside an overflow-hidden card:
                                at phone width the row wanted ~460px in a 270px box, so
                                History, Notes and SDP were cut away with no scrollbar and
                                no sign they existed. Both halves wrap now. */}
                            <div className="flex flex-wrap items-center gap-3 p-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-7 h-7 rounded-full bg-[#1e3a6e] flex items-center justify-center">
                                  <span className="text-[#c9a84c] text-xs font-bold">{student.full_name.charAt(0)}</span>
                                </div>
                                <div className="min-w-0">
                                  <p className="text-white text-sm truncate">
                                    {student.full_name}
                                    {/* A deactivated swimmer is hidden from the parent's pages but was
                                        listed here exactly like an active one. */}
                                    {student.is_active === false && (
                                      <span className="ml-2 align-middle text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-400/30">{t('admin.members.inactive')}</span>
                                    )}
                                  </p>
                                  <p className="text-gray-500 text-xs">
                                    {student.date_of_birth
                                      ? `${localDate(student.date_of_birth).toLocaleDateString(dateTag(locale, 'en-US'), { month: 'short', day: 'numeric', year: 'numeric' })} · ${calcAge(student.date_of_birth, t)}`
                                      : t('admin.members.noBirthday')
                                    }
                                  </p>
                                  {student.added_by_parent && (
                                    <p className="text-[#c9a84c] text-[10px] mt-0.5">
                                      {t('admin.members.addedByParent')}{student.created_at ? ' · ' + formatDate(student.created_at, locale) : ''}
                                    </p>
                                  )}
                                  {student.is_active === false && offInfo[student.id]?.at && (
                                    <p className="text-red-300/80 text-[10px] mt-0.5">
                                      {t('admin.members.deactivatedOn', { date: formatDate(offInfo[student.id].at!, locale) })}
                                      {offInfo[student.id].by ? ' · ' + t('admin.members.deactivatedBy', { name: offInfo[student.id].by! }) : ''}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 sm:ml-4">
                                <span className={`text-xs px-2 py-1 rounded-full ${student.current_level ? (LEVEL_COLORS[student.current_level] || 'bg-gray-700 text-gray-300') : 'bg-gray-700/50 text-gray-400 italic'}`}>
                                  {student.current_level ? `L${student.current_level} ${LEVEL_NAMES[student.current_level] ? t(`level.${student.current_level}.name`) : ''}` : t('dash.pendingAssessment')}
                                </span>
                                <button
                                  onClick={() => toggleStudentBookings(student.id, 'upcoming')}
                                  className={`text-xs px-2 py-1 rounded-full border transition-all ${expandedType === 'upcoming' ? 'border-[#c9a84c] bg-[#c9a84c]/20 text-[#c9a84c]' : 'border-[#1e3a6e] text-gray-500 hover:border-[#c9a84c]/40'}`}
                                >{t('admin.members.upcoming')} {sb?.loaded ? `(${sb.upcoming.length})` : ''}</button>
                                <button
                                  onClick={() => toggleStudentBookings(student.id, 'past')}
                                  className={`text-xs px-2 py-1 rounded-full border transition-all ${expandedType === 'past' ? 'border-blue-400 bg-blue-400/20 text-blue-400' : 'border-[#1e3a6e] text-gray-500 hover:border-blue-400/40'}`}
                                >{t('admin.members.history')} {sb?.loaded ? `(${sb.past.length})` : ''}</button>
                                <button
                                  onClick={() => toggleStudentNotes(student.id)}
                                  className={`text-xs px-2 py-1 rounded-full border transition-all ${expandedType === 'notes' ? 'border-emerald-400 bg-emerald-400/20 text-emerald-300' : 'border-[#1e3a6e] text-gray-500 hover:border-emerald-400/40'}`}
                                >📝 {t('admin.notes.notes')}{noteCounts[student.id] ? ` (${noteCounts[student.id]})` : ''}</button>
                                <button
                                  onClick={() => setExpandedBookings(prev => ({ ...prev, [student.id]: prev[student.id] === 'sdp' ? null : 'sdp' }))}
                                  className={`text-xs px-2 py-1 rounded-full border transition-all ${expandedType === 'sdp' ? 'border-purple-400 bg-purple-400/20 text-purple-300' : student.uci_number ? 'border-[#c9a84c]/60 text-[#c9a84c] hover:border-[#c9a84c]' : 'border-[#1e3a6e] text-gray-500 hover:border-purple-400/40'}`}
                                >SDP{student.uci_number ? ' ✓' : ''}</button>
                                {/* Deactivate / reactivate (owner, 2026-10-09). Asks first, in the row,
                                    the same way the attendance pills do; the server refuses while the
                                    swimmer still has lessons, a fixed class or a swim team membership. */}
                                {confirmingActive === student.id ? (
                                  <span className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-gray-400 text-[11px]">{t(student.is_active === false ? 'admin.members.confirmReactivate' : 'admin.members.confirmDeactivate', { name: student.full_name })}</span>
                                    <button
                                      disabled={activeBusy === student.id}
                                      onClick={() => setStudentActive(parent.id, student, student.is_active === false)}
                                      className={`text-xs px-2 py-1 rounded-full border font-semibold disabled:opacity-50 ${student.is_active === false ? 'border-emerald-400 bg-emerald-400/20 text-emerald-300' : 'border-red-400 bg-red-400/20 text-red-300'}`}
                                    >{t('admin.members.yes')}</button>
                                    <button
                                      onClick={() => setConfirmingActive(null)}
                                      className="text-xs px-2 py-1 rounded-full border border-gray-700 text-gray-500 font-semibold"
                                    >{t('admin.members.no')}</button>
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => setConfirmingActive(student.id)}
                                    className={`text-xs px-2 py-1 rounded-full border transition-all ${student.is_active === false ? 'border-emerald-400/50 text-emerald-300 hover:bg-emerald-400/10' : 'border-[#1e3a6e] text-gray-500 hover:border-red-400/60 hover:text-red-300'}`}
                                  >{student.is_active === false ? t('admin.members.reactivate') : t('admin.members.deactivate')}</button>
                                )}
                              </div>
                            </div>
                            {expandedType === 'notes' && (
                              <div className="border-t border-[#1e3a6e]/50 px-3 pb-3 pt-2">
                                <StudentNotesPanel studentId={student.id} onCountChange={(c) => setNoteCounts(prev => ({ ...prev, [student.id]: c }))} />
                              </div>
                            )}
                            {expandedType === 'sdp' && (
                              <div className="border-t border-[#1e3a6e]/50 px-3 pb-3 pt-2">
                                <SdpPanel student={student} />
                              </div>
                            )}
                            {(expandedType === 'upcoming' || expandedType === 'past') && (
                              <div className="border-t border-[#1e3a6e]/50 px-3 pb-3 pt-2">
                                {!sb?.loaded ? (
                                  <p className="text-gray-500 text-xs py-2">{t('admin.members.loading')}</p>
                                ) : displayList && displayList.length > 0 ? (
                                  <div className="space-y-1.5">
                                    {expandedType === 'past' && sb?.attError && (
                                      <p role="alert" className="text-red-400 text-xs py-1">{t('admin.members.attendanceError')}</p>
                                    )}
                                    {displayList.map(b => (
                                      <div key={b.id} className="flex items-center gap-3 text-xs">
                                        <span className="text-gray-400 flex-shrink-0">{new Date(b.session_date + 'T00:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</span>
                                        <span className="text-gray-500 flex-shrink-0">{formatTime12h(b.start_time)}–{formatTime12h(b.end_time)}</span>
                                        <span className="text-gray-300">{b.course_type_id ? tDb(locale, 'course_types', b.course_type_id, b.course_name) : b.course_name}</span>
                                        {b.is_hour && <span className="px-1.5 py-0.5 rounded border border-[#c9a84c]/50 text-[#c9a84c] text-[10px] font-semibold flex-shrink-0">{t('admin.members.min60')}</span>}
                                        <span className="text-gray-500">{t('admin.coachName', { name: b.coach_name })}</span>
                                        {expandedType === 'past' && !sb?.attError && (
                                          <div className="flex items-center gap-1 ml-auto flex-shrink-0">
                                            {confirmingAttendance?.id === b.id ? (
                                              <>
                                                <span className="text-gray-400 text-[10px]">{t(confirmingAttendance.to ? 'admin.members.confirmCheckIn' : 'admin.members.confirmAbsent')}</span>
                                                <button
                                                  onClick={() => setAttendance(student.id, b, confirmingAttendance.to)}
                                                  className="px-2 py-0.5 rounded-full border border-[#c9a84c] bg-[#c9a84c]/20 text-[#c9a84c] text-[10px] font-semibold"
                                                >{t('admin.members.yes')}</button>
                                                <button
                                                  onClick={() => setConfirmingAttendance(null)}
                                                  className="px-2 py-0.5 rounded-full border border-gray-700 text-gray-500 text-[10px] font-semibold"
                                                >{t('admin.members.no')}</button>
                                              </>
                                            ) : (
                                              <>
                                                {/* The pill for the state it is already in does nothing. */}
                                                <button
                                                  onClick={() => { if (!b.checked_in) setConfirmingAttendance({ id: b.id, to: true }) }}
                                                  disabled={!!b.checked_in}
                                                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold transition-all ${b.checked_in ? 'bg-green-500/25 border-green-400 text-green-300 cursor-default' : 'bg-transparent border-gray-700 text-gray-600 hover:border-green-400/40'}`}
                                                >{t('admin.members.checkedIn')}</button>
                                                <button
                                                  onClick={() => { if (b.checked_in) setConfirmingAttendance({ id: b.id, to: false }) }}
                                                  disabled={!b.checked_in}
                                                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold transition-all ${!b.checked_in ? 'bg-red-500/25 border-red-400 text-red-300 cursor-default' : 'bg-transparent border-gray-700 text-gray-600 hover:border-red-400/40'}`}
                                                >{t('admin.members.absent')}</button>
                                              </>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <p className="text-gray-600 text-xs py-2">{t('admin.members.noRecords')}</p>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                    <AddStudentForm parentId={parent.id} onAdded={st => setParents(prev => prev.map(p => p.id === parent.id ? { ...p, students: [...p.students, st] } : p))} />
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {sortedFiltered.length === 0 && (
          <div className="text-center py-12 text-gray-400">{t('admin.members.noMembers')}</div>
        )}
      </div>
    </div>
  )
}

type LedgerRow = {
  id: string
  at: string
  points: number
  purchased: number
  granted: number
  balanceAfter: number
  reason: string
  note: string | null
  amountCents: number | null
  actor: string | null
  /** The staff member behind an "admin:<id>" actor, when found. */
  actorName?: string | null
}
type WalletView = {
  balance: number
  balancePurchased: number
  balanceGranted: number
  grantedNextExpiry: { date: string; points: number } | null
  referral?: {
    referredBy: { name: string; status: string } | null
    referred: { name: string; status: string }[]
  }
  lessonsCompleted: number
  forgiveness: number
  ledger: LedgerRow[]
  /** Pass back as ?before= for older lines; null when there are none. */
  nextBefore?: string | null
}

/**
 * A family's wallet, and the one place an exception can be handled.
 *
 * Every adjustment carries a reason and it is not optional — the parent reads
 * the same line on their own statement, and a movement nobody can account for
 * is worse than whatever it was meant to fix. Points added here are granted:
 * they book lessons like any other point but cannot be refunded for cash,
 * because no cash came in for them.
 */
/** Error codes from /api/admin/members/contact-change and
 *  /api/admin/students/create, to the members screen's own words. */
const CONTACT_ERROR_KEYS: Record<string, string> = {
  network: 'admin.members.err.network',
  incorrect_code: 'admin.members.err.incorrectCode',
  code_expired: 'admin.members.err.codeExpired',
  too_many_attempts: 'admin.members.err.tooManyAttempts',
  request_used: 'admin.members.err.requestUsed',
  email_taken: 'admin.members.err.emailTaken',
  email_login_taken: 'admin.members.err.emailLoginTaken',
  phone_taken: 'admin.members.err.phoneTaken',
  bad_email: 'admin.members.err.badEmail',
  bad_phone: 'admin.members.err.badPhone',
  same_value: 'admin.members.err.sameValue',
  reason_required: 'admin.members.err.overrideReason',
  name_required: 'admin.members.err.nameRequired',
  name_too_long: 'admin.members.err.nameTooLong',
  birthday_required: 'admin.members.err.birthdayRequired',
  bad_birthday: 'admin.members.err.badBirthday',
  future_birthday: 'admin.members.err.badBirthday',
  not_found: 'admin.members.err.familyNotFound',
  holder_not_adult: 'admin.members.err.holderNotAdult',
  holder_column_missing: 'admin.members.err.holderColumnMissing',
}

const LEDGER_REASONS = new Set(['purchase', 'booking', 'booking_failed', 'cancel_refund', 'forgiveness', 'school_cancel', 'admin_grant', 'admin_deduct', 'cash_refund', 'refund_failed', 'payment_failed', 'chargeback', 'grant_expired', 'referral_bonus', 'assessment_credit', 'birthday_gift'])
const REFERRAL_STATUSES = new Set(['pending', 'awarded', 'void'])

function ParentPointsSection({ parentId }: { parentId: string }) {
  const t = useT()
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [w, setW] = useState<WalletView | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  // A deduction for money already refunded outside the site: purchased points only.
  const [outside, setOutside] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [olderBusy, setOlderBusy] = useState(false)

  async function load() {
    setErr(null)
    const res = await fetch('/api/admin/points?parent_id=' + parentId).catch(() => null)
    if (!res || !res.ok) { setErr(t('admin.members.pts.err.load')); return }
    setW(await res.json())
    setLoaded(true)
  }

  // Older statement lines, a page at a time (found 2026-10-08: only the
  // newest 40 could be seen here, while the parent could page further back).
  async function loadOlder() {
    if (!w?.nextBefore) return
    setOlderBusy(true); setErr(null)
    const res = await fetch('/api/admin/points?parent_id=' + parentId + '&before=' + encodeURIComponent(w.nextBefore)).catch(() => null)
    const d = res && res.ok ? await res.json().catch(() => null) : null
    if (!d) setErr(t('admin.members.pts.err.load'))
    else setW(prev => prev ? { ...prev, ledger: [...prev.ledger, ...(d.ledger || [])], nextBefore: d.nextBefore ?? null } : prev)
    setOlderBusy(false)
  }

  function toggle() {
    const next = !open
    setOpen(next)
    if (next && !loaded) load()
  }

  const n = Math.trunc(Number(amount))
  const valid = Number.isFinite(n) && n !== 0 && note.trim().length >= 3
  const outsideOn = outside && n < 0

  async function submit() {
    setConfirming(false)
    setBusy(true); setErr(null)
    const res = await fetch('/api/admin/points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: parentId, points: n, note: note.trim(), refunded_outside: outsideOn }),
    }).catch(() => null)
    // The connection dropped: the adjustment may or may not have gone in. The
    // button used to stay on "busy" for good; now the statement is read again
    // so the desk can see before trying a second time (found 2026-10-08).
    if (!res) {
      await load()
      setBusy(false)
      setErr(t('admin.members.pts.err.unsure'))
      return
    }
    setBusy(false)
    if (!res.ok) {
      const d = await res.json().catch(() => null)
      // The route's words are English; each case the desk meets has ours.
      const code = String(d?.code || '')
      setErr(code === 'insufficient' ? t('admin.members.pts.err.insufficient', { n: Number(d?.available) || 0 })
        : code === 'insufficient_purchased' ? t('admin.members.pts.err.insufficientPurchased', { n: Number(d?.available) || 0 })
        : code === 'in_arrears' ? t('admin.members.pts.err.arrears', { n: Number(d?.owed) || 0 })
        : code === 'too_many' ? t('admin.members.pts.err.tooMany', { n: Number(d?.max) || 0 })
        : code === 'reason_required' ? t('admin.members.pts.err.reason')
        : code === 'no_points' ? t('admin.members.pts.err.noPoints')
        : t('admin.members.pts.err.adjust'))
      return
    }
    setAmount(''); setNote(''); setOutside(false)
    load()
  }

  const reasonStyle = (r: string) =>
    r === 'purchase' ? 'border-emerald-400/50 text-emerald-300'
    : r === 'admin_grant' ? 'border-purple-400/50 text-purple-300'
    : r === 'admin_deduct' ? 'border-red-400/50 text-red-300'
    : r === 'cash_refund' ? 'border-red-400/50 text-red-300'
    : r === 'school_cancel' ? 'border-orange-400/50 text-orange-300'
    : r === 'grant_expired' ? 'border-gray-500/50 text-gray-400'
    : r === 'referral_bonus' ? 'border-purple-400/50 text-purple-300'
    : r === 'birthday_gift' ? 'border-purple-400/50 text-purple-300'
    : r === 'assessment_credit' ? 'border-purple-400/50 text-purple-300'
    : 'border-[#c9a84c]/50 text-[#c9a84c]'
  const refStatus = (st: string) => REFERRAL_STATUSES.has(st) ? t(`admin.members.pts.refStatus.${st}`) : st

  return (
    <div className="border-t border-[#1e3a6e]/40 pt-4">
      <button onClick={toggle} className="text-gray-500 text-xs uppercase tracking-wider mb-1 hover:text-[#c9a84c] transition-colors">
        {t('admin.members.pts.title')} {open ? '▾' : '▸'}
      </button>
      {open && (
        <div className="mt-2 space-y-3">
          {err && <p className="text-red-400 text-xs">{err}</p>}
          {!loaded && !err && <p className="text-gray-500 text-xs">{t('common.loading')}</p>}

          {loaded && w && (
            <>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
                <span className="text-[#c9a84c] text-xl font-semibold tabular-nums">{w.balance.toLocaleString()}</span>
                <span className="text-gray-500 text-xs">
                  {t('admin.members.pts.split', { purchased: w.balancePurchased.toLocaleString(), granted: w.balanceGranted.toLocaleString() })}
                </span>
                <span className="text-gray-400 text-xs">
                  {t('admin.members.pts.lessonsCompleted', { n: w.lessonsCompleted })}
                </span>
              </div>
              {w.referral && (w.referral.referredBy || w.referral.referred.length > 0) && (
                <p className="text-gray-500 text-xs">
                  {w.referral.referredBy && <>{t('admin.members.pts.referredBy', { name: w.referral.referredBy.name, status: refStatus(w.referral.referredBy.status) })} </>}
                  {w.referral.referred.length > 0 && <>{t('admin.members.pts.referred', { list: w.referral.referred.map(r => `${r.name} (${refStatus(r.status)})`).join(', ') })}</>}
                </p>
              )}
              {/* Refundable is the purchased side only — spelled out here so the
                  figure is never worked out in someone's head at the counter. */}
              <p className="text-gray-500 text-xs">
                {t('admin.members.pts.refundable', { amount: w.balancePurchased.toLocaleString() })}
                {w.grantedNextExpiry && ' ' + t('admin.members.pts.nextExpiry', { n: w.grantedNextExpiry.points.toLocaleString(), date: new Date(w.grantedNextExpiry.date).toLocaleDateString(dateTag(locale, 'en-US'), { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' }) })}
              </p>

              <div className="flex flex-wrap items-center gap-2 text-sm">
                <input type="number" placeholder={t('admin.members.pts.amountPlaceholder')} value={amount} onChange={e => setAmount(e.target.value)}
                  className="w-24 bg-transparent border border-[#1e3a6e] rounded px-2 py-1 text-gray-300 text-xs" />
                <input type="text" placeholder={t('admin.members.pts.reasonPlaceholder')} value={note} onChange={e => setNote(e.target.value)}
                  className="flex-1 min-w-[180px] bg-transparent border border-[#1e3a6e] rounded px-2 py-1 text-gray-300 text-xs" />
                <button onClick={() => valid && setConfirming(true)} disabled={busy || !valid}
                  className="text-xs px-3 py-1 rounded border border-purple-400/50 text-purple-300 hover:bg-purple-400/10 disabled:opacity-40">
                  {t('admin.members.pts.adjust')}
                </button>
              </div>
              {n < 0 && (
                <label className="flex items-center gap-2 text-xs text-gray-400">
                  <input type="checkbox" checked={outside} onChange={e => setOutside(e.target.checked)} />
                  {t('admin.members.pts.refundedOutside')}
                </label>
              )}

              <RefundPanel parentId={parentId} onDone={load} />

              {w.ledger.length === 0 && <p className="text-gray-500 text-xs">{t('admin.members.pts.noMovements')}</p>}
              {w.ledger.map(row => (
                <div key={row.id} className="flex flex-wrap items-center gap-3 text-sm border border-[#1e3a6e] rounded-lg px-3 py-2">
                  <span className={`text-xs px-2 py-0.5 rounded-full border ${reasonStyle(row.reason)}`}>{LEDGER_REASONS.has(row.reason) ? t(`admin.members.pts.reason.${row.reason}`) : row.reason.replace(/_/g, ' ')}</span>
                  <span className={`tabular-nums font-semibold ${row.points >= 0 ? 'text-emerald-300' : 'text-gray-300'}`}>
                    {row.points >= 0 ? '+' : '−'}{Math.abs(row.points).toLocaleString()}
                  </span>
                  <span className="text-gray-500 text-xs tabular-nums">→ {row.balanceAfter.toLocaleString()}</span>
                  {row.amountCents ? <span className="text-gray-500 text-xs">${(row.amountCents / 100).toLocaleString()}</span> : null}
                  {row.note && <span className="text-gray-400 text-xs truncate max-w-[260px]" title={row.note}>{row.note}</span>}
                  <span className="text-gray-600 text-xs ml-auto">
                    {dateAndTime(new Date(row.at), locale, { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' }, { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit', hour12: true })}
                    {row.actor && row.actor !== 'system' && row.actor !== 'parent'
                      ? ` · ${row.actorName || (String(row.actor).startsWith('admin:') ? t('admin.members.pts.anAdmin') : row.actor)}`
                      : ''}
                  </span>
                </div>
              ))}
              {w.nextBefore && (
                <button onClick={loadOlder} disabled={olderBusy}
                  className="w-full text-xs px-3 py-2 rounded border border-[#1e3a6e] text-gray-400 hover:text-[#c9a84c] hover:border-[#c9a84c]/50 disabled:opacity-40">
                  {olderBusy ? t('common.loading') : t('admin.members.pts.loadOlder')}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setConfirming(false)}>
          <div className="bg-[#1a2744] border border-[#1e3a6e] rounded-xl p-6 max-w-sm w-full mx-4" onClick={e => e.stopPropagation()}>
            <p className="text-xs text-purple-300 font-semibold tracking-wide mb-2">{t('admin.members.pts.confirmEyebrow')}</p>
            <h3 className="text-white font-semibold text-lg mb-3">{n > 0 ? t('admin.members.pts.confirmAdd', { n: n.toLocaleString() }) : t('admin.members.pts.confirmTake', { n: Math.abs(n).toLocaleString() })}</h3>
            <div className="text-sm text-gray-300 space-y-1 mb-4">
              <p className="text-gray-400 text-xs">{t('admin.members.pts.reasonLine', { note: note.trim() })}</p>
              <p className="text-gray-400 text-xs">
                {t('admin.members.pts.newBalance', { n: ((w?.balance ?? 0) + n).toLocaleString() })}
              </p>
            </div>
            <p className="text-gray-500 text-xs mb-4">
              {n > 0
                ? t('admin.members.pts.grantExplain')
                : outsideOn ? t('admin.members.pts.deductOutsideExplain') : t('admin.members.pts.deductExplain')}
              {' '}{t('admin.members.pts.reasonAppears')}
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setConfirming(false)} className="text-xs px-4 py-2 rounded border border-[#1e3a6e] text-gray-300 hover:bg-white/5">{t('common.cancel')}</button>
              <button onClick={submit} className="text-xs px-4 py-2 rounded bg-purple-500/80 text-white font-semibold hover:bg-purple-500">{t('admin.members.pts.confirm')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
