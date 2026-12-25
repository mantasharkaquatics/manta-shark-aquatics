'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import AlertModal from '@/components/AlertModal'
import { useT, useLocale } from '@/lib/i18n/provider'
import { dateTag } from '@/lib/i18n'
import Icon from '@/components/ui/Icon'
import { Btn, ChannelRow, Chip, ChoiceCards, Dialog, Segmented, Step, SwitchRow, Tag, inputCls } from './ui'
import { smsHourOk, smsScheduleOk, smsSegments, smsText } from '@/lib/announcement-sms'

/* Admin > 公告 (owner, 2026-10-28; who gets it 2026-12-20; lib/announcements.ts).
   What the desk writes here shows in the 訊息 > 通知 list of the families it is
   for, as typed (one language), and can also be pushed and emailed.

   對象: 全部會員 (every family ticked; untick one to leave it out this time)
   or 選擇會員 (tick the ones it is for). 封閉 on a family leaves it out of
   every announcement until 解除; a blocked family cannot be ticked.
   種類: 學校通知 is pushed to everyone with the app and emailed to every
   chosen family; 活動推廣 only to people who turned on school news (push) and
   newsletter subscribers (email). Taking one down removes it from the app; a
   push or email already sent stays sent.

   Who saw it (owner, 2026-12-20): each card counts the families that opened
   it (the app's or website's 通知 list, or the email's button) and, when 收到
   was asked for, who pressed it. 看誰看了 lists everyone it is for, seen or
   not, with the phone number to call, and reminds the rest by push / email.
   An automatic reminder can be set when posting.

   2026-12-21: it can wait for a time (排程, sent by the 15-minute cron, so up
   to 15 minutes late) or go at once with 立即發送; the list of families can
   be narrowed by level, coach, Swim Team, fixed class or a lesson in the
   next two weeks before ticking; 寄測試信給我 sends a [TEST] copy to the
   admin's own address; 修改 changes the words afterwards (and, while it
   waits, the time and how it goes).

   2026-12-25 (owner: "push, email and SMS, clear buttons, nobody sends by
   mistake"): step 3 is three channels, each a big ON / OFF card with how
   many it reaches, or why it cannot be used (簡訊: school notices only,
   8 AM - 9 PM; lib/announcement-sms.ts). Every family row says what it can
   get (push, newsletter, text) and the list filters by it. 發佈 opens a
   centred confirm listing each channel's count; with a text it must be
   ticked again, and 確定 arms a second after it opens, so a double click
   on 發佈 cannot send. */

type Row = {
  id: string; title: string; body: string; pinned: boolean; expires_at: string | null
  pushed_at: string | null; push_count: number | null; created_at: string
  audience?: 'all' | 'some'; recipients?: string[]; excluded?: string[]
  kind?: 'notice' | 'promo'; emailed_at?: string | null; email_count?: number | null
  needs_ack?: boolean; remind_after_hours?: number | null; auto_reminded_at?: string | null
  reminders?: { at: string; auto: boolean; push: number | null; email: boolean; families: number }[]
  stats?: { reach: number; seen: number; acked: number } | null
  pending?: boolean; send_at?: string | null; want_push?: boolean; want_email?: boolean; edited_at?: string | null
  want_sms?: boolean; texted_at?: string | null; sms_count?: number | null
}
type ReadRow = Family & { phone: string | null; seen_at: string | null; via: ('app' | 'web' | 'email')[]; acked_at: string | null }
type Family = {
  id: string; name: string; email: string | null; swimmers: string[]; blocked: boolean; subscribed: boolean; hasApp: boolean
  push?: 'none' | 'off' | 'on' | 'news'; sms?: boolean
  levels?: number[]; coaches?: string[]; team?: boolean; fixed?: boolean; soon?: boolean
}
type Coach = { id: string; name: string }

/** An ISO time as the value of a datetime-local field, in this computer's zone. */
const localInput = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const selectCls = 'min-h-[44px] rounded-xl border border-[#2a4a80] bg-[#0b1324] pl-3 pr-8 text-white text-sm focus:outline-none focus:border-[#c9a84c]'
/** A date N days from now (YYYY-MM-DD, this computer's zone). */
const dayFromNow = (n: number) => localInput(new Date(Date.now() + n * 86400000).toISOString()).slice(0, 10)
/** Tomorrow at 9:00, this computer's zone, as a datetime-local value. */
const tomorrowNine = () => dayFromNow(1) + 'T09:00'

