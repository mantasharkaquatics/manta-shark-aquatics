'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT, useLocale } from '@/lib/i18n/provider'
import { dateTag } from '@/lib/i18n'
import { addDaysYMD, formatTime12h, getTodayLA } from '@/lib/date'
import { fmtDate } from '@/lib/fmt-date'
import { useDialogFocus } from '@/lib/use-dialog-focus'
import { appPlatform, appSettingsPlugin, type PushPermission } from '@/lib/native-app'
import { askPushPermission, markNewsAsked, newsAsked, PUSH_ANSWERED_EVENT, pushPermission, turnOnNews } from '@/lib/push-ask'
import { showToast } from '@/components/ui/Toast'
import Icon from '@/components/ui/Icon'
import Sheet from '@/components/ui/Sheet'
import SwimmerFace from '@/components/swimmer/SwimmerFace'
import { NEUTRAL_LOOK, type SwimmerLook } from '@/lib/swimmer-look'

/* Asking a family to turn on push in the app (owner, 2026-12-21, 版本 B
   「孩子的游泳小人」of three): the child's own swimmer, the next lesson and
   what the notices are for; 下一步 then opens the phone's question.

   - Only once there is a lesson to be told about (owner, 2026-12-21): right
     after booking (`booked`, on the booking page's success cards), or on 首頁
     for a family that already has one. Before that, 首頁 has the line only.
   - iPhone: one button and no way round it, called 下一步 and never 允許
     (Apple's design guide on screens before a system question). Android: with
     稍後再說, as Google asks.
   - After a yes, school news is asked about apart: it needs a yes of its own
     (Apple 4.5.4), so it is never ticked beforehand.
   - Not on: one line on 首頁, put away for 30 days with ✕. It opens this
     screen again while the phone may still ask, else says where the phone's
     own switch is.
   No points or gifts for turning it on (App Store 5.1.2(i)). */

const LATER = 'msa_push_later'
const LINE_HIDDEN = 'msa_push_line_hidden'
const LINE_DAYS = 30

const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private */ } }
/** The lesson the swimmer speaks of: its day (YYYY-MM-DD) and start (HH:MM). */
export type AskLesson = { date: string; time: string; trial: boolean }

const canAsk = (p: PushPermission | null) => p === 'prompt' || p === 'prompt-with-rationale'

