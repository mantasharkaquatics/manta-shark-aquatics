'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import AlertModal from '@/components/AlertModal'
import { useT, useLocale } from '@/lib/i18n/provider'
import { dateTag } from '@/lib/i18n'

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
   waits, the time and how it goes). */

type Row = {
  id: string; title: string; body: string; pinned: boolean; expires_at: string | null
  pushed_at: string | null; push_count: number | null; created_at: string
  audience?: 'all' | 'some'; recipients?: string[]; excluded?: string[]
  kind?: 'notice' | 'promo'; emailed_at?: string | null; email_count?: number | null
  needs_ack?: boolean; remind_after_hours?: number | null; auto_reminded_at?: string | null
  reminders?: { at: string; auto: boolean; push: number | null; email: boolean; families: number }[]
  stats?: { reach: number; seen: number; acked: number } | null
  pending?: boolean; send_at?: string | null; want_push?: boolean; want_email?: boolean; edited_at?: string | null
}
type ReadRow = Family & { phone: string | null; seen_at: string | null; via: ('app' | 'web' | 'email')[]; acked_at: string | null }
type Family = {
  id: string; name: string; email: string | null; swimmers: string[]; blocked: boolean; subscribed: boolean; hasApp: boolean
  levels?: number[]; coaches?: string[]; team?: boolean; fixed?: boolean; soon?: boolean
}
type Coach = { id: string; name: string }