export default function AnnouncementsClient() {
  const t = useT()
  const locale = useLocale()
  const [list, setList] = useState<Row[] | null>(null)
  const [families, setFamilies] = useState<Family[] | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [pinned, setPinned] = useState(false)
  const [until, setUntil] = useState('')
  const [audience, setAudience] = useState<'all' | 'some'>('all')
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [showList, setShowList] = useState(false)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<'notice' | 'promo'>('notice')
  const [push, setPush] = useState(true)
  const [email, setEmail] = useState(false)
  const [needsAck, setNeedsAck] = useState(false)
  const [remindAfter, setRemindAfter] = useState(0)
  const [openReads, setOpenReads] = useState<string | null>(null)
  const [coaches, setCoaches] = useState<Coach[]>([])
  const [fLevel, setFLevel] = useState(0)
  const [fCoach, setFCoach] = useState('')
  const [fTeam, setFTeam] = useState(false)
  const [fFixed, setFFixed] = useState(false)
  const [fSoon, setFSoon] = useState(false)
  const [fReach, setFReach] = useState<'' | 'app' | 'news' | 'noapp' | 'mail' | 'sms'>('')
  const [sms, setSms] = useState(false)
  const [smsTick, setSmsTick] = useState(false)
  const [armed, setArmed] = useState(false)
  const [testPhone, setTestPhone] = useState<string | null>(null)
  const [later, setLater] = useState(false)
  const [sendAt, setSendAt] = useState('')
  const [testing, setTesting] = useState(false)
  const [testNote, setTestNote] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmPost, setConfirmPost] = useState(false)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [sendAsk, setSendAsk] = useState<string | null>(null)
  const [blocking, setBlocking] = useState<string | null>(null)
  const [alertMsg, setAlertMsg] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [untilOn, setUntilOn] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id) }, [])
  // The confirm's 確定 arms a second after it opens: a double click on 發佈
  // lands on nothing.
  useEffect(() => {
    if (!confirmPost) return
    const id = setTimeout(() => setArmed(true), 1000)
    return () => { clearTimeout(id); setArmed(false) }
  }, [confirmPost])

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/announcements', { cache: 'no-store' }).catch(() => null)
    if (!r || !r.ok) { setAlertMsg(t('admin.ann.err.load')); return }
    setList((await r.json()).announcements || [])
  }, [t])

  const loadFamilies = useCallback(async (reset: 'all' | 'some' | null) => {
    const r = await fetch('/api/admin/announcements?families=1', { cache: 'no-store' }).catch(() => null)
    if (!r || !r.ok) { setAlertMsg(t('admin.ann.err.families')); return }
    const got = await r.json()
    const fs: Family[] = got.families || []
    setFamilies(fs)
    setCoaches(got.coaches || [])
    setTestPhone(got.testPhone || null)
    if (reset === 'all') setTicked(new Set(fs.filter(f => !f.blocked).map(f => f.id)))
    else if (reset === 'some') setTicked(new Set())
  }, [t])

  useEffect(() => {
    const id = setTimeout(() => { load(); loadFamilies('all') }, 0)
    return () => clearTimeout(id)
  }, [load, loadFamilies])

  const byId = useMemo(() => new Map((families || []).map(f => [f.id, f])), [families])
  const reach = useMemo(() => (families || []).filter(f => !f.blocked && ticked.has(f.id)), [families, ticked])
  const blockedCount = (families || []).filter(f => f.blocked).length
  const leftOut = audience === 'all' ? (families || []).filter(f => !f.blocked && !ticked.has(f.id)).length : 0
  const appCount = reach.filter(f => (kind === 'promo' ? f.push === 'news' : f.hasApp)).length
  const mailCount = reach.filter(f => f.email && (kind === 'notice' || f.subscribed)).length
  const smsCount = reach.filter(f => f.sms).length
  const smsMsg = smsText(title || '…', body)
  const smsParts = smsSegments(smsMsg)

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (families || []).filter(f =>
      (!q || [f.name, f.email || '', ...f.swimmers].some(s => s.toLowerCase().includes(q)))
      && (!fLevel || (f.levels || []).includes(fLevel))
      && (!fCoach || (f.coaches || []).includes(fCoach))
      && (!fTeam || f.team) && (!fFixed || f.fixed) && (!fSoon || f.soon)
      && (!fReach || (fReach === 'app' ? f.hasApp : fReach === 'news' ? f.push === 'news' : fReach === 'noapp' ? !f.hasApp : fReach === 'mail' ? f.subscribed : !!f.sms)))
  }, [families, search, fLevel, fCoach, fTeam, fFixed, fSoon, fReach])
  const filtering = !!(search.trim() || fLevel || fCoach || fTeam || fFixed || fSoon || fReach)
  const levelsThere = useMemo(() => [...new Set((families || []).flatMap(f => f.levels || []))].sort((x, y) => x - y), [families])
  const clearFilters = () => { setSearch(''); setFLevel(0); setFCoach(''); setFTeam(false); setFFixed(false); setFSoon(false); setFReach('') }

  function pickAudience(a: 'all' | 'some') {
    if (a === audience) return
    setAudience(a)
    setShowList(a === 'some')
    setTicked(a === 'all' ? new Set((families || []).filter(f => !f.blocked).map(f => f.id)) : new Set())
  }

  function toggle(id: string) {
    setTicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }
  function setAllShown(on: boolean) {
    setTicked(s => {
      const n = new Set(s)
      for (const f of shown) { if (f.blocked) continue; if (on) n.add(f.id); else n.delete(f.id) }
      return n
    })
  }

  async function setBlocked(f: Family, blocked: boolean) {
    setBlocking(f.id)
    const r = await fetch('/api/admin/announcements', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ family: f.id, blocked }),
    }).catch(() => null)
    setBlocking(null)
    if (!r || !r.ok) { setAlertMsg(t('admin.ann.err.save')); return }
    setFamilies(fs => (fs || []).map(x => x.id === f.id ? { ...x, blocked } : x))
    setTicked(s => {
      const n = new Set(s)
      if (blocked) n.delete(f.id)
      else if (audience === 'all') n.add(f.id)
      return n
    })
  }

  async function post() {
    setBusy(true); setDone(null)
    const picked = audience === 'all'
      ? (families || []).filter(f => !f.blocked && !ticked.has(f.id)).map(f => f.id)
      : reach.map(f => f.id)
    const r = await fetch('/api/admin/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title, body, pinned, push, email, kind, audience, picked, sms: smsOn,
        needs_ack: needsAck, remind_after_hours: (push || email) && remindAfter ? remindAfter : null,
        send_at: later && sendAt ? new Date(sendAt).toISOString() : null,
        expires_at: untilOn && until ? new Date(until + 'T23:59:00').toISOString() : null,
      }),
    }).catch(() => null)
    setBusy(false); setConfirmPost(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) {
      setAlertMsg(t(d.code === 'bad_expiry' ? 'admin.ann.err.expiry' : d.code === 'nobody' ? 'admin.ann.err.nobody' : d.code === 'bad_send_at' ? 'admin.ann.err.sendAt' : d.code === 'sms_quiet' ? 'admin.ann.err.smsQuiet' : d.code === 'sms_promo' ? 'admin.ann.err.smsPromo' : 'admin.ann.err.save'))
      return
    }
    setTitle(''); setBody(''); setPinned(false); setUntil(''); setUntilOn(false); setNeedsAck(false); setRemindAfter(0); setLater(false); setSendAt(''); setTestNote(null); setSms(false); setSmsTick(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    if (d.scheduled) { setDone(t('admin.ann.scheduledDone', { n: d.reach, date: when(d.scheduled) })); load(); return }
    const parts = [t('admin.ann.postedTo', { n: d.reach })]
    if (d.pushed != null) parts.push(t('admin.ann.donePushed', { n: d.pushed }))
    if (d.emailing) parts.push(t('admin.ann.doneEmailing'))
    if (d.texting) parts.push(t('admin.ann.doneTexting'))
    setDone(parts.join(' '))
    load()
    if (d.emailing || d.texting) setTimeout(load, 60000)
  }

  async function sendTest() {
    setTesting(true); setTestNote(null)
    const r = await fetch('/api/admin/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ test: true, title, body, kind, needs_ack: needsAck, sms: smsOn }),
    }).catch(() => null)
    setTesting(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { setAlertMsg(t(d.code === 'no_email' ? 'admin.ann.err.noEmail' : 'admin.ann.err.test')); return }
    setTestNote([t('admin.ann.testSent', { to: d.to }), d.phone ? t('admin.ann.testTexted', { to: d.phone }) : '', d.smsFailed ? t('admin.ann.testTextFailed') : ''].filter(Boolean).join(' '))
  }

  async function sendNow(id: string) {
    const r = await fetch('/api/admin/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ send_now: id }),
    }).catch(() => null)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { setAlertMsg(t(d.code === 'sms_quiet' ? 'admin.ann.err.smsQuietNow' : 'admin.ann.err.save')); load(); return }
    const parts = [t('admin.ann.postedTo', { n: d.reach })]
    if (d.pushed != null) parts.push(t('admin.ann.donePushed', { n: d.pushed }))
    if (d.emailing) parts.push(t('admin.ann.doneEmailing'))
    if (d.texting) parts.push(t('admin.ann.doneTexting'))
    setDone(parts.join(' '))
    load()
  }

  async function remove(id: string) {
    setConfirmDel(null)
    const r = await fetch(`/api/admin/announcements?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null)
    if (!r || !r.ok) { setAlertMsg(t('admin.ann.err.save')); return }
    setList(l => (l || []).filter(x => x.id !== id))
  }

  const when = (iso: string) => new Date(iso).toLocaleString(dateTag(locale, 'en-US'), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const expired = (r: Row) => !!r.expires_at && Date.parse(r.expires_at) < now
  const whoLine = (a: Row) => {
    if (a.audience === 'some') {
      const names = (a.recipients || []).map(id => byId.get(id)?.name).filter(Boolean) as string[]
      const head = names.slice(0, 3).join(', ')
      return t('admin.ann.toSome', { n: (a.recipients || []).length }) + (head ? `: ${head}${names.length > 3 ? '…' : ''}` : '')
    }
    const n = (a.excluded || []).length
    return n ? t('admin.ann.toAllBut', { n }) : t('admin.ann.toAll')
  }

  const minLater = localInput(new Date(now + 5 * 60000).toISOString())
  const timeOk = !later || (!!sendAt && sendAt > minLater)
  // Why a text cannot go: an offer, the night, a scheduled time outside 8 AM - 8:30 PM.
  const smsWhy = kind === 'promo' ? t('admin.ann.smsNoPromo')
    : later ? (sendAt && timeOk && !smsScheduleOk(new Date(sendAt)) ? t('admin.ann.smsLateSchedule') : null)
    : !smsHourOk(new Date(now)) ? t('admin.ann.smsNight') : null
  const smsOn = sms && !smsWhy
  const missing = [!title.trim() && t('admin.ann.need.title'), families != null && reach.length === 0 && t('admin.ann.need.who'), !timeOk && t('admin.ann.need.time')].filter(Boolean) as string[]
  const canPost = missing.length === 0 && families != null
  const channels = [t('admin.ann.sum.list'), push && t('admin.ann.sum.push', { n: appCount }), email && t('admin.ann.sum.email', { n: mailCount }), smsOn && t('admin.ann.sum.sms', { n: smsCount })].filter(Boolean).join(' · ')
  const whenText = later ? (sendAt && timeOk ? t('admin.ann.sum.at', { date: when(new Date(sendAt).toISOString()) }) : t('admin.ann.sum.atUnset')) : t('admin.ann.sum.now')

  return (
    <div className="p-5 md:p-8 max-w-3xl pb-40">
      <AlertModal message={alertMsg} onClose={() => setAlertMsg(null)} />
      <div className="flex items-center gap-3">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#c9a84c]/15 text-[#e6c76a]"><Icon name="megaphone" size={24} /></span>
        <div>
          <h1 className="text-2xl font-bold text-white">{t('admin.nav.announcements')}</h1>
          <p className="text-gray-400 text-sm">{t('admin.ann.intro')}</p>
        </div>
      </div>

      {done && (
        <div className="mt-5 flex items-start gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-emerald-200" role="status">
          <Icon name="check" size={22} />
          <p className="flex-1 text-[15px]">{done}</p>
          <button type="button" onClick={() => setDone(null)} aria-label={t('common.close')} className="text-emerald-300/80 hover:text-white"><Icon name="close" size={20} /></button>
        </div>
      )}

      <div className="mt-6 space-y-5">
        {/* 1. What it says */}
        <Step n={1} title={t('admin.ann.s1')}>
          <label className="block">
            <span className="block text-gray-200 text-sm font-medium mb-1.5">{t('admin.ann.title')}</span>
            <input className={inputCls} value={title} maxLength={120} placeholder={t('admin.ann.titlePh')} onChange={e => setTitle(e.target.value)} />
          </label>
          <label className="block">
            <span className="block text-gray-200 text-sm font-medium mb-1.5">{t('admin.ann.body')}</span>
            <textarea className={inputCls} rows={5} value={body} maxLength={4000} placeholder={t('admin.ann.bodyPh')} onChange={e => setBody(e.target.value)} />
          </label>
          <ChoiceCards label={t('admin.ann.kind')} value={kind} onChange={v => { setKind(v); if (v === 'promo') setSms(false) }} options={[
            { value: 'notice', label: t('admin.ann.kindNotice'), desc: t('admin.ann.kindNoticeNote'), icon: 'school' },
            { value: 'promo', label: t('admin.ann.kindPromo'), desc: t('admin.ann.kindPromoNote'), icon: 'gift' },
          ]} />
        </Step>

        {/* 2. Who */}
        <Step n={2} title={t('admin.ann.who')}>
          <ChoiceCards label={t('admin.ann.who')} value={audience} onChange={pickAudience} options={[
            { value: 'all', label: t('admin.ann.whoAll'), desc: t('admin.ann.whoAllDesc'), icon: 'group' },
            { value: 'some', label: t('admin.ann.whoSome'), desc: t('admin.ann.whoSomeDesc'), icon: 'user' },
          ]} />
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#0b1324] px-4 py-3">
            <p className="text-white text-[15px]" role="status">
              {families == null ? t('common.loading') : <><b className="text-[#e6c76a] text-lg">{reach.length}</b> {t('admin.ann.reachUnit')}</>}
              {families != null && (leftOut > 0 || blockedCount > 0) && (
                <span className="text-gray-400 text-sm">
                  {leftOut ? ` · ${t('admin.ann.leftOut', { n: leftOut })}` : ''}
                  {blockedCount ? ` · ${t('admin.ann.blockedN', { n: blockedCount })}` : ''}
                </span>
              )}
            </p>
            {families != null && (
              <Btn size="sm" icon={showList ? 'close' : 'sliders'} onClick={() => setShowList(v => !v)}>
                {showList ? t('admin.ann.hideList') : audience === 'all' ? t('admin.ann.showListAll') : t('admin.ann.showListSome')}
              </Btn>
            )}
          </div>
          {showList && families != null && (
            <div className="rounded-xl border border-[#1e3a6e] bg-[#0d1529] overflow-hidden">
              <div className="p-3 space-y-3 border-b border-[#1e3a6e]">
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500"><Icon name="search" size={18} /></span>
                  <input className={`${inputCls} pl-10`} placeholder={t('admin.ann.search')} aria-label={t('admin.ann.search')} value={search} onChange={e => setSearch(e.target.value)} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select className={selectCls} aria-label={t('admin.ann.f.level')} value={fLevel} onChange={e => setFLevel(Number(e.target.value))}>
                    <option value={0}>{t('admin.ann.f.levelAll')}</option>
                    {levelsThere.map(l => <option key={l} value={l}>{t('admin.ann.f.levelN', { n: l })}</option>)}
                  </select>
                  <select className={selectCls} aria-label={t('admin.ann.f.coach')} value={fCoach} onChange={e => setFCoach(e.target.value)}>
                    <option value="">{t('admin.ann.f.coachAll')}</option>
                    {coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <Chip on={fTeam} onClick={() => setFTeam(!fTeam)}>{t('admin.ann.f.team')}</Chip>
                  <Chip on={fFixed} onClick={() => setFFixed(!fFixed)}>{t('admin.ann.f.fixed')}</Chip>
                  <Chip on={fSoon} onClick={() => setFSoon(!fSoon)}>{t('admin.ann.f.soon')}</Chip>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] text-gray-400 mr-1">{t('admin.ann.f.reach')}</span>
                  {(['app', 'news', 'noapp', 'mail', 'sms'] as const).map(k => (
                    <Chip key={k} on={fReach === k} onClick={() => setFReach(fReach === k ? '' : k)}>{t('admin.ann.f.r.' + k)}</Chip>
                  ))}
                  {filtering && <Btn size="sm" variant="quiet" icon="close" onClick={clearFilters}>{t('admin.ann.f.clear')}</Btn>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-gray-400 flex-1 min-w-[14rem]">{filtering ? t('admin.ann.f.hint', { n: shown.length }) : t('admin.ann.blockHint')}</p>
                  <div className="flex gap-2">
                    <Btn size="sm" icon="check" onClick={() => setAllShown(true)}>{filtering ? t('admin.ann.tickShown', { n: shown.length }) : t('admin.ann.tickAll')}</Btn>
                    <Btn size="sm" variant="quiet" onClick={() => setAllShown(false)}>{filtering ? t('admin.ann.untickShown') : t('admin.ann.tickNone')}</Btn>
                  </div>
                </div>
              </div>
              <ul className="max-h-[28rem] overflow-y-auto divide-y divide-[#1e3a6e]">
                {shown.length === 0 && <li className="p-4 text-sm text-gray-500">{t('admin.ann.noMatch')}</li>}
                {shown.map(f => {
                  const on = !f.blocked && ticked.has(f.id)
                  return (
                    <li key={f.id} className={`flex items-center gap-2 pr-3 ${f.blocked ? 'bg-red-950/20' : on ? 'bg-[#c9a84c]/[.05]' : ''}`}>
                      <label className={`flex min-h-[60px] flex-1 items-center gap-3 px-4 py-2 min-w-0 ${f.blocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                        <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#c9a84c]" checked={on} disabled={f.blocked} onChange={() => toggle(f.id)} />
                        <span className="min-w-0 flex-1">
                          <span className={`flex items-center gap-2 text-[15px] ${f.blocked ? 'text-gray-400 line-through decoration-gray-500' : 'text-white'}`}>
                            <span className="truncate">{f.name}</span>
                            {f.blocked && <span className="no-underline shrink-0 inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[12px] text-red-300"><Icon name="ban" size={13} />{t('admin.ann.blockedTag')}</span>}
                          </span>
                          {f.swimmers.length > 0 && <span className="block text-[13px] text-gray-400 truncate">{f.swimmers.join(', ')}</span>}
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            <ReachTags f={f} />
                          </span>
                        </span>
                      </label>
                      <Btn size="sm" variant={f.blocked ? 'secondary' : 'danger'} icon={f.blocked ? 'rotate' : 'ban'} disabled={blocking === f.id} onClick={() => setBlocked(f, !f.blocked)}>
                        {f.blocked ? t('admin.ann.unblock') : t('admin.ann.block')}
                      </Btn>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </Step>

        {/* 3. How: three channels, each ON / OFF with its count or why not */}
        <Step n={3} title={t('admin.ann.how')} hint={t('admin.ann.howApp')}>
          <ChannelRow icon="bell" checked={push} onChange={setPush} label={t('admin.ann.push')}
            desc={t(kind === 'promo' ? 'admin.ann.pushDescPromo' : 'admin.ann.pushDesc')}
            count={t('admin.ann.chanCount', { n: appCount })} />
          <ChannelRow icon="mail" checked={email} onChange={setEmail} label={t('admin.ann.email')}
            desc={t(kind === 'promo' ? 'admin.ann.emailDescPromo' : 'admin.ann.emailDesc')}
            count={t('admin.ann.chanCount', { n: mailCount })} />
          <ChannelRow icon="chat" checked={sms} onChange={v => { setSms(v); setSmsTick(false) }} label={t('admin.ann.sms')}
            desc={t('admin.ann.smsDesc')} blockedWhy={smsWhy}
            count={t('admin.ann.smsCount', { n: smsCount })}>
            <div className="rounded-lg bg-[#0b1324] p-3">
              <p className="text-[12px] text-gray-400 mb-1">{t('admin.ann.smsPreview')}</p>
              <p className="text-[14px] text-gray-100 leading-6 break-words">{smsMsg}</p>
              <p className="text-[12px] text-gray-400 mt-2">{t('admin.ann.smsParts', { n: smsParts, total: smsParts * smsCount })}</p>
            </div>
          </ChannelRow>
          {smsCount === 0 && kind === 'notice' && families != null && <p className="text-[13px] text-gray-400 -mt-1">{t('admin.ann.smsNobody')}</p>}

          <p className="pt-2 text-[13px] font-semibold uppercase tracking-wide text-gray-400">{t('admin.ann.extras')}</p>
          <SwitchRow icon="check" checked={needsAck} onChange={setNeedsAck} label={t('admin.ann.needsAck')} desc={t('admin.ann.needsAckNote')} />
          <div className={`rounded-xl border border-[#1e3a6e] bg-[#0d1529] p-4 ${!push && !email ? 'opacity-60' : ''}`}>
            <div className="flex items-start gap-3">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1a2a4d] text-gray-300"><Icon name="rotate" size={20} /></span>
              <div className="flex-1">
                <p className="text-[15px] font-semibold text-white">{t('admin.ann.autoRemind')}</p>
                <p className="text-[13px] text-gray-400 mt-0.5">{!push && !email ? t('admin.ann.autoRemindNeeds') : t('admin.ann.autoRemindDesc')}</p>
                <div className="mt-3">
                  <Segmented label={t('admin.ann.autoRemind')} disabled={!push && !email} value={remindAfter} onChange={setRemindAfter}
                    options={[{ value: 0, label: t('admin.ann.autoRemindOff') }, ...[24, 48, 72].map(h => ({ value: h, label: t('admin.ann.autoRemindAfter', { n: h }) }))]} />
                </div>
              </div>
            </div>
          </div>
        </Step>

        {/* 4. When */}
        <Step n={4} title={t('admin.ann.when')}>
          <ChoiceCards label={t('admin.ann.when')} value={later ? 'later' : 'now'} onChange={v => { setLater(v === 'later'); if (v === 'later' && !sendAt) setSendAt(tomorrowNine()) }} options={[
            { value: 'now', label: t('admin.ann.whenNow'), desc: t('admin.ann.whenNowDesc'), icon: 'send' },
            { value: 'later', label: t('admin.ann.whenLater'), desc: t('admin.ann.whenLaterDesc'), icon: 'clock' },
          ]} />
          {later && (
            <div className="rounded-xl border border-[#c9a84c]/50 bg-[#c9a84c]/[.06] p-4">
              <label className="block">
                <span className="block text-gray-200 text-sm font-medium mb-1.5">{t('admin.ann.whenPick')}</span>
                <input type="datetime-local" className={`${inputCls} sm:max-w-xs`} min={minLater} value={sendAt} onChange={e => setSendAt(e.target.value)} />
              </label>
              <p className="text-[13px] text-gray-400 mt-2">{t('admin.ann.whenNote')}</p>
            </div>
          )}
          <SwitchRow icon="bookmark" checked={pinned} onChange={setPinned} label={t('admin.ann.pinned')} desc={t('admin.ann.pinnedDesc')} />
          <SwitchRow icon="calendar" checked={untilOn} onChange={v => { setUntilOn(v); if (v && !until) setUntil(dayFromNow(7)) }} label={t('admin.ann.untilLabel')} desc={t('admin.ann.untilDesc')}>
            <input type="date" className={`${inputCls} sm:max-w-xs`} aria-label={t('admin.ann.untilLabel')} value={until} min={dayFromNow(0)} onChange={e => setUntil(e.target.value)} />
          </SwitchRow>
        </Step>
      </div>

      {/* The send bar: what will happen, what is missing, and the two actions. */}
      <div className="sticky bottom-0 z-10 -mx-5 md:-mx-8 mt-6 border-t border-[#2a4a80] bg-[#0d1529]/95 backdrop-blur px-5 md:px-8 py-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <p className="text-white text-[15px] font-semibold">{families == null ? t('common.loading') : `${t('admin.ann.reach', { n: reach.length })} · ${whenText}`}</p>
              {missing.length > 0
                ? <p className="text-[13px] text-amber-300 mt-0.5">{t('admin.ann.need', { list: missing.join('、') })}</p>
                : <p className="text-[13px] text-gray-400 mt-0.5">{channels}</p>}
              {sms && smsWhy && kind !== 'promo' && <p className="text-[13px] text-amber-300 mt-0.5">{t('admin.ann.dlg.notSent', { why: smsWhy })}</p>}
              {testNote && <p className="text-[13px] text-emerald-300 mt-0.5" role="status">{testNote}</p>}
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <Btn icon="mail" onClick={sendTest} disabled={!title.trim() || testing} title={!title.trim() ? t('admin.ann.need.title') : undefined}>
                {testing ? t('admin.ann.testSending') : smsOn && testPhone ? t('admin.ann.testBoth') : t('admin.ann.test')}
              </Btn>
              <Btn variant="primary" size="lg" icon={later ? 'clock' : 'send'} onClick={() => setConfirmPost(true)} disabled={!canPost}>
                {later ? t('admin.ann.schedule') : t('admin.ann.post')}
              </Btn>
            </div>
          </div>
      </div>

      {confirmPost && (
        <Dialog title={later ? t('admin.ann.dlgTitleLater') : t('admin.ann.dlgTitle')} onClose={() => !busy && setConfirmPost(false)}
          actions={<>
            <Btn size="lg" onClick={() => setConfirmPost(false)} disabled={busy}>{t('admin.ann.back')}</Btn>
            <Btn variant="primary" size="lg" icon={later ? 'clock' : 'send'} onClick={post} disabled={busy || !armed || (smsOn && !smsTick)}>
              {busy ? t('admin.ann.posting') : later ? t('admin.ann.confirmSchedule') : t('admin.ann.confirm')}
            </Btn>
          </>}>
          <div className="rounded-xl bg-[#0b1324] p-4">
            <p className="text-[13px] text-gray-400">{t('admin.ann.title')}</p>
            <p className="text-white text-base font-semibold break-words">{title}</p>
            <p className="text-[13px] text-gray-300 mt-2">
              {later && sendAt ? t('admin.ann.confirmLater', { n: reach.length, date: when(new Date(sendAt).toISOString()) }) : t('admin.ann.confirmLine', { n: reach.length })}
            </p>
          </div>
          <ul className="space-y-2">
            <DlgLine icon="megaphone" on label={t('admin.ann.dlg.list')} value={t('admin.ann.chanCount', { n: reach.length })} />
            <DlgLine icon="bell" on={push} label={t('admin.ann.push')} value={push ? t('admin.ann.chanCount', { n: appCount }) : t('admin.ann.dlg.off')} />
            <DlgLine icon="mail" on={email} label={t('admin.ann.email')} value={email ? t('admin.ann.chanCount', { n: mailCount }) : t('admin.ann.dlg.off')} />
            <DlgLine icon="chat" on={smsOn} label={t('admin.ann.sms')} value={smsOn ? t('admin.ann.smsCountParts', { n: smsCount, total: smsParts * smsCount }) : sms && smsWhy ? t('admin.ann.dlg.notSent', { why: smsWhy }) : t('admin.ann.dlg.off')} />
          </ul>
          {(needsAck || ((push || email) && remindAfter > 0)) && (
            <p className="text-[13px] text-gray-300">{[needsAck && t('admin.ann.confirmAck'), (push || email) && remindAfter > 0 && t('admin.ann.confirmRemind', { n: remindAfter })].filter(Boolean).join(' · ')}</p>
          )}
          {smsOn && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border-2 border-amber-400/60 bg-amber-500/10 p-4">
              <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-[#c9a84c]" checked={smsTick} onChange={e => setSmsTick(e.target.checked)} />
              <span className="text-[15px] text-amber-100">{t('admin.ann.smsTick', { n: smsCount })}</span>
            </label>
          )}
          <p className="text-[13px] text-gray-400">{t(later ? 'admin.ann.dlg.noteLater' : 'admin.ann.dlg.note')}</p>
        </Dialog>
      )}

      {/* What was posted */}
      <h2 className="mt-10 mb-4 text-white text-xl font-bold">{t('admin.ann.listTitle')}</h2>
      {!list ? <p className="text-gray-400 text-sm">{t('common.loading')}</p>
        : list.length === 0 ? <p className="rounded-xl border border-dashed border-[#1e3a6e] p-6 text-center text-gray-500">{t('admin.ann.empty')}</p>
        : (
          <div className="space-y-4">
            {list.map(a => (
              <article key={a.id} className={`rounded-2xl border p-5 ${a.pending ? 'border-sky-400/40 bg-[#10203f]' : expired(a) ? 'border-[#1e3a6e] bg-[#0f1a33] opacity-70' : 'border-[#1e3a6e] bg-[#111d38]'}`}>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  {a.pending && <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-1 text-[12px] font-semibold text-sky-300"><Icon name="clock" size={14} />{t('admin.ann.pendingTag')} · {a.send_at ? when(a.send_at) : ''}</span>}
                  {a.pinned && <span className="inline-flex items-center gap-1 rounded-full bg-[#c9a84c]/15 px-2.5 py-1 text-[12px] font-semibold text-[#e6c76a]"><Icon name="bookmark" size={14} />{t('admin.ann.pinnedTag')}</span>}
                  {a.kind === 'promo' && <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-500/15 px-2.5 py-1 text-[12px] font-semibold text-fuchsia-300"><Icon name="gift" size={14} />{t('admin.ann.promoTag')}</span>}
                  {expired(a) && <span className="rounded-full bg-gray-500/20 px-2.5 py-1 text-[12px] text-gray-300">{t('admin.ann.endedTag')}</span>}
                </div>
                <h3 className="text-white text-lg font-semibold">{a.title}</h3>
                <p className="text-gray-400 text-[13px] mt-1">
                  {a.pending ? t('admin.ann.writtenFor', { who: whoLine(a) }) : `${when(a.created_at)} · ${whoLine(a)}`}
                  {a.pending ? ` · ${[a.want_push ? t('admin.ann.push') : '', a.want_email ? t('admin.ann.email') : '', a.want_sms ? t('admin.ann.sms') : ''].filter(Boolean).join(' + ') || t('admin.ann.howAppOnly')}` : ''}
                  {a.edited_at ? ` · ${t('admin.ann.editedAt', { date: when(a.edited_at) })}` : ''}
                  {a.expires_at ? ` · ${t(expired(a) ? 'admin.ann.ended' : 'admin.ann.endsOn', { date: when(a.expires_at) })}` : ''}
                  {a.pushed_at ? ` · ${t('admin.ann.pushedTo', { n: a.push_count ?? 0 })}` : ''}
                  {a.emailed_at ? ` · ${t('admin.ann.emailedTo', { n: a.email_count ?? 0 })}` : ''}
                  {a.texted_at ? ` · ${t('admin.ann.textedTo', { n: a.sms_count ?? 0 })}` : ''}
                </p>
                {editing === a.id
                  ? <EditForm a={a} onDone={() => { setEditing(null); load() }} onAlert={setAlertMsg} />
                  : a.body && <p className="text-gray-200 text-[15px] leading-7 mt-3 whitespace-pre-wrap">{a.body}</p>}

                {a.stats && (
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:max-w-md">
                    <Meter label={t('admin.ann.seenLabel')} n={a.stats.seen} total={a.stats.reach} />
                    {a.needs_ack && <Meter label={t('admin.ann.ackedLabel')} n={a.stats.acked} total={a.stats.reach} green />}
                  </div>
                )}
                {(a.reminders || []).length > 0 && (
                  <p className="text-gray-400 text-[13px] mt-2">
                    {(a.reminders || []).map(r => t(r.auto ? 'admin.ann.remindedAuto' : 'admin.ann.reminded', { date: when(r.at), n: r.families })).join(' · ')}
                  </p>
                )}
                {!a.pending && !a.auto_reminded_at && a.remind_after_hours ? (
                  <p className="text-gray-400 text-[13px] mt-1">{t('admin.ann.autoPlanned', { date: when(new Date(Date.parse(a.created_at) + a.remind_after_hours * 3600000).toISOString()) })}</p>
                ) : null}

                {editing !== a.id && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#1e3a6e] pt-4">
                    {sendAsk === a.id ? (
                      <>
                        <span className="text-sm text-white mr-1">{t('admin.ann.sendNowAsk')}</span>
                        <Btn size="sm" onClick={() => setSendAsk(null)}>{t('admin.ann.keep')}</Btn>
                        <Btn size="sm" variant="primary" icon="send" onClick={() => { setSendAsk(null); sendNow(a.id) }}>{t('admin.ann.sendNowYes')}</Btn>
                      </>
                    ) : confirmDel === a.id ? (
                      <>
                        <span className="text-sm text-red-200 mr-1">{t(a.pending ? 'admin.ann.cancelAsk' : 'admin.ann.removeAsk')}</span>
                        <Btn size="sm" onClick={() => setConfirmDel(null)}>{t('admin.ann.keep')}</Btn>
                        <Btn size="sm" variant="danger" icon="trash" onClick={() => remove(a.id)}>{t(a.pending ? 'admin.ann.cancelScheduled' : 'admin.ann.removeYes')}</Btn>
                      </>
                    ) : (
                      <>
                        {a.pending && <Btn size="sm" variant="primary" icon="send" onClick={() => setSendAsk(a.id)}>{t('admin.ann.sendNow')}</Btn>}
                        {a.stats && <Btn size="sm" icon="eye" onClick={() => setOpenReads(v => (v === a.id ? null : a.id))}>{openReads === a.id ? t('admin.ann.hideReads') : t('admin.ann.showReads')}</Btn>}
                        <Btn size="sm" icon="pencil" onClick={() => setEditing(a.id)}>{t('admin.ann.edit')}</Btn>
                        <span className="flex-1" />
                        <Btn size="sm" variant="danger" icon="trash" onClick={() => setConfirmDel(a.id)}>{t(a.pending ? 'admin.ann.cancelScheduled' : 'admin.ann.remove')}</Btn>
                      </>
                    )}
                  </div>
                )}
                {openReads === a.id && <ReadsPanel a={a} onReminded={load} onAlert={setAlertMsg} />}
              </article>
            ))}
          </div>
        )}
    </div>
  )
}

/** What a family can get: push (and offers), newsletter, text. */
function ReachTags({ f }: { f: Family }) {
  const t = useT()
  const p = f.push || (f.hasApp ? 'on' : 'none')
  return (
    <>
      {p === 'news' ? <Tag tone="ok" icon="bell">{t('admin.ann.tag.news')}</Tag>
        : p === 'on' ? <Tag tone="ok" icon="bell">{t('admin.ann.tag.push')}</Tag>
        : p === 'off' ? <Tag tone="warn" icon="bell">{t('admin.ann.tag.pushOff')}</Tag>
        : <Tag tone="dim">{t('admin.ann.tag.noApp')}</Tag>}
      {f.subscribed ? <Tag tone="ok" icon="mail">{t('admin.ann.tag.mail')}</Tag> : <Tag tone="dim" icon="mail">{t('admin.ann.tag.noMail')}</Tag>}
      {f.sms ? <Tag tone="ok" icon="chat">{t('admin.ann.tag.sms')}</Tag> : <Tag tone="dim" icon="chat">{t('admin.ann.tag.noSms')}</Tag>}
    </>
  )
}

/** One line of the confirm: a channel, on or off, and its count. */
function DlgLine({ icon, on, label, value }: { icon: string; on: boolean; label: string; value: string }) {
  return (
    <li className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${on ? 'border-[#c9a84c]/50 bg-[#c9a84c]/[.06]' : 'border-[#1e3a6e]'}`}>
      <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-[#c9a84c] text-[#0d1529]' : 'bg-[#1a2a4d] text-gray-500'}`}><Icon name={icon} size={18} /></span>
      <span className={`flex-1 text-[15px] font-semibold ${on ? 'text-white' : 'text-gray-500'}`}>{label}</span>
      <span className={`text-[14px] text-right ${on ? 'text-[#e6c76a] font-semibold' : 'text-gray-500'}`}>{value}</span>
    </li>
  )
}