const CSS = `
.pa { position: fixed; inset: 0; z-index: 1300; display: flex; flex-direction: column; background: #e9eff7; color: #16294a;
  overflow-y: auto; overscroll-behavior: contain; word-break: keep-all; overflow-wrap: anywhere; animation: pa-in .25s ease-out }
@keyframes pa-in { from { opacity: 0 } }
.pa-pic { position: relative; flex: 0 1 352px; min-height: 170px; overflow: hidden; border-radius: 0 0 28px 28px;
  background: radial-gradient(120% 90% at 50% 18%, #e9f6fd, #c3e4f5); display: grid; place-items: center }
.pa:focus { outline: none; box-shadow: none }
.pa-pic canvas { position: absolute; top: -4%; left: 50%; height: 120%; width: auto; max-width: none; translate: -50% 0; animation: pa-in .35s ease-out }
.pa-say { position: absolute; left: 16px; top: 28px; max-width: 46%; z-index: 1; background: #fff; border-radius: 18px 18px 18px 5px; padding: 11px 15px;
  font-size: 15px; font-weight: 800; line-height: 1.45; color: #12254a; box-shadow: 0 8px 20px rgba(18,37,74,.16) }
.pa-body { flex: 1 0 auto; width: 100%; max-width: 520px; margin: 0 auto; padding: 20px 22px 12px }
.pa-body.mid { display: flex; flex-direction: column; justify-content: center; gap: 20px }
.pa h1 { font-family: var(--font-display), var(--cjk), serif; font-weight: 900; font-size: 24px; line-height: 1.35; margin: 0; color: #12254a }
.pa-card { background: #fff; border: 1px solid #e3ebf6; border-radius: 18px }
.pa-list { list-style: none; margin: 12px 0 0; padding: 3px 14px }
.pa-list li { display: flex; align-items: center; gap: 13px; padding: 11px 0 }
.pa-list li + li { border-top: 1px solid #e3ebf6 }
.pa-ic { flex: none; width: 42px; height: 42px; border-radius: 50%; background: #e8f0fb; color: #2050a0; display: grid; place-items: center; font-size: 20px }
.pa-list b { display: block; font-size: 15.5px; color: #12254a }
.pa-list small { display: block; font-size: 13.5px; line-height: 1.5; color: #56647d }
.pa-news { padding: 24px 20px }
.pa-news .pa-ic { width: 54px; height: 54px; font-size: 27px; margin-bottom: 14px }
.pa-news p { margin: 10px 0 0; font-size: 15px; line-height: 1.65; color: #56647d }
.pa-ok { display: flex; align-items: center; gap: 10px; background: #f1faf5; border: 1px solid #b7e0cc; border-radius: 14px; padding: 13px 15px;
  color: #1f7a57; font-weight: 800; font-size: 15.5px }
.pa-ok svg { font-size: 22px; flex: none }
.pa-foot { position: sticky; bottom: 0; width: 100%; max-width: 520px; margin: 0 auto; display: grid; gap: 10px; background: #e9eff7;
  padding: 10px 22px calc(20px + var(--app-sab, env(safe-area-inset-bottom, 0px))) }
.pa-foot button { width: 100%; min-height: 54px; border: 0; border-radius: 14px; font: inherit; font-size: 17px; font-weight: 800; cursor: pointer; touch-action: manipulation }
.pa-go { background: #f09800; color: #12254a }
.pa-go:disabled { opacity: .7 }
.pa-no { background: #fff; color: #34435e; box-shadow: inset 0 0 0 1px #d5deeb }
.pa-foot .pa-later { background: none; min-height: 44px; font-size: 15px; font-weight: 700; color: #56647d }
.pa-foot p { margin: 0; text-align: center; font-size: 13px; color: #56647d }
.pa-line { display: flex; align-items: center; margin-bottom: 10px; background: #fff7e6; border: 1px solid #f3dfb4; border-radius: 14px; color: #12254a }
.pa-line button { border: 0; background: none; font: inherit; color: inherit; cursor: pointer; min-height: 46px }
.pa-line .o { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 8px 4px 8px 14px; text-align: left; font-size: 14px }
.pa-line .o span:nth-child(2) { flex: 1; min-width: 0 }
.pa-line .o b { color: #8a5300; font-size: 13px; white-space: nowrap }
.pa-line .x { flex: none; width: 44px; color: #56647d; font-size: 14px }
.pa-guide { padding: 0 }
.pa-guide p { margin: 0; font-size: 15px; line-height: 1.6; color: #56647d }
.pa-guide ol { list-style: none; counter-reset: s; margin: 14px 0 0; padding: 3px 16px }
.pa-guide li { counter-increment: s; display: flex; align-items: center; gap: 12px; padding: 12px 0; font-size: 15.5px; font-weight: 700; color: #12254a }
.pa-guide li + li { border-top: 1px solid #e3ebf6 }
.pa-guide li::before { content: counter(s); flex: none; width: 28px; height: 28px; border-radius: 50%; background: #12254a; color: #fff; display: grid; place-items: center; font-size: 14px; font-weight: 800 }
.pa-guide .pa-go { width: 100%; min-height: 54px; margin-top: 16px; border: 0; border-radius: 14px; font: inherit; font-size: 17px; font-weight: 800; cursor: pointer }
@media screen and (max-height: 700px) { .pa-list li { padding: 8px 0 } .pa-body { padding-top: 14px } }
@media screen and (max-width: 350px) { .pa-say { left: 8px; top: 12px; max-width: 40%; padding: 8px 11px; font-size: 13px } }
@media (prefers-reduced-motion: reduce) { .pa, .pa-pic canvas { animation: none } }
`

/** How to turn notifications on in the phone's own settings, with a button
 *  straight there on app builds that have it (mobile/.../AppSettings). */
export function PushSettingsGuide({ onClose }: { onClose: () => void }) {
  const t = useT()
  const settings = appSettingsPlugin()
  const steps = settings ? ['pushAsk.guide.allow']
    : appPlatform() === 'android' ? ['pushAsk.guide.android1', 'pushAsk.guide.android2', 'pushAsk.guide.allow']
    : ['pushAsk.guide.ios1', 'pushAsk.guide.ios2', 'pushAsk.guide.allow']
  return createPortal(
    <Sheet title={t('pushAsk.guide.title')} onClose={onClose}>
      <style>{CSS}</style>
      <div className="pa-guide">
        <p>{t(settings ? 'pushAsk.guide.withButton' : 'pushAsk.guide.byHand')}</p>
        <ol className="pa-card">{steps.map(k => <li key={k}>{t(k)}</li>)}</ol>
        {settings && (
          <button type="button" className="pa-go" onClick={() => { settings.openNotifications().catch(() => showToast({ text: t('pushAsk.guide.failed') })) }}>
            {t('pushAsk.guide.open')}
          </button>
        )}
      </div>
    </Sheet>, document.body)
}

