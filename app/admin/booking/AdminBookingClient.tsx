'use client'

import { zoneFill, bandRange } from '@/lib/zone-colors'

import { formatTime12h, getTodayLA, LESSON_MINUTES } from '@/lib/date'
import { calendarSlots, zoneStarts } from '@/lib/slots'
import { DEFAULT_LOCATION_ID } from '@/lib/locations'
import StudentNotesPanel from '@/components/StudentNotesPanel'
import { CANCEL_ERROR_KEYS, BOOKING_ERROR_KEYS, BOOKING_ERROR_DATED_KEYS } from '@/lib/admin/desk-errors'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { allRows } from '@/lib/db-paging'
import { TRIAL_PRICE_CENTS, TRIAL_HOLD_MINUTES } from '@/lib/plans'
import { useT, useLocale } from '@/lib/i18n/provider'
import { tDb, dateTag } from '@/lib/i18n'
import type { Locale, TFunction } from '@/lib/i18n'
import { useLocationFilterState, LocationSwitch, LocationTag, type LocationFilterState } from '../components/LocationFilter'

interface Coach {
  id: string
  first_name: string
  last_name: string
}

interface Student {
  id: string
  full_name: string
  current_level: string
  parent_id: string
  trial_used_at: string | null
  parents: { id: string; first_name: string; last_name: string; email: string } | { id: string; first_name: string; last_name: string; email: string }[]
}

interface CourseType {
  id: string
  name: string
  slug: string
  duration_minutes: number
  max_students: number
}

interface Session {
  id: string
  coach_id: string
  session_date: string
  start_time: string
  end_time: string
  max_students: number
  enrolled_count: number
  status: string
  course_type_id: string
  /** The pool, set by the database from the coach's zone (docs/migration-locations.sql). */
  location_id?: string | null
  course_types: { name: string; slug: string; duration_minutes: number } | { name: string; slug: string; duration_minutes: number }[]
  bookings?: { id: string; parent_id: string; status: string; is_trial?: boolean; students?: { full_name: string } | { full_name: string }[] | null; parents?: { first_name: string; last_name: string } | { first_name: string; last_name: string }[] | null }[]
}

interface BookingSlot {
  date: string
  time: string
  coachId: string
}

interface Block {
  id: string
  coach_id: string
  date: string
  start_time: string | null
  end_time: string | null
  block_type: string
  reason: string | null
}

interface Props {
  coaches: Coach[]
  students: Student[]
  courseTypes: CourseType[]
  initialSessions: Session[]
  /** Each family's points balance by parent id, read once on the server. */
  parentBalances: Record<string, number>
  /** What each family owes from a returned payment, by parent id (F114). */
  parentArrears?: Record<string, number>
}

const WORK_START = 6
const WORK_END = 22
const SLOT_MINUTES = 30

/**
 * A desk booking or move onto a slot held for a fixed-class family's renewal
 * comes back 409 `renewal_hold` (lib/bookings/desk-checks; found 2026-10-08:
 * the desk could fill a held week with no warning, breaking the promise in
 * the renewal email). Owner, 2026-10-08: say whose hold and until when, and
 * book over it only on a second confirmation; the held family is not told.
 * Sends the request, asks if it meets a hold, and sends it again with
 * override_holds. `declined` is true when the desk said no.
 */
/* The second confirmation is an in-page dialog, not window.confirm: native
   alert/confirm were removed from the whole app (d7f5ed0), since they block
   the page and read as the browser rather than this app. One host,
   rendered by AdminBookingClient, answers every caller on this page. */
let holdAsker: ((message: string) => Promise<boolean>) | null = null
function askHoldOverride(message: string): Promise<boolean> {
  return holdAsker ? holdAsker(message) : Promise.resolve(false)
}

/* The dialog is asked from INSIDE the booking, drag-move and session modals,
   which are all fixed z-50. At z-50 and first in the tree it was painted under
   them, so it could not be clicked and the caller's button sat on
   "processing" for good (found 2026-10-12). It is now z-[60] and rendered
   last; Escape, a click outside and leaving the page all answer "no", so
   every caller's busy state is released. */
function HoldOverrideHost() {
  const t = useT()
  const [ask, setAsk] = useState<{ message: string; resolve: (ok: boolean) => void } | null>(null)
  const pending = useRef<((ok: boolean) => void) | null>(null)
  useEffect(() => {
    holdAsker = (message) => new Promise<boolean>(resolve => {
      pending.current?.(false)
      pending.current = resolve
      setAsk({ message, resolve })
    })
    return () => { holdAsker = null; pending.current?.(false); pending.current = null }
  }, [])
  useEffect(() => {
    if (!ask) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      pending.current = null; ask.resolve(false); setAsk(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ask])
  if (!ask) return null
  const done = (ok: boolean) => { pending.current = null; ask.resolve(ok); setAsk(null) }
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60] px-4" onClick={() => done(false)}
      role="alertdialog" aria-modal="true" aria-label={t('admin.booking.hold.title')}>
      <div className="bg-[#111d38] border border-[#1e3a6e] rounded-2xl p-6 w-full max-w-md" onClick={e => e.stopPropagation()}>
        <h3 className="text-white font-bold text-lg mb-2">{t('admin.booking.hold.title')}</h3>
        <p className="text-gray-300 text-sm mb-5 leading-relaxed whitespace-pre-line">{ask.message}</p>
        <div className="flex gap-3">
          <button onClick={() => done(false)} autoFocus
            className="flex-1 py-2.5 rounded-lg border border-[#1e3a6e] text-gray-300 text-sm hover:bg-[#1e3a6e]/40">{t('common.cancel')}</button>
          <button onClick={() => done(true)}
            className="flex-1 py-2.5 rounded-lg bg-[#c9a84c] text-[#111d38] font-semibold text-sm hover:opacity-90">{t('admin.booking.hold.override')}</button>
        </div>
      </div>
    </div>
  )
}

async function postWithHoldCheck(url: string, body: Record<string, unknown>, t: TFunction, locale: Locale): Promise<{ res: Response; data: any; declined: boolean }> {
  const send = async (b: Record<string, unknown>) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
    const data = await res.json().catch(() => ({}))
    return { res, data }
  }
  const first = await send(body)
  if (first.res.status !== 409 || first.data?.code !== 'renewal_hold') return { ...first, declined: false }
  const day = (ymd: string) => new Date(ymd + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'short', day: 'numeric', weekday: 'short' })
  const lines = (first.data.holds || []).map((h: { date: string; family: string; until: string }) =>
    t('admin.booking.hold.line', { date: day(h.date), family: h.family || t('admin.booking.hold.aFamily'), until: day(h.until) }))
  if (!(await askHoldOverride(t('admin.booking.hold.confirm', { list: lines.join('\n') })))) return { ...first, declined: true }
  return { ...(await send({ ...body, override_holds: true })), declined: false }
}

/* A booking write the desk sent came back refused: the staff screen's own
   words for a code it knows (the last-seat guard, F81: session_full), else
   the route's message, else the screen's fallback. A series names the date
   that was full (bulk-create's `date`, YYYY-MM-DD as its English says it). */
function bookingErrText(t: TFunction, data: { code?: unknown; error?: string; date?: unknown } | null | undefined, fallbackKey: string): string {
  const date = typeof data?.date === 'string' ? data.date : null
  const dated = date ? BOOKING_ERROR_DATED_KEYS[String(data?.code || '')] : undefined
  if (dated && date) return t(dated, { date })
  const key = BOOKING_ERROR_KEYS[String(data?.code || '')]
  return key ? t(key) : (data?.error || t(fallbackKey))
}

function toDateStr(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 || 12
  return `${hour}:${m.toString().padStart(2, '0')} ${ampm}`
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

function minutesToTime(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function isCoachAvailable(_id: string, _date: Date, _time: string): boolean {
  // Admin can book any time slot
  return true
}

function getSessionCourseType(s: Session): { name: string; slug: string } {
  const ct = Array.isArray(s.course_types) ? s.course_types[0] : s.course_types
  return ct || { name: '', slug: '' }
}

function getMonthDates(anchor: Date): Date[] {
  const year = anchor.getFullYear()
  const month = anchor.getMonth()
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const startPad = firstDay.getDay()
  const endPad = 6 - lastDay.getDay()
  const dates: Date[] = []
  for (let i = -startPad; i <= lastDay.getDate() - 1 + endPad; i++) {
    dates.push(new Date(year, month, 1 + i))
  }
  return dates
}

// The rows of the day view: that weekday's lesson starts at the pool chosen in
// the switch, else at the first pool (lib/slots; Monrovia has its own), and the
// rest of the day at the same rhythm. A coach at another pool, or whose hours
// were saved on older times, has lessons that start a few minutes into a row:
// cellStart gives the cell that coach's real time.
type Grid = {
  slots: { start: string; end: string }[]
  times: string[]
  /** A row owns everything from its own start until the next row starts, so
   *  nothing can fall into the gap between rows. */
  rowEnd: Record<string, string>
}
function makeGrid(weekday: number, locationId?: string): Grid {
  const slots = calendarSlots(weekday, locationId)
  const times = slots.map(s => s.start)
  return { slots, times, rowEnd: Object.fromEntries(times.map((t, i) => [t, times[i + 1] ?? slots[slots.length - 1].end])) }
}
// Turnover strips drawn between lesson rows, same as the Zones editor: thin
// for the 5 minutes after a lesson, thicker and labelled for the longer break.
const gapAfter = (grid: Grid, i: number) =>
  i + 1 < grid.slots.length ? timeToMinutes(grid.slots[i + 1].start) - timeToMinutes(grid.slots[i].end) : 0
const stripAfter = (grid: Grid, i: number) => { const g = gapAfter(grid, i); return g <= 0 ? 0 : g >= 10 ? 14 : 7 }
/** The options of a time list, with the value it holds even when that time is not in the list. */
const withTimes = (list: string[], ...more: string[]) => [...new Set([...list, ...more.filter(Boolean)])].sort()

/** Every lesson start to offer for a coach on one day: the coach's hours
 *  there, and that weekday's rows at the same pool. */
function startsForCoach(zones: any[] | null | undefined, date: string): string[] {
  const own = (zones || []).filter((z: any) => z.zone_type === 'private' || z.zone_type === 'group')
  const weekday = new Date((date || toDateStr(new Date())) + 'T12:00:00').getDay()
  const pools = [...new Set<string>(own.length ? own.map((z: any) => z.location_id || DEFAULT_LOCATION_ID) : [DEFAULT_LOCATION_ID])]
  return withTimes(own.flatMap((z: any) => zoneStarts(z).map(minutesToTime)), ...pools.flatMap(p => calendarSlots(weekday, p).map(s => s.start)))
}
/** When a lesson booked in this row would start for this coach. */
function cellStart(zones: any[] | null | undefined, grid: Grid, row: string): string {
  const own = (zones || []).filter((z: any) => z.zone_type === 'private' || z.zone_type === 'group')
  const from = timeToMinutes(row), to = timeToMinutes(grid.rowEnd[row])
  const inRow = (list: number[]) => list.find(m => m >= from && m < to)
  const open = inRow(own.flatMap((z: any) => zoneStarts(z)).sort((a, b) => a - b))
  return open != null ? minutesToTime(open) : row
}
const GRID_ROW_PX = 80
// Pixel height from the top of row `ri` down to the clock time `endMin`.
// A 60-minute lesson ends five minutes BEFORE its second row's bottom — those
// minutes are the start of the coach's 10-minute break and must stay unpainted,
// otherwise the calendar claims the coach is busy longer than they are.
function spanHeightPx(grid: Grid, ri: number, endMin: number): number {
  let px = 0
  for (let i = ri; i < grid.slots.length; i++) {
    const rs = timeToMinutes(grid.slots[i].start)
    const re = timeToMinutes(grid.slots[i].end)
    if (endMin <= rs) break
    if (endMin >= re) { px += GRID_ROW_PX + stripAfter(grid, i); continue }
    px += ((endMin - rs) / (re - rs)) * GRID_ROW_PX
    break
  }
  return px
}

const COURSE_COLORS: Record<string, string> = {
  '1on1': '#2563eb',
  '1on2': '#7c3aed',
  '1on4': '#059669',
  'team': '#ea580c',
}

// Weekday initials and short month names follow the admin's language
// (S M T W T F S / Sep in English; the zh-TW narrow weekdays and N-month in Chinese).
// 2023-01-01 was a Sunday.
function weekdayHeaders(locale: Locale): string[] {
  return Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + i).toLocaleDateString(dateTag(locale), { weekday: 'narrow' }))
}
function monthShort(d: Date, locale: Locale): string {
  return d.toLocaleDateString(dateTag(locale), { month: 'short' })
}