function Meter({ label, n, total, green }: { label: string; n: number; total: number; green?: boolean }) {
  const pct = total ? Math.round((n / total) * 100) : 0
  return (
    <div className="rounded-xl bg-[#0b1324] p-3">
      <p className="text-[12px] text-gray-400">{label}</p>
      <p className="text-white text-lg font-bold">{n}<span className="text-gray-500 text-sm font-normal"> / {total}</span></p>
      <div className="mt-1.5 h-1.5 rounded-full bg-[#1e2c4a]"><div className={`h-1.5 rounded-full ${green ? 'bg-emerald-400' : 'bg-[#c9a84c]'}`} style={{ width: `${pct}%` }} /></div>
    </div>
  )
}

/* Who an announcement is for, seen or not; reminding the rest. */
function ReadsPanel({ a, onReminded, onAlert }: { a: Row; onReminded: () => void; onAlert: (m: string) => void }) {
  const t = useT()
  const locale = useLocale()
  const [rows, setRows] = useState<ReadRow[] | null>(null)
  const [tab, setTab] = useState<'unseen' | 'seen'>('unseen')
  const [push, setPush] = useState(!!a.pushed_at)
  const [email, setEmail] = useState(!!a.emailed_at || !a.pushed_at)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/announcements?reads=${encodeURIComponent(a.id)}`, { cache: 'no-store' }).catch(() => null)
    if (!r || !r.ok) { onAlert(t('admin.ann.err.reads')); return }
    setRows((await r.json()).families || [])
  }, [a.id, onAlert, t])
  useEffect(() => { const id = setTimeout(load, 0); return () => clearTimeout(id) }, [load])

  const pending = (r: ReadRow) => !r.seen_at || (!!a.needs_ack && !r.acked_at)
  const unseen = (rows || []).filter(pending)
  const seen = (rows || []).filter(r => !pending(r))
  const shown = tab === 'unseen' ? unseen : seen
  const when = (iso: string) => new Date(iso).toLocaleString(dateTag(locale, 'en-US'), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const viaLabel = (v: 'app' | 'web' | 'email') => t('admin.ann.via.' + v)

  async function remind() {
    setBusy(true); setNote(null)
    const r = await fetch('/api/admin/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ remind: a.id, push, email }),
    }).catch(() => null)
    setBusy(false); setAsking(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { onAlert(t('admin.ann.err.save')); return }
    const parts = [t('admin.ann.remindedNow', { n: d.families })]
    if (d.pushed != null) parts.push(t('admin.ann.donePushed', { n: d.pushed }))
    if (d.emailing) parts.push(t('admin.ann.doneEmailing'))
    setNote(parts.join(' '))
    onReminded()
  }

  async function copy() {
    const text = unseen.map(r => [r.name, r.swimmers.join(', '), r.phone || '', r.email || ''].filter(Boolean).join('\t')).join('\n')
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { onAlert(t('admin.ann.err.copy')) }
  }

  if (!rows) return <p className="text-gray-400 text-sm mt-4">{t('common.loading')}</p>
  return (
    <div className="mt-4 rounded-xl border border-[#1e3a6e] bg-[#0d1529] overflow-hidden">
      <div className="p-3 border-b border-[#1e3a6e]">
        <Segmented label={t('admin.ann.showReads')} value={tab} onChange={setTab} options={[
          { value: 'unseen', label: t(a.needs_ack ? 'admin.ann.tabNotAcked' : 'admin.ann.tabUnseen', { n: unseen.length }) },
          { value: 'seen', label: t(a.needs_ack ? 'admin.ann.tabAcked' : 'admin.ann.tabSeen', { n: seen.length }) },
        ]} />
      </div>
      {tab === 'unseen' && unseen.length > 0 && (
        <div className="p-4 border-b border-[#1e3a6e] space-y-3 bg-[#c9a84c]/[.04]">
          <p className="text-[13px] text-gray-300">{t('admin.ann.unseenHelp')}</p>
          <div className="flex flex-wrap gap-2">
            <Chip on={push} onClick={() => setPush(!push)}>{t('admin.ann.push')}</Chip>
            <Chip on={email} onClick={() => setEmail(!email)}>{t('admin.ann.email')}</Chip>
          </div>
          {asking ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-white">{t('admin.ann.remindAsk', { n: unseen.length })}</span>
              <Btn size="sm" onClick={() => setAsking(false)} disabled={busy}>{t('admin.ann.back')}</Btn>
              <Btn size="sm" variant="primary" icon="send" onClick={remind} disabled={busy}>{busy ? t('admin.ann.posting') : t('admin.ann.remindYes', { n: unseen.length })}</Btn>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Btn size="sm" variant="primary" icon="bell" onClick={() => setAsking(true)} disabled={!push && !email}>{t('admin.ann.remind', { n: unseen.length })}</Btn>
              <Btn size="sm" icon="copy" onClick={copy}>{copied ? t('admin.ann.copied') : t('admin.ann.copyList')}</Btn>
            </div>
          )}
          {!push && !email && <p className="text-[13px] text-amber-300">{t('admin.ann.remindNeeds')}</p>}
          {note && <p className="text-sm text-emerald-300" role="status">{note}</p>}
        </div>
      )}
      <ul className="max-h-96 overflow-y-auto divide-y divide-[#1e3a6e]">
        {shown.length === 0 && <li className="p-4 text-sm text-gray-500">{t(tab === 'unseen' ? 'admin.ann.allSeen' : 'admin.ann.noneSeen')}</li>}
        {shown.map(r => (
          <li key={r.id} className="flex items-center gap-3 px-4 py-3 min-h-[60px]">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] text-white truncate">{r.name}</p>
              <p className="text-[13px] text-gray-400 truncate">
                {[r.swimmers.join(', '), r.hasApp ? t('admin.ann.hasApp') : t('admin.ann.noApp')].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="shrink-0 text-right text-[13px]">
              {r.seen_at ? (
                <>
                  <p className="text-emerald-300">{r.acked_at ? t('admin.ann.ackedAt', { date: when(r.acked_at) }) : t('admin.ann.seenAt', { date: when(r.seen_at) })}</p>
                  <p className="text-gray-500">{r.via.map(viaLabel).join(' / ')}</p>
                </>
              ) : r.phone ? (
                <a href={`tel:${r.phone}`} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#2a4a80] px-3 text-[#e6c76a] hover:border-[#c9a84c]"><Icon name="phone" size={16} />{r.phone}</a>
              ) : <span className="text-gray-500">{r.email}</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* Changing an announcement after posting: the words, pin, end date and 收到;
   while it waits, also when and how it goes. Who it is for stays. */
function EditForm({ a, onDone, onAlert }: { a: Row; onDone: () => void; onAlert: (m: string) => void }) {
  const t = useT()
  const [title, setTitle] = useState(a.title)
  const [body, setBody] = useState(a.body)
  const [pinned, setPinned] = useState(a.pinned)
  const [untilOn, setUntilOn] = useState(!!a.expires_at)
  const [until, setUntil] = useState(a.expires_at ? localInput(a.expires_at).slice(0, 10) : '')
  const [needsAck, setNeedsAck] = useState(!!a.needs_ack)
  const [sendAt, setSendAt] = useState(a.send_at ? localInput(a.send_at) : '')
  const [push, setPush] = useState(!!a.want_push)
  const [email, setEmail] = useState(!!a.want_email)
  const [sms, setSms] = useState(!!a.want_sms)
  const smsAllowed = a.want_sms !== undefined && a.kind !== 'promo'
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const r = await fetch('/api/admin/announcements', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: a.id, title, body, pinned, needs_ack: needsAck,
        expires_at: untilOn && until ? new Date(until + 'T23:59:00').toISOString() : null,
        ...(a.pending ? { send_at: sendAt ? new Date(sendAt).toISOString() : null, push, email, ...(smsAllowed ? { sms } : {}) } : {}),
      }),
    }).catch(() => null)
    setBusy(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { onAlert(t(d.code === 'bad_expiry' ? 'admin.ann.err.expiry' : d.code === 'bad_send_at' ? 'admin.ann.err.sendAt' : d.code === 'sms_quiet' ? 'admin.ann.err.smsQuiet' : 'admin.ann.err.save')); return }
    onDone()
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-[#c9a84c]/50 bg-[#0d1529] p-4">
      <p className="flex items-center gap-2 text-[#e6c76a] text-sm font-semibold"><Icon name="pencil" size={16} />{t('admin.ann.editing')}</p>
      <label className="block">
        <span className="block text-gray-200 text-sm font-medium mb-1.5">{t('admin.ann.title')}</span>
        <input className={inputCls} value={title} maxLength={120} onChange={e => setTitle(e.target.value)} />
      </label>
      <label className="block">
        <span className="block text-gray-200 text-sm font-medium mb-1.5">{t('admin.ann.body')}</span>
        <textarea className={inputCls} rows={4} value={body} maxLength={4000} onChange={e => setBody(e.target.value)} />
      </label>
      {a.pending && (
        <>
          <label className="block">
            <span className="block text-gray-200 text-sm font-medium mb-1.5">{t('admin.ann.whenPick')}</span>
            <input type="datetime-local" className={`${inputCls} sm:max-w-xs`} value={sendAt} onChange={e => setSendAt(e.target.value)} />
          </label>
          <SwitchRow icon="bell" checked={push} onChange={setPush} label={t('admin.ann.push')} />
          <SwitchRow icon="mail" checked={email} onChange={setEmail} label={t('admin.ann.email')} />
          {smsAllowed && <SwitchRow icon="chat" checked={sms} onChange={setSms} label={t('admin.ann.sms')} desc={t('admin.ann.smsEditNote')} />}
        </>
      )}
      <SwitchRow icon="check" checked={needsAck} onChange={setNeedsAck} label={t('admin.ann.needsAck')} />
      <SwitchRow icon="bookmark" checked={pinned} onChange={setPinned} label={t('admin.ann.pinned')} />
      <SwitchRow icon="calendar" checked={untilOn} onChange={v => { setUntilOn(v); if (v && !until) setUntil(dayFromNow(7)) }} label={t('admin.ann.untilLabel')}>
        <input type="date" className={`${inputCls} sm:max-w-xs`} aria-label={t('admin.ann.untilLabel')} value={until} onChange={e => setUntil(e.target.value)} />
      </SwitchRow>
      <p className="text-[13px] text-gray-400">{t(a.pending ? 'admin.ann.editNotePending' : 'admin.ann.editNote')}</p>
      <div className="flex flex-wrap gap-3">
        <Btn onClick={onDone} disabled={busy}>{t('common.cancel')}</Btn>
        <Btn variant="primary" icon="check" onClick={save} disabled={busy || !title.trim() || (a.pending && !sendAt)}>
          {busy ? t('admin.ann.posting') : t('admin.ann.save')}
        </Btn>
      </div>
    </div>
  )
}