/** The child's own swimmer in its pool, as on the home card; its flat face when the phone cannot draw 3D. */
function SwimmerPicture({ look, children }: { look: SwimmerLook | null; children?: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const [flat, setFlat] = useState(false)
  // By value: the page makes a new look object each time it reads the swimmers.
  const wear = JSON.stringify(look ?? NEUTRAL_LOOK)
  useEffect(() => {
    let gone = false
    let canvas: HTMLCanvasElement | null = null
    ;(async () => {
      const engine = await import('@/components/swimmer/engine').then(m => m.createEngine()).catch(() => null)
      if (gone) { engine?.dispose(); return }
      canvas = engine?.portrait(JSON.parse(wear) as SwimmerLook, 780, 704) ?? null
      engine?.dispose()
      if (canvas) host.current?.prepend(canvas)
      else setFlat(true)
    })()
    return () => { gone = true; canvas?.remove() }
  }, [wear])
  return <div ref={host} className="pa-pic" aria-hidden="true">{flat && <SwimmerFace look={look} size={150} />}{children}</div>
}

function AskScreen({ name, look, lesson, booked, later, onLater, onDone }: {
  name: string | null; look: SwimmerLook | null; lesson: AskLesson | null; booked: boolean
  /** Android: 稍後再說 under the button. */
  later: boolean
  onLater: () => void
  onDone: (p: PushPermission | null) => void
}) {
  const t = useT()
  const locale = useLocale()
  const [step, setStep] = useState<'why' | 'news'>('why')
  const [busy, setBusy] = useState(false)
  const next = async () => {
    if (busy) return
    setBusy(true)
    const p = await askPushPermission()
    if (p === 'granted' && !newsAsked()) {
      // Already on (another phone of this person's): nothing to ask.
      const d = await fetch('/api/push/settings', { cache: 'no-store', signal: AbortSignal.timeout(6000) }).then(r => (r.ok ? r.json() : null)).catch(() => null)
      if (d && d.news === false) { setStep('news'); setBusy(false); return }
    }
    onDone(p)
  }
  const news = async (yes: boolean) => {
    if (busy) return
    setBusy(true)
    const saved = !yes || await turnOnNews()
    if (saved) markNewsAsked()
    else showToast({ text: t('push.settings.error') })
    onDone('granted')
  }
  const box = useDialogFocus(true, step === 'news' ? () => { news(false) } : later ? onLater : undefined)
  // On the dialog itself, not its button: it came up by itself, and a ring
  // round 下一步 would look like a mistake. Again for the second page.
  useEffect(() => { box.current?.focus() }, [step, box])
  const today = getTodayLA()
  const when = !lesson ? '' : (lesson.date === today ? t('dash.week.today') : lesson.date === addDaysYMD(today, 1) ? t('dash.next.tomorrow')
    : fmtDate(new Date(lesson.date + 'T12:00:00'), dateTag(locale), lesson.date < addDaysYMD(today, 7) ? { weekday: 'short' } : { month: 'numeric', day: 'numeric', weekday: 'short' }))
    + ' ' + formatTime12h(lesson.time).replace(' ', '\u00a0')
  const rows = [['clock', 'remind'], ['note', 'report'], ['warn', 'closure']] as const
  return (
    <div ref={box} className="pa" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pa-t" data-no-tab-swipe="">
      {step === 'why' ? (
        <>
          <SwimmerPicture look={look}>
            {lesson && (booked ? <div className="pa-say">{t('pushAsk.sayBooked')}<br />{when}</div>
              : <div className="pa-say">{when}<br />{t(lesson.trial ? 'pushAsk.sayTrial' : 'pushAsk.say')}</div>)}
          </SwimmerPicture>
          <div className="pa-body">
            <h1 id="pa-t">{booked ? t('pushAsk.titleBooked') : name ? t('pushAsk.title', { name }) : t('pushAsk.titleMany')}</h1>
            <ul className="pa-card pa-list">
              {rows.map(([icon, k]) => (
                <li key={k}><span className="pa-ic" aria-hidden="true"><Icon name={icon} /></span><div><b>{t(`pushAsk.${k}`)}</b><small>{t(`pushAsk.${k}Desc`)}</small></div></li>
              ))}
            </ul>
          </div>
          <div className="pa-foot">
            <button type="button" className="pa-go" disabled={busy} aria-busy={busy || undefined} onClick={next}>{t('pushAsk.next')}</button>
            {later ? <button type="button" className="pa-later" disabled={busy} onClick={onLater}>{t('pushAsk.later')}</button>
              : <p>{t('pushAsk.change')}</p>}
          </div>
        </>
      ) : (
        <>
          <div className="pa-body mid">
            <div className="pa-ok" role="status"><Icon name="check" />{t('pushAsk.on')}</div>
            <div className="pa-card pa-news">
              <span className="pa-ic" aria-hidden="true"><Icon name="megaphone" /></span>
              <h1 id="pa-t">{t('pushAsk.news.title')}</h1>
              <p>{t('pushAsk.news.body')}</p>
            </div>
          </div>
          <div className="pa-foot">
            <button type="button" className="pa-go" disabled={busy} onClick={() => news(true)}>{t('inbox.ask.yes')}</button>
            <button type="button" className="pa-no" disabled={busy} onClick={() => news(false)}>{t('pushAsk.news.no')}</button>
          </div>
        </>
      )}
    </div>
  )
}

export default function PushAsk({ name = null, look, lesson, booked = false, auto, active, showLine = false, onOpenChange }: {
  /** The one swimmer's name; null when the family has several. */
  name?: string | null
  look: SwimmerLook | null
  lesson: AskLesson | null
  /** The lesson was booked this moment: the swimmer says so. */
  booked?: boolean
  /** There is something to be told about, so the screen comes up by itself. */
  auto: boolean
  /** The page is on screen and nothing else is asking for attention. */
  active: boolean
  showLine?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const t = useT()
  const [perm, setPerm] = useState<PushPermission | null>(null)
  const [open, setOpen] = useState<'ask' | 'guide' | null>(null)
  const [hidden, setHidden] = useState(true)
  // Asked for by itself once per opening of the app at most.
  const [offered, setOffered] = useState(false)

  const look4 = useCallback(async () => {
    const p = await pushPermission()
    setPerm(p)
    if (p === 'granted') setOpen(o => (o === 'guide' ? null : o))
    setHidden(Date.now() - Number(read(LINE_HIDDEN) || 0) < LINE_DAYS * 86400000)
    return p
  }, [])
  // Now, when the app comes back from the phone's settings, and when the
  // question was answered on another tab (they stay mounted).
  useEffect(() => {
    queueMicrotask(look4)
    const on = () => { if (document.visibilityState === 'visible') look4() }
    document.addEventListener('visibilitychange', on)
    window.addEventListener(PUSH_ANSWERED_EVENT, on)
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener(PUSH_ANSWERED_EVENT, on) }
  }, [look4])
  useEffect(() => { onOpenChange?.(!!open) }, [open, onOpenChange])

  // The phone's question is still to come. 'prompt-with-
  // rationale' is Android after one refusal: that family gets the line only.
  useEffect(() => {
    if (!auto || !active || offered || perm !== 'prompt') return
    const id = setInterval(() => {
      if (read(LATER)) return
      // Something else is open ("payment received", a sheet an email's link asked for): once it is closed.
      if (document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])')) return
      setOffered(true)
      setOpen('ask')
    }, booked ? 1500 : 600) // the booking's own ✓ is seen first
    return () => clearInterval(id)
  }, [auto, active, perm, offered, booked])

  const line = showLine && !hidden && !open && (perm === 'denied' || perm === 'prompt-with-rationale' || (perm === 'prompt' && (!auto || !!read(LATER) || offered)))
  return (
    <>
      {(line || open === 'ask') && <style>{CSS}</style>}
      {line && (
        <div className="pa-line msa-home">
          <button type="button" className="o tap-auto" onClick={() => setOpen(canAsk(perm) ? 'ask' : 'guide')}>
            <span aria-hidden="true"><Icon name="bell" /></span><span>{t('pushAsk.line')}</span><b>{t('pushAsk.lineOpen')} ›</b>
          </button>
          <button type="button" className="x tap-auto" aria-label={t('pushAsk.lineHide')} onClick={() => { write(LINE_HIDDEN, String(Date.now())); setHidden(true) }}><span aria-hidden="true">✕</span></button>
        </div>
      )}
      {open === 'guide' && <PushSettingsGuide onClose={() => setOpen(null)} />}
      {open === 'ask' && createPortal(
        <AskScreen name={name} look={look} lesson={lesson} booked={booked} later={appPlatform() === 'android'}
          onLater={() => { write(LATER, String(Date.now())); setOpen(null) }}
          onDone={p => { if (p) setPerm(p); setOpen(null) }} />, document.body)}
    </>
  )
}