/** An ISO time as the value of a datetime-local field, in this computer's zone. */
const localInput = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const field = 'w-full rounded-lg border border-[#1e3a6e] bg-[#0d1529] px-3 py-2 text-white text-sm focus:outline-none focus:border-[#c9a84c]'
const box = field.replace('w-full ', 'w-auto ')
const pill = (on: boolean) => `px-3 py-1.5 rounded-lg text-sm border ${on ? 'bg-[#c9a84c] text-[#0d1529] border-[#c9a84c] font-semibold' : 'border-[#1e3a6e] text-gray-300'}`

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
  const [fApp, setFApp] = useState(false)
  const [later, setLater] = useState(false)
  const [sendAt, setSendAt] = useState('')
  const [testing, setTesting] = useState(false)
  const [testNote, setTestNote] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmPost, setConfirmPost] = useState(false)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [blocking, setBlocking] = useState<string | null>(null)
  const [alertMsg, setAlertMsg] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [now] = useState(() => Date.now())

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
  const appCount = reach.filter(f => f.hasApp).length
  const mailCount = reach.filter(f => f.email && (kind === 'notice' || f.subscribed)).length

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (families || []).filter(f =>
      (!q || [f.name, f.email || '', ...f.swimmers].some(s => s.toLowerCase().includes(q)))
      && (!fLevel || (f.levels || []).includes(fLevel))
      && (!fCoach || (f.coaches || []).includes(fCoach))
      && (!fTeam || f.team) && (!fFixed || f.fixed) && (!fSoon || f.soon) && (!fApp || f.hasApp))
  }, [families, search, fLevel, fCoach, fTeam, fFixed, fSoon, fApp])
  const filtering = !!(search.trim() || fLevel || fCoach || fTeam || fFixed || fSoon || fApp)
  const levelsThere = useMemo(() => [...new Set((families || []).flatMap(f => f.levels || []))].sort((x, y) => x - y), [families])
  const clearFilters = () => { setSearch(''); setFLevel(0); setFCoach(''); setFTeam(false); setFFixed(false); setFSoon(false); setFApp(false) }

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
        title, body, pinned, push, email, kind, audience, picked,
        needs_ack: needsAck, remind_after_hours: (push || email) && remindAfter ? remindAfter : null,
        send_at: later && sendAt ? new Date(sendAt).toISOString() : null,
        expires_at: until ? new Date(until + 'T23:59:00').toISOString() : null,
      }),
    }).catch(() => null)
    setBusy(false); setConfirmPost(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) {
      setAlertMsg(t(d.code === 'bad_expiry' ? 'admin.ann.err.expiry' : d.code === 'nobody' ? 'admin.ann.err.nobody' : d.code === 'bad_send_at' ? 'admin.ann.err.sendAt' : 'admin.ann.err.save'))
      return
    }
    setTitle(''); setBody(''); setPinned(false); setUntil(''); setNeedsAck(false); setRemindAfter(0); setLater(false); setSendAt(''); setTestNote(null)
    if (d.scheduled) { setDone(t('admin.ann.scheduledDone', { n: d.reach, date: when(d.scheduled) })); load(); return }
    const parts = [t('admin.ann.postedTo', { n: d.reach })]
    if (d.pushed != null) parts.push(t('admin.ann.donePushed', { n: d.pushed }))
    if (d.emailing) parts.push(t('admin.ann.doneEmailing'))
    setDone(parts.join(' '))
    load()
    if (d.emailing) setTimeout(load, 60000)
  }

  async function sendTest() {
    setTesting(true); setTestNote(null)
    const r = await fetch('/api/admin/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ test: true, title, body, kind, needs_ack: needsAck }),
    }).catch(() => null)
    setTesting(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { setAlertMsg(t(d.code === 'no_email' ? 'admin.ann.err.noEmail' : 'admin.ann.err.test')); return }
    setTestNote(t('admin.ann.testSent', { to: d.to }))
  }

  async function sendNow(id: string) {
    const r = await fetch('/api/admin/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ send_now: id }),
    }).catch(() => null)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { setAlertMsg(t('admin.ann.err.save')); load(); return }
    const parts = [t('admin.ann.postedTo', { n: d.reach })]
    if (d.pushed != null) parts.push(t('admin.ann.donePushed', { n: d.pushed }))
    if (d.emailing) parts.push(t('admin.ann.doneEmailing'))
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
  const canPost = !!title.trim() && reach.length > 0 && (!later || (!!sendAt && sendAt > minLater))

  return (
    <div className="p-6 md:p-8 max-w-3xl">
      <AlertModal message={alertMsg} onClose={() => setAlertMsg(null)} />
      <h1 className="text-2xl font-bold text-white">{t('admin.nav.announcements')}</h1>
      <p className="text-gray-400 text-sm mt-1 mb-6">{t('admin.ann.intro')}</p>

      <section className="rounded-xl border border-[#1e3a6e] bg-[#111d38] p-4 space-y-4 mb-8">
        <label className="block">
          <span className="block text-gray-300 text-xs mb-1">{t('admin.ann.title')}</span>
          <input className={field} value={title} maxLength={120} onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="block">
          <span className="block text-gray-300 text-xs mb-1">{t('admin.ann.body')}</span>
          <textarea className={field} rows={5} value={body} maxLength={4000} onChange={e => setBody(e.target.value)} />
        </label>

        {/* Who */}
        <div>
          <span className="block text-gray-300 text-xs mb-1.5">{t('admin.ann.who')}</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('admin.ann.who')}>
            <button type="button" role="radio" aria-checked={audience === 'all'} className={pill(audience === 'all')} onClick={() => pickAudience('all')}>{t('admin.ann.whoAll')}</button>
            <button type="button" role="radio" aria-checked={audience === 'some'} className={pill(audience === 'some')} onClick={() => pickAudience('some')}>{t('admin.ann.whoSome')}</button>
          </div>
          <p className="text-sm text-white mt-2" role="status">
            {families == null ? t('common.loading') : t('admin.ann.reach', { n: reach.length })}
            {families != null && (
              <span className="text-gray-400">
                {leftOut ? ` · ${t('admin.ann.leftOut', { n: leftOut })}` : ''}
                {blockedCount ? ` · ${t('admin.ann.blockedN', { n: blockedCount })}` : ''}
              </span>
            )}
          </p>
          {families != null && (
            <button type="button" onClick={() => setShowList(v => !v)} className="mt-2 text-sm text-[#c9a84c] underline underline-offset-2">
              {showList ? t('admin.ann.hideList') : audience === 'all' ? t('admin.ann.showListAll') : t('admin.ann.showListSome')}
            </button>
          )}
          {showList && families != null && (
            <div className="mt-3 rounded-lg border border-[#1e3a6e] bg-[#0d1529]">
              <div className="flex flex-wrap items-center gap-2 p-2 border-b border-[#1e3a6e]">
                <input className={`${field} flex-1 min-w-[12rem]`} placeholder={t('admin.ann.search')} aria-label={t('admin.ann.search')} value={search} onChange={e => setSearch(e.target.value)} />
                <button type="button" onClick={() => setAllShown(true)} className="px-3 py-1.5 rounded-lg border border-[#1e3a6e] text-gray-300 text-sm">{t('admin.ann.tickAll')}</button>
                <button type="button" onClick={() => setAllShown(false)} className="px-3 py-1.5 rounded-lg border border-[#1e3a6e] text-gray-300 text-sm">{t('admin.ann.tickNone')}</button>
              </div>
              <div className="flex flex-wrap items-center gap-2 px-2 py-2 border-b border-[#1e3a6e]">
                <select className={box} aria-label={t('admin.ann.f.level')} value={fLevel} onChange={e => setFLevel(Number(e.target.value))}>
                  <option value={0}>{t('admin.ann.f.levelAll')}</option>
                  {levelsThere.map(l => <option key={l} value={l}>{t('admin.ann.f.levelN', { n: l })}</option>)}
                </select>
                <select className={box} aria-label={t('admin.ann.f.coach')} value={fCoach} onChange={e => setFCoach(e.target.value)}>
                  <option value="">{t('admin.ann.f.coachAll')}</option>
                  {coaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {([['team', fTeam, setFTeam], ['fixed', fFixed, setFFixed], ['soon', fSoon, setFSoon], ['app', fApp, setFApp]] as const).map(([k, on, set]) => (
                  <button key={k} type="button" aria-pressed={on} onClick={() => set(!on)} className={pill(on)}>{t('admin.ann.f.' + k)}</button>
                ))}
                {filtering && <button type="button" onClick={clearFilters} className="text-xs text-gray-400 underline underline-offset-2">{t('admin.ann.f.clear')}</button>}
              </div>
              <p className="text-xs text-gray-500 px-3 pt-2">{filtering ? t('admin.ann.f.hint', { n: shown.length }) : t('admin.ann.blockHint')}</p>
              <ul className="max-h-96 overflow-y-auto divide-y divide-[#1e3a6e]">
                {shown.length === 0 && <li className="p-3 text-sm text-gray-500">{t('admin.ann.noMatch')}</li>}
                {shown.map(f => (
                  <li key={f.id} className={`flex items-center gap-3 px-3 py-2 ${f.blocked ? 'opacity-60' : ''}`}>
                    <input type="checkbox" checked={!f.blocked && ticked.has(f.id)} disabled={f.blocked} onChange={() => toggle(f.id)} aria-label={f.name} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-white truncate">
                        {f.name}
                        {f.blocked && <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">{t('admin.ann.blockedTag')}</span>}
                      </p>
                      <p className="text-xs text-gray-500 truncate">
                        {[f.swimmers.join(', '), f.hasApp ? t('admin.ann.hasApp') : '', f.subscribed ? t('admin.ann.subscribed') : ''].filter(Boolean).join(' · ') || f.email}
                      </p>
                    </div>
                    <button type="button" disabled={blocking === f.id} onClick={() => setBlocked(f, !f.blocked)}
                      className={`shrink-0 px-2.5 py-1 rounded-lg text-xs border disabled:opacity-50 ${f.blocked ? 'border-gray-500 text-gray-300' : 'border-red-500/50 text-red-300'}`}>
                      {f.blocked ? t('admin.ann.unblock') : t('admin.ann.block')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* What kind */}
        <div>
          <span className="block text-gray-300 text-xs mb-1.5">{t('admin.ann.kind')}</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('admin.ann.kind')}>
            <button type="button" role="radio" aria-checked={kind === 'notice'} className={pill(kind === 'notice')} onClick={() => setKind('notice')}>{t('admin.ann.kindNotice')}</button>
            <button type="button" role="radio" aria-checked={kind === 'promo'} className={pill(kind === 'promo')} onClick={() => setKind('promo')}>{t('admin.ann.kindPromo')}</button>
          </div>
          <p className="text-xs text-gray-400 mt-1.5">{t(kind === 'notice' ? 'admin.ann.kindNoticeNote' : 'admin.ann.kindPromoNote')}</p>
        </div>

        {/* How */}
        <div>
          <span className="block text-gray-300 text-xs mb-1.5">{t('admin.ann.how')}</span>
          <p className="text-sm text-gray-300">✓ {t('admin.ann.howApp')}</p>
          <label className="flex items-center gap-2 text-sm text-gray-300 mt-1.5">
            <input type="checkbox" checked={push} onChange={e => setPush(e.target.checked)} /> {t('admin.ann.push')}
            <span className="text-gray-500 text-xs">{t('admin.ann.pushCount', { n: appCount })}</span>
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-300 mt-1.5">
            <input type="checkbox" checked={email} onChange={e => setEmail(e.target.checked)} /> {t('admin.ann.email')}
            <span className="text-gray-500 text-xs">{t('admin.ann.emailCount', { n: mailCount })}</span>
          </label>
        </div>

        {/* Did they see it */}
        <div>
          <span className="block text-gray-300 text-xs mb-1.5">{t('admin.ann.follow')}</span>
          <label className="flex items-start gap-2 text-sm text-gray-300">
            <input type="checkbox" className="mt-1" checked={needsAck} onChange={e => setNeedsAck(e.target.checked)} />
            <span>{t('admin.ann.needsAck')}<span className="block text-gray-500 text-xs">{t('admin.ann.needsAckNote')}</span></span>
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm text-gray-300 mt-2">
            {t('admin.ann.autoRemind')}
            <select className={box} value={remindAfter} disabled={!push && !email} onChange={e => setRemindAfter(Number(e.target.value))}>
              <option value={0}>{t('admin.ann.autoRemindOff')}</option>
              {[24, 48, 72].map(h => <option key={h} value={h}>{t('admin.ann.autoRemindAfter', { n: h })}</option>)}
            </select>
          </label>
          {!push && !email && <p className="text-xs text-gray-500 mt-1">{t('admin.ann.autoRemindNeeds')}</p>}
        </div>

        {/* When */}
        <div>
          <span className="block text-gray-300 text-xs mb-1.5">{t('admin.ann.when')}</span>
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t('admin.ann.when')}>
            <button type="button" role="radio" aria-checked={!later} className={pill(!later)} onClick={() => setLater(false)}>{t('admin.ann.whenNow')}</button>
            <button type="button" role="radio" aria-checked={later} className={pill(later)} onClick={() => setLater(true)}>{t('admin.ann.whenLater')}</button>
            {later && <input type="datetime-local" className={box} aria-label={t('admin.ann.whenLater')} min={minLater} value={sendAt} onChange={e => setSendAt(e.target.value)} />}
          </div>
          {later && <p className="text-xs text-gray-400 mt-1.5">{t('admin.ann.whenNote')}</p>}
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-3 items-end">
          <label className="flex items-center gap-2 text-sm text-gray-300">
            <input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} /> {t('admin.ann.pinned')}
          </label>
          <label className="block">
            <span className="block text-gray-300 text-xs mb-1">{t('admin.ann.until')}</span>
            <input type="date" className={field} value={until} onChange={e => setUntil(e.target.value)} />
          </label>
        </div>

        {done && <p className="text-sm text-emerald-400" role="status">{done}</p>}
        {confirmPost ? (
          <div className="rounded-lg border border-[#c9a84c]/50 p-3 space-y-3">
            <p className="text-sm text-white">
              {later && sendAt ? t('admin.ann.confirmLater', { n: reach.length, date: when(new Date(sendAt).toISOString()) }) : t('admin.ann.confirmLine', { n: reach.length })}
              {push ? ` ${t('admin.ann.confirmPush', { n: appCount })}` : ''}
              {email ? ` ${t('admin.ann.confirmEmail', { n: mailCount })}` : ''}
              {needsAck ? ` ${t('admin.ann.confirmAck')}` : ''}
              {(push || email) && remindAfter ? ` ${t('admin.ann.confirmRemind', { n: remindAfter })}` : ''}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmPost(false)} disabled={busy} className="px-4 py-2 rounded-lg border border-[#1e3a6e] text-gray-400 text-sm">{t('common.cancel')}</button>
              <button type="button" onClick={post} disabled={busy} className="px-4 py-2 rounded-lg bg-[#c9a84c] text-[#0d1529] text-sm font-semibold disabled:opacity-50">
                {busy ? t('admin.ann.posting') : later ? t('admin.ann.confirmSchedule') : t('admin.ann.confirm')}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setConfirmPost(true)} disabled={!canPost} className="px-4 py-2 rounded-lg bg-[#c9a84c] text-[#0d1529] text-sm font-semibold disabled:opacity-40">
              {later ? t('admin.ann.schedule') : t('admin.ann.post')}
            </button>
            <button type="button" onClick={sendTest} disabled={!title.trim() || testing} className="px-4 py-2 rounded-lg border border-[#1e3a6e] text-gray-300 text-sm disabled:opacity-40">
              {testing ? t('admin.ann.testSending') : t('admin.ann.test')}
            </button>
          </div>
        )}
        {testNote && <p className="text-sm text-emerald-400" role="status">{testNote}</p>}
      </section>

      {!list ? <p className="text-gray-400 text-sm">{t('common.loading')}</p>
        : list.length === 0 ? <p className="text-gray-500 text-sm">{t('admin.ann.empty')}</p>
        : (
          <div className="space-y-3">
            {list.map(a => (
              <div key={a.id} className={`rounded-xl border p-4 ${expired(a) ? 'border-[#1e3a6e] bg-[#0f1a33] opacity-60' : 'border-[#c9a84c]/40 bg-[#111d38]'}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-white font-semibold">
                      {a.pinned && <span className="text-[#c9a84c] text-xs mr-2">{t('admin.ann.pinnedTag')}</span>}
                      {a.pending && <span className="text-xs mr-2 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">{t('admin.ann.pendingTag')}</span>}
                      {a.kind === 'promo' && <span className="text-sky-300 text-xs mr-2">{t('admin.ann.promoTag')}</span>}
                      {a.title}
                    </p>
                    <p className="text-gray-500 text-xs mt-0.5">
                      {a.pending && a.send_at ? t('admin.ann.goesAt', { date: when(a.send_at) }) : when(a.created_at)} · {whoLine(a)}
                      {a.pending ? ` · ${[a.want_push ? t('admin.ann.push') : '', a.want_email ? t('admin.ann.email') : ''].filter(Boolean).join(' + ') || t('admin.ann.howAppOnly')}` : ''}
                      {a.edited_at ? ` · ${t('admin.ann.editedAt', { date: when(a.edited_at) })}` : ''}
                      {a.expires_at ? ` · ${t(expired(a) ? 'admin.ann.ended' : 'admin.ann.endsOn', { date: when(a.expires_at) })}` : ''}
                      {a.pushed_at ? ` · ${t('admin.ann.pushedTo', { n: a.push_count ?? 0 })}` : ''}
                      {a.emailed_at ? ` · ${t('admin.ann.emailedTo', { n: a.email_count ?? 0 })}` : ''}
                    </p>
                  </div>
                  {confirmDel === a.id ? (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setConfirmDel(null)} className="px-3 py-1.5 rounded-lg border border-[#1e3a6e] text-gray-400 text-sm">{t('common.cancel')}</button>
                      <button type="button" onClick={() => remove(a.id)} className="px-3 py-1.5 rounded-lg bg-red-500/80 text-white text-sm">{t('admin.ann.removeYes')}</button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {a.pending && <button type="button" onClick={() => sendNow(a.id)} className="px-3 py-1.5 rounded-lg bg-[#c9a84c] text-[#0d1529] text-sm font-semibold">{t('admin.ann.sendNow')}</button>}
                      <button type="button" onClick={() => setEditing(v => (v === a.id ? null : a.id))} className="px-3 py-1.5 rounded-lg border border-gray-600 text-gray-300 text-sm">{t('admin.ann.edit')}</button>
                      <button type="button" onClick={() => setConfirmDel(a.id)} className="px-3 py-1.5 rounded-lg border border-gray-600 text-gray-300 text-sm">{t(a.pending ? 'admin.ann.cancelScheduled' : 'admin.ann.remove')}</button>
                    </div>
                  )}
                </div>
                {editing === a.id
                  ? <EditForm a={a} onDone={() => { setEditing(null); load() }} onAlert={setAlertMsg} />
                  : a.body && <p className="text-gray-300 text-sm mt-3 whitespace-pre-wrap">{a.body}</p>}
                {a.stats && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className="text-sm text-white">
                      {t('admin.ann.seenOf', { n: a.stats.seen, total: a.stats.reach })}
                      {a.needs_ack ? <span className="text-emerald-300"> · {t('admin.ann.ackedOf', { n: a.stats.acked, total: a.stats.reach })}</span> : ''}
                    </span>
                    <button type="button" onClick={() => setOpenReads(v => (v === a.id ? null : a.id))} className="text-sm text-[#c9a84c] underline underline-offset-2">
                      {openReads === a.id ? t('admin.ann.hideReads') : t('admin.ann.showReads')}
                    </button>
                  </div>
                )}
                {(a.reminders || []).length > 0 && (
                  <p className="text-gray-500 text-xs mt-1">
                    {(a.reminders || []).map(r => t(r.auto ? 'admin.ann.remindedAuto' : 'admin.ann.reminded', { date: when(r.at), n: r.families })).join(' · ')}
                  </p>
                )}
                {!a.auto_reminded_at && a.remind_after_hours ? (
                  <p className="text-gray-500 text-xs mt-1">{t('admin.ann.autoPlanned', { date: when(new Date(Date.parse(a.created_at) + a.remind_after_hours * 3600000).toISOString()) })}</p>
                ) : null}
                {openReads === a.id && <ReadsPanel a={a} onReminded={load} onAlert={setAlertMsg} />}
              </div>
            ))}
          </div>
        )}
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

  if (!rows) return <p className="text-gray-400 text-sm mt-3">{t('common.loading')}</p>
  return (
    <div className="mt-3 rounded-lg border border-[#1e3a6e] bg-[#0d1529]">
      <div className="flex flex-wrap gap-2 p-2 border-b border-[#1e3a6e]" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'unseen'} className={pill(tab === 'unseen')} onClick={() => setTab('unseen')}>
          {t(a.needs_ack ? 'admin.ann.tabNotAcked' : 'admin.ann.tabUnseen', { n: unseen.length })}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'seen'} className={pill(tab === 'seen')} onClick={() => setTab('seen')}>
          {t(a.needs_ack ? 'admin.ann.tabAcked' : 'admin.ann.tabSeen', { n: seen.length })}
        </button>
      </div>
      {tab === 'unseen' && unseen.length > 0 && (
        <div className="p-3 border-b border-[#1e3a6e] space-y-2">
          <p className="text-xs text-gray-400">{t('admin.ann.unseenHelp')}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={push} onChange={e => setPush(e.target.checked)} /> {t('admin.ann.push')}</label>
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={email} onChange={e => setEmail(e.target.checked)} /> {t('admin.ann.email')}</label>
            {asking ? (
              <span className="flex gap-2">
                <button type="button" onClick={() => setAsking(false)} disabled={busy} className="px-3 py-1.5 rounded-lg border border-[#1e3a6e] text-gray-400 text-sm">{t('common.cancel')}</button>
                <button type="button" onClick={remind} disabled={busy} className="px-3 py-1.5 rounded-lg bg-[#c9a84c] text-[#0d1529] text-sm font-semibold disabled:opacity-50">
                  {busy ? t('admin.ann.posting') : t('admin.ann.remindYes', { n: unseen.length })}
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setAsking(true)} disabled={!push && !email} className="px-3 py-1.5 rounded-lg bg-[#c9a84c] text-[#0d1529] text-sm font-semibold disabled:opacity-40">
                {t('admin.ann.remind', { n: unseen.length })}
              </button>
            )}
            <button type="button" onClick={copy} className="px-3 py-1.5 rounded-lg border border-[#1e3a6e] text-gray-300 text-sm">{copied ? t('admin.ann.copied') : t('admin.ann.copyList')}</button>
          </div>
          {note && <p className="text-sm text-emerald-400" role="status">{note}</p>}
        </div>
      )}
      <ul className="max-h-80 overflow-y-auto divide-y divide-[#1e3a6e]">
        {shown.length === 0 && <li className="p-3 text-sm text-gray-500">{t(tab === 'unseen' ? 'admin.ann.allSeen' : 'admin.ann.noneSeen')}</li>}
        {shown.map(r => (
          <li key={r.id} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-white truncate">{r.name}</p>
              <p className="text-xs text-gray-500 truncate">
                {[r.swimmers.join(', '), r.hasApp ? t('admin.ann.hasApp') : t('admin.ann.noApp')].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="shrink-0 text-right text-xs">
              {r.seen_at ? (
                <>
                  <p className="text-emerald-300">{r.acked_at ? t('admin.ann.ackedAt', { date: when(r.acked_at) }) : t('admin.ann.seenAt', { date: when(r.seen_at) })}</p>
                  <p className="text-gray-500">{r.via.map(viaLabel).join(' / ')}</p>
                </>
              ) : r.phone ? (
                <a href={`tel:${r.phone}`} className="text-[#c9a84c] underline underline-offset-2">{r.phone}</a>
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
  const [until, setUntil] = useState(a.expires_at ? localInput(a.expires_at).slice(0, 10) : '')
  const [needsAck, setNeedsAck] = useState(!!a.needs_ack)
  const [sendAt, setSendAt] = useState(a.send_at ? localInput(a.send_at) : '')
  const [push, setPush] = useState(!!a.want_push)
  const [email, setEmail] = useState(!!a.want_email)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const r = await fetch('/api/admin/announcements', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: a.id, title, body, pinned, needs_ack: needsAck,
        expires_at: until ? new Date(until + 'T23:59:00').toISOString() : null,
        ...(a.pending ? { send_at: sendAt ? new Date(sendAt).toISOString() : null, push, email } : {}),
      }),
    }).catch(() => null)
    setBusy(false)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { onAlert(t(d.code === 'bad_expiry' ? 'admin.ann.err.expiry' : d.code === 'bad_send_at' ? 'admin.ann.err.sendAt' : 'admin.ann.err.save')); return }
    onDone()
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-[#1e3a6e] bg-[#0d1529] p-3">
      <input className={field} value={title} maxLength={120} aria-label={t('admin.ann.title')} onChange={e => setTitle(e.target.value)} />
      <textarea className={field} rows={4} value={body} maxLength={4000} aria-label={t('admin.ann.body')} onChange={e => setBody(e.target.value)} />
      <div className="flex flex-wrap gap-x-5 gap-y-2 items-center text-sm text-gray-300">
        <label className="flex items-center gap-2"><input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} /> {t('admin.ann.pinned')}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={needsAck} onChange={e => setNeedsAck(e.target.checked)} /> {t('admin.ann.needsAck')}</label>
        <label className="flex items-center gap-2">{t('admin.ann.until')} <input type="date" className={box} value={until} onChange={e => setUntil(e.target.value)} /></label>
      </div>
      {a.pending && (
        <div className="flex flex-wrap gap-x-5 gap-y-2 items-center text-sm text-gray-300">
          <label className="flex items-center gap-2">{t('admin.ann.whenLater')} <input type="datetime-local" className={box} value={sendAt} onChange={e => setSendAt(e.target.value)} /></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={push} onChange={e => setPush(e.target.checked)} /> {t('admin.ann.push')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={email} onChange={e => setEmail(e.target.checked)} /> {t('admin.ann.email')}</label>
        </div>
      )}
      <p className="text-xs text-gray-500">{t(a.pending ? 'admin.ann.editNotePending' : 'admin.ann.editNote')}</p>
      <div className="flex gap-2">
        <button type="button" onClick={onDone} disabled={busy} className="px-3 py-1.5 rounded-lg border border-[#1e3a6e] text-gray-400 text-sm">{t('common.cancel')}</button>
        <button type="button" onClick={save} disabled={busy || !title.trim() || (a.pending && !sendAt)} className="px-3 py-1.5 rounded-lg bg-[#c9a84c] text-[#0d1529] text-sm font-semibold disabled:opacity-50">
          {busy ? t('admin.ann.posting') : t('admin.ann.save')}
        </button>
      </div>
    </div>
  )
}