// ══════════════════════════════════════════════════════════════════════
// Mini Calendar (left sidebar)
// ══════════════════════════════════════════════════════════════════════
function MiniCalendar({ selected, onSelect }: { selected: Date; onSelect: (d: Date) => void }) {
  const t = useT()
  const locale = useLocale()
  const [mini, setMini] = useState(new Date(selected.getFullYear(), selected.getMonth(), 1))
  const dates = getMonthDates(mini)
  const todayStr = toDateStr(new Date())
  const selectedStr = toDateStr(selected)

  return (
    // 224px of mini calendar next to the main grid leaves roughly 70px for seven
    // day columns on a phone. The header's arrows and Today button reach every
    // date the mini calendar does, so it steps aside below lg rather than
    // squeezing the calendar people actually work in.
    <div className="hidden lg:block w-56 flex-shrink-0 bg-[#111d38] rounded-xl p-3 self-start sticky top-4">
      {/* Mini header */}
      <div className="flex items-center justify-between mb-2">
        <button onClick={() => setMini(new Date(mini.getFullYear(), mini.getMonth() - 1, 1))} aria-label={t('admin.booking.prevMonth')}
          className="tap-auto w-9 h-9 flex items-center justify-center rounded hover:bg-white/10 text-white/50 hover:text-white transition-colors text-sm">‹</button>
        <span className="text-xs font-semibold text-white/70">
          {t('admin.booking.yearMonth', { year: mini.getFullYear(), month: monthShort(mini, locale) })}
        </span>
        <button onClick={() => setMini(new Date(mini.getFullYear(), mini.getMonth() + 1, 1))} aria-label={t('admin.booking.nextMonth')}
          className="tap-auto w-9 h-9 flex items-center justify-center rounded hover:bg-white/10 text-white/50 hover:text-white transition-colors text-sm">›</button>
      </div>
      {/* Weekday labels */}
      <div className="grid grid-cols-7 mb-1">
        {weekdayHeaders(locale).map((d, di) => (
          <div key={di} className="text-center text-[9px] text-white/20 py-0.5">{d}</div>
        ))}
      </div>
      {/* Days */}
      <div className="grid grid-cols-7 gap-0.5">
        {dates.map(date => {
          const ds = toDateStr(date)
          const isToday = ds === todayStr
          const isSelected = ds === selectedStr
          const isCurrentMonth = date.getMonth() === mini.getMonth()
          return (
            <button
              key={ds}
              onClick={() => onSelect(date)}
              className={`tap-auto h-7 w-full rounded text-[10px] transition-colors ${
                isSelected
                  ? 'bg-[#c9a84c] text-[#0d1529] font-bold'
                  : isToday
                  ? 'border border-[#c9a84c]/60 text-[#c9a84c]'
                  : isCurrentMonth
                  ? 'text-white/60 hover:bg-white/10'
                  : 'text-white/15 hover:bg-white/5'
              }`}
            >
              {date.getDate()}
            </button>
          )
        })}
      </div>
      {/* Today button */}
      <button
        onClick={() => {
          const now = new Date()
          const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
          setMini(new Date(today.getFullYear(), today.getMonth(), 1))
          onSelect(today)
        }}
        className="mt-2 w-full text-[10px] text-white/30 hover:text-[#c9a84c] transition-colors text-center py-1"
      >
        {t('admin.booking.backToToday')}
      </button>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════
// Student Search
// ══════════════════════════════════════════════════════════════════════
function StudentSearch({ students, value, onChange, parentBalances }: {
  students: Student[]
  value: string
  onChange: (id: string) => void
  parentBalances: Record<string, number>
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const filtered = query.trim().length < 1 ? [] : students.filter(s => {
    const parent = Array.isArray(s.parents) ? s.parents[0] : s.parents
    const q = query.toLowerCase()
    return (
      s.full_name.toLowerCase().includes(q) ||
      (parent?.first_name + ' ' + parent?.last_name).toLowerCase().includes(q) ||
      parent?.email?.toLowerCase().includes(q)
    )
  }).slice(0, 8)

  const selected = students.find(s => s.id === value)

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  function select(s: Student) {
    onChange(s.id)
    const parent = Array.isArray(s.parents) ? s.parents[0] : s.parents
    setQuery(s.full_name + (parent ? ` (${parent.first_name} ${parent.last_name})` : ''))
    setOpen(false)
  }

  function clear() {
    onChange('')
    setQuery('')
    setOpen(false)
  }

  return (
    <div ref={ref} className="relative">
      <div className="relative">
        <input
          type="text"
          value={selected && !open ? ((() => {
            const parent = Array.isArray(selected.parents) ? selected.parents[0] : selected.parents
            return `${selected.full_name} (${parent?.first_name} ${parent?.last_name})`
          })()) : query}
          onChange={e => { setQuery(e.target.value); setOpen(true); if (!e.target.value) onChange('') }}
          onFocus={() => { setOpen(true); if (selected) setQuery('') }}
          placeholder={t('admin.booking.search.placeholder')}
          className="w-full bg-[#111d38] border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-[#c9a84c] transition-colors pr-8"
        />
        {(query || selected) && (
          <button onClick={clear} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/30 hover:text-white transition-colors text-lg leading-none">×</button>
        )}
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute z-50 top-full mt-1 w-full bg-[#1a2744] border border-white/10 rounded-xl shadow-2xl overflow-hidden">
          {filtered.map(s => {
            const parent = Array.isArray(s.parents) ? s.parents[0] : s.parents
            return (
              <button
                key={s.id}
                onClick={() => select(s)}
                className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-white/5 transition-colors text-left border-b border-white/5 last:border-0"
              >
                <div>
                  <p className="text-sm text-white font-medium">{s.full_name}</p>
                  <p className="text-xs text-white/40">{parent?.first_name} {parent?.last_name} · {parent?.email}</p>
                </div>
                <span className="text-xs ml-2 flex-shrink-0" style={{ color: s.current_level == null ? '#fbbf24' : 'rgba(255,255,255,0.3)' }}>{s.current_level == null ? t('admin.booking.notAssessed') : t('admin.booking.lv', { n: s.current_level })}</span>
                {(() => { const p = Array.isArray(s.parents) ? s.parents[0] : s.parents; const rem = p?.id ? parentBalances[p.id] : undefined; return rem !== undefined ? <span className="text-xs text-white/50 ml-1">· {t('points.unit', { n: rem.toLocaleString() })}</span> : null })()}
              </button>
            )
          })}
        </div>
      )}
      {open && query.trim().length >= 1 && filtered.length === 0 && (
        <div className="absolute z-50 top-full mt-1 w-full bg-[#1a2744] border border-white/10 rounded-xl shadow-2xl px-3 py-3">
          <p className="text-sm text-white/30 text-center">{t('admin.booking.noMatch')}</p>
        </div>
      )}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════
// Main Component
// ══════════════════════════════════════════════════════════════════════
export default function AdminBookingClient({ coaches, students, courseTypes, initialSessions, parentBalances, parentArrears = {} }: Props) {
  const t = useT()
  const locale = useLocale()
  const supabase = createClient()
  const [view, setView] = useState<'month' | 'day'>('month')
  // All / each pool. Shown once a second pool exists, even before it opens.
  const loc = useLocationFilterState('booking')
  const [anchor, setAnchor] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), d.getDate())
  })
  const weekday = anchor.getDay()
  const grid = useMemo(() => makeGrid(weekday, loc.filter === 'all' ? undefined : loc.filter), [weekday, loc.filter])
  const [sessions, setSessions] = useState<Session[]>(initialSessions)
  const [loading, setLoading] = useState(false)
  const [modal, setModal] = useState<'book' | 'detail' | 'block' | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<BookingSlot | null>(null)
  const [selectedSession, setSelectedSession] = useState<Session | null>(null)
  const [formStudent, setFormStudent] = useState('')
  const [formStudent2, setFormStudent2] = useState('')
  const [formCourse, setFormCourse] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [bookMode, setBookMode] = useState<'single' | 'recurring'>('single')
  const [recurCount, setRecurCount] = useState(10)
  // Admin picks how a single-day booking is paid. Tokens are same-day/next-day
  // only and cover one swimmer, so the choice is offered only when it applies;
  // There is no payment choice left to make: one currency, and each family
  // pays out of its own wallet.
  // Clicking a zone constrains what can be booked there: a 1-on-4 zone only
  // takes 1-on-4, a team block only Swim Team. Private stays free by owner's
  // choice — that zone serves both 1-on-1 and 1-on-2 anyway.
  const [lockedSlug, setLockedSlug] = useState<string | null>(null)
  // 60-minute lessons: 1-on-1 only, one swimmer, two half-hour lessons' points.
  // Recurring hour lessons are allowed: preview and commit both send the flag,
  // so the credit estimate and the actual deduction can never disagree.
  const [hourMode, setHourMode] = useState(false)
  const [recurSkips, setRecurSkips] = useState<string[]>([])
  const [recurPreview, setRecurPreview] = useState<{ candidates: { date: string; status: string; hold?: { family: string; until: string } }[]; points: any; pointsWithHeld?: any } | null>(null)
  const [recurLoading, setRecurLoading] = useState(false)
  // Book the weeks held for a fixed-class renewal too (asked again on confirm).
  const [recurIncludeHeld, setRecurIncludeHeld] = useState(false)
  // A preview belongs to the swimmers, course and length it was made for.
  // Changing any of them used to leave it up, and "Confirm N lessons" then
  // booked the old preview's dates for the new choice -- points the desk had
  // never seen quoted (found 2026-10-07). Changing them now drops it, and a
  // preview that comes back after a change is ignored.
  const recurKey = JSON.stringify([formStudent, formStudent2, formCourse, hourMode])
  const recurKeyRef = useRef(recurKey)
  recurKeyRef.current = recurKey
  useEffect(() => { setRecurPreview(null); setRecurIncludeHeld(false) }, [recurKey])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [blockAllDay, setBlockAllDay] = useState(false)
  const [blockStart, setBlockStart] = useState('')
  const [blockEnd, setBlockEnd] = useState('')
  const [blockReason, setBlockReason] = useState('')
  const [blockSaving, setBlockSaving] = useState(false)
  const [blockError, setBlockError] = useState('')
  const [viewingBlock, setViewingBlock] = useState<Block | null>(null)
  const [unblocking, setUnblocking] = useState(false)
  const [unblockErr, setUnblockErr] = useState('')

  const fmtBlk = (tm: string) => {
    const [h, m] = tm.slice(0, 5).split(':').map(Number)
    const ap = h >= 12 ? 'PM' : 'AM'
    const hh = h % 12 === 0 ? 12 : h % 12
    return `${hh}:${String(m).padStart(2, '0')} ${ap}`
  }

  async function removeViewingBlock() {
    if (!viewingBlock || unblocking) return
    setUnblocking(true)
    setUnblockErr('')
    try {
      const res = await fetch('/api/admin/time-off', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: viewingBlock.id }) })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setBlocks(prev => prev.filter(b => b.id !== viewingBlock.id))
        setViewingBlock(null)
      } else {
        setUnblockErr(data.error || t('admin.booking.err.removeBlock'))
      }
    } finally { setUnblocking(false) }
  }

  const [editingBlock, setEditingBlock] = useState(false)
  const [editAllDay, setEditAllDay] = useState(false)
  const [editStart, setEditStart] = useState('')
  const [editEnd, setEditEnd] = useState('')
  const [editReason, setEditReason] = useState('')
  const [savingBlock, setSavingBlock] = useState(false)

  function startEditBlock() {
    if (!viewingBlock) return
    setEditAllDay(viewingBlock.start_time == null)
    setEditStart(viewingBlock.start_time ? String(viewingBlock.start_time).slice(0, 5) : grid.times[0])
    setEditEnd(viewingBlock.end_time ? String(viewingBlock.end_time).slice(0, 5) : grid.times[1])
    setEditReason(viewingBlock.reason || '')
    setUnblockErr('')
    setEditingBlock(true)
  }

  async function saveBlockEdit() {
    if (!viewingBlock || savingBlock) return
    if (!editAllDay && (!editStart || !editEnd || editStart >= editEnd)) { setUnblockErr(t('admin.booking.err.timeRange')); return }
    setSavingBlock(true); setUnblockErr('')
    try {
      const res = await fetch('/api/admin/time-off', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: viewingBlock.id, all_day: editAllDay, start_time: editStart, end_time: editEnd, reason: editReason }) })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        await loadBlocks()
        setEditingBlock(false)
        setViewingBlock(null)
      } else {
        setUnblockErr(data.error || t('admin.booking.err.updateBlock'))
      }
    } finally { setSavingBlock(false) }
  }

  const loadBlocks = useCallback(async () => {
    let from: string, to: string
    if (view === 'month') {
      const dates = getMonthDates(anchor)
      from = toDateStr(dates[0])
      to = toDateStr(dates[dates.length - 1])
    } else {
      from = toDateStr(anchor)
      to = toDateStr(anchor)
    }
    const { data } = await supabase
      .from('coach_time_off')
      .select('id, coach_id, date, start_time, end_time, block_type, reason')
      .gte('date', from)
      .lte('date', to)
    setBlocks((data || []) as Block[])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, view])

  useEffect(() => { loadBlocks() }, [loadBlocks])

  async function handleCreateBlock() {
    if (!selectedSlot) return
    if (!blockAllDay && (!blockStart || !blockEnd || blockStart >= blockEnd)) {
      setBlockError(t('admin.booking.err.timeRange'))
      return
    }
    setBlockSaving(true)
    setBlockError('')
    const res = await fetch('/api/admin/time-off', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coach_id: selectedSlot.coachId,
        date: selectedSlot.date,
        all_day: blockAllDay,
        start_time: blockStart,
        end_time: blockEnd,
        reason: blockReason,
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      setBlockError(data.error || t('admin.booking.err.createBlock'))
      setBlockSaving(false)
      return
    }
    await loadBlocks()
    setBlockSaving(false)
    setModal(null)
  }

  async function fetchRecurPreview(skips: string[]) {
    if (!selectedSlot || !formCourse || !formStudent) { setError(t('admin.booking.err.pickCourseStudentFirst')); return }
    // A 1-on-2 is always two swimmers (owner, 2026-10-07); the server refuses one.
    if (courseTypes.find(c => c.id === formCourse)?.slug === '1on2' && !formStudent2) { setError(t('admin.booking.err.needTwo')); return }
    const key = recurKey
    setRecurLoading(true)
    setError('')
    try {
      const res = await fetch('/api/admin/bookings/bulk-create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview',
          hour: hourMode && courseTypes.find(c => c.id === formCourse)?.slug === '1on1',
          coach_id: selectedSlot.coachId,
          course_type_id: formCourse,
          student_id: formStudent,
          student2_id: courseTypes.find(c => c.id === formCourse)?.slug === '1on2' && formStudent2 ? formStudent2 : undefined,
          start_time: selectedSlot.time,
          start_date: selectedSlot.date,
          count: recurCount,
          skip_dates: skips,
        }),
      })
      const data = await res.json()
      if (key !== recurKeyRef.current) { /* the choice changed while this was loading */ }
      else if (!res.ok) { setError(data.error || t('admin.booking.err.previewFailed')); setRecurPreview(null) }
      else {
        setRecurPreview(data)
        // The preview read both wallets just now; keep its figures for when
        // the desk switches back to a single lesson.
        const p1 = students.find(s => s.id === formStudent)?.parent_id
        const p2 = formStudent2 ? students.find(s => s.id === formStudent2)?.parent_id : undefined
        setFreshArrears(prev => ({
          ...prev,
          ...(p1 ? { [p1]: Number(data.points?.parent1_arrears) || 0 } : {}),
          ...(p2 && p2 !== p1 && data.points?.parent2_name != null ? { [p2]: Number(data.points?.parent2_arrears) || 0 } : {}),
        }))
      }
    } catch { setError(t('admin.booking.err.previewRetry')) }
    setRecurLoading(false)
  }

  async function handleRecurCommit() {
    if (!selectedSlot || !recurPreview) return
    if (courseTypes.find(c => c.id === formCourse)?.slug === '1on2' && !formStudent2) { setError(t('admin.booking.err.needTwo')); return }
    // Held weeks only when the desk ticked them in; the server then asks again.
    const okDates = recurPreview.candidates.filter(c => c.status === 'ok' || (recurIncludeHeld && c.status === 'renewal_hold')).map(c => c.date)
    if (okDates.length === 0) { setError(t('admin.booking.err.noBookableDates')); return }
    setSaving(true)
    setError('')
    try {
      const { res, data, declined } = await postWithHoldCheck('/api/admin/bookings/bulk-create', {
          action: 'commit',
          coach_id: selectedSlot.coachId,
          course_type_id: formCourse,
          student_id: formStudent,
          student2_id: courseTypes.find(c => c.id === formCourse)?.slug === '1on2' && formStudent2 ? formStudent2 : undefined,
          start_time: selectedSlot.time,
          dates: okDates,
          hour: hourMode && courseTypes.find(c => c.id === formCourse)?.slug === '1on1',
        }, t, locale)
      if (declined) setError(t('admin.booking.hold.notBooked'))
      else if (!res.ok) { setError(bookingErrText(t, data, 'admin.booking.err.createFailed')) }
      else {
        setSuccess(t('admin.booking.ok.createdN', { n: okDates.length }))
        await loadSessions()
        setTimeout(() => { setModal(null); setSuccess(''); setRecurPreview(null) }, 1500)
      }
    } catch { setError(t('admin.booking.err.createRetry')) }
    setSaving(false)
  }

  function toggleRecurSkip(date: string) {
    const next = recurSkips.includes(date) ? recurSkips.filter(d => d !== date) : [...recurSkips, date]
    setRecurSkips(next)
    fetchRecurPreview(next)
  }
  const [crossAccountSessionIds, setCrossAccountSessionIds] = useState<Set<string>>(new Set())

  const monthDates = getMonthDates(anchor)

  // Each family's points balance, beside their name in the swimmer picker,
  // comes from the page (one batched point_wallets read on the server). It
  // used to be one /api/admin/points request per family, all at once, each
  // doing a full wallet summary -- hundreds of requests on every page open.

  const [dragMove, setDragMove] = useState<any>(null)
  const [dragMoving, setDragMoving] = useState(false)
  const [dragMoveError, setDragMoveError] = useState('')

  async function confirmDragMove() {
    if (!dragMove) return
    setDragMoving(true); setDragMoveError('')
    const { res, data, declined } = await postWithHoldCheck('/api/admin/bookings/move-session',
      { session_id: dragMove.session_id, coach_id: dragMove.to_coach_id, date: dragMove.to_date, time: dragMove.to_time }, t, locale)
      .catch(() => ({ res: null as Response | null, data: {} as any, declined: false }))
    setDragMoving(false)
    if (declined) { setDragMoveError(t('admin.booking.hold.notBooked')); return }
    if (!res || !res.ok) { setDragMoveError(bookingErrText(t, data, 'admin.booking.err.rescheduleFailed')); return }
    setDragMove(null)
    loadSessions()
  }

  const loadSessions = useCallback(async () => {
    setLoading(true)
    let from: string, to: string
    if (view === 'month') {
      const dates = getMonthDates(anchor)
      from = toDateStr(dates[0])
      to = toDateStr(dates[dates.length - 1])
    } else {
      from = toDateStr(anchor)
      to = toDateStr(anchor)
    }
    // Only the dates on screen, a page at a time. The lower bound went missing
    // in June with a duplicate select line (37e9910): every session since the
    // school opened was read, oldest first, and past the API's 1,000-row cap
    // the dates being looked at were the ones cut off -- the calendar showed
    // a full day as empty (found 2026-10-07).
    const { data, error: readErr } = await allRows(() => supabase
      .from('class_sessions')
      .select('id, coach_id, session_date, start_time, end_time, max_students, enrolled_count, status, course_type_id, location_id, course_types(name, slug, duration_minutes)')
      .gte('session_date', from)
      .lte('session_date', to)
      .neq('status', 'cancelled')
      .order('session_date')
      .order('start_time')
      .order('id'))
    if (readErr) console.error('calendar sessions: read failed:', readErr.message || readErr)
    if (data) {
      // Bookings via the server API (bypasses RLS), in one request for every
      // session that has anyone in it -- it used to be one request each.
      const booked = data.filter((s: any) => s.enrolled_count > 0).map((s: any) => s.id)
      let bySession: Record<string, any[]> | null = null
      if (booked.length > 0) {
        try {
          const res = await fetch('/api/admin/session-bookings', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_ids: booked }),
          })
          if (res.ok) bySession = (await res.json())?.bySession || null
        } catch {}
      }
      const sessionsWithBookings = data.map((s: any) =>
        s.enrolled_count === 0 || !bySession ? s : { ...s, bookings: Array.isArray(bySession[s.id]) ? bySession[s.id] : [] })
      setSessions(sessionsWithBookings as Session[])
      // Compute cross-account 1on2 sessions
      const crossIds = new Set<string>()
      sessionsWithBookings.forEach((s: any) => {
        const ct = s.course_types?.slug
        if (ct !== '1on2') return
        const active = (s.bookings || []).filter((b: any) => b.status !== 'cancelled' && b.status !== 'pending_partner')
        if (active.length === 2 && active[0].parent_id !== active[1].parent_id) {
          crossIds.add(s.id)
        }
      })
      setCrossAccountSessionIds(crossIds)
    }
    setLoading(false)
  }, [anchor, view]) // eslint-disable-line

  useEffect(() => { loadSessions() }, [loadSessions])

  function handleMiniSelect(date: Date) {
    setAnchor(new Date(date.getFullYear(), date.getMonth(), date.getDate()))
    setView('day')
  }

  function navigate(dir: number) {
    if (view === 'month') {
      setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1))
    } else {
      const d = new Date(anchor)
      d.setDate(d.getDate() + dir)
      setAnchor(d)
    }
  }

  const [isTrial, setIsTrial] = useState(false)
  const [trialUrl, setTrialUrl] = useState('')
  const [trialSaving, setTrialSaving] = useState(false)
  const [trialCopied, setTrialCopied] = useState(false)
  const [trialCreditStatus, setTrialCreditStatus] = useState<'none' | 'checking' | 'available' | 'active'>('none')
  // A swimmer with no level cannot be booked into a regular lesson, from here
  // either: bulk-create refuses it. The warning used to say an admin could go
  // ahead and left the button on, and the booking then failed (found 2026-10-08).
  const unassessedPicked = !isTrial && [formStudent, courseTypes.find(c => c.id === formCourse)?.slug === '1on2' ? formStudent2 : '']
    .some(id => !!id && students.find(s => s.id === id)?.current_level == null)
  // A family that owes money from a returned payment cannot be booked: the
  // server refuses any spend from that wallet, even when its granted points
  // make the balance look enough. Said before confirm, and confirm stays off
  // (F114, owner 2026-10-16). An assessment is paid by card and is not held up.
  // The amount: the series preview's when there is one, else the family's
  // wallet as read when the swimmer was picked, else the page's own read --
  // so a family that has just paid at the desk stops showing as owing
  // without a reload (review, 2026-10-16).
  const is1on2Form = courseTypes.find(c => c.id === formCourse)?.slug === '1on2'
  const pickedParents = [...new Set([formStudent, is1on2Form ? formStudent2 : '']
    .filter(Boolean).map(id => students.find(s => s.id === id)?.parent_id).filter(Boolean) as string[])]
  const pickedKey = modal === 'book' ? pickedParents.join(',') : ''
  const [freshArrears, setFreshArrears] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!pickedKey) return
    let live = true
    for (const pid of pickedKey.split(',')) {
      fetch(`/api/admin/points?only=arrears&parent_id=${encodeURIComponent(pid)}`)
        .then(r => (r.ok ? r.json() : null))
        .then(j => { if (live && j && typeof j.arrears === 'number') setFreshArrears(prev => ({ ...prev, [pid]: j.arrears })) })
        .catch(() => {})
    }
    return () => { live = false }
  }, [pickedKey])
  const previewPoints = bookMode === 'recurring' ? recurPreview?.points : null
  const owingPicked = isTrial ? [] : pickedParents
    .map((pid, i) => {
      const st = students.find(s => s.parent_id === pid)
      const p = st ? (Array.isArray(st.parents) ? st.parents[0] : st.parents) : null
      const owed = previewPoints
        ? Number(i === 0 ? previewPoints.parent1_arrears : previewPoints.parent2_arrears) || 0
        : (freshArrears[pid] ?? parentArrears[pid] ?? 0)
      return { pid, name: p ? `${p.first_name} ${p.last_name || ''}`.trim() : '', owed }
    })
    .filter(x => x.owed > 0)

  useEffect(() => {
    if (!isTrial || !formStudent) {
      setTrialCreditStatus('none')
      return
    }
    const student = students.find(s => s.id === formStudent)
    if (!student?.trial_used_at) {
      setTrialCreditStatus('none')
      return
    }
    setTrialCreditStatus('checking')
    fetch(`/api/bookings/trial-eligibility?student_id=${formStudent}`)
      .then(r => r.json())
      .then(data => {
        setTrialCreditStatus(data.hasActiveTrial ? 'active' : 'available')
      })
      .catch(() => setTrialCreditStatus('none'))
  }, [isTrial, formStudent]) // eslint-disable-line

  function openBookModal(date: string, time: string, coachId: string, lockSlug?: string) {
    setSelectedSlot({ date, time, coachId })
    setLockedSlug(lockSlug || null)
    setFormStudent('')
    setFormStudent2('')
    setFormCourse((lockSlug ? courseTypes.find(c => c.slug === lockSlug)?.id : undefined) || courseTypes[0]?.id || '')
    setIsTrial(false)
    setTrialUrl('')
    setError('')
    setSuccess('')
    setBookMode('single')
    setHourMode(false)
    setRecurSkips([])
    setRecurPreview(null)
    setModal('book')
  }

  function openDetailModal(session: Session) {
    setSelectedSession(session)
    setModal('detail')
  }

  async function handleBook() {
    const ct = courseTypes.find(c => c.id === formCourse)!
    const is1on2 = ct?.slug === '1on2'

    if (!formStudent || !formCourse || !selectedSlot) {
      setError(t('admin.booking.err.pickStudentCourse'))
      return
    }
    if (is1on2 && !formStudent2) {
      setError(t('admin.booking.err.needTwo'))
      return
    }
    setSaving(true)
    setError('')

    const student1 = students.find(s => s.id === formStudent)!
    const student2 = is1on2 ? students.find(s => s.id === formStudent2)! : null
    const parentId1 = student1.parent_id
    const parentId2 = student2?.parent_id || null
    const sameParent = parentId2 && parentId1 === parentId2

    // Server API (bulk-create single-day path): validation, session creation, credit deduction (atomic RPC), and emails all server-side
    try {
      const { res, data, declined } = await postWithHoldCheck('/api/admin/bookings/bulk-create', {
          action: 'commit',
          coach_id: selectedSlot.coachId,
          course_type_id: formCourse,
          student_id: formStudent,
          student2_id: is1on2 && formStudent2 ? formStudent2 : undefined,
          start_time: selectedSlot.time,
          dates: [selectedSlot.date],
          // Only a 1-on-1 can be an hour, as the series paths above already
          // check: a 60-minute toggle left on from an earlier 1-on-1 failed every
          // later 1-on-4 from a group cell (found 2026-10-15).
          hour: hourMode && courseTypes.find(c => c.id === formCourse)?.slug === '1on1',
        }, t, locale)
      if (declined || !res.ok) {
        setError(declined ? t('admin.booking.hold.notBooked') : bookingErrText(t, data, 'admin.booking.err.createBooking'))
        setSaving(false)
        return
      }
    } catch (e: any) {
      setError(t('admin.booking.err.createBookingWith', { msg: e?.message || t('admin.booking.err.tryAgain') }))
      setSaving(false)
      return
    }

    setSuccess(t('admin.booking.ok.booked'))
    await loadSessions()
    setTimeout(() => { setModal(null); setSuccess('') }, 1500)
    setSaving(false)
  }

  async function handleTrialBook() {
    if (!formStudent || !selectedSlot) {
      setError(t('admin.booking.err.pickStudent'))
      return
    }
    setTrialSaving(true)
    setError('')
    setTrialUrl('')

    try {
      const { res, data, declined } = await postWithHoldCheck('/api/stripe/trial-checkout', {
          studentId: formStudent,
          coachId: selectedSlot.coachId,
          date: selectedSlot.date,
          time: selectedSlot.time,
        }, t, locale)
      if (declined || !res.ok) {
        setError(declined ? t('admin.booking.hold.notBooked') : bookingErrText(t, data, 'admin.booking.err.payLink'))
        setTrialSaving(false)
        return
      }
      setTrialUrl(data.url)
      await loadSessions()
    } catch (e: any) {
      setError(t('admin.booking.err.payLinkWith', { msg: String(e?.message) }))
    }
    setTrialSaving(false)
  }

  async function handleTrialCreditBook() {
    if (!formStudent || !selectedSlot) {
      setError(t('admin.booking.err.pickStudent'))
      return
    }
    setSaving(true)
    setError('')
    try {
      const { res, data, declined } = await postWithHoldCheck('/api/admin/bookings/trial-credit-book', {
          studentId: formStudent,
          coachId: selectedSlot.coachId,
          date: selectedSlot.date,
          time: selectedSlot.time,
        }, t, locale)
      if (declined || !res.ok) {
        setError(declined ? t('admin.booking.hold.notBooked') : bookingErrText(t, data, 'admin.booking.err.createBooking'))
        setSaving(false)
        return
      }
    } catch (e: any) {
      setError(t('admin.booking.err.createBookingWith', { msg: String(e?.message) }))
      setSaving(false)
      return
    }
    setSuccess(t('admin.booking.ok.prepaidBooked'))
    await loadSessions()
    setTimeout(() => { setModal(null); setSuccess('') }, 1500)
    setSaving(false)
  }

  function getSessionAt(date: string, time: string, coachId: string): Session | null {
    // Interval match, not equality: the second half of a 60-minute lesson
    // starts off-grid (e.g. 11:25) by design and would otherwise be invisible.
    const rowStart = timeToMinutes(time)
    const rowEnd = timeToMinutes(grid.rowEnd[time] || time)
    const matches = sessions.filter(s => {
      if (s.session_date !== date || s.coach_id !== coachId) return false
      const st = timeToMinutes(String(s.start_time).slice(0, 5))
      return st >= rowStart && st < rowEnd
    })
    if (matches.length === 0) return null
    return matches.sort((a, b) => b.enrolled_count - a.enrolled_count)[0]
  }

  // A row that holds the longer break can hold two starts: 3:35 and a lesson
  // booked for 4:15 on the older times. The second must not vanish behind the
  // first. An hour's own second half is not another lesson.
  function getOtherSessions(date: string, time: string, coachId: string): Session[] {
    const shown = getSessionAt(date, time, coachId)
    if (!shown || shown.enrolled_count <= 0) return []
    const from = timeToMinutes(time), to = timeToMinutes(grid.rowEnd[time] || time)
    const groupOf = (s: Session) => (s.bookings?.[0] as any)?.lesson_group_id || s.id
    return sessions.filter(s => {
      const st = timeToMinutes(String(s.start_time).slice(0, 5))
      return s.session_date === date && s.coach_id === coachId && st >= from && st < to
        && s.enrolled_count > 0 && s.id !== shown.id && groupOf(s) !== groupOf(shown)
    })
  }

  // A 60-minute lesson keeps running through the rows BELOW the one it starts
  // in, because its second half begins off-grid. Those rows are NOT free: they
  // must not offer "+ Book", and a click there belongs to the covering lesson.
  // `time` is the cell's own start (cellStart), not always the row's.
  function getSessionCovering(date: string, time: string, coachId: string): Session | null {
    const rowStart = timeToMinutes(time)
    const covering = sessions.filter(s => {
      if (s.session_date !== date || s.coach_id !== coachId) return false
      if ((s.enrolled_count || 0) <= 0) return false
      const st = timeToMinutes(String(s.start_time).slice(0, 5))
      const en = s.end_time ? timeToMinutes(String(s.end_time).slice(0, 5)) : st + SLOT_MINUTES
      return st < rowStart && en > rowStart
    })
    if (covering.length === 0) return null
    return covering.sort((a, b) => b.enrolled_count - a.enrolled_count)[0]
  }

  // The month view lists only the chosen pool. The day grid keeps every lesson
  // for its "is this coach free" checks and greys the other pool's (DayView).
  function getSessionsOnDate(date: string): Session[] {
    return sessions.filter(s => s.session_date === date && loc.matches(s.location_id))
  }

  const todayStr = toDateStr(new Date())
  const currentMonth = anchor.getMonth()

  const headerLabel = view === 'month'
    ? t('admin.booking.yearMonth', { year: anchor.getFullYear(), month: monthShort(anchor, locale) })
    : anchor.toLocaleDateString(dateTag(locale, 'en-US'), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })

  return (
    <div className="min-h-screen bg-[#0d1529] text-white -mx-6 -my-8">
      {/* Header */}
      <div className="border-b border-white/10 px-6 py-4 flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-semibold text-white" style={{ fontFamily: 'Playfair Display, serif' }}>
          {t('admin.booking.title')}
        </h1>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex rounded-lg overflow-hidden border border-white/20">
            {(['month', 'day'] as const).map(v => (
              <button key={v} onClick={() => setView(v)}
                className={`px-4 min-h-11 text-sm transition-colors ${view === v ? 'bg-[#c9a84c] text-[#0d1529] font-semibold' : 'text-white/60 hover:text-white'}`}>
                {v === 'month' ? t('admin.booking.view.month') : t('admin.booking.view.day')}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {/* These two arrows are the only way to leave the current month, and at
                18x30 they were the smallest controls on the page. Same fix already
                applied to the parent-facing booking calendar. */}
            <button onClick={() => navigate(-1)} aria-label={t('admin.booking.prev')}
              className="w-11 h-11 flex items-center justify-center rounded hover:bg-white/10 text-white/60 hover:text-white text-lg leading-none transition-colors">‹</button>
            <span className="text-sm text-white/80 min-w-[150px] sm:min-w-[200px] text-center">{headerLabel}</span>
            <button onClick={() => navigate(1)} aria-label={t('admin.booking.next')}
              className="w-11 h-11 flex items-center justify-center rounded hover:bg-white/10 text-white/60 hover:text-white text-lg leading-none transition-colors">›</button>
            <button
              onClick={() => {
                const now = new Date()
                setAnchor(new Date(now.getFullYear(), now.getMonth(), now.getDate()))
                setView('month')
              }}
              className="px-3 min-h-11 text-xs rounded border border-white/20 hover:bg-white/10 text-white/60 hover:text-white transition-colors"
            >{t('admin.booking.today')}</button>
          </div>
          <LocationSwitch state={loc} />
          {loading && <span className="text-xs text-white/40 animate-pulse">{t('admin.booking.loading')}</span>}
        </div>
      </div>

      {/* Body: sidebar + main */}
      <div className="flex gap-4 p-3 sm:p-4" style={{ height: 'calc(100vh - 130px)' }}>
        {/* Left: Mini Calendar */}
        <MiniCalendar selected={anchor} onSelect={handleMiniSelect} />

        {/* Right: Main Calendar */}
        <div className="flex-1 overflow-auto">
          {view === 'month' ? (
            <MonthView
              dates={monthDates}
              currentMonth={currentMonth}
              todayStr={todayStr}
              getSessionsOnDate={getSessionsOnDate}
              loc={loc}
              onDayClick={(date) => {
                setAnchor(new Date(date.getFullYear(), date.getMonth(), date.getDate()))
                setView('day')
              }}
            />
          ) : (
            <DayView
              grid={grid}
              onBookingDrop={(payload, date, time, coachId) => { setDragMove({ ...payload, to_date: date, to_time: time, to_coach_id: coachId }); setDragMoveError('') }}
              crossAccountSessionIds={crossAccountSessionIds}
              blocks={blocks}
              date={anchor}
              coaches={coaches}
              getSessionAt={getSessionAt}
              getOtherSessions={getOtherSessions}
              getSessionCovering={getSessionCovering}
              loc={loc}
              isCoachAvailable={isCoachAvailable}
              onSlotClick={openBookModal}
              onSessionClick={openDetailModal}
              onBlockClick={(blk) => { setUnblockErr(''); setEditingBlock(false); setViewingBlock(blk) }}
            />
          )}
        </div>
      </div>

      {/* Drag Reschedule Confirm */}
      {dragMove && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={(e) => { if (e.target === e.currentTarget && !dragMoving) setDragMove(null) }}>
          <div className="bg-[#1a2744] rounded-2xl w-full max-w-md shadow-2xl p-6">
            <h2 className="text-lg font-semibold mb-4" style={{ fontFamily: 'Playfair Display, serif' }}>{t('admin.booking.move.confirm')}</h2>
            <div className="rounded-lg bg-[#111d38] p-4 mb-4 space-y-1.5">
              <p className="text-sm text-white font-medium">{dragMove.student_names} · {dragMove.course_name}</p>
              <p className="text-xs text-white/50">{dragMove.from_date} {formatTime12h(dragMove.from_time)} → {dragMove.to_date} {formatTime12h(dragMove.to_time)}</p>
              <p className="text-xs text-white/50">{t('admin.booking.move.newCoach', { name: (() => { const c = coaches.find(cc => cc.id === dragMove.to_coach_id); return c ? c.first_name + ' ' + c.last_name : '' })() })}</p>
              <p className="text-xs text-white/40 pt-1">{t('admin.booking.move.note')}</p>
            </div>
            {dragMoveError && <p className="text-xs text-red-300 mb-3">{dragMoveError}</p>}
            <div className="flex gap-3">
              <button onClick={confirmDragMove} disabled={dragMoving}
                className="flex-1 py-2.5 rounded-lg text-sm font-medium disabled:opacity-50"
                style={{ backgroundColor: '#c9a84c', color: '#1a2744' }}>
                {dragMoving ? t('admin.booking.working') : t('admin.booking.move.confirm')}
              </button>
              <button onClick={() => setDragMove(null)} disabled={dragMoving}
                className="flex-1 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-sm text-white disabled:opacity-50">
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Book Modal */}
      {modal === 'book' && selectedSlot && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="bg-[#1a2744] rounded-2xl w-full max-w-md shadow-2xl">
            <div className="p-6 border-b border-white/10 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold" style={{ fontFamily: 'Playfair Display, serif' }}>{t('admin.booking.book.title')}</h2>
                <p className="text-sm text-white/50 mt-1">
                  {new Date(selectedSlot.date + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'long', day: 'numeric', weekday: 'long' })}
                  {' · '}{formatTime(selectedSlot.time)}
                  {' · '}{t('admin.coachName', { name: coaches.find(c => c.id === selectedSlot.coachId)?.first_name ?? '' })}
                </p>
              </div>
              <button onClick={() => setModal(null)} className="text-white/30 hover:text-white transition-colors text-2xl leading-none mt-1">×</button>
            </div>
            <div className="p-6 space-y-4">
              {trialUrl ? (
                <div className="space-y-3">
                  <p className="text-sm text-white/60">{t('admin.booking.trial.linkCreated', { n: TRIAL_HOLD_MINUTES })}</p>
                  <div className="flex gap-2">
                    <input readOnly value={trialUrl}
                      className="flex-1 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-xs"
                      onFocus={(e) => e.target.select()} />
                    <button onClick={() => {
                        navigator.clipboard.writeText(trialUrl)
                        setTrialCopied(true)
                        setTimeout(() => setTrialCopied(false), 1500)
                      }}
                      className="px-3 py-2 rounded-lg bg-[#c9a84c] text-[#0d1529] text-xs font-semibold min-w-[64px]">
                      {trialCopied ? t('admin.booking.copied') : t('admin.booking.copy')}
                    </button>
                  </div>
                  <p className="text-xs text-[#c9a84c]">{t('admin.booking.trial.autoConfirm', { n: TRIAL_HOLD_MINUTES })}</p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => { setBookMode('single'); setRecurPreview(null) }}
                      className={`px-3 py-2 rounded-lg border text-sm transition-all ${bookMode === 'single' ? 'border-[#c9a84c] bg-[#c9a84c]/10 text-[#c9a84c]' : 'border-white/10 text-white/60 hover:border-white/30'}`}>
                      {t('admin.booking.mode.single')}
                    </button>
                    <button onClick={() => { setBookMode('recurring'); setIsTrial(false) }}
                      className={`px-3 py-2 rounded-lg border text-sm transition-all ${bookMode === 'recurring' ? 'border-[#c9a84c] bg-[#c9a84c]/10 text-[#c9a84c]' : 'border-white/10 text-white/60 hover:border-white/30'}`}>
                      {t('admin.booking.mode.recurring')}
                    </button>
                    <button onClick={() => {
                        setBlockAllDay(false)
                        setBlockStart(selectedSlot.time)
                        setBlockEnd(minutesToTime(timeToMinutes(selectedSlot.time) + SLOT_MINUTES))
                        setBlockReason('')
                        setBlockError('')
                        setModal('block')
                      }}
                      className="col-span-2 px-3 py-2 rounded-lg border text-sm transition-all border-white/10 text-white/60 hover:border-red-400/50 hover:text-red-300">
                      {t('admin.booking.blockSlotBtn')}
                    </button>
                  </div>
                  {bookMode === 'single' && <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-white/10 bg-white/5">
                    <input type="checkbox" id="isTrialCheckbox" checked={isTrial}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setIsTrial(checked)
                        if (checked) {
                          const trialCt = courseTypes.find(ct => ct.slug === '1on1')
                          if (trialCt) setFormCourse(trialCt.id)
                        }
                      }}
                      className="w-4 h-4" />
                    <label htmlFor="isTrialCheckbox" className="text-sm text-white/80 cursor-pointer">
                      {t('admin.booking.trial.checkbox', { price: TRIAL_PRICE_CENTS / 100 })}
                    </label>
                  </div>}
                  <div>
                    <label className="block text-sm text-white/60 mb-2">{t('admin.booking.courseType')}</label>
                    <div className="grid grid-cols-2 gap-2">
                      {courseTypes.map(ct => (
                        <button key={ct.id}
                          onClick={() => { if (!isTrial && !(lockedSlug && ct.slug !== lockedSlug)) setFormCourse(ct.id) }}
                          disabled={(isTrial && ct.slug !== '1on1') || (!!lockedSlug && ct.slug !== lockedSlug)}
                          className={`px-3 py-2.5 rounded-lg border text-sm text-left transition-all ${
                            formCourse === ct.id
                              ? 'border-[#c9a84c] bg-[#c9a84c]/10 text-[#c9a84c]'
                              : 'border-white/10 text-white/60 hover:border-white/30 hover:text-white'
                          } ${(isTrial && ct.slug !== '1on1') || (lockedSlug && ct.slug !== lockedSlug) ? 'opacity-30 cursor-not-allowed' : ''}`}>
                          <span className="block font-medium">{tDb(locale, 'course_types', ct.id, ct.name)}</span>
                          <span className="block text-xs opacity-60 mt-0.5">{t('admin.booking.courseMeta', { n: ct.duration_minutes, max: ct.max_students })}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  {!isTrial && courseTypes.find(c => c.id === formCourse)?.slug === '1on1' && (
                    <div className="flex items-center flex-wrap gap-2 text-xs bg-white/5 border border-white/10 rounded-lg px-3 py-2">
                      <span className="text-white/50">{t('admin.booking.lessonLength')}</span>
                      {([30, 60] as const).map(v => (
                        <button key={v} type="button" onClick={() => setHourMode(v === 60)}
                          className={`px-3 py-1 rounded-full border text-[11px] font-semibold transition-colors ${(v === 60) === hourMode ? 'border-[#c9a84c] bg-[#c9a84c]/20 text-[#c9a84c]' : 'border-white/20 text-white/50 hover:text-white/80'}`}>
                          {t('booking.lenMin', { n: v })}
                        </button>
                      ))}
                      <span className="text-white/30">{t('admin.booking.hourHint')}</span>
                    </div>
                  )}
                  <div>
                    <label className="block text-sm text-white/60 mb-2">{t('admin.booking.selectStudent')}</label>
                    <StudentSearch students={students} value={formStudent} onChange={setFormStudent} parentBalances={parentBalances} />
                {courseTypes.find(c => c.id === formCourse)?.slug === '1on2' && (
                  <div className="mt-2">
                    <label className="block text-sm text-white/60 mb-2">{t('admin.booking.selectStudent2')}</label>
                    <StudentSearch students={students.filter(s => s.id !== formStudent)} value={formStudent2} onChange={setFormStudent2} parentBalances={parentBalances} />
                  </div>
                )}
                    {isTrial && trialCreditStatus === 'available' && (
                      <p className="text-xs text-[#c9a84c] mt-2">{t('admin.booking.trial.creditAvailable')}</p>
                    )}
                    {isTrial && trialCreditStatus === 'active' && (
                      <p className="text-xs text-red-400 mt-2">{t('admin.booking.trial.creditActive')}</p>
                    )}
                  </div>
                  {bookMode === 'recurring' && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-3">
                        <label className="text-sm text-white/60">{t('admin.booking.recur.sessions')}</label>
                        <input type="number" min={1} max={50} value={recurCount}
                          onChange={(e) => { setRecurCount(Math.max(1, Math.min(50, Number(e.target.value) || 1))); setRecurPreview(null) }}
                          className="w-20 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-sm" />
                        <button onClick={() => fetchRecurPreview(recurSkips)} disabled={recurLoading}
                          className="px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white text-sm hover:bg-white/15 disabled:opacity-50">
                          {recurLoading ? t('admin.booking.recur.calculating') : t('admin.booking.recur.generate')}
                        </button>
                      </div>
                      {recurPreview && (
                        <div className="border border-white/10 rounded-lg overflow-hidden">
                          <div className="max-h-56 overflow-y-auto divide-y divide-white/5">
                            {recurPreview.candidates.map((c, idx) => {
                              const label = c.status === 'ok' ? t('admin.booking.recur.status.ok')
                                : c.status === 'past' ? t('admin.booking.recur.status.past')
                                : c.status === 'coach_time_off' ? t('admin.booking.recur.status.timeOff')
                                : c.status === 'conflict' ? t('admin.booking.recur.status.conflict')
                                : c.status === 'full' ? t('admin.booking.recur.status.full')
                                : c.status === 'student_busy' ? t('admin.booking.recur.status.studentBusy')
                                : c.status === 'over_4h' ? t('admin.booking.recur.status.over4h')
                                : c.status === 'renewal_hold' ? t('admin.booking.recur.status.renewalHold', {
                                    family: c.hold?.family || t('admin.booking.hold.aFamily'),
                                    until: c.hold?.until ? new Date(c.hold.until + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'numeric', day: 'numeric' }) : '' })
                                : t('admin.booking.recur.status.skipped')
                              const okIndex = recurPreview.candidates.slice(0, idx + 1).filter(x => x.status === 'ok').length
                              return (
                                <div key={c.date} className="flex items-center justify-between px-3 py-2 text-sm">
                                  <span className={c.status === 'ok' ? 'text-white' : 'text-white/35'}>
                                    {c.status === 'ok' ? t('admin.booking.recur.lessonN', { n: okIndex }) + ' · ' : ''}
                                    {new Date(c.date + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'numeric', day: 'numeric', weekday: 'short' })}
                                  </span>
                                  <span className="flex items-center gap-2">
                                    <span className={`text-xs ${c.status === 'ok' ? 'text-green-400' : c.status === 'skipped' ? 'text-white/40' : 'text-amber-400'}`}>{label}</span>
                                    {(c.status === 'ok' || c.status === 'skipped') && (
                                      <button onClick={() => toggleRecurSkip(c.date)} disabled={recurLoading}
                                        className="text-xs px-2 py-1 rounded border border-white/15 text-white/50 hover:text-white hover:border-white/40">
                                        {c.status === 'skipped' ? t('admin.booking.recur.restore') : t('admin.booking.recur.skip')}
                                      </button>
                                    )}
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                          {recurPreview.candidates.some(c => c.status === 'renewal_hold') && (
                            <label className="flex items-start gap-2 px-3 py-2 text-xs text-amber-300 border-t border-white/10 cursor-pointer">
                              <input type="checkbox" checked={recurIncludeHeld} onChange={e => setRecurIncludeHeld(e.target.checked)} className="mt-0.5 accent-[#c9a84c]" />
                              <span>{t('admin.booking.recur.includeHeld', { n: recurPreview.candidates.filter(c => c.status === 'renewal_hold').length })}</span>
                            </label>
                          )}
                          <div className="px-3 py-2 bg-white/5 text-xs text-white/50 border-t border-white/10">
                            {(() => {
                              const cr = (recurIncludeHeld && recurPreview.pointsWithHeld) || recurPreview.points
                              if (!cr) return null
                              const n1 = cr.parent1_name || t('admin.booking.recur.parentN', { n: 1 })
                              const n2 = cr.parent2_name || t('admin.booking.recur.parentN', { n: 2 })
                              const p1 = t('admin.booking.recur.hasNeeds', { name: n1, have: (cr.parent1_balance ?? 0).toLocaleString(), need: (cr.parent1_needed ?? 0).toLocaleString() })
                              const p2 = cr.parent2_needed != null ? ' · ' + t('admin.booking.recur.hasNeeds', { name: n2, have: (cr.parent2_balance ?? 0).toLocaleString(), need: (cr.parent2_needed ?? 0).toLocaleString() }) : ''
                              const owes = (Number(cr.parent1_arrears) || 0) > 0 || (Number(cr.parent2_arrears) || 0) > 0
                              return (cr.sufficient ? '✓ ' : (owes ? t('admin.booking.recur.owes') : t('admin.booking.recur.notEnough')) + ' · ') + p1 + p2
                            })()}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {unassessedPicked && (
                    <p className="text-amber-300 text-xs bg-amber-400/10 border border-amber-400/30 rounded-lg px-3 py-2">{t('admin.booking.noAssessmentWarn')}</p>
                  )}
                  {owingPicked.map(x => (
                    <p key={x.pid} role="alert" className="text-red-300 text-xs bg-red-400/10 border border-red-400/30 rounded-lg px-3 py-2">
                      {t('admin.booking.arrearsWarn', { name: x.name || '—', amount: x.owed.toLocaleString('en-US') })}
                    </p>
                  ))}
                  {error && <p className="text-red-400 text-sm bg-red-400/10 rounded-lg px-3 py-2">{error}</p>}
                  {success && <p className="text-green-400 text-sm bg-green-400/10 rounded-lg px-3 py-2">{success}</p>}
                </>
              )}
            </div>
            <div className="p-6 pt-0 flex gap-3">
              <button onClick={() => setModal(null)} className="flex-1 py-2.5 rounded-lg border border-white/20 text-white/60 hover:text-white transition-colors text-sm">
                {trialUrl ? t('admin.booking.done') : t('common.cancel')}
              </button>
              {!trialUrl && (
                <button
                  onClick={bookMode === 'recurring' ? handleRecurCommit : (isTrial ? (trialCreditStatus === 'available' ? handleTrialCreditBook : handleTrialBook) : handleBook)}
                  disabled={saving || trialSaving || unassessedPicked || owingPicked.length > 0 || (isTrial && trialCreditStatus === 'active') || (bookMode === 'recurring' && (!recurPreview || !((recurIncludeHeld && recurPreview.pointsWithHeld) || recurPreview.points)?.sufficient || recurLoading))}
                  className="flex-1 py-2.5 rounded-lg bg-[#c9a84c] text-[#0d1529] font-semibold hover:bg-[#d4b86a] transition-colors text-sm disabled:opacity-50">
                  {bookMode === 'recurring'
                    ? (saving ? t('admin.booking.creating') : recurPreview ? t('admin.booking.recur.confirmN', { n: recurPreview.candidates.filter(c => c.status === 'ok' || (recurIncludeHeld && c.status === 'renewal_hold')).length }) : t('admin.booking.recur.previewFirst'))
                    : isTrial
                    ? (trialCreditStatus === 'available'
                        ? (saving ? t('admin.booking.creating') : t('admin.booking.trial.usePrepaid'))
                        : (trialSaving ? t('admin.booking.trial.creatingLink') : t('admin.booking.trial.createLink')))
                    : (saving ? t('admin.booking.creating') : t('admin.booking.confirmBooking'))}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Block Modal */}
      {modal === 'block' && selectedSlot && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setModal(null) }}>
          <div className="bg-[#1a2744] rounded-2xl w-full max-w-md shadow-2xl">
            <div className="p-6 border-b border-white/10 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-semibold" style={{ fontFamily: 'Playfair Display, serif' }}>{t('admin.booking.block.title')}</h2>
                <p className="text-sm text-white/50 mt-1">
                  {new Date(selectedSlot.date + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'long', day: 'numeric', weekday: 'long' })}
                  {' · '}{t('admin.coachName', { name: coaches.find(c => c.id === selectedSlot.coachId)?.first_name ?? '' })}
                </p>
              </div>
              <button onClick={() => setModal(null)} className="text-white/30 hover:text-white transition-colors text-2xl leading-none mt-1">×</button>
            </div>
            <div className="p-6 space-y-4">
              <label className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-white/10 bg-white/5 cursor-pointer">
                <input type="checkbox" checked={blockAllDay} onChange={e => setBlockAllDay(e.target.checked)} className="w-4 h-4" />
                <span className="text-sm text-white/80">{t('admin.booking.block.allDay')}</span>
              </label>
              {!blockAllDay && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm text-white/60 mb-2">{t('admin.booking.block.start')}</label>
                    <select value={blockStart}
                      onChange={e => {
                        const v = e.target.value
                        setBlockStart(v)
                        if (blockEnd <= v) setBlockEnd(minutesToTime(timeToMinutes(v) + SLOT_MINUTES))
                      }}
                      className="w-full bg-[#0d1529] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#c9a84c]">
                      {withTimes(grid.times, blockStart).map(tm => (
                        <option key={tm} value={tm}>{formatTime(tm)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm text-white/60 mb-2">{t('admin.booking.block.end')}</label>
                    <select value={blockEnd} onChange={e => setBlockEnd(e.target.value)}
                      className="w-full bg-[#0d1529] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#c9a84c]">
                      {withTimes(grid.times, minutesToTime(WORK_END * 60), blockEnd).filter(tm => tm > blockStart).map(tm => (
                        <option key={tm} value={tm}>{formatTime(tm)}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
              <div>
                <label className="block text-sm text-white/60 mb-2">{t('admin.booking.block.reasonOptional')}</label>
                <textarea value={blockReason} onChange={e => setBlockReason(e.target.value)} rows={2}
                  placeholder={t('admin.booking.block.reasonPlaceholder')}
                  className="w-full bg-[#0d1529] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#c9a84c] resize-none placeholder-white/20" />
              </div>
              <p className="text-xs text-white/30">{t('admin.booking.block.note')}</p>
              {blockError && <p className="text-red-400 text-sm bg-red-400/10 rounded-lg px-3 py-2">{blockError}</p>}
            </div>
            <div className="p-6 pt-0 flex gap-3">
              <button onClick={() => setModal(null)} className="flex-1 py-2.5 rounded-lg border border-white/20 text-white/60 hover:text-white transition-colors text-sm">{t('common.cancel')}</button>
              <button onClick={handleCreateBlock} disabled={blockSaving}
                className="flex-1 py-2.5 rounded-lg font-semibold text-sm disabled:opacity-50"
                style={{ backgroundColor: '#ef4444', color: '#fff' }}>
                {blockSaving ? t('admin.booking.block.blocking') : t('admin.booking.block.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {modal === 'detail' && selectedSession && (
        <DetailModal
          loc={loc}
          session={selectedSession}
          coaches={coaches}
          students={students}
          onClose={() => setModal(null)}
          supabase={supabase}
          onRefresh={loadSessions}
        />
      )}
      {viewingBlock && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={() => { if (!unblocking) setViewingBlock(null) }}>
          <div className="bg-[#1a2744] rounded-2xl w-full max-w-sm shadow-2xl p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold" style={{ fontFamily: 'Playfair Display, serif' }}>
              {viewingBlock.block_type === 'admin_block' ? t('admin.booking.block.blockedSlot') : t('admin.booking.block.coachTimeOff')}
            </h2>
            <div className="space-y-1 text-sm text-white/80">
              <p>{new Date(viewingBlock.date + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'long', day: 'numeric', weekday: 'long' })}</p>
              <p>{viewingBlock.start_time == null ? t('admin.booking.block.allDayText') : `${fmtBlk(viewingBlock.start_time)} – ${fmtBlk(viewingBlock.end_time || '')}`}</p>
              {viewingBlock.reason && <p className="text-white/60">{t('admin.booking.block.reason', { reason: viewingBlock.reason })}</p>}
            </div>
            {viewingBlock.block_type === 'admin_block' ? (
              editingBlock ? (
                <div className="space-y-3">
                  <label className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-white/10 bg-white/5 cursor-pointer">
                    <input type="checkbox" checked={editAllDay} onChange={e => setEditAllDay(e.target.checked)} className="w-4 h-4" />
                    <span className="text-sm text-white/80">{t('admin.booking.block.allDay')}</span>
                  </label>
                  {!editAllDay && (
                    <div className="grid grid-cols-2 gap-3">
                      <select value={editStart} onChange={e => { const v = e.target.value; setEditStart(v); if (editEnd <= v) setEditEnd(minutesToTime(timeToMinutes(v) + SLOT_MINUTES)) }}
                        className="w-full bg-[#0d1529] border border-white/10 rounded-lg px-3 py-2 text-white text-sm">
                        {withTimes(grid.times, editStart).map(tm => <option key={tm} value={tm}>{formatTime(tm)}</option>)}
                      </select>
                      <select value={editEnd} onChange={e => setEditEnd(e.target.value)}
                        className="w-full bg-[#0d1529] border border-white/10 rounded-lg px-3 py-2 text-white text-sm">
                        {withTimes(grid.times, minutesToTime(WORK_END * 60), editEnd).filter(tm => tm > editStart).map(tm => <option key={tm} value={tm}>{formatTime(tm)}</option>)}
                      </select>
                    </div>
                  )}
                  <textarea value={editReason} onChange={e => setEditReason(e.target.value)} rows={2} placeholder={t('admin.booking.block.reasonOptional')}
                    className="w-full bg-[#0d1529] border border-white/10 rounded-lg px-3 py-2 text-white text-sm resize-none placeholder-white/20" />
                  {unblockErr && <p className="text-red-400 text-xs">{unblockErr}</p>}
                  <div className="flex gap-3">
                    <button onClick={() => { setEditingBlock(false); setUnblockErr('') }} disabled={savingBlock}
                      className="flex-1 py-2.5 rounded-lg border border-white/15 text-gray-300 hover:border-white/30 text-sm transition-all disabled:opacity-50">{t('admin.booking.back')}</button>
                    <button onClick={saveBlockEdit} disabled={savingBlock}
                      className="flex-1 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50 transition-all"
                      style={{ backgroundColor: '#c9a84c', color: '#1a2744' }}>{savingBlock ? t('admin.booking.saving') : t('admin.booking.saveChanges')}</button>
                  </div>
                </div>
              ) : (
              <>
                {unblockErr && <p className="text-red-400 text-xs">{unblockErr}</p>}
                <div className="flex gap-3">
                  <button onClick={() => setViewingBlock(null)} disabled={unblocking}
                    className="flex-1 py-2.5 rounded-lg border border-white/15 text-gray-300 hover:border-white/30 text-sm transition-all disabled:opacity-50">{t('common.close')}</button>
                  <button onClick={startEditBlock} disabled={unblocking}
                    className="flex-1 py-2.5 rounded-lg border border-[#c9a84c]/50 text-[#c9a84c] hover:bg-[#c9a84c]/10 text-sm transition-all disabled:opacity-50">{t('admin.booking.edit')}</button>
                  <button onClick={removeViewingBlock} disabled={unblocking}
                    className="flex-1 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50 transition-all"
                    style={{ backgroundColor: '#ef4444', color: '#fff' }}>{unblocking ? t('admin.booking.block.removing') : t('admin.booking.block.remove')}</button>
                </div>
              </>
              )
            ) : (
              <>
                <p className="text-xs text-white/40">{t('admin.booking.block.timeOffNote')}</p>
                <button onClick={() => setViewingBlock(null)}
                  className="w-full py-2.5 rounded-lg border border-white/15 text-gray-300 hover:border-white/30 text-sm transition-all">{t('common.close')}</button>
              </>
            )}
          </div>
        </div>
      )}
      {/* Last in the tree so it paints above every modal that asks it. */}
      <HoldOverrideHost />
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════
// Month View
// ══════════════════════════════════════════════════════════════════════
function MonthView({ dates, currentMonth, todayStr, getSessionsOnDate, loc, onDayClick }: {
  loc: LocationFilterState
  dates: Date[]
  currentMonth: number
  todayStr: string
  getSessionsOnDate: (date: string) => Session[]
  onDayClick: (date: Date) => void
}) {
  const t = useT()
  const locale = useLocale()
  return (
    <div>
      <div className="grid grid-cols-7 mb-1">
        {weekdayHeaders(locale).map((d, di) => (
          <div key={di} className="text-center text-xs text-white/30 py-2 font-medium">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {dates.map(date => {
          const ds = toDateStr(date)
          const isToday = ds === todayStr
          const isCurrentMonth = date.getMonth() === currentMonth
          const daySessions = getSessionsOnDate(ds)
          return (
            <button key={ds} onClick={() => onDayClick(date)}
              className={`rounded-xl p-2 text-left transition-all hover:border-[#c9a84c]/50 hover:bg-[#c9a84c]/5 group border min-h-[90px] flex flex-col ${
                isToday ? 'border-[#c9a84c]/60 bg-[#c9a84c]/5'
                : isCurrentMonth ? 'border-white/8 bg-[#111d38]/40'
                : 'border-white/4 bg-transparent'
              }`}>
              <p className={`text-sm font-semibold mb-1 ${isToday ? 'text-[#c9a84c]' : isCurrentMonth ? 'text-white/80' : 'text-white/20'}`}>
                {date.getDate()}
              </p>
              <div className="flex-1 space-y-0.5">
                {daySessions.filter(s => s.enrolled_count > 0).slice(0, 3).map(s => {
                  const ct = Array.isArray(s.course_types) ? s.course_types[0] : s.course_types
                  const slug = ct?.slug || ''
                  const miniTrial = !!(s as any).bookings?.some((b: any) => b.is_trial)
                  return (
                    <div key={s.id} className="rounded px-1 py-0.5" title={loc.multi ? loc.nameOf(s.location_id) : undefined}
                      // Too small for a word: the pool is the 3px bar on the left.
                      style={{ backgroundColor: miniTrial ? '#c9a84c' : (COURSE_COLORS[slug] || '#6b7280'), boxShadow: loc.multi ? `inset 3px 0 0 ${loc.colorOf(s.location_id)}` : undefined }}>
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] font-medium" style={{ color: miniTrial ? '#1a2744' : '#ffffff' }}>{formatTime12h(s.start_time)}</span>
                      </div>
                      {(s as any).bookings && (s as any).bookings.filter((b: any) => b.status !== 'cancelled' && b.status !== 'pending_partner').map((b: any) => {
                        const st = Array.isArray(b.students) ? b.students[0] : b.students
                        return st ? <div key={b.id} className="text-[8px] truncate leading-tight" style={{ color: miniTrial ? 'rgba(26,39,68,0.85)' : 'rgba(255,255,255,0.9)' }}>{st.full_name}</div> : null
                      })}
                    </div>
                  )
                })}
                {daySessions.filter(s => s.enrolled_count > 0).length > 3 && <p className="text-[9px] text-white/30 pl-1">{t('admin.booking.moreN', { n: daySessions.filter(s => s.enrolled_count > 0).length - 3 })}</p>}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════
// Day View
// ══════════════════════════════════════════════════════════════════════
function getNowMinutesInLA(): number {
  const parts = new Date().toLocaleTimeString('en-GB', { hour12: false, timeZone: 'America/Los_Angeles' }).split(':')
  return parseInt(parts[0]) * 60 + parseInt(parts[1])
}

function NowLine({ ds, grid }: { ds: string; grid: Grid }) {
  const [nowMin, setNowMin] = useState(getNowMinutesInLA)
  const lineRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const id = setInterval(() => setNowMin(getNowMinutesInLA()), 60 * 1000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      lineRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' })
    })
    return () => cancelAnimationFrame(raf)
  }, [ds])
  const todayLA = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
  if (ds !== todayLA) return null
  const startMin = WORK_START * 60
  const endMin = WORK_END * 60
  if (nowMin < startMin || nowMin >= endMin) return null
  const HEADER_PX = 56  // h-14
  const ROW_PX = 80     // min-h-20
  // Rows are no longer evenly spaced in clock time, so find the row holding
  // "now" and interpolate within it instead of dividing by a fixed step.
  const rowIdx = grid.times.findIndex(t => nowMin < timeToMinutes(grid.rowEnd[t]))
  if (rowIdx === -1) return null
  const rStart = timeToMinutes(grid.times[rowIdx])
  const rEnd = timeToMinutes(grid.rowEnd[grid.times[rowIdx]])
  const frac = nowMin <= rStart ? 0 : Math.min(1, (nowMin - rStart) / Math.max(1, rEnd - rStart))
  const stripsAbove = grid.times.slice(0, rowIdx).reduce((a, _, i) => a + stripAfter(grid, i), 0)
  const top = HEADER_PX + (rowIdx + frac) * ROW_PX + stripsAbove
  const label = formatTime(minutesToTime(nowMin))
  return (
    <div ref={lineRef} className="absolute left-0 right-0 z-10 pointer-events-none" style={{ top: `${top}px` }}>
      <div className="relative flex items-center">
        <span className="absolute left-1 -translate-y-1/2 bg-[#c9a84c] text-[#0d1529] text-[9px] font-bold px-1 py-0.5 rounded leading-none">{label}</span>
        <div className="w-full border-t border-[#c9a84c]/70" style={{ marginLeft: '80px' }} />
      </div>
    </div>
  )
}

function DayView({ grid, date, coaches, getSessionAt, getOtherSessions, getSessionCovering, loc, isCoachAvailable, onSlotClick, onSessionClick, onBookingDrop, crossAccountSessionIds, blocks, onBlockClick }: {
  grid: Grid
  loc: LocationFilterState
  date: Date
  blocks: Block[]
  onBlockClick: (blk: Block) => void
  coaches: Coach[]
  getSessionAt: (date: string, time: string, coachId: string) => Session | null
  getOtherSessions: (date: string, time: string, coachId: string) => Session[]
  getSessionCovering: (date: string, time: string, coachId: string) => Session | null
  isCoachAvailable: (id: string, date: Date, time: string) => boolean
  onSlotClick: (date: string, time: string, coachId: string, lockSlug?: string) => void
  onSessionClick: (s: Session) => void
  onBookingDrop: (payload: any, date: string, time: string, coachId: string) => void
  crossAccountSessionIds: Set<string>
}) {
  const t = useT()
  const locale = useLocale()
  const ds = toDateStr(date)
  const [overKey, setOverKey] = useState<string | null>(null)
  const [zoneMap, setZoneMap] = useState<Record<string, any[] | null>>({})
  const [tierOrder, setTierOrder] = useState<string[]>([])
  const [tierNames, setTierNames] = useState<Record<string, string>>({})
  const [ovrMap, setOvrMap] = useState<Record<string, boolean>>({})
  // Fixed-class renewal holds on this day (same read as the zones). An empty
  // slot under one is drawn as held, naming the family and the day the hold
  // ends, instead of "+ Book" (audit, owner-approved 2026-10-12). A click
  // still opens the booking form; the booking routes refuse the hold and the
  // desk must confirm a second time to book over it.
  const [holds, setHolds] = useState<{ coachId: string; startMin: number; endMin: number; until: string; family: string }[]>([])
  useEffect(() => {
    let alive = true
    setHolds([])
    fetch(`/api/admin/zones/effective?date=${ds}`)
      .then(r => r.json())
      .then(d => { if (alive) { setZoneMap(d?.zones || {}); setTierOrder(d?.tierOrder || []); setTierNames(d?.tierNames || {}); setOvrMap(d?.overridden || {}); setHolds(Array.isArray(d?.holds) ? d.holds : []) } })
      .catch(() => {})
    return () => { alive = false }
  }, [ds])
  // Swim Team tier names come from the database; route them through tDb so
  // they follow the admin's language. 'Team' when the tier is unknown.
  const tierLabel = (id: string | null | undefined): string =>
    id && tierNames[id] ? tDb(locale, 'team_tiers', id, tierNames[id]) : t('admin.booking.team')
  return (
    <div className="relative">
      <NowLine ds={ds} grid={grid} />
      {/* minmax rather than plain 1fr: with three coaches these columns are 93px
          on a phone, but they divide the width evenly however many coaches exist,
          so hiring a fourth and fifth would silently squeeze them to 56px. The
          floor makes the day grid scroll sideways instead -- the parent is
          already overflow-auto. Header and body must use the SAME track list or
          the columns stop lining up. */}
      <div className="sticky top-0 z-20 bg-[#0d1529] border-b border-white/10">
        <div className="grid" style={{ gridTemplateColumns: `80px repeat(${coaches.length}, minmax(90px, 1fr))` }}>
          <div className="h-14" />
          {coaches.map(coach => (
            <div key={coach.id} className="h-14 flex flex-col items-center justify-center border-l border-white/5">
              <span className="text-sm font-semibold text-white/80">{coach.first_name}{ovrMap[coach.id] && <span title={t('admin.booking.modifiedTitle')} className="ml-1.5 rounded-full border border-purple-400/50 bg-purple-400/10 px-1.5 py-0.5 text-[9px] font-bold text-purple-300 align-middle">{t('admin.booking.modified')}</span>}</span>
              <span className="text-xs text-white/30">{coach.last_name}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: `80px repeat(${coaches.length}, minmax(90px, 1fr))` }}>
        {grid.times.map((time, ri) => (
          <div key={time} className="contents">
            <div className="h-14 flex items-start justify-end pr-3 pt-1.5 text-xs text-white/25 border-t border-white/5">
              {formatTime(time)}
            </div>
            {coaches.map(coach => {
              // This coach's lesson time in this row, and the minutes it owns.
              const start = cellStart(zoneMap[coach.id], grid, time)
              const startMin = timeToMinutes(start)
              const lessonEndMin = startMin + LESSON_MINUTES
              const cellEndMin = timeToMinutes(grid.rowEnd[time]) + startMin - timeToMinutes(time)
              const session = getSessionAt(ds, time, coach.id)
              const covered = session ? null : getSessionCovering(ds, start, coach.id)
              const available = isCoachAvailable(coach.id, date, start)
              const blk = blocks.find(b =>
                b.date === ds && b.coach_id === coach.id && (
                  b.start_time == null ||
                  (startMin < timeToMinutes(String(b.end_time).slice(0, 5)) &&
                   cellEndMin > timeToMinutes(String(b.start_time).slice(0, 5)))
                ))
              const blkLabelHere = blk && (blk.start_time == null ? ri === 0 : (m => m >= startMin && m < cellEndMin)(timeToMinutes(String(blk.start_time).slice(0, 5))))
              // An hour lesson's two halves both start inside THIS row, so there
              // is no second card to hide — the one card just grows downward.
              const gStart = session ? (session.bookings?.[0] as any)?.group_start_time : null
              const gEnd = session ? (session.bookings?.[0] as any)?.group_end_time : null
              const hourSpanPx = (session && gStart && gEnd && String(gStart).slice(0, 5) === String(session.start_time).slice(0, 5))
                ? spanHeightPx(grid, ri, timeToMinutes(String(gEnd).slice(0, 5)) - (timeToMinutes(String(gStart).slice(0, 5)) - timeToMinutes(time)))
                : undefined
              // A 90-minute team practice does not align to the 35-minute grid, so it
              // is one block drawn from its real start to its real end — never a set
              // of separately clickable rows.
              const slotS = timeToMinutes(time)
              const slotE = timeToMinutes(grid.slots[ri].end)
              const rowEndMin = timeToMinutes(grid.rowEnd[time])
              const teamIv = (zoneMap[coach.id] || []).find((tz: any) => tz.zone_type === 'team'
                && slotS < timeToMinutes(String(tz.end_time).slice(0, 5))
                && rowEndMin > timeToMinutes(String(tz.start_time).slice(0, 5)))
              // Two squads practising together are two rows with the same times.
              const teamNames = teamIv ? (zoneMap[coach.id] || []).filter((tz: any) => tz.zone_type === 'team'
                && tz.start_time === teamIv.start_time).map((tz: any) => tierLabel(tz.team_tier_id)).join(' + ') : ''
              const teamStartMin = teamIv ? timeToMinutes(String(teamIv.start_time).slice(0, 5)) : 0
              const teamStartsHere = !!teamIv && teamStartMin >= slotS && teamStartMin < rowEndMin
              const teamTop = teamStartsHere ? Math.min(GRID_ROW_PX, Math.max(0, ((teamStartMin - slotS) / Math.max(1, slotE - slotS)) * GRID_ROW_PX)) : 0
              const teamH = teamStartsHere && teamIv ? spanHeightPx(grid, ri, timeToMinutes(String(teamIv.end_time).slice(0, 5))) - teamTop : 0
              const teamColor = teamIv ? (zoneFill(teamIv, tierOrder) || '#e05a4a') : '#e05a4a'
              const hold = holds.find(h => h.coachId === coach.id && h.startMin < lessonEndMin && h.endMin > startMin)
              const holdUntil = hold ? new Date(hold.until + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'short', day: 'numeric' }) : ''
              const holdLabel = !hold ? ''
                : hold.family ? t('admin.booking.hold.cell', { family: hold.family, until: holdUntil })
                : t('admin.booking.hold.cellNoName', { until: holdUntil })
              return (
                <div key={`${coach.id}-${time}`} className="min-h-20 border-t border-l border-white/5 relative">
                  {(() => {
                    const zr = zoneMap[coach.id]
                    if (!zr) return null
                    // Team practices are drawn below as ONE real-minute block; tinting
                    // their rows here would bring back the whole-row look.
                    // Interval overlap, not "row start inside zone": a zone that ends
                    // partway through a row must not colour the rest of it, or it
                    // visually collides with whatever really owns those minutes.
                    const cs = startMin, ce = lessonEndMin
                    const z = zr.find((z: any) => z.zone_type !== 'team'
                      && timeToMinutes(String(z.start_time).slice(0, 5)) < ce
                      && timeToMinutes(String(z.end_time).slice(0, 5)) > cs)
                    const fill = z ? zoneFill(z, tierOrder) : null
                    if (!fill) return null
                    const zoneLabel = z.zone_type === 'team'
                      ? (String(z.start_time).slice(0, 5) === time ? tierLabel(z.team_tier_id) : null)
                      : (z.group_level_min != null ? t('admin.booking.groupBand', { range: bandRange(z.group_level_min, z.group_level_max ?? z.group_level_min) }) : t('admin.booking.group'))
                    return (
                      <>
                        <div className="absolute inset-0 pointer-events-none" style={{ background: `linear-gradient(to bottom, transparent 0 ${((Math.max(timeToMinutes(String(z.start_time).slice(0, 5)), cs) - cs) / Math.max(1, ce - cs)) * 100}%, ${fill}2b ${((Math.max(timeToMinutes(String(z.start_time).slice(0, 5)), cs) - cs) / Math.max(1, ce - cs)) * 100}% ${((Math.min(timeToMinutes(String(z.end_time).slice(0, 5)), ce) - cs) / Math.max(1, ce - cs)) * 100}%, transparent ${((Math.min(timeToMinutes(String(z.end_time).slice(0, 5)), ce) - cs) / Math.max(1, ce - cs)) * 100}% 100%)` }} />
                        {zoneLabel && (
                          <div className="absolute top-0.5 left-1.5 pointer-events-none z-[1] text-[10px] font-bold tracking-wide" style={{ color: fill }}>{zoneLabel}</div>
                        )}
                      </>
                    )
                  })()}
                  {teamStartsHere && teamIv && (
                    <div
                      title={t('admin.booking.teamPractice', { name: teamNames, start: String(teamIv.start_time).slice(0, 5), end: String(teamIv.end_time).slice(0, 5) })}
                      className="absolute left-0.5 right-0.5 z-[3] rounded text-left flex flex-col items-start justify-start"
                      style={{ top: teamTop, height: Math.max(0, teamH - 2), backgroundColor: teamColor + '3d', border: `1px dashed ${teamColor}aa` }}>
                      <span className="block text-[10px] font-bold px-1.5 pt-0.5" style={{ color: teamColor }}>
                        {teamNames} · {formatTime(String(teamIv.start_time).slice(0, 5))}
                      </span>
                    </div>
                  )}
                  {session && session.enrolled_count > 0 && !loc.matches(session.location_id) ? (
                    // Filtered to another pool: the coach is still busy here, so
                    // the slot must not offer "+ Book". A grey block naming the
                    // pool instead of the lesson; it still opens the lesson.
                    <button onClick={() => onSessionClick(session)} title={t('admin.booking.otherPool', { name: loc.nameOf(session.location_id) })}
                      className={`absolute left-0.5 right-0.5 z-[2] ${hourSpanPx ? '' : 'bottom-0.5'} ${blk && blkLabelHere ? 'top-8' : 'top-0.5'} rounded flex items-start justify-start p-1.5 text-[10px] font-semibold text-white/45 border border-dashed border-white/15 bg-white/[0.04]`}
                      style={{ height: hourSpanPx ? hourSpanPx - 4 : undefined, boxShadow: `inset 3px 0 0 ${loc.colorOf(session.location_id)}` }}>
                      {loc.nameOf(session.location_id)}
                    </button>
                  ) : session && session.enrolled_count > 0 ? (
                    <SessionChip session={session} loc={loc} onClick={() => onSessionClick(session)} isCrossAccount={crossAccountSessionIds.has(session.id)} shiftDown={!!(blk && blkLabelHere)} spanPx={hourSpanPx} showTime={String(session.start_time).slice(0, 5) !== time} />
                  ) : covered ? (
                    <button onClick={() => onSessionClick(covered)}
                      title={t('admin.booking.hourPart')}
                      className="absolute inset-0 cursor-pointer" />
                  ) : teamIv ? null : available ? (
                    <button onClick={() => onSlotClick(ds, start, coach.id, (zoneMap[coach.id] || []).find((zz: any) => zz.zone_type === 'group' && timeToMinutes(String(zz.start_time).slice(0, 5)) <= startMin && startMin < timeToMinutes(String(zz.end_time).slice(0, 5))) ? '1on4' : undefined)}
                      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOverKey(`${coach.id}-${time}`) }}
                      onDragLeave={() => setOverKey(k => (k === `${coach.id}-${time}` ? null : k))}
                      onDrop={e => {
                        e.preventDefault(); setOverKey(null)
                        try {
                          const payload = JSON.parse(e.dataTransfer.getData('text/plain'))
                          if (payload && payload.session_id) onBookingDrop(payload, ds, start, coach.id)
                        } catch {}
                      }}
                      title={hold ? holdLabel : undefined}
                      className={`absolute inset-0 transition-colors group flex items-center justify-center ${overKey === `${coach.id}-${time}` ? 'bg-[#c9a84c]/20 ring-2 ring-[#c9a84c] ring-inset' : 'hover:bg-[#c9a84c]/10'}`}>
                      {/* pt-4: a group zone writes its band ("L1–2 Group") at the
                          top of the cell; the hold text starts below it. */}
                      {hold ? (
                        <span className="absolute inset-0.5 rounded border border-dashed border-amber-400/60 bg-amber-400/[0.08] px-1.5 pb-1.5 pt-4 text-left text-[10px] font-semibold leading-tight text-amber-300 whitespace-normal break-words">
                          {holdLabel}
                        </span>
                      ) : (
                      <span className="hidden group-hover:flex items-center gap-1 text-xs text-[#c9a84c]">
                        <span className="text-base leading-none">+</span> {t('admin.booking.book')}{start !== time && ` ${formatTime(start)}`}
                      </span>
                      )}
                    </button>
                  ) : (
                    <div className="absolute inset-0 bg-white/[0.015]" />
                  )}
                  {getOtherSessions(ds, time, coach.id).map(s => (
                    <button key={s.id} onClick={() => onSessionClick(s)}
                      className="absolute left-0.5 right-0.5 bottom-0.5 z-[3] rounded px-1.5 py-0.5 text-left text-[11px] font-bold text-white border border-white/40"
                      style={{ backgroundColor: COURSE_COLORS[getSessionCourseType(s).slug] || '#6b7280' }}>
                      {formatTime(String(s.start_time).slice(0, 5))} · {tDb(locale, 'course_types', s.course_type_id, getSessionCourseType(s).name)}
                    </button>
                  ))}
                  {blk && (
                    <>
                      <div className="absolute inset-0 pointer-events-none z-[1]"
                        style={{ backgroundColor: 'rgba(148,163,184,0.13)', backdropFilter: 'saturate(0.6)' }} />
                      {blkLabelHere && (
                        <button onClick={(e) => { e.stopPropagation(); onBlockClick(blk) }}
                          className={`absolute top-1 left-1 right-1 px-1.5 py-1 rounded text-[10px] font-bold leading-tight text-left whitespace-normal break-words pointer-events-auto border cursor-pointer transition-all hover:brightness-125 z-[6]`}
                          style={{
                            backgroundColor: blk.block_type === 'admin_block' ? 'rgba(70,18,18,0.94)' : 'rgba(35,42,60,0.94)',
                            color: blk.block_type === 'admin_block' ? '#f87171' : 'rgba(255,255,255,0.8)',
                            borderColor: blk.block_type === 'admin_block' ? 'rgba(248,113,113,0.5)' : 'rgba(255,255,255,0.3)',
                          }}>
                          {(() => { const lbl = blk.block_type === 'admin_block' ? t('admin.booking.blk.blocked') : t('admin.booking.blk.timeOff'); return blk.start_time == null ? t('admin.booking.blk.allDay', { label: lbl }) : lbl })()}{blk.reason ? ` · ${blk.reason}` : ''}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )
            })}
            {stripAfter(grid, ri) > 0 && (
              <>
                <div className="flex items-center justify-end pr-3 text-[9px] font-semibold text-white/30 leading-none"
                  style={{ height: stripAfter(grid, ri) }}>
                  {gapAfter(grid, ri) >= 10 ? t('admin.booking.breakMin', { n: gapAfter(grid, ri) }) : ''}
                </div>
                {coaches.map(c => (
                  <div key={`strip-${c.id}-${time}`} className="border-l border-white/5"
                    style={{ height: stripAfter(grid, ri), backgroundColor: 'rgba(255,255,255,0.045)' }} />
                ))}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════
// Session Chip
// ══════════════════════════════════════════════════════════════════════
function SessionChip({ session, loc, onClick, isCrossAccount, shiftDown, spanPx, showTime }: { showTime?: boolean; session: Session; loc: LocationFilterState; onClick: () => void; isCrossAccount?: boolean; shiftDown?: boolean; spanPx?: number }) {
  const t = useT()
  const locale = useLocale()
  if (session.enrolled_count === 0) return null
  const ct = getSessionCourseType(session)
  const ctName = tDb(locale, 'course_types', session.course_type_id, ct.name)
  const colorClass = COURSE_COLORS[ct.slug] || '#6b7280'
  const isFull = session.enrolled_count >= session.max_students
  const hasTrial = !!session.bookings?.some(b => b.is_trial)
  const is1on2 = ct.slug === '1on2'
  const activeBookings = session.bookings?.filter(b => b.status !== 'cancelled' && b.status !== 'pending_partner') || []
  const dragOk = activeBookings.length >= 1 && activeBookings.every(b => b.status === 'confirmed' || b.status === 'pending_payment')

  return (
    <>
      <button onClick={onClick}
        draggable={dragOk}
        onDragStart={e => {
          if (!dragOk) return
          const names = activeBookings.map(b => {
            const st = Array.isArray(b.students) ? b.students[0] : b.students
            return st?.full_name || ''
          }).filter(Boolean).join(', ')
          e.dataTransfer.setData('text/plain', JSON.stringify({
            session_id: session.id,
            student_names: names,
            from_date: session.session_date,
            from_time: session.start_time,
            course_name: hasTrial ? t('common.assessment') : ctName,
          }))
          e.dataTransfer.effectAllowed = 'move'
        }}
        className={`absolute left-0.5 right-0.5 z-[2] ${spanPx ? '' : 'bottom-0.5'} ${shiftDown ? 'top-8' : 'top-0.5'} rounded flex flex-col items-start justify-start p-1.5 overflow-hidden ${isFull ? 'opacity-50' : ''} ${dragOk ? 'cursor-grab active:cursor-grabbing' : ''}`}
        style={{ backgroundColor: hasTrial ? '#c9a84c' : colorClass, height: spanPx ? spanPx - 4 : undefined }}>
        <span className="text-sm font-bold leading-tight truncate w-full text-left" style={{ color: hasTrial ? '#1a2744' : '#ffffff' }}>{showTime && `${formatTime(String(session.start_time).slice(0, 5))} · `}{hasTrial ? t('common.assessment') : ctName}</span>
        {session.bookings && session.bookings.filter(b => b.status !== 'cancelled' && b.status !== 'pending_partner').map(b => {
          const st = Array.isArray(b.students) ? b.students[0] : b.students
          const pa = Array.isArray(b.parents) ? b.parents[0] : b.parents
          return st ? (
            <span key={b.id} className="text-sm font-semibold truncate w-full leading-tight block text-left" style={{ color: hasTrial ? 'rgba(26,39,68,0.85)' : 'rgba(255,255,255,0.9)' }}>
              {pa ? `${pa.first_name} ${pa.last_name} · ` : ''}{st.full_name}
            </span>
          ) : null
        })}
        {loc.multi && <LocationTag state={loc} loc={session.location_id} className="mt-0.5" />}
      </button>
      {isCrossAccount && (
        <span className="absolute top-0.5 right-0.5 px-1 py-0.5 rounded text-[9px] font-bold leading-none pointer-events-none z-10"
          style={{ backgroundColor: '#6366f1', color: '#fff' }}>
          {t('booking.linked')}
        </span>
      )}
    </>
  )
}

// ══════════════════════════════════════════════════════════════════════
// Detail Modal
// ══════════════════════════════════════════════════════════════════════
function DetailModal({ session, loc, coaches, students, onClose, supabase, onRefresh }: {
  loc: LocationFilterState
  session: Session
  coaches: Coach[]
  students: any[]
  onClose: () => void
  supabase: ReturnType<typeof createClient>
  onRefresh: () => void
}) {
  const t = useT()
  const locale = useLocale()
  const [bookings, setBookings] = useState<any[]>([])
  const [cancelling, setCancelling] = useState(false)
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [showReschedule, setShowReschedule] = useState(false)
  const [newCoachId, setNewCoachId] = useState('')
  const [newDate, setNewDate] = useState('')
  const [newTime, setNewTime] = useState('')
  // The times to move to are the chosen coach's own that day: each pool has
  // its own lesson starts (lib/slots).
  const [newZones, setNewZones] = useState<Record<string, any[] | null>>({})
  useEffect(() => {
    if (!showReschedule || !newDate) return
    let alive = true
    fetch(`/api/admin/zones/effective?date=${newDate}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive) setNewZones(d?.zones || {}) })
      .catch(() => {})
    return () => { alive = false }
  }, [showReschedule, newDate])
  const [rescheduling, setRescheduling] = useState(false)
  const [rescheduleError, setRescheduleError] = useState('')
  const [addQuery, setAddQuery] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const [addError, setAddError] = useState('')
  const [confirmAddId, setConfirmAddId] = useState<string | null>(null)
  const [bookingsLoaded, setBookingsLoaded] = useState(false)
  const [cancelError, setCancelError] = useState('')
  // Cancelling ONE swimmer, not the lesson. Which row is asking, and the answer.
  const [oneCancel, setOneCancel] = useState<string | null>(null)
  const [oneBusy, setOneBusy] = useState<'refund' | 'keep' | 'voucher' | null>(null)
  const [oneMsg, setOneMsg] = useState('')
  const [band, setBand] = useState<{ min: number; max: number } | null>(null)
  // Every load of the roster stamps a sequence number. Adding two students
  // quickly leaves two reads in flight, and the slower one can land last and
  // paint the older roster -- the admin then sees the student they just added
  // disappear. Only the newest read is allowed to write.
  const rosterSeq = useRef(0)

  async function loadBookings() {
    const seq = ++rosterSeq.current
    try {
      const r = await fetch(`/api/admin/session-bookings?session_id=${session.id}`)
      const d = await r.json()
      if (seq !== rosterSeq.current) return
      setBookings(Array.isArray(d) ? d : [])
    } catch {
      if (seq !== rosterSeq.current) return
      setBookings([])
    }
    setBookingsLoaded(true)
  }

  async function addStudent(studentId: string) {
    setAdding(studentId); setAddError(''); setConfirmAddId(null)
    const { res, data, declined } = await postWithHoldCheck('/api/admin/bookings/bulk-create',
      { action: 'commit', coach_id: session.coach_id, course_type_id: session.course_type_id, start_time: session.start_time, student_id: studentId, dates: [session.session_date] }, t, locale)
      .catch(() => ({ res: null as Response | null, data: {} as any, declined: false }))
    setAdding(null)
    if (declined) { setAddError(t('admin.booking.hold.notBooked')); return }
    if (!res || !res.ok) { setAddError(bookingErrText(t, data, 'admin.booking.err.addFailed')); return }
    setAddQuery('')
    await loadBookings()
    onRefresh()
  }

  async function submitReschedule() {
    if (!showReschedule || !newCoachId || !newDate || !newTime) return
    setRescheduling(true); setRescheduleError('')
    const { res, data, declined } = await postWithHoldCheck('/api/admin/bookings/move-session',
      { session_id: session.id, coach_id: newCoachId, date: newDate, time: newTime }, t, locale)
      .catch(() => ({ res: null as Response | null, data: {} as any, declined: false }))
    setRescheduling(false)
    if (declined) { setRescheduleError(t('admin.booking.hold.notBooked')); return }
    if (!res || !res.ok) { setRescheduleError(bookingErrText(t, data, 'admin.booking.err.rescheduleFailed')); return }
    onRefresh(); onClose()
  }
  const ct = getSessionCourseType(session)
  const coach = coaches.find(c => c.id === session.coach_id)
  const modalHasTrial = bookings.some((b: any) => b.is_trial)
  const liveCount = bookingsLoaded ? bookings.length : session.enrolled_count

  useEffect(() => {
    loadBookings()
  }, [session.id]) // eslint-disable-line

  useEffect(() => {
    if (ct.slug !== '1on4') return
    fetch(`/api/admin/zones/band?coach_id=${session.coach_id}&date=${session.session_date}&start=${session.start_time}&end=${session.end_time}`)
      .then(r => r.json())
      .then(d => setBand(d?.band ?? null))
      .catch(() => {})
  }, [session.id]) // eslint-disable-line

  async function cancelOne(bookingId: string, mode: 'refund' | 'keep' | 'voucher') {
    setOneBusy(mode); setOneMsg('')
    try {
      const res = await fetch('/api/admin/cancel-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_id: bookingId, mode }),
      })
      const data = await res.json().catch(() => ({} as any))
      // In the admin's language (found 2026-10-15); an unknown code keeps the
      // route's English, which says what went wrong.
      if (!res.ok) { const key = CANCEL_ERROR_KEYS[String(data.code || '')]; setOneMsg(key ? t(key) : data.error || t('admin.booking.err.cancelOneFailed')); return }
      setOneCancel(null)
      setOneMsg(mode === 'refund'
        ? t('admin.booking.one.doneRefund', { n: data.pointsRefunded || 0 })
        : mode === 'voucher'
        ? t('admin.booking.one.doneVoucher')
        : data.partnerContinues
        ? t('admin.booking.one.doneKeepPartner')
        : t('admin.booking.one.doneKeep'))
      await loadBookings()
      onRefresh()
    } catch {
      setOneMsg(t('admin.booking.err.unreachable'))
    } finally { setOneBusy(null) }
  }

  async function cancelSession() {
    // This used to await the fetch and throw the response away: whatever came
    // back -- a 409, a 500, an RLS refusal -- the modal closed and the calendar
    // refreshed, and the admin walked away believing the lesson was cancelled
    // and the parents emailed. The route also returns the points and sends those
    // emails, so a silent failure here is a family turning up to a lesson
    // nobody is running. A throw was worse still: neither onRefresh nor
    // onClose ran and the button sat on "Cancelling..." for ever.
    setCancelling(true); setCancelError('')
    let res: Response
    try {
      res = await fetch('/api/admin/cancel-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: session.id }),
      })
    } catch {
      setCancelling(false)
      setCancelError(t('admin.booking.err.unreachableSession'))
      return
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({} as any))
      setCancelling(false)
      setCancelError(data.error || t('admin.booking.err.cancelSessionFailed'))
      return
    }
    // Cancelled, but some family's points did not go back (found 2026-10-15:
    // this closed as if every refund had landed). Kept open to say so.
    const done: { refundPending?: number } = await res.json().catch(() => ({}))
    if (Number(done.refundPending) > 0) {
      setCancelling(false)
      setCancelError(t('admin.booking.err.refundPending', { n: Number(done.refundPending) }))
      onRefresh()
      return
    }
    onRefresh()
    onClose()
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="bg-[#1a2744] rounded-2xl w-full max-w-md shadow-2xl">
        <div className="p-6 border-b border-white/10 flex items-start justify-between">
          <div>
            <div className="inline-block px-2 py-0.5 rounded-full text-xs font-medium mb-2" style={{ backgroundColor: modalHasTrial ? '#c9a84c' : (COURSE_COLORS[ct.slug] || '#6b7280'), color: modalHasTrial ? '#1a2744' : '#ffffff' }}>
              {modalHasTrial ? t('common.assessment') : tDb(locale, 'course_types', session.course_type_id, ct.name)}
            </div>
            <p className="text-white font-medium">
              {new Date(session.session_date + 'T12:00:00').toLocaleDateString(dateTag(locale, 'en-US'), { month: 'long', day: 'numeric', weekday: 'long' })}
            </p>
            <p className="text-sm text-white/50 mt-0.5">
              {formatTime((bookings[0] as any)?.group_start_time || session.start_time)} – {formatTime((bookings[0] as any)?.group_end_time || session.end_time)}
              {' · '}{t('admin.coachName', { name: `${coach?.first_name ?? ''} ${coach?.last_name ?? ''}` })}
              {loc.multi && <> <LocationTag state={loc} loc={session.location_id} className="ml-1" /></>}
            </p>
          </div>
          <button onClick={onClose} className="text-white/30 hover:text-white transition-colors text-2xl leading-none mt-1">×</button>
        </div>
        <div className="p-6">
          <p className="text-xs text-white/40 uppercase tracking-wider mb-3">
            {t('admin.booking.detail.booked', { n: liveCount, max: session.max_students })}
          </p>
          {bookings.length === 0 ? (
            <p className="text-sm text-white/30 italic">{t('admin.booking.detail.none')}</p>
          ) : (
            <div className="space-y-2">
              {bookings.map(b => {
                const student = Array.isArray(b.students) ? b.students[0] : b.students
                const parent  = Array.isArray(b.parents)  ? b.parents[0]  : b.parents
                return (
                  <div key={b.id} className="bg-[#111d38] rounded-lg px-3 py-2.5">
                    <div className="flex items-center justify-between">
                    <span className="text-sm text-white font-medium flex items-center gap-1.5">
                      {student?.full_name}
                      {b.is_trial && (
                        <span className="px-1 py-0.5 rounded text-[9px] font-bold leading-none" style={{ backgroundColor: '#c9a84c', color: '#1a2744' }}>{t('admin.booking.detail.assessment')}</span>
                      )}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-xs text-white/40">{student?.current_level != null ? t('admin.booking.lv', { n: student.current_level }) + ' · ' : ''}{parent?.first_name} {parent?.last_name}</span>
                      {/* An assessment is paid by card, not points, so there is no
                          refund choice to make: the whole-lesson cancel covers it. */}
                      {!b.is_trial && oneCancel !== b.id && (
                        <button onClick={() => { setOneCancel(b.id); setOneMsg('') }}
                          className="text-xs text-red-300/80 hover:text-red-300 border border-red-400/30 rounded px-1.5 py-0.5">
                          {t('common.cancel')}
                        </button>
                      )}
                    </span>
                    </div>
                    {oneCancel === b.id && (
                      <div className="mt-2 rounded-lg border border-red-400/30 bg-red-500/10 p-3">
                        {/* A 1-on-2 is one lesson: both seats go together, whichever
                            family each belongs to (owner, 2026-10-07). */}
                        {/* Two families: a late cancel takes only this family's seat
                            and the other family's lesson goes ahead one-to-one
                            (owner, 2026-10-07). */}
                        {(() => {
                          const twoFamilies = ct.slug === '1on2' && new Set(bookings.map((x: any) => x.parent_id)).size > 1
                          // One swimmer left in a 1-on-2 (the other family cancelled
                          // late): only this one is cancelled, so it reads as one.
                          const pair = ct.slug === '1on2' && bookings.length > 1
                          return (<>
                            <p className="text-sm text-red-200 font-medium">{twoFamilies ? t('admin.booking.one.titlePairTwo') : pair ? t('admin.booking.one.titlePair') : t('admin.booking.one.title', { name: student?.full_name ?? '' })}</p>
                            <p className="text-xs text-white/50 mt-1">
                              {twoFamilies ? t('admin.booking.one.bodyPairTwo', { name: student?.full_name ?? '' }) : pair ? t('admin.booking.one.bodyPair') : b.lesson_group_id ? t('admin.booking.one.bodyHour') : t('admin.booking.one.body')}
                            </p>
                          </>)
                        })()}
                        <div className="flex flex-wrap gap-2 mt-3">
                          <button disabled={!!oneBusy} onClick={() => cancelOne(b.id, 'refund')}
                            className="flex-1 min-w-[8rem] text-xs font-semibold rounded-lg px-3 py-2 bg-red-500 text-white disabled:opacity-50">
                            {oneBusy === 'refund' ? t('admin.booking.workingEllipsis') : t('admin.booking.one.refund')}
                          </button>
                          {/* One 1-on-2 voucher names both children of ONE family;
                              two families' pair is refunded or kept instead. */}
                          {(ct.slug !== '1on2' || (bookings.length === 2 && bookings[0].parent_id === bookings[1].parent_id)) && (
                            <button disabled={!!oneBusy} onClick={() => cancelOne(b.id, 'voucher')}
                              className="flex-1 min-w-[8rem] text-xs font-semibold rounded-lg px-3 py-2 border border-emerald-400/50 text-emerald-200 disabled:opacity-50">
                              {oneBusy === 'voucher' ? t('admin.booking.workingEllipsis') : t('admin.booking.one.voucher')}
                            </button>
                          )}
                          <button disabled={!!oneBusy} onClick={() => cancelOne(b.id, 'keep')}
                            className="flex-1 min-w-[8rem] text-xs font-semibold rounded-lg px-3 py-2 border border-red-400/50 text-red-200 disabled:opacity-50">
                            {oneBusy === 'keep' ? t('admin.booking.workingEllipsis') : t('admin.booking.one.keep')}
                          </button>
                          <button disabled={!!oneBusy} onClick={() => { setOneCancel(null); setOneMsg('') }}
                            className="text-xs rounded-lg px-3 py-2 text-white/60 hover:text-white">
                            {t('admin.booking.back')}
                          </button>
                        </div>
                      </div>
                    )}
                    {student?.id && (
                      <div className="mt-2">
                        <StudentNotesPanel studentId={student.id} collapsible />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {oneMsg && <p className="text-xs text-white/70 mt-3">{oneMsg}</p>}
          {/* A 1-on-2 is booked as a pair from the calendar, never one seat at a time. */}
          {liveCount < session.max_students && ct.slug !== '1on2' && (
            <div className="mt-4 pt-4 border-t border-white/10">
              <p className="text-xs text-white/40 uppercase tracking-wider mb-2">{t('admin.booking.add.title')}</p>
              <input value={addQuery} onChange={e => { setAddQuery(e.target.value); setAddError(''); setConfirmAddId(null) }} placeholder={t('admin.booking.add.placeholder')}
                className="w-full bg-[#111d38] text-white text-sm rounded-lg px-3 py-2 border border-white/10" />
              {addError && <p className="text-xs text-red-300 mt-2">{addError}</p>}
              {addQuery.trim().length >= 1 && (
                <div className="mt-2 space-y-1 max-h-40 overflow-y-auto">
                  {(() => {
                    // By id, not name (found 2026-10-15): another family's
                    // swimmer with the same full name could not be added.
                    const bookedIds = new Set(bookings.map((b: any) => { const st = Array.isArray(b.students) ? b.students[0] : b.students; return b.student_id || st?.id }).filter(Boolean))
                    const q = addQuery.toLowerCase()
                    const matches = students.filter((s: any) => {
                      const par = Array.isArray(s.parents) ? s.parents[0] : s.parents
                      return !bookedIds.has(s.id) && (s.full_name.toLowerCase().includes(q) || ((par?.first_name + ' ' + par?.last_name).toLowerCase().includes(q)))
                    }).slice(0, 6)
                    if (matches.length === 0) return <p className="text-xs text-white/30 italic">{t('admin.booking.noMatch')}</p>
                    return matches.map((s: any) => {
                      const par = Array.isArray(s.parents) ? s.parents[0] : s.parents
                      return (
                        <div key={s.id} className="flex items-center justify-between bg-[#111d38] rounded-lg px-3 py-2">
                          <span className="text-sm text-white">{s.full_name} <span className="text-xs text-white/40">{t('admin.booking.lv', { n: s.current_level ?? '—' })} · {par?.first_name} {par?.last_name}</span>{band && s.current_level != null && (Number(s.current_level) < band.min || Number(s.current_level) > band.max) && <span className="text-xs ml-1.5 font-medium" style={{ color: '#fb923c' }}>{t('admin.booking.add.bandWarn', { min: band.min, max: band.max })}</span>}</span>
                          <button onClick={() => confirmAddId === s.id ? addStudent(s.id) : setConfirmAddId(s.id)} disabled={adding !== null}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium disabled:opacity-50"
                            style={confirmAddId === s.id ? { backgroundColor: '#e05a4a', color: '#fff' } : { backgroundColor: '#c9a84c', color: '#1a2744' }}>
                            {adding === s.id ? '...' : confirmAddId === s.id ? t('admin.booking.add.confirm') : t('admin.booking.add.add')}
                          </button>
                        </div>
                      )
                    })
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
        {showReschedule ? (
          <div className="p-6 pt-0">
            <div className="rounded-lg border border-white/15 bg-white/5 p-4 mb-3 space-y-3">
              <p className="text-sm text-white font-medium">{t(bookings.length === 1 ? 'admin.booking.resched.titleOne' : 'admin.booking.resched.titleMany', { n: bookings.length })}</p>
              <select value={newCoachId} onChange={e => setNewCoachId(e.target.value)}
                className="w-full bg-[#111d38] text-white text-sm rounded-lg px-3 py-2 border border-white/10">
                {coaches.map(c => <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}
              </select>
              <input type="date" value={newDate} onChange={e => setNewDate(e.target.value)}
                className="w-full bg-[#111d38] text-white text-sm rounded-lg px-3 py-2 border border-white/10" style={{ colorScheme: 'dark' }} />
              <select value={newTime} onChange={e => setNewTime(e.target.value)}
                className="w-full bg-[#111d38] text-white text-sm rounded-lg px-3 py-2 border border-white/10">
                {withTimes(startsForCoach(newZones[newCoachId], newDate), newTime).map(tm => <option key={tm} value={tm}>{formatTime(tm)}</option>)}
              </select>
              {rescheduleError && <p className="text-xs text-red-300">{rescheduleError}</p>}
              <p className="text-xs text-white/40">{t('admin.booking.resched.note')}</p>
            </div>
            <div className="flex gap-3">
              <button onClick={submitReschedule} disabled={rescheduling}
                className="flex-1 py-2.5 rounded-lg text-sm font-medium disabled:opacity-50 transition-colors"
                style={{ backgroundColor: '#c9a84c', color: '#1a2744' }}>
                {rescheduling ? t('admin.booking.working') : t('admin.booking.move.confirm')}
              </button>
              <button onClick={() => { setShowReschedule(false); setRescheduleError('') }} disabled={rescheduling}
                className="flex-1 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 transition-colors text-sm text-white disabled:opacity-50">
                {t('admin.booking.back')}
              </button>
            </div>
          </div>
        ) : confirmingCancel ? (
          <div className="p-6 pt-0">
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 mb-3">
              <p className="text-sm text-red-300 font-medium">{t('admin.booking.cancelLesson.title')}</p>
              <p className="text-xs text-red-300/70 mt-1">{t('admin.booking.cancelLesson.body')}</p>
            </div>
            {cancelError && <p className="text-xs text-red-300 mb-3">{cancelError}</p>}
            <div className="flex gap-3">
              <button onClick={cancelSession} disabled={cancelling}
                className="flex-1 py-2.5 rounded-lg bg-red-500/80 hover:bg-red-500 transition-colors text-sm text-white font-medium disabled:opacity-50">
                {cancelling ? t('admin.booking.cancelling') : t('admin.booking.yesCancel')}
              </button>
              <button onClick={() => setConfirmingCancel(false)} disabled={cancelling}
                className="flex-1 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 transition-colors text-sm text-white disabled:opacity-50">
                {t('admin.booking.back')}
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 pt-0 flex gap-3">
            <button onClick={() => { setConfirmingCancel(true); setCancelError('') }}
              className="flex-1 py-2.5 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 transition-colors text-sm">
              {t('admin.booking.cancelLesson.btn')}
            </button>
            {bookings.length > 0 && (
              <button onClick={() => { setShowReschedule(true); setNewCoachId(session.coach_id); setNewDate(session.session_date); setNewTime((session.start_time || '').slice(0, 5)); setRescheduleError('') }}
                className="flex-1 py-2.5 rounded-lg border border-[#c9a84c]/50 text-[#c9a84c] hover:bg-[#c9a84c]/10 transition-colors text-sm">
                {t('admin.booking.resched.btn')}
              </button>
            )}
            <button onClick={onClose} className="flex-1 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 transition-colors text-sm text-white">
              {t('common.close')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
