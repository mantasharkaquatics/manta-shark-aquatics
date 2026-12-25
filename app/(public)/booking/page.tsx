'use client'
import { pageScrollTo, pageOffsetTop, pageScrollHeight } from '@/lib/tab-panel'

import { openChat, ACCOUNT_CHANGED_EVENT } from '@/lib/chat-open'
import { useTabPanel } from '@/lib/tab-panel'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { meetsLeadTime, isWithin24Hours, singleMaxDate, FIXED_CLASS_MIN_LESSONS, SINGLE_BOOKING_DAYS } from '@/lib/booking-time'
import { BASE_POINTS, OFF_PEAK_DISCOUNT, OFF_PEAK_ENABLED, priceLesson, type PriceBreakdown, ASSESSMENT_POINTS, ASSESSMENT_CREDIT_LESSONS, ASSESSMENT_CREDIT_DAYS, courseOpen } from '@/lib/points'
import { zoneTypeForSlug } from '@/lib/zones'
import { ZONE_COLORS, bandRange, bandColorOf } from '@/lib/zone-colors'

const GROUP_BANDS: [number, number][] = [[1, 2], [3, 4], [5, 6], [7, 9]]
function studentBandOf(lvl: number): { min: number; max: number } | null {
  const b = GROUP_BANDS.find(([a, z]) => lvl >= a && lvl <= z)
  return b ? { min: b[0], max: b[1] } : null
}
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { useT, useLocale } from '@/lib/i18n/provider'
import { tDb, dateTag, joinList } from '@/lib/i18n'
import { errorKey, errorKeyFor } from '@/lib/i18n/errors'
import NoticeModal from '@/components/NoticeModal'
import SettleArrearsButton from '@/components/SettleArrearsButton'
import { getTodayLA, SLOT_STEP_MINUTES } from '@/lib/date'
import { TRIAL_PRICE_CENTS, TRIAL_HOLD_MINUTES } from '@/lib/plans'
import { assignVoucherKeys } from '@/lib/vouchers'
import { BRAND, FONT_BODY, FONT_DISPLAY } from '@/lib/brand'
import { DEFAULT_LOCATION_ID, isTeamOnlyPool, locationLine } from '@/lib/locations'
import FamilyBooking, { peekFamilyResume } from './FamilyBooking'
import { SectionTitle, DoneRow, SelectCard, StepBar, COURSE_COLORS, CourseIcon, AmPmColumns, hh12, TimeLabel, useRovingDays } from './parts'
import Sheet from '@/components/ui/Sheet'
import Icon from '@/components/ui/Icon'
import DoneMark from '@/components/ui/DoneMark'
import { findFamily, myFamilyRole, signedInUser } from '@/lib/my-parent'
import { MascotEmpty, MascotTip } from '@/components/MascotHelper'
import { Bone, SkeletonArea, SkeletonCards, SkeletonTimes } from '@/components/ui/Skeleton'
import LoadFailed from '@/components/LoadFailed'
import { openPayment, PAY_RETURN_EVENT } from '@/lib/pay-redirect'
import { afterSpend, pointsText } from '@/lib/points-split'
import { appLook } from '@/lib/native-app'
import SwimmerFace from '@/components/swimmer/SwimmerFace'
import PushAsk from '@/components/PushAsk'
import { lookOf } from '@/lib/swimmer-look'
import { fmtDate } from '@/lib/fmt-date'
import { APP_BACK_EVENT } from '@/lib/app-back'

/** One lesson in the batch: a date AND the time it starts, because a batch
 *  may span more than one time of day. */
// `fixed` is set on every date of a fixed class (weekday|time|coach), so the
// basket, the summary and the server can tell the class from single lessons.
const SINGLE_DAYS = SINGLE_BOOKING_DAYS
const FIXED_WEEKS_STEP = 26

type PlanSlot = { date: string; time: string; label: string; points: number; coachId: string; coachName?: string; fixed?: string }

// Palette B (2026-09): a light page with white cards, like the parent home
// page. GOLD was the old accent and is still the name this page uses for it;
// it is now the LOGO blue. Filled buttons use AMBER with navy text.
const NAVY = BRAND.navy
const GOLD = BRAND.blue
const AMBER = BRAND.amber
// A fixed-class week with another coach than the class's own (owner,
// 2026-11-02): its own colour, so "this week is someone else" is plain.
const SUB_COLOR = '#7b61c4'
// The page itself: light, starting under the floating nav. One flat colour
// rather than the home page's gentle gradient, because this page has sticky
// bars (the week header, the Continue bar) that must match what is behind them.
const PAGE_TINT = '#eef3f9'
const PAGE_BG: React.CSSProperties = {
  background: PAGE_TINT,
  marginTop: 'calc(-1 * var(--nav-space, 0px))', paddingTop: 'var(--nav-space, 0px)',
}
// One colour per coach, in the order the coaches load, so the dots on a
// calendar day and the faces on a time slot read as the same person.
const COACH_COLORS = ['#c9a84c', '#4a90c4', '#e05a4a', '#4caf72', '#a78bfa', '#e0a04a']
type Openings = { coaches: { id: string; first_name: string }[]; preferred: string | null; days: Record<string, Record<string, string[]>> }

interface Student { id: string; full_name: string; current_level: number; parent_id?: string; gender?: string | null; avatar_look?: unknown }
interface PartnerStudent { id: string; full_name: string; current_level: number; parent_id: string; isPartner: true; partnerParentId: string; partnershipId: string; family?: string }
interface CourseType { id: string; name: string; slug: string; duration_minutes: number; max_students: number; description: string }
interface Coach { id: string; first_name: string; last_name: string }
interface TimeSlot { time: string; label: string; available: boolean; enrolled: number; max: number; session_id?: string; within24h?: boolean; fill?: string; waitable?: boolean }
type Wallet = {
  balance: number
  /** The bonus part of balance (spent first; 決定 7: always said apart). */
  balanceGranted?: number
  lessonsCompleted: number
  forgiveness: number
  /** Points owed after a payment came back; nothing books until settled. */
  arrears?: number
}



/** Every Date on this page is a calendar day in the school's time zone, held
 *  at local midnight -- the calendar cells, the picked day, "today". Its
 *  YYYY-MM-DD is therefore read from the local fields. formatDateLA used to be
 *  applied to these, which on a phone set east of California (New York,
 *  Taipei) turned local midnight into the previous day in LA and booked the
 *  day before the one tapped (found 2026-10-03). */
function localDs(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function generateSlots(start: string, end: string): string[] {
  const slots: string[] = []
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  let cur = sh * 60 + sm
  const endMin = eh * 60 + em
  while (cur + 30 <= endMin) {
    const h = Math.floor(cur / 60)
    const m = cur % 60
    slots.push(`${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`)
    cur += SLOT_STEP_MINUTES
  }
  return slots
}

function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  // No break between the time and AM/PM (50-role test: 9:10 / AM at large text).
  return `${h12}:${String(m).padStart(2,'0')}\u00a0${ampm}`
}

/* "11:30a" for a calendar cell. A phone gives each of the seven columns about
   47px, which leaves a 31px chip; "11:30 AM" measures 41px and spilled straight
   out of it. The meridiem cannot just be dropped -- the pool runs 6am to 9pm, so
   6 through 9 happen twice a day -- but one letter of it fits where three did not. */
function formatTimeCompact(t: string): string {
  const [h, m] = t.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2,'0')}${h >= 12 ? 'p' : 'a'}`
}

/* The booking in progress, kept while the family tops up points. "Buy
   points" left this page for /plans and Stripe in the same tab, and the
   student, course, times, basket and fixed-class weeks were gone when they
   came back to book (found 2026-10-07). The link saves them here and the next
   load of this page in the same tab, within two hours, puts them back. One
   use only. sessionStorage can be missing or throw (private mode, blocked
   storage): then the page simply starts fresh, as before. */
const RESUME_KEY = 'msa.booking.resume'
const RESUME_TTL_MS = 2 * 60 * 60 * 1000
type HourPick = { start_time: string }
type ResumeSnap = {
  v: 1; at: number; step: number
  studentId: string
  student2: Student | PartnerStudent | null
  courseId: string | null
  lessonLength: 30 | 60; coachFilter: string; payWithVouchers: boolean
  date: string | null; coachId: string | null
  slot: TimeSlot | null; hour: HourPick | null
  basket: [string, PlanSlot][]
  plan: PlanSlot[]
  fixed: { start: string; weeks: number; ghost: string[]; only: boolean } | null
  /** The pool the basket's times are at (absent in snapshots from before pools). */
  location?: string | null
  /** Every week or one at a time, with the weekday looked at (BK15). */
  way?: 'fixed' | 'single' | null; fixedDow?: number | null
}
function dropResume() {
  try { window.sessionStorage.removeItem(RESUME_KEY) } catch {}
}
function takeResume(): ResumeSnap | null {
  try {
    const raw = window.sessionStorage.getItem(RESUME_KEY)
    window.sessionStorage.removeItem(RESUME_KEY)
    if (!raw) return null
    const r = JSON.parse(raw) as ResumeSnap | null
    if (!r || r.v !== 1 || typeof r.at !== 'number' || Date.now() - r.at > RESUME_TTL_MS) return null
    return r
  } catch { return null }
}

/* The same read at each of the OTHER pools, for the booking page's "the other
   pool has openings" notice. `key` names the whole question (empty = nothing
   to ask); `read` gives each pool's cache key and fetch. Answers are kept in
   `cache` by that key, so going back and forth between pools asks nothing
   twice; the pools are read in parallel. Returns null until the answer for
   this very key is in. */
function useOtherPoolReads(
  key: string, pools: string[], cache: Map<string, unknown>,
  read: (pool: string) => [string, () => Promise<unknown>],
): Record<string, unknown> | null {
  const [ans, setAns] = useState<{ key: string; byPool: Record<string, unknown> }>({ key: '', byPool: {} })
  useEffect(() => {
    if (!key) return
    let live = true
    Promise.all(pools.map(async id => {
      const [k, go] = read(id)
      if (cache.has(k)) return [id, cache.get(k)] as const
      const j = await go().catch(() => null)
      if (j) cache.set(k, j)
      return [id, j] as const
    })).then(rows => { if (live) setAns({ key, byPool: Object.fromEntries(rows) }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return key && ans.key === key ? ans.byPool : null
}

// Point amounts with thousands separators, as everywhere else (2026-11-04: 2270 here, 2,270 on 我的).
const nf = (n: number) => Number(n || 0).toLocaleString('en-US')

export default function BookingPage() {
  const t = useT()
  // The not-enough-points note scrolls itself into view once, when it appears.
  const shortRef = useCallback((el: HTMLDivElement | null) => { if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })) }, [])
  const locale = useLocale()
  // Dates were printed with a hard-coded 'en-US', so the Chinese page read
  // "Thursday, Sep 24 的可預約時段".
  const dateLoc = locale === 'en' ? 'en-US' : locale
  // A server's own words are shown only in English, the language they are
  // in; otherwise the plain fallback (14-role test 2, J69).
  const tErr = (raw: string | null | undefined, fallbackKey: string): string => {
    const k = errorKey(raw)
    return k ? t(k) : (raw && locale === 'en' ? raw : t(fallbackKey))
  }
  // A whole error answer: a lost original lesson names its points, a class
  // that filled names its date, in the batch notice's date format (F81).
  const tErrOf = (j: Parameters<typeof errorKeyFor>[0], fallbackKey: string): string => {
    const r = errorKeyFor(j, d => fmtDate(new Date(d + 'T12:00:00Z'), dateTag(locale), { month: 'numeric', day: 'numeric', timeZone: 'UTC' }))
    return r ? t(r.key, r.vars) : (typeof j?.error === 'string' && j.error && locale === 'en' ? j.error : t(fallbackKey))
  }
  const router = useRouter()
  const supabase = createClient()
  // Replaces the six native alert() calls below. Every one of them was already
  // followed by setSubmitting(false) + return, so nothing relied on alert()
  // blocking the thread.
  const [notice, setNotice] = useState<string | null>(null)
  // The notice is "we cannot tell whether it went through": it offers the schedule (J69, J70).
  const [noticeCheck, setNoticeCheck] = useState(false)

  const [step, setStep] = useState(0)
  // Several swimmers booked together (owner, 2026-11-03): the children
  // ticked on the first step; with two or more, FamilyBooking takes over.
  const [famTicked, setFamTicked] = useState<string[]>([])
  const [siblingMode, setSiblingMode] = useState(false)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  // Set as the page leaves for the Swim Assessment payment page. A "Back"
  // from Stripe restores this page from the back/forward cache exactly as it
  // was: the button stuck on "Redirecting..." and nothing said a 15-minute
  // hold now exists (found 2026-10-08). The pageshow handler below uses it to
  // re-ask trial-eligibility (bumping trialRefresh) and show the hold.
  const toStripeRef = useRef(false)
  const [trialRefresh, setTrialRefresh] = useState(0)
  const [success, setSuccess] = useState(false)
  const [isPartnerBookingSuccess, setIsPartnerBookingSuccess] = useState(false)
  const [isReschedule, setIsReschedule] = useState(false)
  // The other child in a sibling 1-on-2 being moved. Only the first child is
  // in the link, so the openings used to ignore the second one's lessons and
  // offer times the server then refused (found 2026-10-03).
  const [rescheduleSibling, setRescheduleSibling] = useState<{ id: string; full_name: string } | null>(null)
  // The lesson being moved, so the last screen can say "from ... to ...".
  const [rescheduleFrom, setRescheduleFrom] = useState<{ date: string; start: string } | null>(null)
  const [rescheduleBookingId, setRescheduleBookingId] = useState<string | null>(null)
  const rescheduleBookingIdRef = useRef<string | null>(null)
  // Set when rescheduling a 60-minute lesson: both halves move together and
  // the server must exclude this lesson's own sessions from conflict checks.
  const rescheduleGroupIdRef = useRef<string | null>(null)
  const reschedulePartnerBookingIdRef = useRef<string | null>(null)
  const [countdown, setCountdown] = useState(30)

  const [parentId, setParentId] = useState<string | null>(null)
  const [students, setStudents] = useState<Student[]>([])
  const [courseTypes, setCourseTypes] = useState<CourseType[]>([])
  const [coaches, setCoaches] = useState<Coach[]>([])
  // One balance for everything. The wallet is read once and the price of each
  // slot is worked out on this page with the SAME function the booking route
  // charges with, so what the parent is quoted and what they are charged are
  // the same arithmetic rather than two copies of it.
  const [wallet, setWallet] = useState<Wallet | null>(null)
  // The family's make-up vouchers. An ordinary booking uses a matching one by
  // itself (owner, 2026-10-02), unless the family switches to points.
  const [myVouchers, setMyVouchers] = useState<{ id: string; studentId: string; student2Id: string | null; courseSlug: string; minutes: number; expiresOn: string; usableFrom?: string | null }[]>([])
  const [payWithVouchers, setPayWithVouchers] = useState(true)
  const reloadWallet = () => {
    fetch('/api/parent/wallet').then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setWallet(d) }).catch(() => {})
    fetch('/api/parent/vouchers').then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setMyVouchers(d.vouchers || []) }).catch(() => {})
  }
  useEffect(reloadWallet, [])
  // In the app this tab stays loaded beside the others: back on screen (a
  // lesson cancelled on 課表 meanwhile), or told the account changed (the
  // chat cancelled one), it reads the points and vouchers again (20-role
  // test: "not enough points" after a cancel).
  const panel = useTabPanel()
  const wasOn = useRef(panel?.active ?? true)
  useEffect(() => {
    const on = panel?.active ?? true
    if (on && !wasOn.current) reloadWallet()
    wasOn.current = on
  }, [panel?.active])
  useEffect(() => {
    const on = () => reloadWallet()
    window.addEventListener(ACCOUNT_CHANGED_EVENT, on)
    return () => window.removeEventListener(ACCOUNT_CHANGED_EVENT, on)
  }, [])
  const savedResumeRef = useRef(false)
  // Coming back to this tab (from topping up in another one, say) re-reads the
  // balance: it was read once on load, so the page kept saying "not enough
  // points" until a reload -- which emptied the basket (found 2026-10-07).
  // A page restored from the back/forward cache is the same case.
  useEffect(() => {
    // A snapshot saved by this page while it stayed open (the top-up went to
    // another tab) is not needed: everything is still on screen.
    // Back from the assessment's payment page. In the app the page never
    // left (the app's sheet, or Safari for older builds), so this runs on
    // the sheet closing or the app coming back too, not only from the back
    // cache (20-role test, 2026-12-01: stuck on 正在前往付款…): the held
    // time shows with 付款／取消.
    const backFromStripe = () => {
      setSubmitting(false)
      if (toStripeRef.current) { toStripeRef.current = false; setIsTrial(false); setStep(1); setTrialRefresh(n => n + 1) }
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      reloadWallet()
      if (savedResumeRef.current) { savedResumeRef.current = false; dropResume() }
      if (toStripeRef.current) backFromStripe()
    }
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      reloadWallet(); dropResume()
      backFromStripe()
    }
    const onPay = () => { reloadWallet(); if (toStripeRef.current) backFromStripe() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onShow)
    window.addEventListener(PAY_RETURN_EVENT, onPay)
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pageshow', onShow); window.removeEventListener(PAY_RETURN_EVENT, onPay) }
  }, [])
  const [partnerStudents, setPartnerStudents] = useState<PartnerStudent[]>([])
  const [selectedStudent2, setSelectedStudent2] = useState<Student | PartnerStudent | null>(null)

  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null)
  // Waitlist places joined from this page (lib/waitlist.ts, owner 2026-10-22):
  // key -> 'ok' or the refusal's code.
  const [waitState, setWaitState] = useState<Record<string, string>>({})
  async function joinWaitlist(key: string, body: Record<string, unknown>) {
    if (!selectedStudent) return
    setWaitState(w => ({ ...w, [key]: 'busy' }))
    const r = await fetch('/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, student_id: selectedStudent.id }) }).catch(() => null)
    const d = r ? await r.json().catch(() => null) : null
    setWaitState(w => ({ ...w, [key]: r?.ok ? 'ok' : (d?.code || 'server') }))
  }
  const waitText = (code: string) => t(['ok', 'not_full', 'already_waiting', 'too_many', 'wrong_level', 'already_in'].includes(code) ? `wait.${code}` : 'wait.error')
  const [selectedCourse, setSelectedCourse] = useState<CourseType | null>(null)
  const [selectedCoach, setSelectedCoach] = useState<Coach | null>(null)
  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null)
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([])
  // True while a day's times are being fetched. Without it the empty list read
  // as "no times this day" for the two to four seconds the fetch takes.
  const [slotsLoading, setSlotsLoading] = useState(false)
  // A read that failed is not "no times" (50-role test, 2026-11-05: a
  // dropped connection read as a full day, or loaded for ever).
  const [slotsError, setSlotsError] = useState(false)
  const [openingsErr, setOpeningsErr] = useState(false)
  const slotsSeq = useRef(0)
  const [trialEligible, setTrialEligible] = useState(false)
  const [trialHasCredit, setTrialHasCredit] = useState(false)
  // Why the assessment is or is not offered (trial-eligibility's reason). Null
  // until the fetch returns, and no notice shows until then: the old fallback
  // flashed "Swim Assessment completed" for every swimmer while it loaded
  // (found 2026-10-07).
  const [trialReason, setTrialReason] = useState<string | null>(null)
  // The answer did not arrive: said so, with a retry (14-role test 2, J15).
  const [trialErr, setTrialErr] = useState(false)
  // Each unassessed child's assessment, for the first step's list: booked
  // reads booked there, not 先預約評估 (14-role test 2, J43).
  const [assessFor, setAssessFor] = useState<Record<string, { reason?: string; booked?: { date: string; start: string } | null }>>({})
  // The assessment already booked (reason 'booked'): when and with whom.
  const [trialBooked, setTrialBooked] = useState<{ date: string; start: string; coach: string | null } | null>(null)
  // When an unpaid assessment hold ends (reason 'awaiting_payment').
  const [trialHoldEnds, setTrialHoldEnds] = useState<string | null>(null)
  const [lockedStudent, setLockedStudent] = useState(false)
  const lockedRef = useRef(false)
  const courseTypesRef = useRef<CourseType[]>([])
  useEffect(() => { lockedRef.current = lockedStudent }, [lockedStudent])
  useEffect(() => { courseTypesRef.current = courseTypes }, [courseTypes])
  const [isTrial, setIsTrial] = useState(false)
  // Bumped after a booking so the openings and the group calendar are read again.
  const [slotsRefresh, setSlotsRefresh] = useState(0)
  // Set by a tap on the course step; the step moves on as soon as that tap
  // leaves the step complete (a 1-on-2 still waits for its second swimmer,
  // and a family short of points stays to see the warning).
  const advanceRef = useRef(false)
  /* Bumped on every course (or second-swimmer) click, so the advance effect
     below re-runs even when the click re-picks what is already selected --
     which is exactly what happens after 'Back' from the time step, where the
     course is still set. Without it the page sat on the course step with
     nothing to press. */
  const [advanceTick, setAdvanceTick] = useState(0)
  const requestAdvance = () => { advanceRef.current = true; setAdvanceTick(n => n + 1) }

  // ── 1on4 class-based flow (cross-coach, band-matched) ──
  const groupFlow = !isTrial && selectedCourse?.slug === '1on4'
  // Private lessons are chosen time-first: every coach's open times at once,
  // with a row of coach buttons on top ("any coach" or one of them) instead of
  // a coach step in front of the calendar.
  const privateFlow = !!selectedCourse && !groupFlow && (selectedCourse.slug === '1on1' || selectedCourse.slug === '1on2')
  const [coachFilter, setCoachFilter] = useState<string>('any')
  const [openings, setOpenings] = useState<Openings | null>(null)
  // Which coach each date of a weekly series would be with (a substitute where
  // the usual coach is away), as the preview returned it.
  // (The per-date coach map once kept here is now in the basket keys and subSel.)
  // Weeks of the class's coach that are taken, moved to another coach free at
  // the same time (date -> coach id; owner, 2026-11-02, version A).
  const [subSel, setSubSel] = useState<Map<string, string>>(new Map())
  const myLevel = selectedStudent?.current_level != null ? Number(selectedStudent.current_level) : null
  const myGroupBand = myLevel != null ? studentBandOf(myLevel) : null
  const myBandColor = myGroupBand ? (bandColorOf(myGroupBand.min, myGroupBand.max) || ZONE_COLORS.group) : ZONE_COLORS.group
  const [groupDates, setGroupDates] = useState<string[]>([])
  const [groupClasses, setGroupClasses] = useState<any[]>([])
  const [groupLoading, setGroupLoading] = useState(false)


  // Lock student from ?student= (e.g. dashboard assessment Book Now): skip Step 1 entirely
  useEffect(() => {
    if (selectedStudent || students.length === 0) return
    const sid = new URLSearchParams(window.location.search).get('student')
    if (!sid) return
    const s = students.find(x => x.id === sid)
    if (s) { setSelectedStudent(s); setLockedStudent(true) }
  }, [students])

  // ── Pools (lib/locations.ts) ──
  // The pools families can book, whether there is a choice at all (more than
  // one open), and each swimmer's usual pool. `location` is the pool every
  // availability read on this page asks about. It is undefined until
  // /api/locations answers, and nothing is read before then, so a time at the
  // wrong pool is never drawn first. With one pool open it is that pool's id
  // (or null, no filter), no picker shows, and the page is as it was.
  const [locList, setLocList] = useState<{ id: string; name: string; address: string | null }[]>([])
  const [showLoc, setShowLoc] = useState(false)
  const [studentLocs, setStudentLocs] = useState<Record<string, string>>({})
  const [locLoaded, setLocLoaded] = useState(false)
  // The pool of the lesson being moved (init reads it with the lesson).
  const [rescheduleLoc, setRescheduleLoc] = useState<string | null>(null)
  // The pool a booking saved before a top-up was at (restoreResume).
  const resumeLocRef = useRef<string | null>(null)
  // The pool named in the link (?location=monrovia: a pool page, the
  // programme preview, the AI's reschedule link). It outranks the swimmer's
  // usual pool, so it survives the swimmer step, until the family picks a
  // pool themselves (pickLocation). An unknown or hidden id is ignored below.
  const urlLocRef = useRef<string | null>(null)
  const [location, setLocation] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    try { urlLocRef.current = new URLSearchParams(window.location.search).get('location') } catch {}
    fetch('/api/locations').then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => {
        // Lessons only: a pool with nothing but squad practices is no choice here.
        const pools = (Array.isArray(j?.locations) ? j.locations : []).filter((l: { id: string }) => !isTeamOnlyPool(l.id))
        setLocList(pools)
        setShowLoc(!!j?.show && pools.length > 1)
        setStudentLocs(j?.studentLocations && typeof j.studentLocations === 'object' ? j.studentLocations : {})
        setLocLoaded(true)
      })
  }, [])
  // Which pool to open on: the booking put back after a top-up, else the
  // lesson being moved, else the pool the link named, else the swimmer's usual
  // pool (their latest lesson's), else the first one. Picking another swimmer
  // starts again from there.
  useEffect(() => {
    if (!locLoaded) return
    if (!showLoc) { setLocation(locList.length === 1 ? locList[0].id : null); return }
    const known = (id: string | null | undefined): id is string => !!id && locList.some(l => l.id === id)
    const back = resumeLocRef.current
    resumeLocRef.current = null
    const want = [back, rescheduleLoc, urlLocRef.current, selectedStudent ? studentLocs[selectedStudent.id] : null].find(known)
    setLocation(want ?? locList[0]?.id ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locLoaded, selectedStudent?.id, rescheduleLoc])
  // `&location=...` for the GET routes; nothing while no pool is chosen.
  const locQ = location ? `&location=${encodeURIComponent(location)}` : ''

  useEffect(() => {
    setIsTrial(false)
    setTrialEligible(false)
    setTrialHasCredit(false)
    setTrialReason(null)
    setTrialHoldEnds(null)
    setTrialErr(false)
    if (!selectedStudent) return
    // An assessment is only ever offered to a swimmer with no level yet, so a
    // swimmer who has one needs no round trip (it took about two seconds).
    if (selectedStudent.current_level != null) { if (lockedRef.current) setStep(1); return }
    fetch(`/api/bookings/trial-eligibility?student_id=${selectedStudent.id}`, { signal: AbortSignal.timeout(15000) })
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
      .then(j => {
        setTrialEligible(!!j.eligible)
        setTrialHasCredit(!!j.hasCredit)
        setTrialReason(typeof j.reason === 'string' ? j.reason : null)
        setTrialBooked(j.booked && typeof j.booked.date === 'string' ? j.booked : null)
        setTrialHoldEnds(typeof j.pendingExpiresAt === 'string' ? j.pendingExpiresAt : null)
        if (lockedRef.current) {
          if (j.hasCredit) {
            const ct = courseTypesRef.current.find(c => c.slug === '1on1')
            if (ct) { setSelectedCourse(ct); setIsTrial(true); setStep(3); return }
          }
          setStep(1)
        }
      })
      .catch(() => { setTrialEligible(false); setTrialHasCredit(false); setTrialErr(true); if (lockedRef.current) setStep(1) })
  }, [selectedStudent, trialRefresh])

  useEffect(() => {
    const ids = students.filter(s => s.current_level == null).map(s => s.id)
    if (step !== 0 || ids.length === 0) return
    let live = true
    Promise.all(ids.map(id => fetch(`/api/bookings/trial-eligibility?student_id=${id}`, { signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.json() : null)).catch(() => null).then(j => [id, j] as const)))
      .then(rows => {
        if (!live) return
        const out: Record<string, { reason?: string; booked?: { date: string; start: string } | null }> = {}
        for (const [id, j] of rows) if (j) out[id] = { reason: typeof j.reason === 'string' ? j.reason : undefined, booked: j.booked && typeof j.booked.date === 'string' ? j.booked : null }
        setAssessFor(out)
      })
    return () => { live = false }
  }, [step, students])

  // The school's today, as a local-midnight date (see localDs).
  const today = new Date(getTodayLA() + 'T00:00:00')
  const [calMonth, setCalMonth] = useState(today.getMonth())
  const [calYear, setCalYear] = useState(today.getFullYear())
  const [groupWeeks, setGroupWeeks] = useState<any[]>([])
  // The group calendar does not page. Months run on down the screen, because
  // choosing several lessons means comparing them, and a pager hides September
  // the moment you look at October -- exactly when the comparison matters.
  const [monthsShown, setMonthsShown] = useState(2)
  const [calSlide, setCalSlide] = useState<'l' | 'r' | null>(null)
  const calCardRef = useRef<HTMLDivElement | null>(null)
  const shiftMonthRef = useRef<(d: 1 | -1) => void>(() => {})
  const [calDaysRef, calDaysKeys] = useRovingDays(d => shiftMonthRef.current(d))
  const calTouchRef = useRef<{ x: number; y: number } | null>(null)
  // A trackpad swipe arrives as a stream of wheel events with deltaX. Add them
  // up, turn the page once the swipe is clearly sideways and long enough, then
  // ignore the tail of the same gesture (the trackpad's momentum) for a moment.
  // The listener is not passive so it can cancel the event: otherwise Chrome
  // reads the same swipe as "go back a page".
  useEffect(() => {
    const el = calCardRef.current
    if (!el) return
    let acc = 0, lockUntil = 0
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      const now = Date.now()
      if (now < lockUntil) return
      acc += e.deltaX
      if (Math.abs(acc) > 80) { shiftMonthRef.current(acc > 0 ? 1 : -1); acc = 0; lockUntil = now + 700 }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })
  // Seven columns across a 390px phone is about 47px a cell -- too narrow for a
  // time and a seat count, let alone two of them. On a phone the cell carries
  // only the day and how its slots stand; the slots themselves open underneath.
  const [isPhone, setIsPhone] = useState(false)
  const [openDay, setOpenDay] = useState<string | null>(null)
  const [lessonLength, setLessonLength] = useState<30 | 60>(30)
  const [hourSlots, setHourSlots] = useState<any[]>([])
  const [hourLoading, setHourLoading] = useState(false)
  const [hourBalance, setHourBalance] = useState(0)
  // Who is in the lesson being moved. The reschedule URL only carries one
  // student id, so for a 1-on-2 the second name has to come from the server.
  const [hourRoster, setHourRoster] = useState<any[]>([])
  const [selectedHour, setSelectedHour] = useState<any | null>(null)
  const [recurOpen, setRecurOpen] = useState(false)
  // The fixed-class grid: where it starts, how many weeks it shows, and whether
  // it was opened from a date past the single-lesson window (so the panel says
  // why a single was not an option).
  const [fixedStart, setFixedStart] = useState('')
  const [fixedWeeks, setFixedWeeks] = useState(FIXED_WEEKS_STEP)
  const [fixedOnly, setFixedOnly] = useState(false)
  // How the lessons are taken (owner, 2026-11-01, BK15): every week (a fixed
  // class) or one at a time. Asked after the course, before any calendar, so
  // the 14-day rule for singles is said up front instead of found out on a
  // greyed date. null = not asked yet.
  const [way, setWay] = useState<null | 'fixed' | 'single'>(null)
  // The weekday being looked at on the every-week path.
  const [fixedDow, setFixedDow] = useState<number | null>(null)
  // A single-lesson date past the window, tapped: the sheet saying when it opens.
  const [lockSheet, setLockSheet] = useState<string | null>(null)
  // What the "ready for you" card is made from: the swimmer's last lesson of
  // this course, the family's fixed classes, and the assessment advice.
  type LastLesson = { date: string; weekday: number; time: string; minutes: 30 | 60; coachId: string; coachName: string }
  const [lastLesson, setLastLesson] = useState<{ key: string; last: LastLesson | null; assessCoachId: string | null } | null>(null)
  const [myFixed, setMyFixed] = useState<any[] | null>(null)
  const [myReports, setMyReports] = useState<any[] | null>(null)
  // Which openings question the last answer (or failure) was for.
  const [openingsFor, setOpeningsFor] = useState('')
  // Booking a make-up with a voucher (/booking?voucher=<id>): one lesson of the
  // voucher's kind, for its child(ren), on or before its date, no points.
  const [makeUp, setMakeUp] = useState<{ id: string; studentId: string; student2Id: string | null; studentNames: string[]; courseSlug: string; minutes: number; expiresOn: string; usableFrom?: string | null } | null>(null)
  const singleMax = singleMaxDate()
  const [recurList, setRecurList] = useState<any[]>([])
  // The basket, keyed date|time. It is keyed by SLOT rather than by date, and it
  // outlives the panel: a family who wants Monday afternoons and Wednesday
  // mornings is describing one set of lessons, and used to have to book it
  // twice because picking the second weekday threw away the first.
  const [recurSel, setRecurSel] = useState<Map<string, PlanSlot>>(new Map())
  // Basket (and fixed-class proposal) keys are date|time|coachId. They were
  // date|time, so with two coaches at the same time ticking one showed both
  // ticked and clicking the other removed the first (found 2026-10-05). Code
  // that means "this date and time, whichever coach" matches on x.date/x.time.
  const slotKey = (date: string, time: string, coachId: string) => `${date}|${time}|${coachId}`
  const [recurQuote, setRecurQuote] = useState<Map<string, number>>(new Map())
  // Which of the slot's future occurrences the shortcut is proposing, by key.
  // It only ever PROPOSES: nothing is in the basket until it is accepted. The
  // dates themselves are shown and each can be dropped, because "8 weeks" is an
  // abstraction whose answer lives on a calendar the family may not be looking
  // at -- the week they are away is a date, not a range.
  const [ghostSel, setGhostSel] = useState<Set<string>>(new Set())
  const [recurBusy, setRecurBusy] = useState(false)
  const [recurMsg, setRecurMsg] = useState('')
  // The weekly batch used to book the moment you pressed "Confirm N lessons",
  // straight from the panel, and then left you sitting on the calendar with a
  // green line and a greyed-out Continue -- no summary, no way forward. The
  // selection is now carried into step 4 like every other booking: recurPlan is
  // what step 4 is confirming, and nothing is written until you press Confirm
  // there.
  const [recurPlan, setRecurPlan] = useState<PlanSlot[]>([])
  const [recurBooked, setRecurBooked] = useState(0)
  // Restoring after a top-up (takeResume): the hour list and the fixed-class
  // panel are fetched, so what was picked in them is applied once they load.
  const pendingHourRef = useRef<HourPick | null>(null)
  const pendingFixedRef = useRef<{ start: string; time: string; coachId: string; weeks: number; ghost: Set<string>; only: boolean } | null>(null)
  const [recurSkipped, setRecurSkipped] = useState(0)

  /** The group calendar's read for one pool (null = no pool filter). The
   *  chosen pool's read and the other pools' (the "elsewhere" notice) ask the
   *  same question; only the pool differs. */
  function groupClassesUrl(loc: string | null): string {
    if (!selectedStudent) return ''
    // One call for the whole view, from this week's Sunday to the end of the
    // last month on screen. It used to be one six-week call per month, which
    // overlapped and doubled the server's work.
    // With a voucher whose window opens later, from the week it opens: the
    // server reads at most 27 weeks, which a lesson far ahead would outrun.
    const opens = makeUp?.usableFrom ? new Date(makeUp.usableFrom + 'T00:00:00') : null
    const base = opens && opens > today ? opens : today
    const from = new Date(base.getFullYear(), base.getMonth(), base.getDate() - base.getDay())
    // A voucher's calendar runs to its expiry whatever the month count says (a
    // phone starts at one month, which would cut a next-month window short).
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + monthsShown, 0)
    const expiry = makeUp ? new Date(makeUp.expiresOn + 'T00:00:00') : null
    const lastDay = expiry ?? monthEnd
    const weeks = Math.ceil((lastDay.getTime() - from.getTime()) / (7 * 86400000)) + 1
    const st = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`
    return `/api/bookings/group-classes?student_id=${selectedStudent.id}&weeks=${weeks}&start=${st}${loc ? `&location=${encodeURIComponent(loc)}` : ''}`
  }
  // Which read groupWeeks holds (its url): the other pools' notice waits for
  // the chosen pool's answer, and [] alone cannot say "loaded, nothing here".
  const [groupWeeksFor, setGroupWeeksFor] = useState('')
  const [groupWeeksErr, setGroupWeeksErr] = useState(false)
  useEffect(() => {
    if (!groupFlow || !selectedStudent) { setGroupWeeks([]); return }
    if (location === undefined) return
    const url = groupClassesUrl(location)
    let live = true
    fetch(url, { signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(r => {
        if (!live) return
        // A failed read is not "no classes" (20-role test, 2026-12-01).
        setGroupWeeksErr(!r)
        setGroupWeeks(r?.days || [])
        setGroupWeeksFor(url)
      })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupFlow, selectedStudent, monthsShown, slotsRefresh, makeUp, location])

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(max-width: 640px)')
    const sync = () => setIsPhone(mq.matches)
    sync()
    // One month at a time on a phone; "load one more month" still adds the next.
    if (mq.matches) setMonthsShown(1)
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  // 1-on-2 may run an hour too, with a second swimmer from EITHER account -
  // the cross-account path is group-aware now - or when moving an existing one.
  const hourOk = selectedCourse?.slug === '1on1'
    || (selectedCourse?.slug === '1on2' && !!selectedStudent2)
    || (selectedCourse?.slug === '1on2' && !!rescheduleGroupIdRef.current)
  const hourMode = !groupFlow && !isTrial && !!selectedStudent && !!selectedDate && lessonLength === 60 && hourOk
  /** The hour list's question for one pool (only while hourMode). The other
   *  pools' read for the "elsewhere" notice asks the same, at another pool. */
  function hourOptionsBody(loc: string | null) {
    return { action: 'options', course_slug: selectedCourse?.slug, student_id: selectedStudent?.id,
      student2_id: (selectedStudent2 && !(selectedStudent2 as any).isPartner) ? selectedStudent2.id : null,
      session_date: selectedDate ? localDs(selectedDate) : null, lesson_group_id: rescheduleGroupIdRef.current || null, voucher_id: makeUp?.id ?? null,
      location: loc }
  }
  useEffect(() => {
    setSelectedHour(null)
    if (!hourMode) { setHourSlots([]); return }
    if (location === undefined) return
    setHourLoading(true)
    fetch('/api/bookings/hour', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(hourOptionsBody(location ?? null)),
    }).then(r => r.json())
      .then(d => {
        setHourSlots(d?.slots || []); setHourBalance(d?.balance ?? 0); setHourRoster(d?.roster || [])
        // The hour picked before a top-up, if that time is still offered.
        const ph = pendingHourRef.current
        pendingHourRef.current = null
        if (ph && (d?.slots || []).some((h: HourPick) => h.start_time === ph.start_time)) setSelectedHour(ph)
      })
      .catch(() => setHourSlots([]))
      .finally(() => setHourLoading(false))
  }, [groupFlow, isTrial, selectedStudent, selectedStudent2, selectedDate, lessonLength, selectedCourse, location])

  // Choosing the assessment after having looked at hour lessons must not carry
  // the 60-minute mode into it.
  useEffect(() => {
    if (isTrial) { setLessonLength(30); setSelectedHour(null) }
  }, [isTrial])

  // The programme page's slot link, until it has been applied (see init).
  // A coach put back by restoreResume (after a top-up): the default coach
  // (BK15) leaves it alone.
  const coachRestoredRef = useRef(false)
  const slotLinkRef = useRef<{ course: string; date: string; time: string; coursePicked: boolean; coach?: string } | null>(null)

  const [initErr, setInitErr] = useState(false)
  const [initTry, setInitTry] = useState(0)
  useEffect(() => {
    async function init() {
      // A read that did not arrive is not "signed out" or "no children"
      // (20-role test, 2026-12-01): say so, with 再試一次.
      const failed = () => { setInitErr(true); setLoading(false) }
      const who = await signedInUser(supabase)
      if (who.failed) { failed(); return }
      const user = who.user
      if (!user) { router.push('/login'); return }

      const [fam, role] = await Promise.all([findFamily(supabase, user.id), myFamilyRole(supabase)])
      if (fam.failed) { failed(); return }
      const familyId = fam.id
      // A view-only family member books nothing (owner, 2026-10-23); their
      // dashboard says who does.
      if (!familyId || role === 'viewer') { router.push('/dashboard'); return }
      const parent = { id: familyId }
      setParentId(parent.id)

      // The linked-family list is only needed for a 1-on-2's second swimmer,
      // so the page no longer waits for it (it was the last half-second of
      // the loading spinner); it fills in whenever it arrives.
      fetch('/api/partnerships/list').then(async res => {
        if (!res.ok) return
        const { partnerships, partner_students, partner_names } = await res.json()
        const pStudents: PartnerStudent[] = (partner_students || []).map((s: any) => {
          const p = (partnerships || []).find((pp: any) =>
            pp.initiator_parent_id === s.parent_id || pp.partner_parent_id === s.parent_id
          )
          // Whose family, when several are linked (20-role test).
          return { id: s.id, full_name: s.full_name, current_level: s.current_level, parent_id: s.parent_id, isPartner: true as const, partnerParentId: s.parent_id, partnershipId: p?.id || null, family: (partner_names || {})[s.parent_id] || undefined }
        })
        setPartnerStudents(pStudents)
      }).catch(() => {})


      const [{ data: studs, error: e1 }, { data: cts, error: e2 }, { data: coachs, error: e3 }] = await Promise.all([
        supabase.from('students').select('id, full_name, current_level, gender, avatar_look').eq('parent_id', parent.id).eq('is_active', true).order('sort_order'),
        supabase.from('course_types').select('*').eq('is_active', true).order('sort_order'),
        supabase.from('coaches').select('id, first_name, last_name').eq('is_active', true),
      ])
      if (e1 || e2 || e3) { failed(); return }
      setInitErr(false)

      setStudents(studs || [])
      // A closed course (1-on-4 while GROUP_CLASSES_OPEN is false) is not
      // offered; `cts` itself still finds it below for a lesson being moved.
      setCourseTypes((cts || []).filter((c: { slug?: string }) => courseOpen(c.slug)))
      setCoaches(coachs || [])


      const params = new URLSearchParams(window.location.search)
      const rbId = params.get('reschedule_booking_id')
      const rGroupId = params.get('reschedule_group_id')
      const rSlug = params.get('reschedule_slug')
      const rStudentId = params.get('reschedule_student_id')
      const rPartnerBookingId = params.get('reschedule_partner_booking_id')

      if (rbId && rSlug) {
        setIsReschedule(true)
        setRescheduleBookingId(rbId)
        rescheduleBookingIdRef.current = rbId
        if (rGroupId) { rescheduleGroupIdRef.current = rGroupId; setLessonLength(60) }
      if (rPartnerBookingId) reschedulePartnerBookingIdRef.current = rPartnerBookingId
        const matchCourse = (cts || []).find((c: any) => c.slug === rSlug) || null
        // The child named in the link, never a fallback: a lesson moved onto
        // the first child of the account is the wrong child's lesson.
        const matchStudent = (studs || []).find((s: any) => s.id === rStudentId) || null
        if (!matchStudent) { window.location.href = '/dashboard'; return }
        if (matchCourse) setSelectedCourse(matchCourse as any)
        if (matchStudent) setSelectedStudent(matchStudent as any)
        // Read the lesson being moved. A stale link (already moved or
        // cancelled) used to let the parent pick a new time and only then be
        // refused; say so up front instead.
        const { data: ob } = await supabase.from('bookings')
          .select('status, class_session_id').eq('id', rbId).maybeSingle()
        // A key, not text: this runs before the account's language is applied,
        // and a sentence translated now would stay English.
        if (ob && ob.status !== 'confirmed') setNotice('err.cannotReschedule')
        if (ob?.class_session_id && rSlug === '1on2') {
          const { data: mates } = await supabase.from('bookings')
            .select('student_id').eq('class_session_id', ob.class_session_id).eq('status', 'confirmed')
          const sib = (mates || []).map((m: any) => (studs || []).find((x: any) => x.id === m.student_id))
            .find((x: any) => x && x.id !== matchStudent?.id)
          if (sib) setRescheduleSibling({ id: sib.id, full_name: sib.full_name })
        }
        if (ob?.class_session_id) {
          const { data: os } = await supabase.from('class_sessions')
            .select('session_date, start_time, location_id').eq('id', ob.class_session_id).maybeSingle()
          if (os) setRescheduleFrom({ date: os.session_date, start: String(os.start_time).slice(0, 5) })
          // Moving a lesson opens on the pool it is at.
          if (os) setRescheduleLoc((os as any).location_id || DEFAULT_LOCATION_ID)
        }
        setLoading(false)
        setStep(3)
        return
      }

      const vId = params.get('voucher')
      if (vId) {
        const vr = await fetch('/api/parent/vouchers').then(r => r.ok ? r.json() : null).catch(() => null)
        const v = (vr?.vouchers || []).find((x: any) => x.id === vId)
        const ct = v ? (cts || []).find((c: any) => c.slug === v.courseSlug) : null
        const s1 = v ? (studs || []).find((x: any) => x.id === v.studentId) : null
        const s2 = v?.student2Id ? (studs || []).find((x: any) => x.id === v.student2Id) : null
        if (!v || !ct || !s1 || (v.student2Id && !s2)) {
          setNotice('err.voucherGone')
          // Say it once: drop the dead voucher from the address, or every
          // reload (Safari reopening an old tab) said it again (found 2026-10-15).
          try { const u = new URL(window.location.href); u.searchParams.delete('voucher'); window.history.replaceState(null, '', u.toString()) } catch {}
        } else {
          setMakeUp(v)
          // The month calendar (1-on-1 / 1-on-2) opens on the voucher's first
          // usable month -- a window starting next month used to open on an
          // empty current month (owner, 2026-10-03).
          if (v.usableFrom && v.usableFrom > localDs(today)) {
            const [fy, fm] = String(v.usableFrom).split('-').map(Number)
            setCalYear(fy); setCalMonth(fm - 1)
          }
          // Show every month the voucher's dates reach (a leave voucher may be for December).
          const [ey, em] = String(v.expiresOn).split('-').map(Number)
          const span = (ey - today.getFullYear()) * 12 + (em - 1 - today.getMonth()) + 1
          if (span > 2) setMonthsShown(Math.min(6, span))
          setSelectedStudent(s1 as any)
          if (s2) setSelectedStudent2(s2 as any)
          setSelectedCourse(ct as any)
          setLessonLength(v.minutes === 60 ? 60 : 30)
          setLoading(false)
          setStep(3)
          return
        }
      }

      // A time tapped on a programme page's 7-day preview (WeekPreview, found
      // 2026-10-08): ?course=1on1&date=YYYY-MM-DD&time=HH:MM. The swimmer is
      // still the parent's choice; the course is then picked and the calendar
      // opens on that day with that time chosen (the effects after the
      // openings read). It is only a pre-fill: every check runs at confirm.
      const lc = params.get('course'), ld = params.get('date') || '', lt = params.get('time') || ''
      const slotLink = !vId && !params.get('student') && !!lc && ['1on1', '1on2', '1on4'].includes(lc)
        && /^\d{4}-\d{2}-\d{2}$/.test(ld) && /^\d{2}:\d{2}$/.test(lt) && ld >= getTodayLA()
      // &coach= (a waitlist offer, lib/waitlist.ts) prefers that coach at the time.
      if (slotLink) {
        slotLinkRef.current = { course: lc!, date: ld, time: lt, coursePicked: false, coach: params.get('coach') || undefined }; dropResume()
        // &swimmer= (a waitlist offer, owner 2026-10-22): the place is held
        // for that swimmer, so they are chosen too, as a tap on their card.
        const sw = (studs || []).find((x: { id: string }) => x.id === params.get('swimmer'))
        if (sw) { setSelectedStudent(sw as any); setStep(1) }
      }

      // Back from topping up, or from another tab: put the booking that was
      // in progress back -- several children (FamilyBooking keeps its own) or one.
      if (!vId && !params.get('student') && !slotLink) {
        const fam = peekFamilyResume()
        const ids = new Set((studs || []).map((x: { id: string }) => x.id))
        if (fam && fam.kidIds.every(id => ids.has(id))) {
          dropResume()
          if (fam.location) setLocation(fam.location)
          setFamTicked(fam.kidIds); setSiblingMode(true)
        } else {
          const r = takeResume()
          if (r) restoreResume(r, studs || [], cts || [], coachs || [])
        }
      }

      setLoading(false)
    }
    init()
  }, [initTry])

  const pushAsking = useRef(false)
  const onPushAsk = useCallback((open: boolean) => { pushAsking.current = open }, [])
  // A booking made: 首頁, 課表 and 我的 (kept loaded in the app) read again.
  useEffect(() => { if (success) window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT)) }, [success])
  useEffect(() => {
    if (!success) return
    // The confirm button sits low on a long page; the success card rendered
    // mid-screen under empty space, off the bottom of a phone.
    pageScrollTo(0)
    setCountdown(30)
    const interval = setInterval(() => {
      if (pushAsking.current) return // the push screen is up: the page waits
      setCountdown(prev => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => clearInterval(interval)
  }, [success])

  // Navigate from an effect, never from inside the setState updater above:
  // React may run updaters during render, which made router.push a
  // cross-component update mid-render.
  useEffect(() => {
    if (!success || countdown > 0) return
    router.push('/dashboard')
  }, [success, countdown])

  useEffect(() => {
    // No coach yet still runs: loadTimeSlots stops the date tap's spinner
    // (14-role test 2, J14: it turned for ever once the open times failed).
    if (!selectedDate || !selectedCourse || location === undefined) return
    loadTimeSlots()
  }, [selectedDate, selectedCoach, selectedCourse, location])

  async function loadTimeSlots() {
    if (!selectedDate || !selectedCourse) return
    // No coach to ask (their list did not load): stop the spinner the date
    // tap started, and say why.
    if (!selectedCoach) { setSlotsLoading(false); return }
    const seq = ++slotsSeq.current
    setSlotsLoading(true); setSlotsError(false)
    try { await buildTimeSlots(seq) }
    catch { if (seq === slotsSeq.current) { setTimeSlots([]); setSlotsError(true) } }
    finally { if (seq === slotsSeq.current) setSlotsLoading(false) }
  }

  async function buildTimeSlots(seq: number) {
    if (!selectedDate || !selectedCoach || !selectedCourse) return

    const dateStr = localDs(selectedDate)

    // Server API bypasses RLS: booked slots, coach blocks, and availability zones in one call
    const bookedRes = await fetch(`/api/coach/booked-times?coach_id=${selectedCoach.id}&session_date=${dateStr}&student_id=${selectedStudent?.id || ''}${locQ}`, { signal: AbortSignal.timeout(15000) })
    if (!bookedRes.ok) throw new Error('booked-times ' + bookedRes.status)
    const { times: bookedTimes, blocked: coachBlocked, zones, studentBusy, legacyWindows } = await bookedRes.json()
    // The second swimmer of a sibling 1-on-2 (picked, or the sibling of the
    // lesson being moved) has their own lessons too (found 2026-10-03).
    const s2id = selectedCourse.slug === '1on2'
      ? ((selectedStudent2 && !(selectedStudent2 as any).isPartner) ? selectedStudent2.id : rescheduleSibling?.id) : null
    let busy2: { start: string; end: string }[] = []
    if (s2id) {
      const r2 = await fetch(`/api/coach/booked-times?coach_id=${selectedCoach.id}&session_date=${dateStr}&student_id=${s2id}`).then(r => r.json()).catch(() => null)
      busy2 = [...(r2?.studentBusy || []), ...((r2?.times || []) as any[]).filter((b: any) => b.student_id === s2id && b.time).map((b: any) => ({ start: b.time, end: b.end || '' }))]
    }

    const fillByTime: Record<string, string> = {}
    const allSlots: string[] = []
    if (zones && !zones.legacy) {
      const zt = zoneTypeForSlug(selectedCourse.slug)
      for (const z of zones.rows || []) {
        if (z.zone_type !== zt) continue
        // Only the pool being booked (the server filters too; a row from
        // before the migration has no pool and is the first one's).
        if (location && (z.location_id || DEFAULT_LOCATION_ID) !== location) continue
        if (zt === 'group' && z.group_level_min != null && z.group_level_max != null && selectedStudent?.current_level != null && (selectedStudent.current_level < z.group_level_min || selectedStudent.current_level > z.group_level_max)) continue
        const gs = generateSlots(z.start_time, z.end_time)
        if (zt === 'group') {
          const f = bandColorOf(z.group_level_min, z.group_level_max) || ZONE_COLORS.group
          for (const t of gs) fillByTime[t] = f
        }
        allSlots.push(...gs)
      }
    } else if (!location || location === DEFAULT_LOCATION_ID) {
      // Legacy coach: the windows come from the same server call as everything
      // else, because coach_availability is not readable from the browser.
      // Those hours predate pools and are the first pool's only.
      for (const a of legacyWindows || []) {
        allSlots.push(...generateSlots(a.start_time, a.end_time))
      }
    }
    if (seq !== slotsSeq.current) return
    if (allSlots.length === 0) { setTimeSlots([]); return }

    const sameTypeSessions: Record<string, any> = {}

    // Occupancy is interval-based: a 60-minute lesson's second half starts off-grid
    // (09:40), so matching on start time alone would leave the 09:45 slot bookable.
    const toMinX = (x: string) => { const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m }
    const slotLen = selectedCourse.duration_minutes
    // Each busy interval keeps its session, so a same-course session at a time
    // can be told apart from another lesson overlapping it (renewal holds
    // come with no session and always count).
    const bookedIv: { s: number; e: number; sid: string | null }[] = []
    const studentIv: { s: number; e: number }[] = []
    // Sessions held by a 1-on-2 invitation not answered yet: their seats are
    // not in enrolled_count, but the server refuses them as full.
    const heldSessions = new Set<string>((bookedTimes || []).filter((b: any) => b.held && b.session_id).map((b: any) => b.session_id))
    for (const b of bookedTimes || []) {
      if (!b.time) continue
      const s = toMinX(b.time)
      const e = b.end ? toMinX(b.end) : s + 30
      bookedIv.push({ s, e, sid: b.session_id || null })
      if (b.student_id === selectedStudent?.id) studentIv.push({ s, e })
    }
    // Lessons this student already has that day with ANY OTHER coach
    for (const sb of ((studentBusy || []) as { start: string; end: string }[])) {
      studentIv.push({ s: toMinX(sb.start), e: toMinX(sb.end) })
    }
    for (const sb of busy2) {
      const s0 = toMinX(sb.start)
      studentIv.push({ s: s0, e: sb.end ? toMinX(sb.end) : s0 + 30 })
    }
    const hitsAny = (list: { s: number; e: number }[], t: string) => {
      const s = toMinX(t)
      return list.some(iv => s < iv.e && s + slotLen > iv.s)
    }
    const blockedTimes = { has: (t: string) => hitsAny(bookedIv, t) }
    const studentBookedTimes = { has: (t: string) => hitsAny(studentIv, t) }

    // Still need session info for the same course type (enrolled_count/max_students)
    const { data: coachBookings } = await supabase
      .from('class_sessions')
      .select('start_time, course_type_id, enrolled_count, max_students, id')
      .eq('coach_id', selectedCoach.id)
      .eq('session_date', dateStr)
      .eq('course_type_id', selectedCourse.id)
      // A cancelled session and its replacement can share a start time; only
      // the live one says how full the class is.
      .neq('status', 'cancelled')

    for (const cs of coachBookings || []) {
      const t = cs.start_time.slice(0, 5)
      // An empty session left by a cancellation can share its start with the
      // live one; the one with swimmers in it is the lesson at that time.
      const had = sameTypeSessions[t]
      if (!had || ((had.enrolled_count || 0) <= 0 && (cs.enrolled_count || 0) > 0)) sameTypeSessions[t] = cs
    }
    // Seats this booking takes, as bookings/create counts them: a 1-on-2 is
    // two swimmers (two of yours, or yours and an invited family's). Only
    // moving a 1-on-2 left with one swimmer takes a single seat.
    const seatsNeeded = selectedCourse.slug === '1on2'
      && !(isReschedule && !rescheduleSibling && !reschedulePartnerBookingIdRef.current) ? 2 : 1
    // Another lesson in the coach's lane over this time -- anything but the
    // same-course session the booking would join.
    const laneBusy = (t: string, ownId: string) => {
      const s = toMinX(t)
      return bookedIv.some(iv => iv.sid !== ownId && s < iv.e && s + slotLen > iv.s)
    }

    // Coach blocked ranges (time_off / admin_block): a slot overlapping any range is unbookable
    const toMinB = (x: string) => { const [h, m] = x.slice(0, 5).split(':').map(Number); return h * 60 + m }
    const slotDur = selectedCourse.duration_minutes
    const inCoachBlock = (t: string) => (coachBlocked || []).some((b: any) => {
      if (b.start == null || b.end == null) return true
      const s = toMinB(t)
      return s < toMinB(b.end) && s + slotDur > toMinB(b.start)
    })

    // A coach's 1-on-1 time someone else has can be waited for (owner,
    // 2026-10-22, lib/waitlist.ts). Not while moving or making up a lesson.
    const canWaitSlot = selectedCourse.slug === '1on1' && !isReschedule && !makeUp && !isTrial
    const slots: TimeSlot[] = allSlots.map(t => {
      const maxStudents = selectedCourse.max_students
      if (!meetsLeadTime(dateStr, t)) {
        return { time: t, label: formatTime(t), available: false, enrolled: 0, max: maxStudents }
      }
      const within24h = isWithin24Hours(dateStr, t)
      if (inCoachBlock(t)) {
        return { time: t, label: formatTime(t), available: false, enrolled: 1, max: 1 }
      }
      const existing = sameTypeSessions[t]
      if (studentBookedTimes.has(t)) {
        return { time: t, label: formatTime(t), available: false, enrolled: existing ? existing.enrolled_count : 1, max: existing ? existing.max_students : 1, within24h }
      }
      if (existing) {
        // Same rules as bookings/openings (2026-10-05) and the server: an
        // empty session left behind by a cancellation does not make the time
        // free when another lesson overlaps it, and a 1-on-2 needs room for
        // both seats -- one left with a lone swimmer is not bookable.
        if (laneBusy(t, existing.id)) {
          return { time: t, label: formatTime(t), available: false, enrolled: 1, max: 1, waitable: canWaitSlot }
        }
        const isFull = existing.enrolled_count + seatsNeeded > existing.max_students || heldSessions.has(existing.id)
        return {
          time: t, label: formatTime(t),
          available: !isFull, within24h,
          enrolled: existing.enrolled_count, max: existing.max_students, session_id: isFull ? undefined : existing.id,
          waitable: isFull && canWaitSlot,
        }
      }
      if (blockedTimes.has(t)) {
        return { time: t, label: formatTime(t), available: false, enrolled: 1, max: 1, waitable: canWaitSlot }
      }
      return { time: t, label: formatTime(t), available: true, enrolled: 0, max: maxStudents, within24h }
    })

    for (const sl of slots) sl.fill = fillByTime[sl.time]
    // A slower answer for a day the parent has already clicked away from must
    // not overwrite the day they are looking at.
    if (seq !== slotsSeq.current) return
    setTimeSlots(slots)
  }

  // Seats this family pays for: two of your own swimmers cost you both, a
  // cross-family 1-on-2 costs each side one. An hour is two half-hour rows each.
  const paidSeats = selectedCourse?.slug === '1on2' && selectedStudent2 && !(selectedStudent2 as any).isPartner ? 2 : 1
  // Hour-ness comes from the length toggle, not from a slot already being
  // picked: the hour list has to price itself before anything is selected.
  const isHourLesson = lessonLength === 60
  // Two of your own swimmers in a 1-on-2 is one decision, one price and one
  // charge, so it repeats a weekly slot exactly as the others do. A CROSS-family
  // 1-on-2 does not: it settles only when the other family accepts, within
  // fifteen minutes, which is a per-lesson negotiation and cannot be batched.
  const siblingPair = selectedCourse?.slug === '1on2'
    && !!selectedStudent2 && !(selectedStudent2 as any).isPartner
  // Who the second swimmer is on screen: the one picked, or the sibling of a
  // 1-on-2 being moved.
  const pair2 = selectedStudent2 || (selectedCourse?.slug === '1on2' ? rescheduleSibling : null)
  // Which flows book a BATCH. A 1-on-1 family repeats a weekly slot exactly as
  // a group family does, and at a higher price per lesson. Left out on purpose:
  // an assessment (one per swimmer), a reschedule (moving one lesson), and the
  // 60-minute option (a batch carries one length, and silently emptying the
  // basket when the toggle moves is worse than not offering it).
  const batchFlow = !isTrial && !isReschedule
    && (groupFlow || ((selectedCourse?.slug === '1on1' || siblingPair) && !isHourLesson))
  // A make-up shows only the times it can take (owner, 2026-10-03): with one
  // coach picked, full and taken times used to stay on screen, greyed.
  // Times are read once per day picked, but the 30-minute lead time keeps
  // moving: a page left open showed 2:35 PM at 2:10 PM and the server then
  // refused it (found 2026-10-07). Every grid filters at render, and the
  // clock tick below re-renders the page while it is on the time step.
  // Only today can fall inside the lead time (the pool's hours never put a
  // lesson within 30 minutes of the next day), so other days skip the clock.
  const todayDs = getTodayLA()
  const bookableNow = (ds: string, time: string) => ds !== todayDs || meetsLeadTime(ds, time)
  const shownTimeSlots = timeSlots.filter(sl => (!makeUp || sl.available)
    && (!selectedDate || bookableNow(localDs(selectedDate), sl.time)))
  // A 60-minute fixed class (owner, 2026-10-01): the hour list picks the slot
  // and the same fixed-class panel takes it from there. A batch is one length,
  // so the length switch is locked while the basket holds anything.
  const hourFixedFlow = !isTrial && !isReschedule && !makeUp && isHourLesson
    && (selectedCourse?.slug === '1on1' || siblingPair)
  const fixedFlow = batchFlow || hourFixedFlow
  const planMinutes: 30 | 60 = isHourLesson ? 60 : 30
  // "How will you come?" (owner, 2026-11-01, BK15): every course a fixed class
  // exists for asks it -- 1-on-1, a sibling 1-on-2, the group class. Not an
  // assessment, a move or a make-up (each is one lesson), and not a 1-on-2
  // with another family (settled lesson by lesson).
  const wayFlow = !isTrial && !isReschedule && !makeUp
    && (groupFlow || selectedCourse?.slug === '1on1' || siblingPair)
  const askWay = wayFlow && way === null
  const fixedPath = wayFlow && way === 'fixed'
  const singlePath = wayFlow && way === 'single'

  const balance = wallet?.balance ?? 0
  const giftPts = wallet?.balanceGranted ?? 0
  // "125 點＋1,800 贈送", now or after spending some (決定 7).
  const have = (total = balance) => pointsText(t, total, Math.min(giftPts, total))
  const haveAfter = (cost: number) => { const a = afterSpend(balance, giftPts, cost); return pointsText(t, a.total, a.gift) }

  /** The price of one lesson at a given date and time, or null if this course
   *  is not paid for with points (Swim Team) or nothing is selected yet. */
  function priceAt(dateStr: string, time: string, minutes: number = isHourLesson ? 60 : 30): PriceBreakdown | null {
    if (!selectedCourse || isTrial || makeUp) return null
    try {
      return priceLesson({
        courseSlug: selectedCourse.slug, minutes,
        sessionDate: dateStr, startTime: time, seats: paidSeats,
      })
    } catch { return null }
  }

  /** The cheapest this course can ever be: off-peak on, if it is switched on.
   *  Used to decide whether to let them go forward at all -- refusing someone
   *  who could afford SOME slot would be worse than letting the server say no. */
  function cheapestFor(slug: string | undefined, seats: number, minutes = 30): number {
    const base = BASE_POINTS[slug ?? '']
    if (base === undefined) return 0
    return Math.floor(base * (1 - (OFF_PEAK_ENABLED ? OFF_PEAK_DISCOUNT : 0))) * (minutes === 60 ? 2 : 1) * seats
  }

  /** The list price of one 30-minute lesson, with no date chosen yet. What
   *  the course cards show. */
  function listPrice(slug: string): number {
    return BASE_POINTS[slug] ?? 0
  }

  // A family whose matching make-up voucher would pay is not turned away for
  // having no points (found 2026-10-03: a 0-point family could not reach the
  // times that their voucher pays for).
  const hasCourseVoucher = !!selectedCourse && !!selectedStudent && myVouchers.some(v => {
    const want = [selectedStudent.id, ...(selectedCourse.slug === '1on2' && selectedStudent2 && !(selectedStudent2 as any).isPartner ? [selectedStudent2.id] : [])]
    const has = [v.studentId, v.student2Id].filter(Boolean) as string[]
    // Any length: the course step comes before the 30/60 switch.
    return v.courseSlug === selectedCourse.slug
      && has.length === want.length && has.every(id => want.includes(id))
  })
  // A wallet in arrears books nothing new -- not with points, not with a
  // make-up voucher (owner, 2026-10-08) -- whatever the total says: granted
  // points can leave it positive. The page used to find out only at the
  // final confirm (found 2026-10-08). An assessment is paid by card, and a
  // reschedule moves a lesson already paid for, so neither is held up.
  const inArrears = (wallet?.arrears ?? 0) > 0
  // The same block on the time and confirm steps (F114, owner 2026-10-16): a
  // family can reach them without passing the course step's notice -- a
  // make-up link, a basket restored after a top-up -- and granted points can
  // make the price lines below read as "enough". Said up front, with the pay
  // button, and the confirm button stays off.
  const arrearsBlocks = inArrears && !isTrial && !isReschedule
  const arrearsNotice = arrearsBlocks ? (
    <div role="alert" style={{ background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
      <div style={{ fontSize: '14px', fontWeight: 700, color: '#c0392b', marginBottom: '10px', lineHeight: 1.5 }}>
        {t('booking.arrears.preview', { amount: (wallet?.arrears ?? 0).toLocaleString('en-US') })}
      </div>
      <SettleArrearsButton owed={wallet?.arrears ?? 0}
        style={{ background: AMBER, color: NAVY, border: 'none', borderRadius: '8px', padding: '9px 16px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', minHeight: '44px' }} />
    </div>
  ) : null
  const canAffordCourse = !selectedCourse || isTrial || isReschedule || (!inArrears && (!!makeUp || hasCourseVoucher
    || balance >= cheapestFor(selectedCourse.slug, paidSeats, isHourLesson ? 60 : 30)))

  /* Ready to leave the course step. A 1-on-2 needs its second swimmer, and if
     that swimmer is on this account it needs enough points for both seats --
     checked against the cheapest slot that exists, so nobody is stopped here
     who could have afforded something. */
  const courseStepReady = !!selectedCourse && canAffordCourse && (
    selectedCourse.slug !== '1on2'
      ? true
      : !!selectedStudent2 && ((selectedStudent2 as any).isPartner
        || isReschedule || hasCourseVoucher
        || balance >= cheapestFor('1on2', 2, isHourLesson ? 60 : 30))
  )

  useEffect(() => {
    if (step !== 1 || !advanceRef.current || !courseStepReady) return
    advanceRef.current = false
    setStep(3)
  }, [step, courseStepReady, selectedCourse, isTrial, advanceTick])
  useEffect(() => { if (step !== 1) advanceRef.current = false }, [step])

  /* The page follows the family down (owner, 2026-11-01): once the lesson
     is chosen, to the picked swimmer and lesson with the calendar under them;
     once a day is tapped, to that day's times. In the app the top bar slides
     away as the page scrolls, so the target sits just under the screen's
     top; on the website, under the site bar. */
  const doneRef = useRef<HTMLDivElement>(null)
  // The coaches of the lessons booked, the one with most of them first (a
  // fixed class's own coach before its substitute weeks; owner, 2026-11-02).
  const planCoachLine = (() => {
    const n = new Map<string, number>()
    for (const x of recurPlan) { const name = x.coachName || coaches.find(c => c.id === x.coachId)?.first_name; if (name) n.set(name, (n.get(name) || 0) + 1) }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).join(' · ')
  })()
  const timesRef = useRef<HTMLDivElement>(null)
  const scrollTo = (el: HTMLElement | null) => {
    if (!el) return
    const inApp = document.documentElement.classList.contains('msa-app')
    // The page's own scroller: the window, or this tab's panel in the app's pager.
    pageScrollTo(pageOffsetTop(el) - (inApp ? 8 : 92), true, el)
  }
  const lastStep = useRef(step)
  const confirmRef = useRef<HTMLDivElement>(null)
  const dateHeadRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const was = lastStep.current
    lastStep.current = step
    if (was === step) return
    const id = requestAnimationFrame(() => {
      if (was === 1 && step === 3) scrollTo(doneRef.current)
      // The summary from its top: with large text the shorter step left the
      // page scrolled to its foot (14-role test 2, J17).
      else if (step === 4) scrollTo(confirmRef.current)
      // The pressed button went with the old step: focus goes to the new
      // step's heading, which a screen reader then reads (J74).
      const hs = document.querySelectorAll<HTMLElement>('h2[data-step-h]')
      hs[hs.length - 1]?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [step])
  // A time tapped: on to the end of the page -- the coach, the lessons
  // chosen and 繼續 (owner, 2026-11-01).
  const toEnd = useRef(false)
  useEffect(() => {
    if (!toEnd.current || !selectedSlot) return
    toEnd.current = false
    const id = requestAnimationFrame(() => pageScrollTo(pageScrollHeight(), true))
    return () => cancelAnimationFrame(id)
  }, [selectedSlot, selectedCoach])
  const toTimes = useRef(false)
  useEffect(() => {
    if (!toTimes.current || !selectedDate) return
    toTimes.current = false
    // Focus follows to the times, so the next Tab is a time (J78).
    const id = requestAnimationFrame(() => { scrollTo(timesRef.current); document.getElementById('bk-times-h')?.focus({ preventScroll: true }) })
    return () => cancelAnimationFrame(id)
  }, [selectedDate])

  // The clock for the lead-time filters (bookableNow): while times are on
  // screen the page re-renders every 30 seconds, so a time that has come
  // inside 30 minutes drops out of every grid. A single time already picked
  // goes with it; a basket keeps its lessons (the server skips a late one).
  const [, setClockTick] = useState(0)
  useEffect(() => {
    if (step !== 3 || success) return
    const ds = selectedDate && !batchFlow ? localDs(selectedDate) : null
    const id = setInterval(() => {
      setClockTick(n => n + 1)
      if (!ds) return
      setSelectedSlot(sl => (sl && !meetsLeadTime(ds, sl.time) ? null : sl))
      setSelectedHour((h: HourPick | null) => (h && !meetsLeadTime(ds, h.start_time) ? null : h))
    }, 30000)
    return () => clearInterval(id)
  }, [step, success, selectedDate, batchFlow])
  // The fixed-class panel that was open before a top-up, opened again on the
  // same weekday, time and coach with the same weeks ticked (restoreResume).
  // openFixed re-reads which weeks are still free.
  useEffect(() => {
    const pf = pendingFixedRef.current
    if (!pf || step !== 3 || !selectedStudent || !selectedCourse || !selectedSlot || selectedCoach?.id !== pf.coachId) return
    pendingFixedRef.current = null
    setFixedOnly(pf.only)
    openFixed(pf.start, pf.time, pf.coachId, pf.weeks, pf.ghost)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selectedStudent, selectedCourse, selectedSlot, selectedCoach])

  // A family with one swimmer has nothing to choose on the first step.
  useEffect(() => {
    if (loading || isReschedule || selectedStudent || step !== 0 || students.length !== 1) return
    setSelectedStudent(students[0])
    setStep(1)
  }, [loading, isReschedule, selectedStudent, step, students])

  // The other pools' answers, by the exact question asked (see "elsewhere" below).
  const otherReads = useRef<Map<string, unknown>>(new Map())
  /** The openings question for one pool (null = no pool filter). The other
   *  pools' read for the "elsewhere" notice asks the same, at another pool. */
  function openingsQs(loc: string | null): string {
    const qs = new URLSearchParams({ course_slug: selectedCourse?.slug || '', student_id: selectedStudent?.id || '' })
    if (loc) qs.set('location', loc)
    // A voucher may reach past the usual 60 days; ask for openings up to its expiry.
    if (makeUp) {
      qs.set('until', makeUp.expiresOn)
      if (makeUp.usableFrom) qs.set('from', makeUp.usableFrom)
    }
    if (selectedStudent2 && !(selectedStudent2 as any).isPartner) qs.set('student2_id', selectedStudent2.id)
    else if (rescheduleSibling) qs.set('student2_id', rescheduleSibling.id)
    return qs.toString()
  }
  useEffect(() => {
    if (step !== 3 || !privateFlow || !selectedStudent || !selectedCourse || location === undefined) return
    let live = true
    const q = openingsQs(location)
    setOpeningsErr(false)
    fetch(`/api/bookings/openings?${q}`, { signal: AbortSignal.timeout(15000) })
      .then(r => r.ok ? r.json() : null)
      .then((j: Openings | null) => {
        if (!live) return
        setOpenings(j); setOpeningsFor(q); setOpeningsErr(!j)
        // Kept for the notice too: back at the other pool, this one is "elsewhere".
        if (j && location) otherReads.current.set(`o|${q}|${slotsRefresh}`, j)
        // One coach is no choice: behave as if they had been picked.
        if (j && j.coaches.length === 1) setCoachFilter(j.coaches[0].id)
      })
      .catch(() => { if (live) { setOpenings(null); setOpeningsFor(q); setOpeningsErr(true) } })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, privateFlow, selectedCourse, selectedStudent, selectedStudent2, slotsRefresh, rescheduleSibling, location])

  // ── "The other pool has openings" (owner, 2026-10-09) ──
  // When the chosen pool has nothing on a day (or in the whole month on
  // screen) and another open pool does, a notice says so and offers to
  // switch. The other pools' answers feed ONLY that notice -- their times are
  // never drawn here, because the owner keeps each pool's times apart. Read
  // only with more than one pool open: the 30-minute openings alongside the
  // chosen pool's (they decide which days can be tapped), the hour list and
  // the group calendar only once the chosen pool turns out empty. Every key
  // carries slotsRefresh, so after a booking everything is asked again.
  const otherPools = showLoc && location ? locList.filter(l => l.id !== location) : []
  const herePoolName = locList.find(l => l.id === location)?.name || ''
  const otherOpen = useOtherPoolReads(
    otherPools.length > 0 && step === 3 && privateFlow && !!selectedStudent && !!selectedCourse
      ? `o|${openingsQs(null)}|${slotsRefresh}|${location}` : '',
    otherPools.map(l => l.id), otherReads.current,
    id => { const q = openingsQs(id); return [`o|${q}|${slotsRefresh}`, () => fetch(`/api/bookings/openings?${q}`).then(r => r.ok ? r.json() : null)] },
  ) as Record<string, Openings | null> | null
  /** Open 30-minute times in one pool's openings on a date, under the coach filter. */
  const openTimesIn = (o: Openings | null | undefined, ds: string) =>
    Object.entries(o?.days[ds] || {}).filter(([tm, ids]) => bookableNow(ds, tm) && ids.some(id => coachFilter === 'any' || id === coachFilter)).length
  /** Hour lessons on offer in one pool's hour list, under the coach filter. */
  const hourTimesIn = (slots: any[] | null | undefined, ds: string) =>
    (slots || []).filter((h: any) => !h.is_current && bookableNow(ds, String(h.start_time).slice(0, 5))
      && (h.options || []).some((o: any) => coachFilter === 'any' || o.coach1_id === coachFilter)).length
  /** Group classes a seat can still be taken in, as the calendar draws them. */
  const groupOpenIn = (days: any[] | null | undefined) => {
    let n = 0
    for (const d of days || []) for (const c of d.classes || [])
      if (meetsLeadTime(d.date, c.time) && !c.full && !c.already_booked && makeUpDateOk(d.date) && rescheduleDateOk(d.date)) n++
    return n
  }
  const hourHereN = hourMode && !hourLoading && selectedDate ? hourTimesIn(hourSlots, localDs(selectedDate)) : null
  const otherHour = useOtherPoolReads(
    otherPools.length > 0 && step === 3 && hourHereN === 0 ? `h|${JSON.stringify(hourOptionsBody(null))}|${slotsRefresh}|${location}` : '',
    otherPools.map(l => l.id), otherReads.current,
    id => {
      const body = JSON.stringify(hourOptionsBody(id))
      return [`h|${body}|${slotsRefresh}`, () => fetch('/api/bookings/hour', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then(r => r.ok ? r.json() : null)]
    },
  ) as Record<string, { slots?: any[] } | null> | null
  const groupHereN = groupFlow && location !== undefined && groupWeeksFor !== '' && groupWeeksFor === groupClassesUrl(location) ? groupOpenIn(groupWeeks) : null
  const otherGroup = useOtherPoolReads(
    otherPools.length > 0 && step === 3 && groupHereN === 0 ? `g|${groupClassesUrl(null)}|${slotsRefresh}|${location}` : '',
    otherPools.map(l => l.id), otherReads.current,
    id => { const u = groupClassesUrl(id); return [`g|${u}|${slotsRefresh}`, () => fetch(u).then(r => r.ok ? r.json() : null)] },
  ) as Record<string, { days?: any[] } | null> | null
  type Elsewhere = { id: string; name: string; n: number }
  const withRoom = (count: (id: string) => number): Elsewhere[] =>
    otherPools.map(l => ({ id: l.id, name: l.name, n: count(l.id) })).filter(x => x.n > 0)
  /** Other pools with a 30-minute time on a date the chosen pool has none on. */
  function elsewhereOpen(ds: string): Elsewhere[] {
    if (!privateFlow || !openings || !otherOpen || openTimesIn(openings, ds) > 0) return []
    return withRoom(id => openTimesIn(otherOpen[id], ds))
  }
  /** The same for the selected day's list, in whichever length is shown. */
  function elsewhereDay(ds: string): Elsewhere[] {
    if (lessonLength === 60) return hourMode && hourHereN === 0 && otherHour ? withRoom(id => hourTimesIn(otherHour[id]?.slots, ds)) : []
    return elsewhereOpen(ds)
  }
  /** Not one 30-minute time at the chosen pool on any day on screen: the
   *  other pools' number of days with one. */
  function elsewhereMonth(): Elsewhere[] {
    if (!privateFlow || lessonLength !== 30 || !openings || !otherOpen) return []
    const shown = calCells.filter((d): d is Date => !!d && isDateAvailable(d)).map(localDs)
    if (shown.some(ds => openTimesIn(openings, ds) > 0)) return []
    return withRoom(id => shown.filter(ds => openTimesIn(otherOpen[id], ds) > 0).length)
  }
  function elsewhereGroup(): Elsewhere[] {
    return groupHereN === 0 && otherGroup ? withRoom(id => groupOpenIn(otherGroup[id]?.days)) : []
  }
  /** The notice: one line per other pool with room, each with a button that
   *  switches to it (keepDate: that day stays open at the new pool). */
  const elsewhereNote = (rows: Elsewhere[], text: (r: Elsewhere) => string, keepDate?: Date) => rows.length === 0 ? null : (
    <div role="status" style={{ background: '#eef4fc', border: '1px solid #c9d8ee', borderRadius: '10px', padding: '12px 14px', margin: '12px 0 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {rows.map(r => (
        <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '14px', color: '#16294a', lineHeight: 1.5, flex: '1 1 220px' }}><span aria-hidden><Icon name="pin" /> </span>{text(r)}</span>
          <button type="button" onClick={() => pickLocation(r.id, keepDate)}
            style={{ minHeight: '44px', padding: '0 18px', borderRadius: '999px', border: `1.5px solid ${NAVY}`, background: NAVY, color: '#fff', fontSize: '14px', fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}>
            {t('booking.loc.elsewhereSee', { there: r.name })}
          </button>
        </div>
      ))}
    </div>
  )

  /* The programme page's slot link (init), applied in two moves. On the course
     step, once the parent has chosen a swimmer who has a level: pick the
     linked course, as a tap on its card would. A swimmer still to be assessed
     books the assessment instead, so the link is dropped. */
  useEffect(() => {
    const link = slotLinkRef.current
    if (!link || link.coursePicked || step !== 1 || !selectedStudent || selectedCourse || courseTypes.length === 0) return
    if (selectedStudent.current_level == null) { slotLinkRef.current = null; return }
    const ct = courseTypes.find(c => c.slug === link.course)
    if (!ct) { slotLinkRef.current = null; return }
    link.coursePicked = true
    requestAdvance(); setSelectedCourse(ct); setIsTrial(false)
  }, [step, selectedStudent, selectedCourse, courseTypes])
  /* Then on the time step, once that day's times are known: open the calendar
     on the linked day and choose the time, as a tap on it would (the coach is
     the one the any-coach grid would give). Gone or full by now, the day is
     still opened so the parent sees what is left of it. */
  useEffect(() => {
    const link = slotLinkRef.current
    if (!link?.coursePicked || step !== 3 || !selectedCourse) return
    // The parent chose something else on the way: the link no longer applies.
    if (selectedCourse.slug !== link.course || isTrial || makeUp || isReschedule) { slotLinkRef.current = null; return }
    const ds = link.date, tm = link.time
    const d = new Date(ds + 'T00:00:00')
    // A link names a lesson, so the "how" question is answered by its date:
    // inside the single-lesson window one lesson, past it a weekly class.
    if (wayFlow && way === null) {
      if (ds > singleMax) { setWay('fixed'); setFixedDow(d.getDay()) } else setWay('single')
    }
    if (privateFlow) {
      if (!openings || lessonLength !== 30) return
      slotLinkRef.current = null
      setCalYear(d.getFullYear()); setCalMonth(d.getMonth())
      const day = openings.days[ds]
      if (!day) return
      setSelectedDate(d)
      const ids = (day[tm] || []).filter(id => coachFilter === 'any' || id === coachFilter)
      if (ids.length === 0 || !bookableNow(ds, tm)) return
      // The grid disables a time the basket cannot pay for; so does this.
      if (batchFlow && dueOf([{ date: ds, time: tm, label: '', points: priceAt(ds, tm, 30)?.charged ?? 0, coachId: '' }], 30) > balance) return
      const c = coaches.find(x => x.id === (link.coach && ids.includes(link.coach) ? link.coach : spreadPick(ds, ids)))
      if (c) choosePrivate(ds, { time: tm, label: formatTime(tm), available: true, enrolled: 0, max: selectedCourse.max_students ?? 1, within24h: isWithin24Hours(ds, tm) }, c)
    } else if (groupFlow) {
      if (groupWeeks.length === 0) return
      slotLinkRef.current = null
      const day = groupWeeks.find((x: { date: string }) => x.date === ds)
      if (!day) return
      if (isPhone) setOpenDay(ds)
      const sl = (day.classes || []).find((x: { time: string; full?: boolean; already_booked?: boolean }) => String(x.time).slice(0, 5) === tm && !x.full && !x.already_booked)
      if (sl && meetsLeadTime(ds, sl.time)) toggleSlot(ds, d, sl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selectedCourse, privateFlow, groupFlow, openings, coachFilter, lessonLength, groupWeeks])

  // A filtered coach IS the selected coach, so the per-coach slot list below
  // (the one that knows about join-able sessions and 24h) is theirs.
  useEffect(() => {
    if (coachFilter === 'any') return
    const c = coaches.find(x => x.id === coachFilter)
    if (c && selectedCoach?.id !== c.id) setSelectedCoach(c)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coachFilter, coaches])


  const coachColor = (id: string) => {
    const i = coaches.findIndex(c => c.id === id)
    return COACH_COLORS[(i < 0 ? 0 : i) % COACH_COLORS.length]
  }
  const coachName = (id: string) => coaches.find(c => c.id === id)?.first_name || ''
  /** Position in the coach chips row, so faces line up the same way everywhere. */
  const coachRank = (id: string) => {
    const i = (openings?.coaches || []).findIndex((c: any) => c.id === id)
    return i < 0 ? 999 : i
  }
  const Face =({ id, size = 22 }: { id: string; size?: number }) => (
    <span title={coachName(id)} aria-hidden="true" style={{ width: size, height: size, borderRadius: '50%', background: coachColor(id), color: '#16294a',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.round(size * 0.45), fontWeight: 800, flexShrink: 0 }}>
      {coachName(id).slice(0, 1)}
    </span>
  )
  /* Who teaches a time, in words (owner, 2026-10-22): the faces showed one
     letter, and Mitch and Mitzi were both "M". The first coach -- the one a
     tap would give -- by name, the rest as "+2". */
  const CoachNames = ({ ids, first, side }: { ids: string[]; first?: string; side?: boolean }) => {
    if (ids.length === 0) return null
    const lead = first && ids.includes(first) ? first : [...ids].sort((a, b) => coachRank(a) - coachRank(b))[0]
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: side ? 'flex-start' : 'center', gap: side ? '3px' : '4px', marginTop: side ? 0 : '3px', fontSize: '12px', fontWeight: 600, color: '#56647d', minWidth: 0 }}>
        <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: coachColor(lead), flexShrink: 0 }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {coachName(lead)}{ids.length > 1 ? `${side ? ' ' : ' · '}+${ids.length - 1}` : ''}
        </span>
      </div>
    )
  }
  /** 不限教練: which coach a tapped time goes to. It used to be the family's
   *  last coach; the school does not want families leaning on one coach
   *  (owner, 2026-11-01), so it is now whoever has the most open time that
   *  day, which spreads lessons across the coaches. The family can still
   *  pick a coach themselves. */
  function spreadPick(ds: string, ids: string[]): string {
    const day = openings?.days[ds] || {}
    const free = (id: string) => Object.values(day).reduce((n, l) => n + (l.includes(id) ? 1 : 0), 0)
    return [...ids].sort((a, b) => free(b) - free(a) || coachRank(a) - coachRank(b))[0]
  }
  /** Coaches with an open time on a date, under the current filter. */
  function coachesOn(ds: string): string[] {
    const day = openings?.days[ds]
    if (!day) return []
    const ids = new Set<string>()
    for (const [t, list] of Object.entries(day)) {
      if (!bookableNow(ds, t)) continue
      for (const id of list) if (coachFilter === 'any' || id === coachFilter) ids.add(id)
    }
    return [...ids]
  }
  // The openings are 30-minute cells on the 35-minute grid. A coach free in a
  // cell and in the next one has the whole hour, so those days carry a dot in
  // 60-minute mode too. A hint only: the hour list for the day is what decides,
  // so a day without a dot stays clickable.
  function coachesOnForHour(ds: string): string[] {
    const day = openings?.days[ds]
    if (!day) return []
    const next = (t: string) => { const [h, m] = t.split(':').map(Number); const x = h * 60 + m + SLOT_STEP_MINUTES; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}` }
    const ids = new Set<string>()
    for (const [t, list] of Object.entries(day)) {
      if (!bookableNow(ds, t)) continue
      const later = day[next(t)] || []
      for (const id of list) if ((coachFilter === 'any' || id === coachFilter) && later.includes(id)) ids.add(id)
    }
    return [...ids]
  }
  function pickFilter(id: string) {
    setCoachFilter(id)
    setSelectedSlot(null); setSelectedHour(null); setRecurOpen(false)
    if (selectedDate && id !== 'any') {
      const ds = localDs(selectedDate)
      if (!Object.values(openings?.days[ds] || {}).some(l => l.includes(id))) setSelectedDate(null)
    }
  }
  /** Choose (or, in a batch, toggle) one private lesson with one coach. The
   *  coach grid, the any-coach grid and the "next openings" chips all end here. */
  function choosePrivate(ds: string, slot: TimeSlot, coach: Coach) {
    // One at a time, a date past the window is not open yet: say when it is.
    if (singlePath && ds > singleMax) { setLockSheet(ds); return }
    toEnd.current = true
    setSelectedCoach(coach)
    setSelectedSlot(slot)
    if (!batchFlow) return
    setRecurOpen(false); setRecurMsg('')
    if (makeUp) {
      // One lesson, nothing to pay: picking another time replaces it.
      setRecurSel(new Map([[slotKey(ds, slot.time, coach.id), { date: ds, time: slot.time, label: slot.label, points: 0, coachId: coach.id, coachName: coach.first_name }]]))
      return
    }
    if (ds > singleMax) { setFixedOnly(true); openFixed(ds, slot.time, coach.id); return }
    setFixedOnly(false)
    const key = slotKey(ds, slot.time, coach.id)
    const cost = priceAt(ds, slot.time, 30)?.charged ?? 0
    setRecurSel(prev => {
      const n = new Map(prev)
      // The key carries the coach, so a hit is this very lesson: untick it.
      if (n.has(key)) { n.delete(key); return n }
      // Same date and time with another coach is a coach swap at the same
      // price, so (as before the key change) it skips the affordability test.
      const sameSlot = [...n.values()].some(x => x.date === ds && x.time === slot.time)
      const sameDay = [...n.entries()].filter(([k]) => k.startsWith(ds + '|'))
      const after = [...n.values()].filter(x => x.date !== ds).concat({ date: ds, time: slot.time, label: slot.label, points: cost, coachId: coach.id })
      if (!sameSlot && dueOf(after, 30) > balance) return prev
      for (const [k] of sameDay) n.delete(k)
      n.set(key, { date: ds, time: slot.time, label: slot.label, points: cost, coachId: coach.id, coachName: coach.first_name })
      return n
    })
  }

  /** Open the fixed-class grid for one weekday, time and coach, starting at
   *  startDate. `weeks` grows when the parent asks to see further out; the
   *  ticks they already made are kept then, and only the first opening
   *  pre-ticks ten. */
  async function openFixed(startDate: string, time: string, coachId: string, weeks: number = FIXED_WEEKS_STEP, keep?: Set<string>, mins: 30 | 60 = planMinutes, subs?: Map<string, string>) {
    if (!selectedStudent) return
    setRecurBusy(true); setRecurMsg('')
    try {
      const res = await fetch('/api/bookings/recurring', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview', student_id: selectedStudent.id, coach_id: coachId,
          student2_id: siblingPair ? selectedStudent2!.id : null,
          start_time: time, start_date: startDate, weeks,
          course_slug: selectedCourse?.slug ?? '1on4', minutes: mins,
          location: location ?? null,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setRecurMsg(tErr(j.error, 'booking.recur.err.preview')) }
      else {
        const cands = j.candidates || []
        const quote = new Map<string, number>(
          cands.filter((c: any) => c.points != null).map((c: any) => [c.date, Number(c.points)]))
        setRecurList(cands)
        setRecurQuote(quote)
        setFixedStart(startDate); setFixedWeeks(weeks)
        setSubSel(new Map(subs || []))
        if (keep) { setGhostSel(keep); setRecurOpen(true); setRecurBusy(false); return }
        // Pre-tick the first ten dates the wallet actually covers: running
        // total, in date order, stopping at the balance. Ten is also the
        // smallest fixed class, so the default is the class itself.
        const pre = new Set<string>()
        // What the parent already chose at this slot is ticked first, so the
        // fill can never crowd it out.
        // (Keys now end in the coach, so "this time" is matched on v.time.)
        // Every week, one fixed class at a time (owner, 2026-11-02): this
        // one will replace the basket, so nothing in it counts here.
        const keepBasket = !fixedPath
        let run = keepBasket ? [...recurSel.values()]
          .filter(v => v.time !== time)
          .reduce((a, v) => a + v.points, 0) : 0
        for (const c of cands) {
          // Proposal keys carry this panel's coach; a basket lesson at this
          // date and time with any coach counts as already chosen, as before.
          const key = slotKey(c.date, time, coachId)
          if (keepBasket && c.status === 'ok' && [...recurSel.values()].some(v => v.date === c.date && v.time === time)) {
            pre.add(key); run += quote.get(c.date) ?? 0
          }
        }
        for (const c of cands) {
          if (pre.size >= FIXED_CLASS_MIN_LESSONS) break
          const key = slotKey(c.date, time, coachId)
          if (c.status !== 'ok' || pre.has(key)) continue
          const cost = quote.get(c.date) ?? 0
          if (run + cost > balance) break
          run += cost
          pre.add(key)
        }
        setGhostSel(pre)
        setRecurOpen(true)
      }
    } catch { setRecurMsg(t('cart.err.network')) }
    setRecurBusy(false)
  }

  function clearTime() {
    setSelectedDate(null); setSelectedSlot(null); setRecurOpen(false); setRecurPlan([]); setRecurSel(new Map())
    setWay(null); setFixedDow(null)
    // The 30/60 switch belongs to the course it was set on. Kept, a 60 set on
    // 1-on-1 priced a 1-on-4 at 80 and hid its vouchers (found 2026-10-03).
    setLessonLength(30); setSelectedHour(null)
  }
  /** Another pool. Everything on screen -- the day, the time, the basket, a
   *  fixed-class panel, the hour list -- was at the old one, so it goes, as
   *  it does when the course changes, and every list is read again for the
   *  new pool. The 30/60 length stays: a lesson being moved or a make-up
   *  voucher sets it, and neither depends on the pool. */
  function pickLocation(id: string, keepDate?: Date) {
    if (id === location) return
    // The family's own choice from here on, not the link's.
    urlLocRef.current = null
    setLocation(id)
    // "See Monrovia" under an empty day keeps that day open at the new pool.
    setSelectedDate(keepDate ?? null); setSelectedSlot(null); setSelectedHour(null)
    setRecurOpen(false); setRecurPlan([]); setRecurSel(new Map()); setGhostSel(new Set()); setRecurMsg('')
    setTimeSlots([]); setOpenDay(null)
    // Not left on screen while the new pool's answer is on its way: a tap
    // in that moment would pick a time at the old pool.
    setOpenings(null); setGroupWeeks([])
    if (step === 4) setStep(3)
  }
  function changeStudent() {
    setLockedStudent(false); setSelectedStudent(null); setSelectedStudent2(null)
    setIsTrial(false); setSelectedCourse(null); setSelectedCoach(null); clearTime(); setStep(0)
  }

  // ---- "How will you come?" (owner, 2026-11-01, BK15) ---------------------
  // After the course: every week (a fixed class, recommended) or one at a
  // time. Above the two, only when the school can be sure of it, one dark
  // card that finishes the job: renew a fixed class whose renewal is open,
  // or "same as last time" -- the weekday, time and coach of the swimmer's
  // last lesson of this course, as a weekly class. Nothing else on the page
  // points a family at a coach (owner, 2026-11-01).
  const lastKey = (() => {
    if (!wayFlow || !selectedStudent || !selectedCourse) return ''
    const qs = new URLSearchParams({ student_id: selectedStudent.id, course_slug: selectedCourse.slug })
    if (siblingPair && selectedStudent2) qs.set('student2_id', selectedStudent2.id)
    return qs.toString()
  })()
  useEffect(() => {
    if (step !== 3 || !lastKey || lastLesson?.key === lastKey) return
    let live = true
    fetch(`/api/parent/last-lesson?${lastKey}`, { signal: AbortSignal.timeout(12000) }).then(r => r.ok ? r.json() : null).catch(() => null)
      .then(j => { if (live) setLastLesson({ key: lastKey, last: j?.last ?? null, assessCoachId: j?.assessCoachId ?? null }) })
    return () => { live = false }
  }, [step, lastKey, lastLesson])
  useEffect(() => {
    if (step !== 3 || !wayFlow || myFixed) return
    let live = true
    Promise.all([
      fetch('/api/parent/fixed-classes', { signal: AbortSignal.timeout(12000) }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch(`/api/parent/assessments?lang=${locale}`, { signal: AbortSignal.timeout(12000) }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]).then(([fc, ar]) => {
      if (!live) return
      setMyFixed(fc?.classes || []); setMyReports(ar?.reports || [])
    })
    return () => { live = false }
  }, [step, wayFlow, myFixed, locale])
  // The chooser waits for everything its cards are made from, so nothing
  // appears a beat later under the parent's finger.
  const wayReady = !!lastKey && lastLesson?.key === lastKey && myFixed !== null && myReports !== null
    && (privateFlow ? openingsFor === openingsQs(location ?? null) : groupWeeksFor === groupClassesUrl(location ?? null))

  const dowOfDs = (ds: string) => new Date(ds + 'T00:00:00').getDay()
  const wkName = (dow: number) => fmtDate(new Date(2026, 10, 1 + dow), dateLoc, { weekday: 'long' })
  // Two-digit month and day, 11/03, so dates line up like the 02:00 times
  // (owner, 2026-11-02).
  const mdOf = (ds: string) => fmtDate(new Date(ds + 'T00:00:00'), dateLoc, { month: '2-digit', day: '2-digit' })
  const addMin = (tm: string, n: number) => {
    const [h, m] = tm.split(':').map(Number); const x = h * 60 + m + n
    return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`
  }
  // A 60-minute lesson is two cells of the 35-minute grid with the same coach.
  const fixedMins: 30 | 60 = lessonLength === 60 && !groupFlow ? 60 : 30

  /** The every-week path's times for one weekday: each time with the first
   *  date it is open on and the coaches open then. Private lessons read the
   *  openings, a group class the group calendar. */
  type FixedTime = { key: string; time: string; ds: string; ids: string[]; slot?: any }
  function fixedTimes(dow: number, mins: 30 | 60 = fixedMins): FixedTime[] {
    const out = new Map<string, FixedTime>()
    if (privateFlow && openings) {
      for (const ds of Object.keys(openings.days).filter(x => dowOfDs(x) === dow).sort()) {
        const day = openings.days[ds]
        for (const [tm, list] of Object.entries(day)) {
          if (out.has(tm) || !bookableNow(ds, tm)) continue
          let ids = list.filter(id => coachFilter === 'any' || id === coachFilter)
          if (mins === 60) { const later = day[addMin(tm, SLOT_STEP_MINUTES)] || []; ids = ids.filter(id => later.includes(id)) }
          if (ids.length > 0) out.set(tm, { key: tm, time: tm, ds, ids })
        }
      }
    } else if (groupFlow) {
      for (const d of [...groupWeeks].sort((a: any, b: any) => a.date.localeCompare(b.date))) {
        if (dowOfDs(d.date) !== dow) continue
        for (const c of d.classes || []) {
          const k = `${String(c.time).slice(0, 5)}|${c.coach_id}`
          if (out.has(k) || c.full || c.already_booked || !meetsLeadTime(d.date, c.time)) continue
          out.set(k, { key: k, time: c.time, ds: d.date, ids: [c.coach_id], slot: c })
        }
      }
    }
    return [...out.values()].sort((a, b) => String(a.time).localeCompare(String(b.time)) || coachRank(a.ids[0]) - coachRank(b.ids[0]))
  }
  const fixedPanelRef = useRef<HTMLDivElement>(null)
  // "Later dates" adds the next weeks: the page then moves to the first of
  // them, so the family sees what happened (owner, 2026-11-02: the old "show
  // 26 more weeks" added them out of sight and nothing seemed to move).
  const moreFromRef = useRef('')
  useEffect(() => {
    const from = moreFromRef.current
    if (!from) return
    const next = recurList.find((c: any) => c.date > from)
    if (!next) return
    moreFromRef.current = ''
    const id = requestAnimationFrame(() => document.querySelector(`[data-fd="${next.date}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    return () => cancelAnimationFrame(id)
  }, [recurList])
  const toPanel = useRef(false)
  useEffect(() => {
    if (!recurOpen || !toPanel.current) return
    toPanel.current = false
    const id = requestAnimationFrame(() => scrollTo(fixedPanelRef.current))
    return () => cancelAnimationFrame(id)
  }, [recurOpen])
  /** A time on the every-week path: the fixed-class panel opens on it. */
  function pickFixedTime(ds: string, time: string, coachId: string, slot?: any, mins: 30 | 60 = fixedMins) {
    const c = coaches.find(x => x.id === coachId)
    if (!c) return
    setSelectedDate(new Date(ds + 'T00:00:00')); setSelectedCoach(c); setSelectedHour(null)
    setSelectedSlot({
      time, label: mins === 60 ? `${formatTime(time)} – ${formatTime(addMin(String(time).slice(0, 5), 60))}` : formatTime(time),
      available: true, enrolled: slot?.enrolled ?? 0, max: slot?.max ?? selectedCourse?.max_students ?? 1,
      session_id: slot?.session_id, within24h: isWithin24Hours(ds, time),
    })
    setFixedOnly(false); setRecurMsg('')
    toPanel.current = true
    openFixed(ds, time, c.id, FIXED_WEEKS_STEP, undefined, mins)
  }

  /** Where "same as last time" would start: the first or second coming
   *  weekday on which that time is open with that coach. Neither: the card
   *  is not shown, rather than offering a time that is taken. */
  function nextFor(l: LastLesson): { ds: string; slot?: any } | null {
    if (privateFlow && openings) {
      for (const ds of Object.keys(openings.days).filter(x => dowOfDs(x) === l.weekday).sort().slice(0, 2)) {
        const day = openings.days[ds]
        if (!bookableNow(ds, l.time) || !(day[l.time] || []).includes(l.coachId)) continue
        if (l.minutes === 60 && !(day[addMin(l.time, SLOT_STEP_MINUTES)] || []).includes(l.coachId)) continue
        return { ds }
      }
    } else if (groupFlow) {
      const days = [...groupWeeks].filter((d: any) => dowOfDs(d.date) === l.weekday).sort((a: any, b: any) => a.date.localeCompare(b.date)).slice(0, 2)
      for (const d of days) {
        const c = (d.classes || []).find((x: any) => String(x.time).slice(0, 5) === l.time && x.coach_id === l.coachId)
        if (c && !c.full && !c.already_booked && meetsLeadTime(d.date, c.time)) return { ds: d.date, slot: c }
      }
    }
    return null
  }
  const myFixedHere = (myFixed || []).filter((f: any) => !!selectedStudent && !!selectedCourse
    && f.studentId === selectedStudent.id && f.courseSlug === selectedCourse.slug
    && (siblingPair ? f.student2Id === selectedStudent2?.id : !f.student2Id))
  const renewFc = myFixedHere.find((f: any) => f.renewOpen) || null
  // Already in a weekly class of this course (and not at renewal): nothing to suggest.
  const inFixed = myFixedHere.some((f: any) => !f.renewOpen && f.left > 0)
  const sameLast = !renewFc && !inFixed && lastLesson?.key === lastKey ? lastLesson.last : null
  const sameNext = sameLast ? nextFor(sameLast) : null
  // The latest assessment's advice, when it is for this course.
  const advice = (() => {
    const r = (myReports || []).filter((x: any) => x.studentId === selectedStudent?.id)
      .sort((a: any, b: any) => String(b.assessedOn).localeCompare(String(a.assessedOn)))[0]
    return r && r.course === selectedCourse?.slug && r.frequency ? r : null
  })()
  function chooseWay(w: 'fixed' | 'single') {
    setWay(w); setLockSheet(null)
    setSelectedDate(null); setSelectedSlot(null); setSelectedHour(null); setRecurOpen(false)
    if (w === 'fixed') setFixedDow(null)
    // One lesson: to the date's heading, so the whole calendar shows (J51).
    requestAnimationFrame(() => {
      scrollTo(w === 'single' ? dateHeadRef.current : doneRef.current)
      // The new part's heading takes focus, as a new step's does (J74).
      const hs = document.querySelectorAll<HTMLElement>('h2[data-step-h]')
      hs[hs.length - 1]?.focus({ preventScroll: true })
    })
  }
  /* A coach is always chosen on these paths -- no 不限教練 (owner, 2026-11-02:
     "if this family's assessment was with Mitch, choose Mitch for them; they
     can still change"). First the coach of the swimmer's Swim Assessment,
     then of their last lesson, then whoever has the most open time at this
     pool -- the first of them who has any time here. Once per swimmer,
     course and pool; a coach the family picks, or one restored after a
     top-up, is not overridden. */
  const coachDefaultFor = useRef('')
  const coachKey = `${lastKey}|${location ?? ''}`
  useEffect(() => {
    if (!wayFlow || !privateFlow || !openings || step !== 3 || lastLesson?.key !== lastKey) return
    if (coachDefaultFor.current === coachKey) return
    coachDefaultFor.current = coachKey
    if (coachRestoredRef.current) { coachRestoredRef.current = false; return }
    const free = new Map<string, number>()
    for (const d of Object.values(openings.days)) for (const l of Object.values(d)) for (const id of l) free.set(id, (free.get(id) || 0) + 1)
    const pick = [lastLesson.assessCoachId, lastLesson.last?.coachId].find(id => !!id && free.has(id))
      || [...free.keys()].sort((a, b) => (free.get(b)! - free.get(a)!) || coachRank(a) - coachRank(b))[0]
    if (pick && pick !== coachFilter) pickFilter(pick)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wayFlow, privateFlow, openings, step, lastLesson, coachKey])
  function takeSameAsLast() {
    if (!sameLast || !sameNext) return
    setWay('fixed'); setFixedDow(sameLast.weekday)
    setLessonLength(sameLast.minutes === 60 && !groupFlow ? 60 : 30)
    setCoachFilter(sameLast.coachId); coachDefaultFor.current = coachKey
    pickFixedTime(sameNext.ds, sameNext.slot?.time ?? sameLast.time, sameLast.coachId, sameNext.slot, sameLast.minutes === 60 && !groupFlow ? 60 : 30)
  }
  const fixedTimesRef = useRef<HTMLDivElement>(null)
  const toFixedTimes = useRef(false)
  useEffect(() => {
    if (!toFixedTimes.current || fixedDow == null) return
    toFixedTimes.current = false
    const id = requestAnimationFrame(() => scrollTo(fixedTimesRef.current))
    return () => cancelAnimationFrame(id)
  }, [fixedDow])
  /** The every-week path (BK15): which weekday, then which time on it. The
   *  fixed-class panel below takes it from there (start, which dates, total). */
  function renderFixedPicker() {
    const dows = [1, 2, 3, 4, 5, 6, 0]
    const have = new Map(dows.map(d => [d, fixedTimes(d).length]))
    const loadingTimes = privateFlow ? openingsFor !== openingsQs(location ?? null) : groupWeeksFor !== groupClassesUrl(location ?? null)
    const list = fixedDow == null ? [] : fixedTimes(fixedDow)
    const lenSwitch = !groupFlow && (selectedCourse?.slug === '1on1' || siblingPair)
    const label: React.CSSProperties = { fontSize: '14px', fontWeight: 700, color: '#56647d', marginBottom: '10px' }
    const selDow = selectedDate ? selectedDate.getDay() : null
    // The date most of the times start on is said once, under the heading
    // (owner, 2026-11-02: on every cell it repeated); a time that starts
    // on another date keeps its own.
    const startCount = new Map<string, number>()
    for (const ft of list) startCount.set(ft.ds, (startCount.get(ft.ds) || 0) + 1)
    const mainStart = [...startCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
    const cur = selectedSlot && selDow === fixedDow ? list.find(ft => String(ft.time) === String(selectedSlot.time) && !!selectedCoach && ft.ids.includes(selectedCoach.id)) : null
    return (
      <div style={{ marginBottom: '16px' }}>
        <div style={label}>{t('booking.fixed.dayQ')}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '6px' }}>
          {dows.map(d => {
            const n = have.get(d) || 0
            const on = fixedDow === d
            return (
              <button key={d} type="button" className="kb-focus" disabled={n === 0 || loadingTimes} aria-pressed={on}
                aria-label={wkName(d)}
                onClick={() => { if (on) return; toFixedTimes.current = true; setFixedDow(d); setRecurOpen(false); setSelectedSlot(null) }}
                style={{ minHeight: '46px', borderRadius: '12px', fontSize: '16px', fontWeight: 800, cursor: n === 0 ? 'not-allowed' : 'pointer',
                  border: `1.5px solid ${on ? NAVY : n === 0 ? '#e3ebf6' : '#d3deec'}`, background: on ? NAVY : n === 0 ? '#f6f9fd' : '#fff',
                  color: on ? '#fff' : n === 0 ? '#b7c2d4' : NAVY }}>
                {t('date.weekdayShort.' + d)}
              </button>
            )
          })}
        </div>
        {loadingTimes ? <SkeletonTimes />
          : dows.every(d => !have.get(d)) ? (
            <div style={{ margin: '14px 0 0', textAlign: 'center' }}>
              <p style={{ margin: 0, fontSize: '14px', color: '#56647d' }}>{t('booking.fixed.noDays')}</p>
              {/* The two ways out, as buttons (2026-11-04: they were only words). */}
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap', marginTop: '12px' }}>
                <button type="button" onClick={() => chooseWay('single')}
                  style={{ padding: '10px 16px', borderRadius: '10px', border: 'none', background: AMBER, color: NAVY, fontWeight: 800, fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit' }}>
                  {t('booking.fixed.toSingle')}
                </button>
                <button type="button" onClick={() => openChat()}
                  style={{ padding: '10px 16px', borderRadius: '10px', border: '1px solid #c9d8ee', background: '#fff', color: '#2050a0', fontWeight: 800, fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit' }}>
                  {t('dash.up.messageUs')}
                </button>
              </div>
            </div>
          ) : null}
        {fixedDow != null && !loadingTimes && (
          <div ref={fixedTimesRef} style={{ marginTop: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
              <div>
                <div style={{ ...label, marginBottom: 0 }}>{t('booking.fixed.timesFor', { weekday: wkName(fixedDow) })}</div>
                {mainStart && <div style={{ fontSize: '13px', fontWeight: 700, color: NAVY, marginTop: '3px' }}>{t('booking.fixed.fromDate', { date: mdOf(mainStart) })}</div>}
              </div>
              {lenSwitch && (
                <div style={{ display: 'inline-flex', border: '1px solid #e3ebf6', borderRadius: '8px', overflow: 'hidden' }}>
                  {([30, 60] as const).map(v => {
                    const lockedLen = recurSel.size > 0 && lessonLength !== v
                    return (
                      <button key={v} type="button" disabled={lockedLen} aria-pressed={lessonLength === v} className="kb-focus-in"
                        onClick={() => { setLessonLength(v); setSelectedSlot(null); setSelectedHour(null); setRecurOpen(false) }}
                        style={{ padding: '6px 14px', fontSize: '13px', fontWeight: 700, border: 'none', cursor: lockedLen ? 'not-allowed' : 'pointer', opacity: lockedLen ? 0.45 : 1,
                          background: lessonLength === v ? NAVY : '#fff', color: lessonLength === v ? '#fff' : '#56647d' }}>
                        {t('booking.lenMin', { n: v })}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            {list.length === 0 ? (
              <p style={{ margin: 0, padding: '18px', textAlign: 'center', fontSize: '14px', color: '#56647d', background: '#fff', borderRadius: '12px', border: '1px dashed #e3ebf6' }}>{t('booking.fixed.noTimes')}</p>
            ) : (
              // Morning on the left, afternoon on the right (owner, 2026-11-02:
              // shown stacked sections and side-by-side columns, he chose the
              // columns, though the afternoon one runs longer). A column on a
              // wide screen holds more than one time per row.
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '10px', marginTop: '14px', alignItems: 'start' }}>
              {([['am', list.filter(ft => String(ft.time).slice(0, 5) < '12:00')], ['pm', list.filter(ft => String(ft.time).slice(0, 5) >= '12:00')]] as const).map(([half, part]) => (
              <section key={half} aria-label={t('booking.fixed.' + half)}>
                <div style={{ textAlign: 'center', padding: '6px 4px', borderRadius: '9px', background: '#dfe7f3', marginBottom: '8px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 800, color: NAVY }}>{t('booking.fixed.' + half)}</span>
                  <span style={{ fontSize: '12.5px', fontWeight: 600, color: '#56647d', marginLeft: '6px' }}>{t('booking.fixed.count', { n: part.length })}</span>
                </div>
                {part.length === 0 && (
                  <p style={{ margin: 0, padding: '14px 6px', textAlign: 'center', fontSize: '13px', color: '#7b879c', borderRadius: '10px', border: '1px dashed #d3deec' }}>{t('booking.fixed.halfNone')}</p>
                )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '8px' }}>
                {part.map(ft => {
                  const on = cur?.key === ft.key
                  const lead = ft.slot ? ft.ids[0] : coachFilter !== 'any' ? coachFilter : spreadPick(ft.ds, ft.ids)
                  const pr = priceAt(ft.ds, String(ft.time), fixedMins)
                  return (
                    <button key={ft.key} type="button" disabled={recurBusy}
                      onClick={() => { if (on && recurOpen) return; pickFixedTime(ft.ds, String(ft.time), on && selectedCoach ? selectedCoach.id : lead, ft.slot) }}
                      // One line: the time on the left, who teaches it on the
                      // right, each in its own straight column, clear of the
                      // edge (owner, 2026-11-02). No AM/PM -- the column says
                      // 上午 or 下午 -- and two-digit hours, so 02:00 lines up
                      // under 12:05.
                      // A private lesson's coach is chosen above, so its cell
                      // is the time alone (owner, 2026-11-02); a group class
                      // still names its coach -- two can run at one time.
                      aria-label={`${formatTime(String(ft.time))} ${coachName(on && selectedCoach ? selectedCoach.id : lead)}`}
                      style={{ display: 'grid', gridTemplateColumns: groupFlow ? '3em minmax(0, 1fr)' : '1fr', columnGap: '10px', alignItems: 'center', justifyItems: groupFlow ? undefined : 'center',
                        minHeight: '48px', padding: '8px 14px', borderRadius: '10px', textAlign: groupFlow ? 'left' : 'center', minWidth: 0, cursor: 'pointer',
                        border: `2px solid ${on ? GOLD : '#e3ebf6'}`, background: on ? `${GOLD}20` : '#fff', color: on ? GOLD : '#16294a',
                        fontSize: '16px', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      <span>
                        <span style={{ display: 'block', whiteSpace: 'nowrap' }}>{hh12(String(ft.time))}</span>
                        {pr && <PriceTag price={pr} onlyOff />}
                        {ft.ds !== mainStart && <span style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#56647d', marginTop: '2px' }}>{t('booking.fixed.startsOn', { date: mdOf(ft.ds) })}</span>}
                      </span>
                      {groupFlow && <CoachNames side ids={ft.ids} first={lead} />}
                    </button>
                  )
                })}
              </div>
              </section>
              ))}
              </div>
            )}
            {cur && !cur.slot && coachFilter === 'any' && cur.ids.length > 1 && (
              <div style={{ marginTop: '12px', background: '#fff', border: `1px solid ${GOLD}66`, borderRadius: '12px', padding: '12px 14px' }}>
                <div style={{ fontSize: '13.5px', color: '#56647d', marginBottom: '10px' }}>{t('booking.coachesAt', { time: formatTime(String(cur.time)) })}</div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {[...cur.ids].sort((a, b) => coachRank(a) - coachRank(b)).map(id => {
                    const on = selectedCoach?.id === id
                    return (
                      <button key={id} type="button" disabled={recurBusy}
                        onClick={() => { if (!on) pickFixedTime(cur.ds, String(cur.time), id) }}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '40px', padding: '0 14px 0 6px', borderRadius: '999px', cursor: on ? 'default' : 'pointer',
                          border: `1.5px solid ${on ? GOLD : '#e3ebf6'}`, background: on ? `${GOLD}20` : 'transparent', color: on ? '#16294a' : '#56647d', fontSize: '14px', fontWeight: 700 }}>
                        <Face id={id} size={26} />{coachName(id)}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }
  function resetWay() {
    setWay(null); setFixedDow(null); setLockSheet(null)
    setSelectedDate(null); setSelectedSlot(null); setSelectedHour(null); setRecurOpen(false)
    requestAnimationFrame(() => pageScrollTo(0, true))
  }

  // ---- Make-up vouchers in an ordinary booking ---------------------------
  // Which of the family's vouchers fit what is being booked: same course, same
  // length, the same child (or the same two children of a sibling 1-on-2).
  // Never in a make-up booking (it names its own), an assessment, a reschedule
  // or a cross-family 1-on-2.
  const voucherKids = (selectedStudent && !(selectedStudent2 as any)?.isPartner)
    ? [selectedStudent.id, ...(siblingPair && selectedStudent2 ? [selectedStudent2.id] : [])] : []
  function fittingVouchers(minutes: number) {
    if (makeUp || isTrial || isReschedule || !selectedCourse || voucherKids.length === 0) return []
    const want = new Set(voucherKids)
    return myVouchers.filter(v => {
      const has = [v.studentId, v.student2Id].filter(Boolean) as string[]
      return v.courseSlug === selectedCourse.slug && v.minutes === minutes
        && has.length === want.size && has.every(id => want.has(id))
    }).map(v => ({ ...v, expires_on: v.expiresOn, usable_from: v.usableFrom ?? null }))
  }
  const lessonKey = (x: { date: string; time: string }) => `${x.date}|${x.time}`
  /** Which single lessons the vouchers would pay for -- the same rule the server
   *  applies (lib/vouchers assignVoucherKeys). `always` ignores the switch, to
   *  say how many COULD be covered. */
  function voucherCover<L extends { date: string; time: string; fixed?: string }>(items: L[], minutes: number, always = false) {
    if (!always && !payWithVouchers) return new Map<string, unknown>()
    const vs = fittingVouchers(minutes)
    if (vs.length === 0) return new Map<string, unknown>()
    return assignVoucherKeys(items.filter(x => !x.fixed), vs, lessonKey) as Map<string, unknown>
  }
  /** Points still due for a set of lessons once the vouchers have paid for theirs. */
  function dueOf<L extends { date: string; time: string; points: number; fixed?: string }>(items: L[], minutes = 30) {
    const cover = voucherCover(items, minutes)
    return items.reduce((a, x) => a + (cover.has(lessonKey(x)) ? 0 : x.points), 0)
  }
  // A 60-minute single (the hour list) takes one voucher for its date.
  const hourDate = selectedDate ? localDs(selectedDate) : ''
  const hourVoucherFits = !!hourDate && !rescheduleGroupIdRef.current
    && fittingVouchers(60).some(v => v.expiresOn >= hourDate && (!v.usableFrom || hourDate >= v.usableFrom))
  const hourCovered = payWithVouchers && hourVoucherFits

  // What this booking will actually cost, once a slot is picked. A reschedule
  // keeps its original charge, so it costs nothing here.
  const bookingPrice = (!isReschedule && !isTrial && selectedDate && selectedSlot)
    ? priceAt(localDs(selectedDate), selectedSlot.time)
    : null
  const bookingCost = selectedHour && hourCovered ? 0 : (bookingPrice?.charged ?? 0)
  const basket = [...recurSel.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
  // What the basket will take from the wallet: the lessons a voucher pays for cost nothing.
  // planMinutes, not 30: a 60-minute basket's vouchers are 60-minute ones, and
  // with 30 none of them fitted so the total ignored them (found 2026-10-05).
  const basketTotal = dueOf(basket, planMinutes)
  const basketVoucherN = voucherCover(basket, planMinutes).size
  // The basket by date|time, whichever coach: "is something already booked at
  // this date and time" is a coach-free question (one swimmer, one place).
  const basketByTime = new Map<string, PlanSlot>()
  for (const x of basket) basketByTime.set(`${x.date}|${x.time}`, x)
  const basketAt = (date: string, time: string) => basketByTime.get(`${date}|${time}`)
  // Perf (found 2026-10-05): the group grid called dueOf() on the whole basket
  // plus one candidate for every cell, re-running the voucher assignment each
  // time. With no voucher in play the answer is simply basketTotal + its cost;
  // only when vouchers could shift does it fall back to the exact recompute.
  const vouchersInPlay = payWithVouchers && fittingVouchers(planMinutes).length > 0
  const dueWith = (extra: PlanSlot) =>
    vouchersInPlay ? dueOf([...basket, extra], planMinutes) : basketTotal + extra.points
  // One time across the whole batch, or several? It decides whether the summary
  // can print a single Time row, and whether a chip needs to say the hour.
  const basketTimes = new Set(basket.map(x => x.time))
  const planTimes = new Set(recurPlan.map(x => x.time))
  const planCoaches = [...new Set(recurPlan.map(x => x.coachName || ''))].filter(Boolean)
  // One lesson in the basket still books through the batch route, but it is
  // shown as a single booking: a date row, the time as a range, one price
  // breakdown -- "Lesson dates (1)" and "Book 1 lesson" read as if there were more.
  const planOne = recurPlan.length === 1 ? recurPlan[0] : null
  const planMany = recurPlan.length > 1
  const onePrice = planOne ? priceAt(planOne.date, planOne.time, planMinutes) : null
  const bookingPriceSingle = bookingPrice
  const bookingCostSingle = bookingCost
  const basketCoaches = new Set(basket.map(x => x.coachId))
  /** A plan split into its fixed classes (one line each) and its single
   *  lessons, so a ten-week class reads as one thing and not as ten chips. */
  function splitPlan(plan: PlanSlot[]) {
    const groups = new Map<string, PlanSlot[]>()
    const singles: PlanSlot[] = []
    for (const x of plan) {
      if (x.fixed) groups.set(x.fixed, [...(groups.get(x.fixed) || []), x])
      else singles.push(x)
    }
    const loc = locale === 'en' ? 'en-US' : locale
    const lines = [...groups].map(([key, g]) => ({
      key,
      // The class's coach is the one in its key; weeks with another coach are
      // counted after it (owner, 2026-11-02).
      text: t('booking.recur.fixedLine', {
        weekday: fmtDate(new Date(g[0].date + 'T00:00:00'), loc, { weekday: 'long' }),
        time: g[0].label, coach: coachName(key.split('|')[2] || '') || g[0].coachName || '',
        date: fmtDate(new Date(g[0].date + 'T00:00:00'), loc, { month: '2-digit', day: '2-digit' }),
        n: g.length,
      }),
      points: g.reduce((a, x) => a + x.points, 0),
      subs: g.filter(x => x.coachId !== key.split('|')[2]).length,
    })).map(l => ({ ...l, text: l.subs > 0 ? `${l.text}${t('booking.recur.withSubs', { n: l.subs })}` : l.text }))
    return { lines, singles }
  }
  const basketSplit = splitPlan(basket)
  /** Open a fixed class in the basket again, on its own weekday, time and
   *  coach, with its dates ticked, so the family can change them; 就選這 N 堂
   *  puts the new set in its place. */
  function editFixed(key: string) {
    const lessons = [...recurSel.values()].filter(v => v.fixed === key).sort((a, b) => a.date.localeCompare(b.date))
    if (lessons.length === 0) return
    const [dow, time, coachId] = key.split('|')
    const c = coaches.find(x => x.id === coachId)
    if (!c) return
    const start = lessons[0].date, last = lessons[lessons.length - 1].date
    const span = Math.round((new Date(last + 'T00:00:00').getTime() - new Date(start + 'T00:00:00').getTime()) / (7 * 86400000)) + 1
    if (wayFlow && way === 'fixed') setFixedDow(Number(dow))
    setSelectedDate(new Date(start + 'T00:00:00')); setSelectedCoach(c); setSelectedHour(null)
    setSelectedSlot({ time, label: lessons[0].label, available: true, enrolled: 0, max: selectedCourse?.max_students ?? 1, within24h: isWithin24Hours(start, time) })
    setFixedOnly(false); setRecurMsg('')
    toPanel.current = true
    openFixed(start, time, coachId, Math.max(FIXED_WEEKS_STEP, Math.ceil(span / FIXED_WEEKS_STEP) * FIXED_WEEKS_STEP),
      new Set(lessons.filter(v => v.coachId === coachId).map(v => slotKey(v.date, time, coachId))), planMinutes,
      new Map(lessons.filter(v => v.coachId !== coachId).map(v => [v.date, v.coachId] as [string, string])))
  }
  const planSplit = splitPlan(recurPlan)
  // The plan's lessons a voucher pays for, and what is left to pay in points.
  const recurCover = voucherCover(recurPlan, planMinutes)
  const recurCoverAll = voucherCover(recurPlan, planMinutes, true)
  const recurGross = recurPlan.reduce((a, x) => a + x.points, 0)
  const recurSaved = recurPlan.reduce((a, x) => a + (recurCover.has(lessonKey(x)) ? x.points : 0), 0)
  const recurTotal = recurGross - recurSaved
  // How many lessons on this screen a voucher could pay for, switch on or off.
  const voucherCould = recurPlan.length > 0 ? recurCoverAll.size : (selectedHour && hourVoucherFits ? 1 : 0)
  const voucherUsing = recurPlan.length > 0 ? recurCover.size : (selectedHour && hourCovered ? 1 : 0)
  // The undiscounted figure, so the batch can show what the discounts took off.
  const recurBase = recurPlan.reduce((a, x) => {
    const pr = priceAt(x.date, x.time, planMinutes)
    return a + (pr ? pr.base * pr.seats : x.points)
  }, 0)

  /* What the shortcut would tick, in order, stopping at the balance. Dates
     already in the basket are not counted twice. */
  // Dates already in the basket are dropped BEFORE the range is applied, so
  // "4 weeks" means four MORE lessons. Counting the one the parent just ticked
  // as one of the four would quietly hand them three.
  // Every open date for this slot, INCLUDING the one the parent just ticked.
  // Leaving that one out made the grid start a week late and turned every
  // number in the panel into "more than you already have", which is not what
  // a list headed "every Wednesday 10:20" looks like it is saying.
  const recurCandidates = (recurOpen && selectedSlot)
    ? recurList.filter((c: any) => c.status === 'ok')
    : []
  // So the panel now owns this slot's dates outright, and its arithmetic is:
  // what the REST of the basket costs, plus whatever is ticked here.
  // slotKeys are the panel's date|time pairs, coach-free on purpose: accepting
  // the panel replaces whatever the basket holds at those dates and times.
  const slotKeys = new Set([...recurCandidates.map((c: any) => c.date), ...subSel.keys()].map(d => `${d}|${selectedSlot?.time ?? ''}`))
  // planMinutes, not 30 (found 2026-10-05) -- see basketTotal.
  // Every week, the panel's class replaces the basket (one fixed class at a
  // time, owner 2026-11-02), so nothing else is counted against the wallet.
  const otherTotal = fixedPath ? 0 : dueOf(basket.filter(x => !slotKeys.has(`${x.date}|${x.time}`)), planMinutes)
  const chosen = (() => {
    const out = new Map<string, number>()
    if (!selectedSlot) return out
    for (const c of recurCandidates) {
      const key = slotKey(c.date, selectedSlot.time, selectedCoach?.id ?? '')
      if (ghostSel.has(key)) out.set(key, recurQuote.get(c.date) ?? 0)
    }
    // A taken week moved to another coach is one of the class's lessons too.
    for (const [d, cid] of subSel) out.set(slotKey(d, selectedSlot.time, cid), recurQuote.get(d) ?? 0)
    return out
  })()
  const chosenTotal = [...chosen.values()].reduce((a, n) => a + n, 0)
  // The calendar's dashed overlay is a proposal, so it covers only the dates
  // not already in the basket -- those cells are solid up there already.
  const ghost = new Map([...chosen].filter(([k]) => !recurSel.has(k)))
  // What the grid draws: the open dates plus the weeks the coach is off.
  const recurShown = (recurOpen && selectedSlot)
    // Every week, the ones its coach cannot take too: drawn closed, and
    // another coach may be chosen for them (owner, 2026-11-02, version A).
    ? recurList.filter((c: any) => c.status !== 'too_soon')
    : []
  // The first ten open dates, priced: the least a fixed class here can cost.
  const tenCost = recurCandidates.length >= FIXED_CLASS_MIN_LESSONS
    ? recurCandidates.slice(0, FIXED_CLASS_MIN_LESSONS).reduce((a: number, c: any) => a + (recurQuote.get(c.date) ?? 0), 0)
    : 0


  /** Add or remove one group lesson. The desktop cell and the phone row are two
   *  ways of pressing the same thing, so they must not drift apart. */
  function toggleSlot(ds: string, dt: Date, sl: any) {
    if (sl.full || sl.already_booked) return
    if (singlePath && ds > singleMax) { setLockSheet(ds); return }
    const c = coaches.find(x => x.id === sl.coach_id)
    if (!c) return
    const key = slotKey(ds, sl.time, c.id)
    const cost = priceAt(ds, sl.time, 30)?.charged ?? 0
    // The slot is also remembered as "the one on screen", so the repeat-weekly
    // shortcut knows which weekday and hour it is being asked to repeat.
    setSelectedDate(dt)
    setSelectedCoach(c)
    setSelectedSlot({ time: sl.time, label: formatTime(sl.time), available: true, enrolled: sl.enrolled, max: sl.max, session_id: sl.session_id, within24h: isWithin24Hours(ds, sl.time) })
    setRecurOpen(false); setRecurMsg('')
    // A make-up or a reschedule is one lesson: the tick replaces the last.
    // A reschedule then goes through the single-lesson path that MOVES the
    // booking -- through the basket it was booked as a new lesson (charged,
    // or paid with a voucher) and the old one stayed (found 2026-10-03).
    if (makeUp || isReschedule) {
      setRecurSel(new Map([[key, { date: ds, time: sl.time, label: formatTime(sl.time), points: 0, coachId: c.id, coachName: c.first_name }]]))
      return
    }
    if (ds > singleMax) { setFixedOnly(true); openFixed(ds, sl.time, c.id); return }
    setFixedOnly(false)
    setRecurSel(prev => {
      const n = new Map(prev)
      if (n.has(key)) { n.delete(key); return n }
      // Another coach's class at the same date and time: one swimmer cannot be
      // in both, so this one replaces it (the old coach-free key did this by
      // accident, and also un-ticked the other cell -- found 2026-10-05).
      for (const [k, v] of prev) if (v.date === ds && v.time === sl.time) n.delete(k)
      if (dueOf([...n.values(), { date: ds, time: sl.time, label: '', points: cost, coachId: c.id }], 30) > balance) return prev
      n.set(key, { date: ds, time: sl.time, label: formatTime(sl.time), points: cost, coachId: c.id, coachName: c.first_name })
      return n
    })
  }
  /** A 60-minute basket: the hour list adds singles to it once a fixed class
   *  is in. The basket books through the recurring route, which takes one
   *  coach per lesson, so a relay hour (two coaches) cannot join it. One
   *  private lesson per day, as everywhere else in the basket. */
  const hourBasket = hourFixedFlow && recurSel.size > 0
  function addHourToBasket(h: any) {
    if (!selectedDate) return
    const ds = localDs(selectedDate)
    const solo = (h.pick && !h.pick.relay ? h.pick : null) || (h.opts || []).find((x: any) => !x.relay && x.coach1_id === x.coach2_id)
    setRecurMsg('')
    // The hour list has one cell per time, whichever coach: look the basket up
    // by date and time (keys now carry the coach -- found 2026-10-05).
    const had = basketAt(ds, h.start_time)
    if (had?.fixed) return
    if (had) { const hk = slotKey(had.date, had.time, had.coachId); setRecurSel(prev => { const n = new Map(prev); n.delete(hk); return n }); return }
    if (!solo) { setRecurMsg(t('booking.recur.err.relayHour')); return }
    const key = slotKey(ds, h.start_time, solo.coach1_id)
    if (ds > singleMax) { setRecurMsg(t('booking.recur.err.hourTooFar')); return }
    if ([...recurSel.values()].some(x => x.date === ds)) { setRecurMsg(t('booking.recur.err.hourSameDay')); return }
    const pts = Number(h.points) || 0
    const item = { date: ds, time: h.start_time, label: `${formatTime(h.start_time)} – ${formatTime(h.end_time)}`, points: pts, coachId: solo.coach1_id, coachName: coachName(solo.coach1_id) }
    if (dueOf([...recurSel.values(), item], 60) > balance) { setRecurMsg(t('booking.short.body', { have: have(), need: nf(dueOf([...recurSel.values(), item], 60)) })); return }
    setRecurSel(prev => new Map(prev).set(key, item))
  }


  /** Saves what is chosen so far before "Buy points" leaves the page
   *  (takeResume / restoreResume put it back). */
  function saveResume() {
    if (!selectedStudent || isReschedule || makeUp || isTrial) return
    const snap: ResumeSnap = {
      v: 1, at: Date.now(), step,
      studentId: selectedStudent.id,
      student2: selectedStudent2 ? { ...selectedStudent2 } : null,
      courseId: selectedCourse?.id ?? null,
      lessonLength, coachFilter, payWithVouchers,
      date: selectedDate ? localDs(selectedDate) : null,
      coachId: selectedCoach?.id ?? null,
      slot: selectedSlot, hour: selectedHour,
      basket: [...recurSel.entries()],
      plan: recurPlan,
      fixed: recurOpen && selectedSlot && selectedCoach
        ? { start: fixedStart, weeks: fixedWeeks, ghost: [...ghostSel], only: fixedOnly } : null,
      location: location ?? null,
      way, fixedDow,
    }
    try { window.sessionStorage.setItem(RESUME_KEY, JSON.stringify(snap)); savedResumeRef.current = true } catch {}
  }

  /* Leaving the booking for another tab of the app keeps what was chosen:
     back on 預約 it is all there again (50-role test, 2026-11-05: it started
     over). Not after the booking is made, and only once a course is chosen. */
  const keepOnLeave = useRef<() => void>(() => {})
  useEffect(() => {
    // Not on the way to Stripe: that page is left on purpose.
    keepOnLeave.current = () => { if (!success && !toStripeRef.current && step >= 2 && selectedCourse && appLook()) saveResume() }
  })
  useEffect(() => () => keepOnLeave.current(), [])
  // A reload, or the phone closing the app in the background, never
  // unmounts: kept on the way out too (14-role test 2, J101).
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') keepOnLeave.current() }
    const leave = () => keepOnLeave.current()
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hide)
    return () => { window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', hide) }
  }, [])

  /** Puts a saved booking back (see takeResume). Only what still exists comes
   *  back: a swimmer, course or coach no longer on the account is dropped,
   *  and so is any time now inside the lead time. Everything is re-checked
   *  when the family confirms, as always. Uses only setters and refs, so the
   *  first render's copy (init calls it) is safe. */
  function restoreResume(r: ResumeSnap, studs: Student[], cts: CourseType[], coachs: Coach[]) {
    const s1 = studs.find(x => x.id === r.studentId)
    if (!s1) return
    // Back on the pool the basket was chosen at, not the swimmer's usual one.
    if (typeof r.location === 'string' && r.location) resumeLocRef.current = r.location
    setSelectedStudent(s1)
    const ct = r.courseId ? cts.find(c => c.id === r.courseId) : null
    if (!ct) { setStep(1); return }
    const p2 = r.student2
    const s2 = !p2 ? null : (p2 as PartnerStudent).isPartner ? p2 : (studs.find(x => x.id === p2.id) || null)
    setSelectedCourse(ct)
    if (s2) setSelectedStudent2(s2)
    setLessonLength(r.lessonLength === 60 ? 60 : 30)
    setPayWithVouchers(r.payWithVouchers !== false)
    // Short of points on the course step: back on it, and on to the times by
    // itself once the new balance covers the course (the advance effect).
    if (!(r.step >= 3) || (ct.slug === '1on2' && !s2)) { advanceRef.current = true; setStep(1); return }
    const live = (x: PlanSlot | null | undefined) => !!x && typeof x.date === 'string' && typeof x.time === 'string' && meetsLeadTime(x.date, x.time)
    setRecurSel(new Map<string, PlanSlot>((Array.isArray(r.basket) ? r.basket : []).filter(e => Array.isArray(e) && live(e[1]))))
    if (typeof r.coachFilter === 'string') { setCoachFilter(r.coachFilter); if (r.coachFilter !== 'any') coachRestoredRef.current = true }
    const coach = r.coachId ? coachs.find(c => c.id === r.coachId) || null : null
    const ds = typeof r.date === 'string' && r.date >= getTodayLA() ? r.date : null
    if (ds) {
      const d = new Date(ds + 'T00:00:00')
      setSelectedDate(d); setCalYear(d.getFullYear()); setCalMonth(d.getMonth())
      if (coach) setSelectedCoach(coach)
      if (r.slot && typeof r.slot.time === 'string' && meetsLeadTime(ds, r.slot.time)) {
        setSelectedSlot(r.slot)
        if (r.hour) pendingHourRef.current = r.hour
        if (r.fixed && coach) pendingFixedRef.current = {
          start: r.fixed.start, time: r.slot.time, coachId: coach.id, weeks: Number(r.fixed.weeks) || FIXED_WEEKS_STEP,
          ghost: new Set<string>(Array.isArray(r.fixed.ghost) ? r.fixed.ghost : []), only: !!r.fixed.only,
        }
      }
    }
    // Back on the same path: a snapshot from before BK15 had a fixed-class
    // panel open (every week) or was picking singles.
    setWay(r.way === 'fixed' || r.way === 'single' ? r.way : r.fixed ? 'fixed' : 'single')
    setFixedDow(typeof r.fixedDow === 'number' ? r.fixedDow : ds ? new Date(ds + 'T00:00:00').getDay() : null)
    const plan = (Array.isArray(r.plan) ? r.plan : []).filter(live)
    if (r.step === 4 && plan.length > 0) { setRecurPlan(plan); setStep(4) } else setStep(3)
  }

  // Every "you cannot pay for this" notice offers the same way out.
  // It names the class and how many points are missing, so the top-up opens
  // on that class and says so (20-role test: always 1-on-1 × 10).
  const buyHref = () => {
    const slug = selectedCourse?.slug
    const cost = recurPlan.length > 0 ? recurTotal : (bookingCost || cheapestFor(slug, paidSeats, isHourLesson ? 60 : 30))
    const short = Math.max(0, Math.ceil(cost - balance))
    const q = new URLSearchParams()
    if (slug === '1on1' || slug === '1on2' || slug === '1on4') q.set('course', slug)
    if (short > 0) q.set('short', String(short))
    const qs = q.toString()
    return '/plans' + (qs ? '?' + qs : '') + '#buy'
  }
  const BuyPointsLink = ({ label }: { label: string }) => (
    <a href={buyHref()} onClick={saveResume}
      style={{ display: 'inline-block', marginTop: '10px', padding: '9px 18px', borderRadius: '8px', background: AMBER, color: NAVY, fontSize: '13px', fontWeight: 700, textDecoration: 'none' }}>
      {label}
    </a>
  )

  /** The gold "58 pts" with the struck-out list price beside it. Without the
   *  original the discount may as well not have happened, so it is shown
   *  wherever a discounted price is. */
  /* A time's own price only when it differs from the lesson's usual one
     (the course card already says "65 點") in the two time grids (onlyOff):
     repeating it under every time made each cell three lines (owner,
     2026-11-01: too tall). The group-class rows keep theirs. */
  const PriceTag = ({ price, dim = false, onlyOff = false }: { price: PriceBreakdown; dim?: boolean; onlyOff?: boolean }) => {
    const full = price.base * price.seats
    if (onlyOff && price.charged === full) return null
    return (
      <span style={{ display: 'block', fontSize: '12px', marginTop: '3px', fontVariantNumeric: 'tabular-nums', color: dim ? '#9aa6ba' : GOLD }}>
        {price.charged < full && (
          <span style={{ textDecoration: 'line-through', color: '#56647d', marginRight: '4px' }}>{full}</span>
        )}
        {t('points.unit', { n: nf(price.charged) })}
      </span>
    )
  }

  const needsAssessment = !!selectedStudent && selectedStudent.current_level == null

  // The whole term goes to the server in one call: a mid-way failure there
  // cannot leave a family with half a term booked and half their credits gone.
  async function confirmRecurring() {
    // The basket carries its own coaches; a highlighted time is not needed.
    // Requiring one made Confirm do nothing after tapping another day just
    // to look (found 2026-10-03).
    if (!selectedStudent || recurPlan.length === 0) return
    setSubmitting(true)
    // A server failure or no answer cannot say whether the lessons were
    // booked: look at the schedule first (14-role test 2, J69, J70).
    const unsure = (key: string) => {
      setNotice(t(key)); setNoticeCheck(true); setSubmitting(false)
      reloadWallet(); setSlotsRefresh(n => n + 1)
    }
    try {
      const res = await fetch('/api/bookings/recurring', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          action: 'commit', student_id: selectedStudent.id, coach_id: recurPlan[0]?.coachId || selectedCoach?.id,
          student2_id: siblingPair ? selectedStudent2!.id : null,
          course_slug: selectedCourse?.slug ?? '1on4', minutes: planMinutes,
          slots: recurPlan.map(x => ({ date: x.date, start_time: x.time, coach_id: x.coachId, fixed: x.fixed })),
          voucher_id: makeUp?.id ?? null,
          use_vouchers: !makeUp && payWithVouchers,
        }),
      })
      const j = await res.json().catch(() => null)
      if (res.status >= 500 || !j) { unsure('booking.err.unsureCheck'); return }
      // Too few weeks of a fixed class left because some were taken between
      // choosing and confirming. The reply names them: drop them from the
      // basket, read the calendar again and say which weeks, then go back to
      // the times. It used to say only "some weeks were taken" and keep them
      // in the basket, so confirming again failed the same way (found
      // 2026-10-08).
      if (!res.ok && j.error === 'FIXED_TOO_FEW' && Array.isArray(j.skipped) && j.skipped.length > 0) {
        const gone = new Set<string>(j.skipped.map((x: any) => `${x.date}|${String(x.start_time || '').slice(0, 5)}`))
        setRecurSel(prev => new Map([...prev].filter(([, v]) => !gone.has(`${v.date}|${v.time.slice(0, 5)}`))))
        setRecurPlan([]); setSelectedSlot(null)
        setSlotsRefresh(n => n + 1)
        const dates = [...new Set<string>(j.skipped.map((x: any) => String(x.date)))].sort()
          .map(d => fmtDate(new Date(d + 'T12:00:00Z'), dateTag(locale), { month: 'numeric', day: 'numeric', timeZone: 'UTC' }))
        const need = Number(j.need) || 0, have = Number(j.have) || 0
        setNotice(t('booking.recur.err.fixedTaken', { dates: dates.join(', '), need, n: Math.max(1, need - have) }))
        setStep(3); setSubmitting(false); return
      }
      if (!res.ok) { setNotice(tErrOf(j, planMany ? 'booking.recur.err.commit' : 'booking.err.bookingFailed')); setSubmitting(false); return }
      // Every time was taken between choosing and confirming: nothing was
      // booked, charged or spent. This used to land on a ✅ "0 lessons
      // booked!" card listing the dates (found 2026-10-03).
      if (j.booked === 0) {
        const why: string[] = (j.skipped || []).map((x: any) => x.reason)
        setNotice(why.length > 0 && why.every(r => r === 'conflict')
          ? t('booking.recur.err.noneBookedBusy') : t('booking.recur.err.noneBooked'))
        setRecurPlan([]); setRecurSel(new Map()); setSelectedSlot(null)
        setSlotsRefresh(n => n + 1)
        setStep(3); setSubmitting(false); return
      }
      // The success card lists only what was booked, not what was skipped.
      if (Array.isArray(j.booked_slots)) {
        const got = new Set(j.booked_slots.map((x: any) => `${x.date}|${String(x.start_time || '').slice(0, 5)}`))
        setRecurPlan(prev => prev.filter(x => got.has(`${x.date}|${x.time.slice(0, 5)}`)))
      }
      setRecurBooked(j.booked ?? recurPlan.length)
      const asked = new Set(recurPlan.map(x => `${x.date}|${x.time}`))
      setRecurSkipped((j.skipped || []).filter((x: any) => asked.has(`${x.date}|${String(x.start_time || '').slice(0, 5)}`)).length)
      // The basket has been spent. Leaving it filled would offer to book the
      // same lessons again from the success screen.
      setRecurSel(new Map())
      setSlotsRefresh(n => n + 1)
      reloadWallet()
      setSuccess(true)
    } catch (e) { unsure((e as Error)?.name === 'TimeoutError' ? 'booking.err.timeoutUnsure' : 'booking.err.unsureCheck') }
  }

  /* Step 3 -> step 4. With the weekly panel open and dates ticked, the summary
     is about those dates; otherwise it is the single slot, and any stale plan
     has to be dropped or step 4 would confirm a term the visitor backed out of. */
  // With anything in the basket the visitor can go on whether or not a single
  // slot is highlighted -- the basket is the booking now.
  // In a basket flow the basket IS the booking: emptying it must not leave the
  // last tapped time bookable on its own (it went through a route that never
  // applies vouchers -- found 2026-10-03).
  const canContinue = (recurSel.size > 0 && !isReschedule) || (!!selectedSlot && !recurOpen && (!batchFlow || isReschedule))

  const step4At = useRef(0)
  useEffect(() => { if (step === 4) step4At.current = Date.now() }, [step])
  function goToConfirm() {
    if (recurSel.size > 0 && !isReschedule) { setRecurPlan(basket); setRecurOpen(false); setStep(4); return }
    if (!selectedSlot || (batchFlow && !isReschedule)) return
    setRecurPlan([])
    setStep(4)
  }

  // Every path below awaited fetch with no catch: a dropped connection left
  // the button on "Booking..." for good, with no word on whether the lesson
  // went through (found 2026-10-07). The server may have booked and charged
  // already, so the family is sent to check before trying again, and the
  // wallet is re-read so the balance shows what happened.
  async function handleConfirm() {
    if (arrearsBlocks) return
    // Arrived on this step a moment ago: a second tap of 繼續, not a decision.
    if (Date.now() - step4At.current < 450) return
    try {
      await confirmBooking()
    } catch (e) {
      // Given up after 30 seconds, or no answer: it may have gone through.
      unsureBooked((e as Error)?.name === 'TimeoutError' ? 'booking.err.timeoutUnsure' : 'booking.err.networkCheck')
    }
  }
  /* A server failure (5xx) or no answer cannot say whether the lesson was
     booked or moved: look at the schedule first, never "failed, try again"
     (20-role test, 2026-12-01: the single, hour, move and assessment paths
     still said so; the weekly path already did this). */
  function unsureBooked(key = 'booking.err.unsureCheck') {
    setNotice(t(key)); setNoticeCheck(true); setSubmitting(false)
    reloadWallet(); setSlotsRefresh(n => n + 1)
  }
  const WAIT = () => AbortSignal.timeout(30000)

  async function confirmBooking() {
    if (recurPlan.length > 0) return confirmRecurring()
    if (!selectedStudent || !selectedCourse || !selectedCoach || !selectedDate || !selectedSlot || !parentId) return
    setSubmitting(true)

    const dateStr = localDs(selectedDate)
    const startTime = selectedSlot.time

    if (isTrial && trialHasCredit) {
      const res = await fetch('/api/bookings/trial-credit-book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: WAIT(),
        body: JSON.stringify({
          studentId: selectedStudent.id,
          coachId: selectedCoach.id,
          date: dateStr,
          time: startTime,
        }),
      })
      if (res.status >= 500) { unsureBooked(); return }
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        setNotice(tErr(j.error, 'booking.err.couldNotBook'))
        setSubmitting(false)
        return
      }
      window.location.href = '/dashboard'
      return
    }
    if (isTrial) {
      const res = await fetch('/api/stripe/trial-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: selectedStudent.id,
          coachId: selectedCoach.id,
          date: dateStr,
          time: startTime,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.url) {
        setNotice(tErr(j.error, 'booking.err.couldNotPay'))
        setSubmitting(false)
        return
      }
      toStripeRef.current = true
      await openPayment(j.url)
      return
    }
    const rbId = rescheduleBookingIdRef.current || rescheduleBookingId
    const partnerBId = reschedulePartnerBookingIdRef.current

    // 1-on-2 partner reschedule: server resolves the session, then reschedule-partner API moves both bookings
    if (rbId && partnerBId) {
      const r = await fetch('/api/bookings/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: WAIT(),
        body: JSON.stringify({
          partner_reschedule: true,
          course_type_id: selectedCourse.id,
          coach_id: selectedCoach.id,
          session_date: dateStr,
          start_time: startTime,
        }),
      })
      const rj = await r.json().catch(() => ({}))
      if (!r.ok || !rj.session_id) { setNotice(tErr(rj.error, 'booking.err.slotGone')); setSubmitting(false); return }
      const res = await fetch('/api/bookings/reschedule-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: WAIT(),
        body: JSON.stringify({ booking_id: rbId, new_session_id: rj.session_id }),
      })
      if (res.status >= 500) { unsureBooked(); return }
      if (!res.ok) { const ej = await res.json().catch(() => ({})); setNotice(tErr(ej.error, 'booking.err.rescheduleFailed')); setSubmitting(false); return }
      setIsPartnerBookingSuccess(true)
      setSuccess(true)
      setSubmitting(false)
      return
    }

    if (selectedHour) {
      const rGroup = rescheduleGroupIdRef.current
      const hr = await fetch('/api/bookings/hour', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: WAIT(),
        body: JSON.stringify(rGroup
          ? { action: 'reschedule', course_slug: selectedCourse?.slug, lesson_group_id: rGroup, student_id: selectedStudent.id, session_date: dateStr,
              start_time: selectedHour.start_time, coach1_id: selectedHour.coach1_id, coach2_id: selectedHour.coach2_id }
          : { action: 'book', course_slug: selectedCourse?.slug, student_id: selectedStudent.id, voucher_id: makeUp?.id ?? null,
              use_vouchers: !makeUp && payWithVouchers,
              student2_id: (selectedStudent2 && !(selectedStudent2 as any).isPartner) ? selectedStudent2.id : null,
              // Cross-account: the other family is INVITED, not charged. Same
              // shape create/route.ts sends for a 30-minute partner booking.
              partner: (selectedStudent2 && (selectedStudent2 as any).isPartner) ? {
                parent_id: (selectedStudent2 as any).partnerParentId,
                student_id: selectedStudent2.id,
                partnership_id: (selectedStudent2 as any).partnershipId || null,
                student_name: selectedStudent2.full_name,
              } : null,
              session_date: dateStr,
              start_time: selectedHour.start_time, coach1_id: selectedHour.coach1_id, coach2_id: selectedHour.coach2_id }),
      })
      if (hr.status >= 500) { unsureBooked(); return }
      const hj = await hr.json().catch(() => ({}))
      if (!hr.ok) { setNotice(tErr(hj.error, 'booking.err.bookingFailed')); setSubmitting(false); return }
      setSubmitting(false)
      // A cross-account hour is only PENDING until the other family confirms,
      // so show the invitation screen rather than "Lesson Booked".
      setIsPartnerBookingSuccess(!!hj?.pending_partner)
      setSuccess(true)
      return
    }

    const ps2 = selectedCourse.slug === '1on2' && selectedStudent2 && (selectedStudent2 as any).isPartner === true
      ? (selectedStudent2 as PartnerStudent) : null

    const res = await fetch('/api/bookings/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: WAIT(),
      body: JSON.stringify({
        course_type_id: selectedCourse.id,
        coach_id: selectedCoach.id,
        session_date: dateStr,
        start_time: startTime,
        student_id: selectedStudent.id,
        student2_id: !ps2 && selectedCourse.slug === '1on2' && selectedStudent2 ? selectedStudent2.id : null,
        partner: ps2 ? {
          parent_id: ps2.partnerParentId,
          student_id: ps2.id,
          partnership_id: ps2.partnershipId || null,
          student_name: ps2.full_name,
        } : null,
        reschedule_booking_id: rbId || null,
      }),
    })
    if (res.status >= 500) { unsureBooked(); return }
    const j = await res.json().catch(() => ({}))
    if (!res.ok) {
      setNotice(tErrOf(j, 'booking.err.bookingFailed'))
      setSubmitting(false)
      return
    }

    setSubmitting(false)
    reloadWallet()
    setIsPartnerBookingSuccess(!!ps2)
    setSuccess(true)
  }

  function getDaysInMonth(y: number, m: number) { return new Date(y, m + 1, 0).getDate() }
  function getFirstDayOfMonth(y: number, m: number) { return new Date(y, m, 1).getDay() }

  // Month paging for the private calendar: arrows, a two-finger sideways swipe
  // on a trackpad, or a finger swipe on a phone all go through shiftMonth.
  // Months before this one, and past the 60-day booking window, are not offered.
  const calIndex = calYear * 12 + calMonth
  const nowIndex = today.getFullYear() * 12 + today.getMonth()
  const lastBookable = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 60)
  // With a voucher the months are its own: from the month it opens to the month it expires.
  const ymIndex = (ds: string) => { const [y, m] = ds.split('-').map(Number); return y * 12 + m - 1 }
  const firstIndex = makeUp?.usableFrom ? Math.max(nowIndex, ymIndex(makeUp.usableFrom)) : nowIndex
  const lastIndex = makeUp ? ymIndex(makeUp.expiresOn) : lastBookable.getFullYear() * 12 + lastBookable.getMonth()
  const canPrevMonth = calIndex > firstIndex
  const canNextMonth = calIndex < lastIndex
  const calSkip = (calYear === today.getFullYear() && calMonth === today.getMonth())
    ? Math.max(0, today.getDate() - today.getDay() - 1) : 0
  /* A voucher's dates are a few weeks at most, so its calendar is one run of
     days from the first usable date to the expiry, on one page -- no month
     arrows to find the rest (owner, 2026-10-03). */
  const voucherRange: { from: Date; to: Date } | null = makeUp ? {
    from: makeUp.usableFrom && makeUp.usableFrom > localDs(today) ? new Date(makeUp.usableFrom + 'T00:00:00') : new Date(today.getFullYear(), today.getMonth(), today.getDate()),
    to: new Date(makeUp.expiresOn + 'T00:00:00'),
  } : null
  const calCells: (Date | null)[] = (() => {
    const out: (Date | null)[] = []
    if (voucherRange) {
      const { from, to } = voucherRange
      const start = new Date(from.getFullYear(), from.getMonth(), from.getDate() - from.getDay())
      const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + (6 - to.getDay()))
      for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) out.push(d < from || d > to ? null : new Date(d))
      return out
    }
    for (let k = 0; k < (calSkip ? 0 : getFirstDayOfMonth(calYear, calMonth)); k++) out.push(null)
    for (let d = calSkip; d < getDaysInMonth(calYear, calMonth); d++) out.push(new Date(calYear, calMonth, d + 1))
    return out
  })()
  /** True when a voucher's calendar has no day left to book. */
  function voucherMonthEmpty(): boolean {
    if (!makeUp || !privateFlow || !openings) return false
    for (const date of calCells) {
      if (!date) continue
      if (!isDateAvailable(date)) continue
      const ds = localDs(date)
      if ((lessonLength === 60 ? coachesOnForHour(ds) : coachesOn(ds)).length > 0) return false
    }
    return true
  }
  function shiftMonth(d: 1 | -1) {
    if (voucherRange) return
    if (d < 0 ? !canPrevMonth : !canNextMonth) return
    const n = calIndex + d
    setCalSlide(d > 0 ? 'l' : 'r')
    setCalYear(Math.floor(n / 12)); setCalMonth(n % 12)
  }
  shiftMonthRef.current = shiftMonth


  /** A make-up's date must sit inside its voucher's dates: up to the expiry,
   *  and for a leave voucher no earlier than 14 days before the missed lesson. */
  /** A reschedule moves a single lesson, which stays inside the 14-day
   *  window; its price was paid already, so points never grey a time out. */
  function rescheduleDateOk(ds: string): boolean {
    return !isReschedule || ds <= singleMax
  }
  function makeUpDateOk(ds: string): boolean {
    return !makeUp || (ds <= makeUp.expiresOn && (!makeUp.usableFrom || ds >= makeUp.usableFrom))
  }
  function isDateAvailable(date: Date): boolean {
    const todayMidnight = new Date(today)
    todayMidnight.setHours(0, 0, 0, 0)
    if (date < todayMidnight) return false
    // A make-up may be booked on any date its voucher covers, wherever that falls.
    if (makeUp) return makeUpDateOk(localDs(date))
    const maxDate = new Date(today)
    // A batch-capable course shows 60 days, because a fixed class can start on
    // any of them; a date past the single-lesson window then opens the fixed
    // class instead of booking a single. Everything else here IS a single
    // lesson (60 minutes, a cross-family 1-on-2, a reschedule), so it stops at
    // the window. The assessment keeps its own 60 days.
    maxDate.setDate(maxDate.getDate() + ((batchFlow || isTrial) ? 60 : SINGLE_DAYS))
    if (date > maxDate) return false
    return true
  }

  function isToday(date: Date): boolean {
    const todayMidnight = new Date(today)
    todayMidnight.setHours(0, 0, 0, 0)
    const dateMidnight = new Date(date)
    dateMidnight.setHours(0, 0, 0, 0)
    return dateMidnight.getTime() === todayMidnight.getTime()
  }

  /* The Android back button steps back through the booking (owner,
     2026-11-04, 問題 14): the page keeps its steps in one address, so the
     app would otherwise leave it altogether (lib/app-back.ts). */
  const appBack = useRef<() => boolean>(() => false)
  // In the app this tab stays loaded behind the others: while another tab
  // is on screen the back button is not this page's (20-role test: it
  // stepped the hidden booking back, or jumped sideways in history).
  const activeRef = useRef(true)
  activeRef.current = panel?.active ?? true
  appBack.current = () => {
    if (!activeRef.current) return false
    // Sending: the on-screen 上一步 is locked, and so is the back button.
    if (submitting) return true
    // Done: back leaves the page (to 首頁, the tab's way back), never steps
    // "into" a booking that has been made -- it emptied the success card
    // one press at a time (50-role test, 2026-11-05).
    if (success) return false
    // A move or a make-up started from 課表 or 我的: one step back, then home
    // to where it came from, the chosen time kept (50-role test, 2026-11-05).
    if (isReschedule || makeUp) {
      if (step === 4) { setStep(3); return true }
      if (window.history.length > 1) { window.history.back(); return true }
      router.push(isReschedule ? '/dashboard/schedule' : '/dashboard/me'); return true
    }
    // Several children: FamilyBooking steps back through its own steps.
    if (siblingMode) return false
    if (step === 4) { setStep(3); setRecurPlan([]); return true }
    // Came in from a child's card straight to a paid assessment's times: the
    // course step was never seen, so back is home (14-role test 2, J104).
    if (step === 3 && lockedStudent && isTrial && trialHasCredit) return false
    if (step === 3) {
      // The every-week panel closes first, then the time, then the weekday;
      // only then back to 要怎麼上 (50-role test, 2026-11-05).
      if (wayFlow && way === 'fixed' && recurOpen) { setRecurOpen(false); setSelectedSlot(null); return true }
      if (wayFlow && way === 'fixed' && fixedDow != null) { setFixedDow(null); setSelectedDate(null); setSelectedSlot(null); return true }
      if (wayFlow && way) { resetWay(); return true }
      setStep(1); setSelectedDate(null); setSelectedSlot(null); setRecurOpen(false); setRecurPlan([]); setRecurSel(new Map()); return true
    }
    // A child chosen on the home card skipped 幫誰; back does not show it (J104).
    if (step > 0 && students.length > 1 && !lockedStudent) { changeStudent(); return true }
    return false
  }
  useEffect(() => {
    const on = (e: Event) => { if (appBack.current()) e.preventDefault() }
    window.addEventListener(APP_BACK_EVENT, on)
    return () => window.removeEventListener(APP_BACK_EVENT, on)
  }, [])
  // Each child's next lesson on the first step, so a family sees what is
  // already booked before booking again (owner, 2026-12-18). Read once the
  // children are in; nothing shown if it cannot be read.
  const [nextOf, setNextOf] = useState<Record<string, { date: string; start: string }>>({})
  const kidIds = students.map(s => s.id).join(',')
  useEffect(() => {
    if (!kidIds) return
    let live = true
    ;(async () => {
      try {
        const { data } = await supabase.from('bookings')
          .select('student_id, class_sessions!inner(session_date, start_time)')
          .in('student_id', kidIds.split(',')).eq('status', 'confirmed')
          .gte('class_sessions.session_date', getTodayLA()).limit(300)
          .abortSignal(AbortSignal.timeout(6000))
        type Row = { student_id: string; class_sessions: { session_date: string; start_time: string } | null }
        const now = getTodayLA()
        const out: Record<string, { date: string; start: string }> = {}
        for (const r of (data || []) as unknown as Row[]) {
          const c = r.class_sessions
          if (!c || c.session_date < now) continue
          const key = c.session_date + c.start_time, had = out[r.student_id]
          if (!had || key < had.date + had.start) out[r.student_id] = { date: c.session_date, start: c.start_time }
        }
        if (live) setNextOf(out)
      } catch { /* say nothing */ }
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kidIds])

  if (loading) return (
    // dvh, less the nav spacer above it: 100vh is taller than what Safari
    // shows, so the centre sat well below the middle (found 2026-10-15).
    // The page's shape in grey while the family loads (owner, 2026-12-02):
    // the step bar, the heading and a card per child.
    <div className="msa-fill" style={{ minHeight: 'calc(100dvh - var(--nav-space, 0px))', ...PAGE_BG }}>
      <SkeletonArea style={{ maxWidth: 720, margin: '0 auto', padding: '24px 16px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <Bone w={150} h={30} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
          {[0, 1, 2, 3].map(i => <Bone key={i} h={34} r={99} />)}
        </div>
        <Bone w={110} h={20} style={{ marginTop: 6 }} />
        {[0, 1].map(i => (
          <div key={i} className="sk-card" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 84, boxSizing: 'border-box' }}>
            <Bone w={52} h={52} r={99} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 9 }}>
              <Bone w={i ? '40%' : '52%'} h={16} />
              <Bone w={i ? '30%' : '36%'} h={12} />
            </div>
          </div>
        ))}
      </SkeletonArea>
    </div>
  )

  if (initErr) return (
    <div className="msa-fill" style={{ minHeight: 'calc(100dvh - var(--nav-space, 0px))', ...PAGE_BG, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px' }}>
      <LoadFailed onRetry={() => { setInitErr(false); setLoading(true); setInitTry(n => n + 1) }} />
    </div>
  )

  // The first lesson made (earliest date): what the push screen speaks of.
  const firstMade = recurPlan.length > 0 ? recurPlan.reduce((a, b) => (b.date < a.date ? b : a))
    : selectedDate && selectedSlot ? { date: localDs(selectedDate), time: selectedSlot.time } : null
  if (success) return (
    <div className="msa-fill" style={{ minHeight: 'calc(100dvh - var(--nav-space, 0px))', ...PAGE_BG, display: 'flex', alignItems: 'center', justifyContent: 'center', paddingLeft: '24px', paddingRight: '24px', paddingBottom: '24px' }}>
      {/* In the app: a lesson to be told about, so now is the time to ask about
          push (owner, 2026-12-21). Not for one waiting on the other family. */}
      {!isPartnerBookingSuccess && !isReschedule && firstMade && selectedStudent && (
        <PushAsk booked auto active={panel?.active !== false} look={lookOf(selectedStudent)} onOpenChange={onPushAsk}
          lesson={{ date: firstMade.date, time: firstMade.time, trial: isTrial }} />
      )}
      <div className="msa-done-card" style={{
        background: '#fff', borderRadius: '20px', padding: '48px', boxShadow: '0 16px 40px rgba(18,37,74,0.12)',
        textAlign: 'center', maxWidth: '480px', width: '100%',
        border: `1px solid ${GOLD}30`,
      }}>
        {recurPlan.length > 0 ? (
          <>
            <div style={{ marginBottom: '14px', lineHeight: 0 }}><DoneMark /></div>
            <h2 style={{ fontFamily: FONT_DISPLAY, fontSize: '28px', fontWeight: 900, color: '#16294a', marginBottom: '12px' }}>
              {t('booking.recur.successBooked', { n: recurBooked })}
            </h2>
            <p style={{ fontSize: '15px', color: '#56647d', lineHeight: 1.7, marginBottom: '4px' }}>
              <strong style={{ color: '#16294a' }}>
                {siblingPair ? `${selectedStudent?.full_name} & ${selectedStudent2?.full_name}` : selectedStudent?.full_name}
              </strong> {t(siblingPair ? 'booking.recur.areBookedForN' : 'booking.recur.isBookedForN', { n: recurBooked })}
            </p>
            <p style={{ fontSize: '15px', color: GOLD, fontWeight: 600, marginBottom: '12px' }}>
              {t('booking.success.with', { course: selectedCourse ? tDb(locale, 'course_types', selectedCourse.id, selectedCourse.name) : '', coach: recurPlan.length > 0 ? planCoachLine : (selectedCoach?.first_name || '') })}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'center', marginBottom: '20px' }}>
              {recurPlan.map(x => {
                // A week with another coach: purple with that coach's name,
                // as on the confirm page (owner, 2026-11-02).
                const other = !!x.fixed && x.coachId !== x.fixed.split('|')[2]
                return (
                <span key={x.date + x.time} style={{ fontSize: '13px', fontWeight: other ? 800 : 600, padding: '5px 10px', borderRadius: '6px', background: other ? SUB_COLOR : `${GOLD}18`, border: `1px solid ${other ? SUB_COLOR : `${GOLD}44`}`, color: other ? '#fff' : GOLD }}>
                  {fmtDate(new Date(x.date + 'T00:00:00'), dateLoc, { weekday: 'short', month: 'short', day: 'numeric' })}
                  {/* Always the time: this chip is the only place the success
                      card says when the lesson is. */}
                  {` · ${x.label}`}
                  {other ? ` · ${x.coachName || coaches.find(c => c.id === x.coachId)?.first_name || ''}` : ''}
                </span>
              )})}
            </div>
            {recurSkipped > 0 && (
              <p style={{ fontSize: '14px', color: '#9a5b00', marginBottom: '16px' }}>{t('booking.recur.someSkipped', { m: recurSkipped })}</p>
            )}
            <div style={{
              display: 'flex', alignItems: 'center', gap: '10px',
              background: '#eef4fc', border: '1px solid #c9d8ee',
              borderRadius: '10px', padding: '12px 16px', marginBottom: '24px', textAlign: 'left',
            }}>
              <span style={{ fontSize: '20px', flexShrink: 0, color: '#2050a0' }}><Icon name="mail" /></span>
              <p style={{ fontSize: '14px', color: '#56647d', margin: 0, lineHeight: 1.5 }}>
                {t('booking.success.emailSent')}
              </p>
            </div>
          </>
        ) : isPartnerBookingSuccess ? (
          <>
            <div style={{ fontSize: '48px', marginBottom: '20px', color: '#6d4fc2' }}>⏳</div>
            <h2 style={{ fontFamily: FONT_DISPLAY, fontSize: '28px', fontWeight: 900, color: '#16294a', marginBottom: '12px' }}>
              {/* A move of a shared lesson is a request, not a new invitation:
                  if it is not accepted the lesson simply stays (found 2026-10-07). */}
              {t(isReschedule ? 'booking.success.moveSent' : 'booking.success.invitationSent')}
            </h2>
            <p style={{ fontSize: '15px', color: '#56647d', lineHeight: 1.7, marginBottom: '4px' }}>
              {t(isReschedule ? 'booking.success.moveDesc' : 'booking.success.invitedDesc')}
            </p>
            <p style={{ fontSize: '15px', color: GOLD, fontWeight: 600, marginBottom: '4px' }}>
              {t('booking.success.with', { course: selectedCourse ? tDb(locale, 'course_types', selectedCourse.id, selectedCourse.name) : '', coach: recurPlan.length > 0 ? planCoachLine : (selectedCoach?.first_name || '') })}
            </p>
            <p style={{ fontSize: '15px', color: '#56647d', marginBottom: '20px' }}>
              {t('booking.success.dateAt', { date: (selectedDate ? fmtDate(selectedDate, dateLoc, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : undefined) || '', time: selectedSlot?.label || '' })}
            </p>
            <div style={{
              display: 'flex', alignItems: 'center', gap: '10px',
              background: '#f1edfb', border: '1px solid #d8cdf3',
              borderRadius: '10px', padding: '12px 16px', marginBottom: '24px', textAlign: 'left',
            }}>
              <span style={{ fontSize: '20px', flexShrink: 0, color: '#2050a0' }}><Icon name="bell" /></span>
              <p style={{ fontSize: '14px', color: '#56647d', margin: 0, lineHeight: 1.5 }}>
                {t('booking.success.window.a')}<strong style={{ color: '#16294a' }}>{t('booking.success.window.strong')}</strong>{t(isReschedule ? 'booking.success.moveWindow.b' : 'booking.success.window.b')}
              </p>
            </div>
          </>
        ) : (
          <>
            <div style={{ marginBottom: '14px', lineHeight: 0 }}><DoneMark /></div>
            <h2 style={{ fontFamily: FONT_DISPLAY, fontSize: '28px', fontWeight: 900, color: '#16294a', marginBottom: '12px' }}>
              {isReschedule ? t('booking.success.rescheduled') : t('booking.success.booked')}
            </h2>
            <p style={{ fontSize: '15px', color: '#56647d', lineHeight: 1.7, marginBottom: '4px' }}>
              <strong style={{ color: '#16294a' }}>
                {hourRoster.length > 1
                  ? hourRoster.map((x: any) => x.full_name).join(' & ')
                  : selectedCourse?.slug === '1on2' && pair2
                  ? `${selectedStudent?.full_name} & ${pair2.full_name}`
                  : selectedStudent?.full_name}
              </strong> {t((hourRoster.length > 1 || (selectedCourse?.slug === '1on2' && pair2)) ? 'booking.success.areBookedFor' : 'booking.success.isBookedFor')}
            </p>
            <p style={{ fontSize: '15px', color: GOLD, fontWeight: 600, marginBottom: '4px' }}>
              {t('booking.success.with', { course: selectedCourse ? tDb(locale, 'course_types', selectedCourse.id, selectedCourse.name) : '', coach: recurPlan.length > 0 ? planCoachLine : (selectedCoach?.first_name || '') })}
            </p>
            <p style={{ fontSize: '15px', color: '#56647d', marginBottom: '20px' }}>
              {t('booking.success.dateAt', { date: (selectedDate ? fmtDate(selectedDate, dateLoc, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : undefined) || '', time: selectedSlot?.label || '' })}
            </p>
            <div style={{
              display: 'flex', alignItems: 'center', gap: '10px',
              background: '#eef4fc', border: '1px solid #c9d8ee',
              borderRadius: '10px', padding: '12px 16px', marginBottom: '24px', textAlign: 'left',
            }}>
              <span style={{ fontSize: '20px', flexShrink: 0, color: '#2050a0' }}><Icon name="mail" /></span>
              <p style={{ fontSize: '14px', color: '#56647d', margin: 0, lineHeight: 1.5 }}>
                {t('booking.success.emailSent')}
              </p>
            </div>
          </>
        )}

        {/* What is left, read again after the booking (50-role test, 2026-11-05). */}
        {!isTrial && !isReschedule && !isPartnerBookingSuccess && (
          <p style={{ fontSize: '14px', color: '#16294a', fontWeight: 700, margin: '0 0 16px' }}>{t('booking.success.left', { have: have() })}</p>
        )}
        <Link href="/dashboard" style={{
          display: 'block', padding: '13px 32px',
          background: AMBER, color: NAVY, borderRadius: '8px',
          fontSize: '15px', fontWeight: 800, textDecoration: 'none', marginBottom: '12px',
        }}>
          {/* In the app this is the 首頁 tab, so it says so (50-role test). */}
          {appLook() ? t('booking.success.home') : t('common.backToDashboard')}
        </Link>
        <p style={{ fontSize: '13px', color: '#56647d', margin: 0 }}>
          {t('booking.success.redirecting', { n: countdown })}
        </p>
      </div>
    </div>
  )


  return (
    <div className="msa-fill" style={{ fontFamily: FONT_BODY, ...PAGE_BG, minHeight: '100vh', color: '#16294a' }}>
      <div className="bk-head" style={{ maxWidth: '800px', margin: '0 auto', padding: 'clamp(24px,4vw,40px) clamp(20px,5vw,48px) 0' }}>
        {/* The page's own heading and the way back, where 我的帳戶 and 共同預約
            put theirs -- the dark strip that used to hold them read as a second
            masthead under the floating nav. */}
        {/* The app's top bar has its own way back (components/AppShell). */}
        <Link href="/dashboard" className="msa-web-only" style={{ fontSize: '13.5px', fontWeight: 700, color: GOLD, textDecoration: 'none' }}>
          ← {t('common.backToDashboard')}
        </Link>
        <h1 className="bk-h1" style={{ fontFamily: FONT_DISPLAY, fontSize: 'clamp(28px,3vw,36px)', fontWeight: 900, color: NAVY, margin: '12px 0 0', lineHeight: 1.15 }}>
          {isReschedule ? t('booking.header.reschedule') : makeUp ? t('booking.header.makeUp') : t('booking.header.book')}
        </h1>
      </div>

      <div className="bk-body" style={{ maxWidth: '800px', margin: '0 auto', padding: '24px clamp(20px,5vw,48px) clamp(24px,4vw,48px)' }}>

        {isReschedule && (
          <div style={{ marginBottom: '20px', padding: '14px 18px', background: '#eef4fc', border: '1px solid #c9d8ee', borderRadius: '10px', fontSize: '14px', color: GOLD, display: 'flex', alignItems: 'center', gap: '8px' }}>
            {/* Moving a lesson shared with another family waits on THEIR yes,
                not this parent's (found 2026-10-07). */}
            <Icon name="calendar" /> {t(reschedulePartnerBookingIdRef.current ? 'booking.rescheduleBannerPair' : 'booking.rescheduleBanner')}
          </div>
        )}
        {makeUp && (
          <div style={{ marginBottom: '20px', padding: '14px 18px', background: '#e6f4ee', border: '1px solid #b7e0cc', borderRadius: '10px', fontSize: '14px', color: '#1f7a57', lineHeight: 1.6 }}>
            <Icon name="ticket" /> {t(makeUp.usableFrom && makeUp.usableFrom > localDs(today) ? 'booking.makeUp.bannerWindow' : 'booking.makeUp.banner', {
              names: makeUp.studentNames.join(' & '),
              kind: t('voucher.kind.' + makeUp.courseSlug + (makeUp.courseSlug === '1on1' ? '.' + (makeUp.minutes === 60 ? 60 : 30) : makeUp.courseSlug === '1on2' && makeUp.minutes === 60 ? '.60' : '')),
              date: fmtDate(new Date(makeUp.expiresOn + 'T12:00:00Z'), locale === 'en' ? 'en-US' : locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
              from: makeUp.usableFrom ? fmtDate(new Date(makeUp.usableFrom + 'T12:00:00Z'), locale === 'en' ? 'en-US' : locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '',
            })}
          </div>
        )}

        {/* Once the 學員 line below says who it is (step 1 on), this box
            would say it twice with a second "change" (50-role test,
            2026-11-05): it stays only to say the assessment is paid. */}
        {lockedStudent && selectedStudent && !makeUp && (step < 1 || trialHasCredit) && (
          <div style={{ marginBottom: '20px', padding: '14px 18px', background: '#eef4fc', border: '1px solid #c9d8ee', borderRadius: '10px', fontSize: '14px', color: GOLD, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span><Icon name="bookmark" /> {t('booking.lockedFor')}<strong style={{ color: '#16294a' }}>{selectedStudent.full_name}</strong>{trialHasCredit ? t('booking.assessmentPrepaid') : ''}</span>
            {step < 1 && <button onClick={changeStudent}
              style={{ background: 'none', border: 'none', padding: 0, color: '#56647d', fontSize: '13px', cursor: 'pointer', textDecoration: 'underline' }}>
              {t('booking.changeStudent', { name: selectedStudent.full_name.split(' ')[0] })}
            </button>}
          </div>
        )}

        {/* The pool, chosen before any time is shown: every calendar and list
            below is for this pool only. Only with more than one pool open,
            and once the swimmer is known (their usual pool is the default). */}
        {showLoc && locList.length > 1 && selectedStudent && step < 4 && location !== undefined && (
          <div style={{ marginBottom: '20px' }}>
            <div id="msa-loc-label" style={{ fontSize: '13px', fontWeight: 700, color: '#56647d', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '10px' }}>
              <Icon name="pin" /> {t('booking.loc.title')}
            </div>
            <div role="radiogroup" aria-labelledby="msa-loc-label"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
              {locList.map(l => {
                const on = location === l.id
                return (
                  <button key={l.id} role="radio" aria-checked={on} onClick={() => pickLocation(l.id)}
                    style={{ textAlign: 'left', minHeight: '52px', padding: '10px 16px', borderRadius: '12px', cursor: 'pointer',
                      border: `1.5px solid ${on ? NAVY : '#d3deec'}`, background: on ? NAVY : '#fff', color: on ? '#fff' : '#16294a' }}>
                    <span style={{ display: 'block', fontSize: '15px', fontWeight: 700 }}>{l.name}</span>
                    {l.address && l.address.trim().toLowerCase() !== l.name.trim().toLowerCase() && (
                      <span style={{ display: 'block', fontSize: '12.5px', fontWeight: 500, marginTop: '2px', lineHeight: 1.4, color: on ? '#d6e2f3' : '#56647d' }}>{l.address}</span>
                    )}
                  </button>
                )
              })}
            </div>
            <div style={{ fontSize: '13px', color: '#56647d', marginTop: '6px', lineHeight: 1.5 }}>{t('booking.loc.hint')}</div>
          </div>
        )}

        {/* Where the family is in the booking (owner, 2026-11-01, version 2):
            who, then which lesson, then when. Not for a move or a make-up,
            which start with the lesson already chosen. */}
        {!isReschedule && !makeUp && !siblingMode && (
          <>
          {(() => {
            /* Four steps where "how" is asked (BK15); until the course is
               known, the four most families will see. */
            const all = (selectedCourse ? wayFlow : !isTrial) ? ['who', 'course', 'way', 'time'] : ['who', 'course', 'time']
            // A step answered can be tapped to change it, as its 更改 does
            // (owner, 2026-11-14).
            const go = (i: number) => {
              const k = all[i]
              if (k === 'who') return isReschedule || makeUp || students.length <= 1 ? undefined : changeStudent
              if (k === 'course') return isReschedule || makeUp ? undefined : () => { clearTime(); setStep(1) }
              if (k === 'way') return wayFlow && way ? resetWay : undefined
              return undefined
            }
            return <StepBar steps={all} go={go} at={step === 0 ? 0 : step <= 2 ? 1 : all.length === 4 && askWay ? 2 : all.length - 1} />
          })()}
          </>
        )}

        {/* Not on the confirm step, whose summary card says all of it once
            (owner, 2026-11-04, 問題 7 選項 A). */}
        {step > 0 && step < 4 && selectedStudent && (
          <div ref={doneRef} style={{ marginBottom: '20px' }}>
            <DoneRow label={t('booking.sum.swimmer')} changeLabel={t('booking.change')}
              value={step > 1 && selectedCourse?.slug === '1on2' && pair2 ? joinList(locale, [selectedStudent.full_name, pair2.full_name]) : selectedStudent.full_name}
              onChange={isReschedule || makeUp || students.length <= 1 ? undefined : changeStudent} />
            {step > 1 && selectedCourse && (
              <DoneRow label={t('booking.sum.course')} changeLabel={t('booking.change')}
                value={isTrial ? t('common.assessment') : tDb(locale, 'course_types', selectedCourse.id, selectedCourse.name)}
                onChange={isReschedule || makeUp ? undefined : () => { clearTime(); setStep(1) }} />
            )}
            {step === 3 && wayFlow && way && (
              <DoneRow label={t('booking.sum.way')} changeLabel={t('booking.change')}
                value={t(way === 'fixed' ? 'booking.way.fixed' : 'booking.way.single')} onChange={resetWay} />
            )}
          </div>
        )}

        {siblingMode && (
          <div>
            {showLoc && locList.length > 1 && (
              <div role="radiogroup" aria-label={t('booking.loc.title')} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', marginBottom: '14px' }}>
                {locList.map(l => (
                  <button key={l.id} role="radio" aria-checked={location === l.id} onClick={() => setLocation(l.id)}
                    style={{ minHeight: '48px', padding: '10px 16px', borderRadius: '12px', cursor: 'pointer', fontWeight: 700,
                      border: `1.5px solid ${location === l.id ? NAVY : '#d3deec'}`, background: location === l.id ? NAVY : '#fff', color: location === l.id ? '#fff' : '#16294a' }}>
                    <Icon name="pin" /> {l.name}
                  </button>
                ))}
              </div>
            )}
            <FamilyBooking key={location ?? 'all'} kids={students.filter(s => famTicked.includes(s.id))} courses={courseTypes} location={location ?? null} balance={balance} gift={giftPts}
              face={k => <SwimmerFace look={lookOf(students.find(s => s.id === k.id)!)} size={40} />} look={lookOf(students.find(s => famTicked.includes(s.id))!)} onExit={() => { setSiblingMode(false); pageScrollTo(0) }}
              onPair={() => {
                /* 1-on-2 for the two ticked children (owner, 2026-11-04, 問題 5 選項 A):
                   the page's own 1-on-2 flow, both swimmers already chosen. */
                const [a, b] = students.filter(s => famTicked.includes(s.id))
                const ct = courseTypes.find(c => c.slug === '1on2')
                if (!a || !b || !ct) return
                setSiblingMode(false); setFamTicked([]); clearTime()
                setSelectedStudent(a); setSelectedStudent2(b); setSelectedCourse(ct); setIsTrial(false)
                setStep(1); requestAdvance(); pageScrollTo(0)
              }} />
          </div>
        )}

        {/* Read out once a day's times arrive (J74). */}
        <div aria-live="polite" className="sr-only">
          {step === 3 && selectedDate && !slotsLoading && !slotsError && !groupFlow && !fixedPath
            ? (shownTimeSlots.length > 0 ? t('booking.a11y.timesN', { n: shownTimeSlots.length }) : t('booking.noSlots')) : ''}
        </div>
        {step === 0 && !siblingMode && (() => {
          // Two or more children who can book lessons: each card can be
          // ticked, and two or more ticked book together (owner, 2026-11-03,
          // replacing the 兩個孩子一起訂 box at the bottom). One child, a
          // move or a make-up: a tap still chooses at once.
          const multi = !isReschedule && !makeUp && students.filter(s => s.current_level != null).length >= 2
          const go1 = (s: typeof students[number]) => { if (selectedStudent?.id !== s.id) setSelectedStudent2(null); setSelectedStudent(s); setStep(1) }
          const ticked = students.filter(s => famTicked.includes(s.id))
          return (
          <div>
            <SectionTitle title={t('booking.s1.title')} />
            {multi && <p style={{ margin: '-6px 0 14px', fontSize: '14px', color: '#56647d' }}>{t('fam.pickHint')}</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {students.map(s => {
                const can = multi && s.current_level != null
                const on = can && famTicked.includes(s.id)
                return (
                <SelectCard key={s.id} selected={can ? on : selectedStudent?.id === s.id}
                  onClick={() => {
                    if (!can) { setFamTicked([]); go1(s); return }
                    setFamTicked(f => on ? f.filter(x => x !== s.id) : [...f, s.id].slice(-4))
                  }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    {/* The child's own swimmer, as on the app's home (owner, 2026-11-01). */}
                    <SwimmerFace look={lookOf(s)} size={48} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '16px', fontWeight: 700, color: '#16294a' }}>{s.full_name}</div>
                      <div style={{ fontSize: '13px', color: '#56647d' }}>
                        {s.current_level ? t('levels.levelN', { n: s.current_level }) : t('dash.pendingAssessment')}
                      </div>
                      {s.current_level && nextOf[s.id] && (
                        <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#2050a0', marginTop: '3px' }}>
                          {t('booking.kidNext', { when: fmtDate(new Date(nextOf[s.id].date + 'T12:00:00Z'), dateLoc, { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC' }) + ' ' + formatTime(nextOf[s.id].start) })}
                        </div>
                      )}
                    </div>
                    {can && !on && <span aria-hidden="true" style={{ width: '24px', height: '24px', borderRadius: '50%', border: '2px solid #c5d3e6', flexShrink: 0 }} />}
                    {/* A swimmer still to be assessed is booked alone: say where a tap goes (50-role test). */}
                    {multi && s.current_level == null && (() => {
                      const a = assessFor[s.id]
                      if (a?.reason === 'booked' && a.booked) return <span style={{ flexShrink: 0, fontSize: '12.5px', fontWeight: 700, color: '#1f7a57', textAlign: 'right' }}>{t('dash.trial.bookedLine', { when: fmtDate(new Date(a.booked.date + 'T12:00:00Z'), dateLoc, { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC' }) + ' ' + formatTime(a.booked.start) })}</span>
                      if (a?.reason === 'awaiting_payment') return <span style={{ flexShrink: 0, fontSize: '13px', fontWeight: 800, color: GOLD, whiteSpace: 'nowrap' }}>{t('dash.pend.awaiting')} ›</span>
                      return <span style={{ flexShrink: 0, fontSize: '13px', fontWeight: 800, color: GOLD, whiteSpace: 'nowrap' }}>{t('booking.toAssess')} ›</span>
                    })()}
                  </div>
                </SelectCard>
                )
              })}
            </div>
            {/* In the bar that stays above the tabs, as on the confirm step
                (50-role test, 2026-11-05: below the cards it sat behind them). */}
            {multi && ticked.length > 0 && (
              <div className="msa-book-bar" style={{ position: 'sticky', bottom: 0, zIndex: 5, marginTop: '16px', paddingTop: '12px', paddingBottom: 'max(12px, env(safe-area-inset-bottom))', background: PAGE_TINT, borderTop: '1px solid #d6e0ee' }}>
                <button type="button" className="kb-focus"
                  onClick={() => { if (ticked.length === 1) { go1(ticked[0]); return } setSiblingMode(true); pageScrollTo(0) }}
                  style={{ width: '100%', minHeight: '52px', borderRadius: '14px', border: 'none', background: AMBER, color: NAVY, fontSize: '16px', fontWeight: 800, cursor: 'pointer' }}>
                  {ticked.length === 1 ? t('fam.go1') : t('fam.goN', { n: ticked.length })} →
                </button>
              </div>
            )}
          </div>
          )
        })()}

        {step === 1 && (
          <div>
            <SectionTitle title={t('booking.s2.title')} />
            {/* Same words and button as the dashboard's points card. */}
            {inArrears && !isReschedule && !isTrial && selectedStudent?.current_level != null && (
              <div role="alert" style={{ background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#c0392b', marginBottom: '4px' }}>
                  {t('points.card.arrearsTitle', { n: (wallet?.arrears ?? 0).toLocaleString() })}
                </div>
                <div style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.5, marginBottom: '10px' }}>
                  {t('points.card.arrearsBody')}
                </div>
                <SettleArrearsButton owed={wallet?.arrears ?? 0}
                  style={{ background: AMBER, color: NAVY, border: 'none', borderRadius: '8px', padding: '9px 16px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', minHeight: '44px' }} />
              </div>
            )}
            {/* One notice per reason (owner, 2026-10-07): booked and waiting,
                cancelled by the school and owed, or done. Nothing before
                trial-eligibility answers. */}
            {needsAssessment && trialErr && <LoadFailed onRetry={() => setTrialRefresh(x => x + 1)} />}
            {needsAssessment && trialReason && (
              <div style={{ background: `${GOLD}1f`, border: `1px solid ${GOLD}66`, borderRadius: '12px', padding: '12px 16px', marginBottom: '14px', fontSize: '14px', color: GOLD, lineHeight: 1.5 }}>
                {trialReason === 'prepaid'
                  ? t('booking.notice.prepaid')
                  : trialReason === 'eligible'
                  ? t('booking.notice.first')
                  : trialReason === 'awaiting_payment'
                  // Not paid yet: say until when it is held, and where it is
                  // paid or cancelled (found 2026-10-08: it read "booked").
                  ? <>
                      {trialHoldEnds
                        ? t('booking.notice.awaitingPayment', { time: new Date(trialHoldEnds).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Los_Angeles' }) })
                        : t('booking.notice.awaitingPaymentNoTime')}{' '}
                      <Link href="/dashboard" style={{ color: GOLD, fontWeight: 700, textDecoration: 'underline' }}>{t('booking.notice.payOrCancel')}</Link>
                    </>
                  : trialReason === 'booked'
                  // When and with whom, a way to see it and to ask; then
                  // what opens next (50-role test, 2026-11-05).
                  ? (trialBooked ? <>
                      <b>{t('booking.notice.bookedAt', { when: fmtDate(new Date(trialBooked.date + 'T12:00:00Z'), dateLoc, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' ' + formatTime(trialBooked.start), coach: trialBooked.coach || '' })}</b>{' '}
                      {t('booking.notice.bookedNext')}{' '}
                      <Link href="/dashboard/schedule" style={{ color: GOLD, fontWeight: 700, textDecoration: 'underline' }}>{t('booking.notice.bookedSee')}</Link>
                    </> : t('booking.notice.booked'))
                  : trialReason === 'school_cancelled'
                  ? t('booking.notice.schoolCancelled')
                  // Taken but the level is not confirmed yet: what happens next,
                  // not "done" over a page of locked cards (20-role test).
                  : needsAssessment ? t('dash.assessConfirmingHint') : t('booking.notice.done')}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {(trialEligible || trialHasCredit) && !isReschedule && !makeUp && (
                <SelectCard selected={isTrial} onClick={() => { const ct = courseTypes.find(c => c.slug === '1on1'); if (ct) { requestAdvance(); setSelectedCourse(ct); setIsTrial(true) } }} color={GOLD}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <span aria-hidden="true" style={{ display: 'inline-grid', placeItems: 'center', width: 44, height: 44, borderRadius: '50%', background: GOLD + '1f', color: GOLD, fontSize: 22, flex: 'none' }}><Icon name="medal" /></span>
                      <div>
                        <div style={{ fontSize: '16px', fontWeight: 700, color: '#16294a', marginBottom: '2px' }}>{t('common.assessment')}</div>
                        <div style={{ fontSize: '13px', color: '#56647d' }}>{t('booking.assessmentMeta')}</div>
                        <div style={{ fontSize: '12px', color: '#56647d', marginTop: '4px', lineHeight: 1.5 }}>{t('assess.credit.short', { n: ASSESSMENT_CREDIT_LESSONS, days: ASSESSMENT_CREDIT_DAYS, points: ASSESSMENT_POINTS })}</div>
                      </div>
                    </div>
                    <div style={{ background: `${GOLD}20`, border: `1px solid ${GOLD}40`, borderRadius: '20px', padding: '4px 12px', fontSize: '13px', fontWeight: 700, color: GOLD }}>{trialHasCredit ? t('booking.prepaid') : '$' + TRIAL_PRICE_CENTS / 100}</div>
                  </div>
                </SelectCard>
              )}
              {/* A make-up voucher books only its own kind of lesson (owner,
                  2026-10-03): a 1-on-4 voucher never offers 1-on-1 or 1-on-2. */}
              {courseTypes.filter(ct => ct.slug !== 'team' && (!makeUp || ct.slug === makeUp.courseSlug)).map(ct => {
                const color = COURSE_COLORS[ct.slug] || GOLD
                const listed = listPrice(ct.slug)
                const full = BASE_POINTS[ct.slug] ?? 0
                // Before the assessment these cards cannot be chosen. They
                // still show, so the family sees what comes next, but dimmed
                // and labelled -- full colour and a price read as a card that
                // was broken when a tap did nothing.
                return (
                  <div key={ct.id} aria-disabled={needsAssessment || undefined}
                    style={needsAssessment ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}>
                  <SelectCard selected={!isTrial && selectedCourse?.id === ct.id} disabled={needsAssessment} onClick={() => { if (needsAssessment) return; if (selectedCourse?.id !== ct.id) clearTime(); requestAdvance(); setSelectedCourse(ct); setIsTrial(false) }} color={color}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                      {/* minWidth 0: the left side gives way, so large text never pushes the price off the screen (50-role test). */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: 1 }}>
                        <CourseIcon slug={ct.slug} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '16px', fontWeight: 700, color: '#16294a', marginBottom: '2px' }}>{tDb(locale, 'course_types', ct.id, ct.name)}</div>
                          <div style={{ fontSize: '13px', color: '#56647d' }}>
                            {t(ct.max_students > 1 ? 'booking.courseMeta' : 'booking.courseMetaOne', { n: ct.duration_minutes, max: ct.max_students })}
                          </div>
                          {needsAssessment && (
                            <div style={{ marginTop: '5px', fontSize: '12px', fontWeight: 700, color: '#9a5b00' }}>{t(trialReason === 'done' ? 'booking.afterLevel' : 'booking.afterAssessment')}</div>
                          )}
                          {ct.slug === '1on4' && myGroupBand && (
                            <div style={{ maxWidth: '100%', marginTop: '5px', display: 'inline-block', padding: '2px 9px', borderRadius: '10px', fontSize: '12px', fontWeight: 700, color: myBandColor, background: myBandColor + '1f', border: `1px solid ${myBandColor}44` }}>
                              {t('booking.yourClass', { r: bandRange(myGroupBand.min, myGroupBand.max) })}
                            </div>
                          )}
                        </div>
                      </div>
                      {/* The list price. Off-peak (when switched on) is
                          not in it yet -- no date has been chosen -- so the slot
                          grid can only ever come in lower than this, never
                          higher. A price that goes up after you pick a time is
                          the one thing this screen must never do. */}
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{
                          display: 'inline-block',
                          background: `${color}20`, border: `1px solid ${color}40`,
                          borderRadius: '20px', padding: '4px 12px',
                          // The text a shade darker than the chip, for contrast (100-role review).
                          fontSize: '13px', fontWeight: 700, color: `color-mix(in srgb, ${color} 72%, #000)`, whiteSpace: 'nowrap',
                          fontVariantNumeric: 'tabular-nums',
                        }}>
                          {listed < full && (
                            <span style={{ textDecoration: 'line-through', color: '#56647d', marginRight: '5px', fontWeight: 500 }}>{full}</span>
                          )}
                          {t('points.unit', { n: nf(listed) })}
                        </div>
                        <div style={{ fontSize: '12px', color: '#56647d', marginTop: '4px' }}>{t('booking.perSwimmerShort')}</div>
                      </div>
                    </div>
                  </SelectCard>
                  </div>
                )
              })}
            </div>

            {selectedCourse && !canAffordCourse && !inArrears && (
              /* Brought into view: under the tab bar a tap on the course only
                 seemed to tick it (2026-11-04). */
              <div key={'short-' + selectedCourse.slug} ref={shortRef} role="alert" style={{
                scrollMarginBottom: 'calc(var(--app-tab-h, 0px) + 80px)',
                marginTop: '16px', padding: '14px 18px',
                background: '#fdecea', border: '1px solid #f5c2bd',
                borderRadius: '10px', fontSize: '14px', color: '#c0392b',
              }}>
                <Icon name="warn" /> {t('booking.short.body', { have: have(), need: nf(cheapestFor(selectedCourse.slug, paidSeats, isHourLesson ? 60 : 30)) })}
                <div><BuyPointsLink label={t('booking.short.cta')} /></div>
              </div>
            )}

            {/* 1-on-2: select the second student. Gated on being able to pay at
                all, not on credits -- a family holding two make-up credits and no
                credits could never reach the second swimmer, and Continue stayed
                dead with nothing on screen to explain why. */}
            {selectedCourse?.slug === '1on2' && (
              <div style={{ marginTop: '20px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#56647d', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '12px' }}>
                  <Icon name="people" /> {t('booking.select2nd')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {students.filter(s => s.id !== selectedStudent?.id).map(s => (
                    <SelectCard key={s.id} selected={selectedStudent2?.id === s.id} disabled={s.current_level == null} onClick={() => { if (s.current_level == null) return; requestAdvance(); setSelectedStudent2(s) }} color="#4a90c4">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: '#4a90c4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 900, color: '#16294a', fontFamily: FONT_DISPLAY, flexShrink: 0 }}>
                          {s.full_name.split(' ').map((n: string) => n[0]).join('').slice(0, 2)}
                        </div>
                        <div>
                          <div style={{ fontSize: '15px', fontWeight: 700, color: '#16294a' }}>{s.full_name}</div>
                          <div style={{ fontSize: '12px', color: s.current_level ? '#56647d' : '#9a5b00' }}>{s.current_level ? t('booking.sameAccount', { n: s.current_level }) : t('booking.needsAssessmentFirst')}</div>
                        </div>
                      </div>
                    </SelectCard>
                  ))}
                  {partnerStudents.map(s => (
                    <SelectCard key={s.id} selected={selectedStudent2?.id === s.id} disabled={s.current_level == null} onClick={() => { if (s.current_level == null) return; requestAdvance(); setSelectedStudent2(s) }} color="#4a90c4">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: '#7b61c4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 900, color: '#fff', fontFamily: FONT_DISPLAY, flexShrink: 0 }}>
                          {s.full_name.split(' ').map((n: string) => n[0]).join('').slice(0, 2)}
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <div style={{ fontSize: '15px', fontWeight: 700, color: '#16294a' }}>{s.full_name}</div>
                            <span style={{ fontSize: '11.5px', background: '#f1edfb', border: '1px solid #d8cdf3', borderRadius: '4px', padding: '1px 5px', color: '#6d4fc2' }}>{s.family ? t('ref.family', { name: s.family }) : t('booking.linked')}</span>
                          </div>
                          <div style={{ fontSize: '12px', color: s.current_level ? '#56647d' : '#9a5b00' }}>{s.current_level ? t('booking.partnerConfirm', { n: s.current_level }) : t('booking.needsAssessmentFirst')}</div>
                        </div>
                      </div>
                    </SelectCard>
                  ))}
                  {students.filter(s => s.id !== selectedStudent?.id).length === 0 && partnerStudents.length === 0 && (
                    <div style={{ padding: '16px', background: '#f6f9fd', borderRadius: '10px', fontSize: '14px', color: '#56647d', textAlign: 'center' }}>
                      {t('booking.noOtherStudents')}
                      {/* The way to set it up (20-role test: it said "link an account" with no link). */}
                      <div style={{ marginTop: 10 }}>
                        <Link href="/dashboard/partnerships" onClick={saveResume} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 16px', borderRadius: 10, background: '#fff', border: '1px solid #d3deec', color: NAVY, fontWeight: 700, textDecoration: 'none' }}>{t('booking.setUpPartner')} ›</Link>
                      </div>
                    </div>
                  )}
                </div>
                {selectedStudent2 && !(selectedStudent2 as any).isPartner && balance < cheapestFor('1on2', 2, isHourLesson ? 60 : 30) && (
                  <div style={{ marginTop: '10px', padding: '10px 14px', background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '8px', fontSize: '13px', color: '#c0392b' }}>
                    <Icon name="warn" /> {t('booking.short.twoSeats', { have: have(), need: nf(cheapestFor('1on2', 2, isHourLesson ? 60 : 30)) })}
                    <div><BuyPointsLink label={t('booking.short.cta')} /></div>
                  </div>
                )}
                {selectedStudent2 && (selectedStudent2 as any).isPartner && (
                  <div style={{ marginTop: '10px', padding: '10px 14px', background: '#f1edfb', border: '1px solid #d8cdf3', borderRadius: '8px', fontSize: '13px', color: '#6d4fc2' }}>
                    <Icon name="clipboard" /> {t('booking.crossAccount')}
                    {/* The shared-lesson cancellation rule, before the family commits (owner, 2026-10-07). */}
                    <div style={{ marginTop: '6px', color: '#56647d' }}>{t('booking.crossAccountRule')}</div>
                  </div>
                )}
              </div>
            )}

          </div>
        )}

        {step === 3 && askWay && (() => {
          const tick = (s: string) => (
            <li style={{ display: 'flex', gap: '7px', alignItems: 'flex-start', fontSize: '13.5px', lineHeight: 1.5, color: '#2c3d5c' }}>
              <span aria-hidden style={{ color: '#1f7a57', fontWeight: 900 }}>✓</span><span>{s}</span>
            </li>
          )
          const seats = paidSeats
          const from1 = cheapestFor(selectedCourse?.slug, seats, 30)
          const card = (w: 'fixed' | 'single', body: React.ReactNode) => (
            <button type="button" onClick={() => chooseWay(w)} className="kb-focus"
              style={{ width: '100%', textAlign: 'left', cursor: 'pointer', borderRadius: '16px', padding: '14px 18px',
                border: `2px solid ${w === 'fixed' ? AMBER : '#e3ebf6'}`, background: w === 'fixed' ? '#fff8ec' : '#fff', color: NAVY }}>
              {body}
            </button>
          )
          const dark = (eyebrow: string, title: string, sub: string, cta: string, go: () => void) => (
            <div style={{ borderRadius: '18px', padding: '16px 18px 18px', background: 'linear-gradient(145deg,#1d3f7c,#12254a 70%)', color: '#fff', boxShadow: '0 10px 22px rgba(18,37,74,.22)' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#c9d6ec', lineHeight: 1.5 }}>{eyebrow}</div>
              <div style={{ fontSize: '19px', fontWeight: 800, marginTop: '4px', lineHeight: 1.35 }}>{title}</div>
              <div style={{ fontSize: '13px', color: '#c9d6ec', marginTop: '4px' }}>{sub}</div>
              <button type="button" onClick={go} className="kb-focus"
                style={{ marginTop: '14px', minHeight: '44px', padding: '0 22px', borderRadius: '999px', border: 'none', background: AMBER, color: NAVY, fontSize: '15px', fontWeight: 800, cursor: 'pointer' }}>
                {cta}
              </button>
            </div>
          )
          const who = selectedStudent?.full_name.split(' ')[0] || ''
          const ready = renewFc ? dark(
            renewFc.holdUntil
              ? t('booking.way.renewEyebrow', { name: who, date: mdOf(renewFc.last), hold: mdOf(renewFc.holdUntil) })
              : t('booking.way.renewEyebrowNoHold', { name: who, date: mdOf(renewFc.last) }),
            t('booking.way.renewTitle', { weekday: wkName(renewFc.weekday), time: formatTime(renewFc.time), coach: renewFc.coachName }),
            t('booking.way.renewSub', { n: FIXED_CLASS_MIN_LESSONS }),
            t('booking.way.renewCta'),
            () => router.push(`/dashboard/fixed-class/${renewFc.id}?renew=1`),
          ) : sameLast && sameNext ? dark(
            t('booking.way.sameEyebrow', { name: who }),
            t('booking.way.sameTitle', {
              weekday: wkName(sameLast.weekday),
              time: sameLast.minutes === 60 && !groupFlow ? `${formatTime(sameLast.time)} – ${formatTime(addMin(sameLast.time, 60))}` : formatTime(sameLast.time),
              coach: sameLast.coachName,
            }),
            t('booking.way.sameSub', {
              date: mdOf(sameNext.ds), n: FIXED_CLASS_MIN_LESSONS,
              points: ((priceAt(sameNext.ds, sameLast.time, sameLast.minutes === 60 && !groupFlow ? 60 : 30)?.charged ?? 0) * FIXED_CLASS_MIN_LESSONS).toLocaleString('en-US'),
            }),
            t('booking.way.sameCta'),
            takeSameAsLast,
          ) : null
          // Already in a weekly class of this course: say so, with the way to
          // change its time (100-role review, 2026-12-19: a family wanting
          // another time came here and was offered a second weekly class).
          const hasFc = !renewFc && inFixed ? myFixedHere.find((f: any) => !f.renewOpen && f.left > 0) : null
          const hasLine = hasFc && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px', borderRadius: '14px', background: '#fff', border: '1px solid #dbe4f2', fontSize: '14px', color: NAVY }}>
              <div style={{ flex: 1, minWidth: 0, lineHeight: 1.4 }}>
                {t('booking.way.hasFixed', { name: who, weekday: wkName(hasFc.weekday), time: formatTime(hasFc.time) })}
                <span style={{ display: 'block', color: '#56647d', fontSize: '13px' }}>{t('booking.way.hasFixedQ')}</span>
              </div>
              <button type="button" className="kb-focus tap-auto" onClick={() => router.push(`/dashboard/fixed-class/${hasFc.id}?move=1`)}
                style={{ flex: 'none', minHeight: '44px', background: 'none', border: 0, padding: '0 2px', font: 'inherit', fontWeight: 800, color: '#2050a0', cursor: 'pointer' }}>
                {t('booking.way.hasFixedCta')} ›
              </button>
            </div>
          )
          return (
            <div>
              <SectionTitle title={t('booking.way.title')} gap={14} />
              {arrearsNotice}
              {!wayReady ? <SkeletonCards n={2} /> : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {ready}
                  {hasLine}
                  {ready && <div style={{ fontSize: '13px', fontWeight: 700, color: '#56647d', margin: '6px 2px 0' }}>{t('booking.way.or')}</div>}
                  {card('fixed', <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '17px', fontWeight: 800 }}>{t('booking.way.fixed')}</span>
                      <span style={{ fontSize: '12px', fontWeight: 800, background: AMBER, color: NAVY, borderRadius: '999px', padding: '2px 9px' }}>{t('booking.way.recommended')}</span>
                    </div>
                    {advice && (
                      <div style={{ marginTop: '8px', fontSize: '13px', fontWeight: 700, color: '#8a5300', background: '#fff', border: `1px solid ${AMBER}66`, borderRadius: '8px', padding: '6px 10px' }}>
                        {t('booking.way.advice', { course: t('assess.course.' + advice.course), freq: t('assess.freq.' + advice.frequency) })}
                      </div>
                    )}
                    <ul className="bk-ticks" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {tick(t('booking.way.fixed1'))}{tick(t('booking.way.fixed2'))}{tick(t('booking.way.fixed3'))}
                    </ul>
                    <div style={{ marginTop: '8px', fontSize: '14px', fontWeight: 800, color: '#1f5fbf' }}>
                      {t('booking.way.fixedFrom', { n: FIXED_CLASS_MIN_LESSONS, points: (from1 * FIXED_CLASS_MIN_LESSONS).toLocaleString('en-US') })} ›
                    </div>
                  </>)}
                  {card('single', <>
                    <div style={{ fontSize: '17px', fontWeight: 800 }}>{t('booking.way.single')}</div>
                    <ul className="bk-ticks" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      {tick(t('booking.way.single1', { n: SINGLE_DAYS }))}{tick(t('booking.way.single2'))}
                    </ul>
                    <div style={{ marginTop: '8px', fontSize: '14px', fontWeight: 800, color: '#1f5fbf' }}>
                      {t('booking.way.singleFrom', { points: from1.toLocaleString('en-US') })} ›
                    </div>
                  </>)}
                </div>
              )}
              {/* No 上一步 here (owner, 2026-11-02: the page must fit the
                  screen without scrolling): 更改 on the course line above is
                  the way back. */}
            </div>
          )
        })()}

        {/* A single-lesson date past the window, tapped (BK15): when it
            opens, and the way to hold it now. */}
        {lockSheet && (() => {
          const o = new Date(lockSheet + 'T12:00:00Z'); o.setUTCDate(o.getUTCDate() - SINGLE_DAYS)
          const opens = o.toISOString().slice(0, 10)
          return (
            // Pop-up kind ①, a sheet (決定 9).
            <Sheet title={t('booking.lock.title', { date: mdOf(lockSheet) })} onClose={() => setLockSheet(null)}>
              <p style={{ margin: '0 0 18px', fontSize: '14.5px', color: '#3c4b66', lineHeight: 1.65 }}>
                {t('booking.lock.body', { n: SINGLE_DAYS, date: mdOf(lockSheet), opens: mdOf(opens) })}
              </p>
              <button type="button" onClick={() => { const d = dowOfDs(lockSheet); chooseWay('fixed'); toFixedTimes.current = true; setFixedDow(d) }}
                style={{ width: '100%', minHeight: '48px', borderRadius: '12px', border: 'none', background: AMBER, color: NAVY, fontSize: '15px', fontWeight: 800, cursor: 'pointer' }}>
                {t('booking.lock.toFixed')}
              </button>
            </Sheet>
          )
        })()}

        {step === 3 && !askWay && (
          <div>
            {!groupFlow && !fixedPath && <div ref={dateHeadRef}><SectionTitle title={t('booking.s4.title')} /></div>}
            {/* The coaches' open times did not load: say so before any date
                is tapped (50-role test, 2026-11-05). */}
            {privateFlow && openingsErr && !slotsLoading && (
              <div style={{ background: '#fff', borderRadius: '12px', border: '1px solid #f3dfb4', marginBottom: '12px' }}>
                <LoadFailed onRetry={() => setSlotsRefresh(x => x + 1)} />
              </div>
            )}
            {fixedPath && <SectionTitle title={t('booking.fixed.title')} />}
            {arrearsNotice}
            {/* Drawn at once, with only 不限教練 until the coaches arrive: the row
                used to appear a beat after the calendar and push it down under
                the visitor's finger. */}
            {privateFlow && (!openings || openings.coaches.length > 1) && (
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
                  {/* With more than one pool, a coach who has no time at this
                      one is left out of the row rather than offering an empty
                      calendar (the one already picked stays, to be undone). */}
                  {/* No 不限教練 on the every-week and one-at-a-time paths: a
                      coach is always chosen there (owner, 2026-11-02). */}
                  {[...(wayFlow ? [] : [{ id: 'any', first_name: t('booking.anyCoach') }]), ...(openings?.coaches || []).filter(c => !showLoc || c.id === coachFilter
                    || Object.values(openings?.days || {}).some(d => Object.values(d).some(l => l.includes(c.id))))].map(c => {
                    const on = coachFilter === c.id
                    return (
                      <button key={c.id} onClick={() => pickFilter(c.id)} aria-pressed={on}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexShrink: 0, minHeight: '44px',
                          padding: c.id === 'any' ? '0 18px' : '0 16px 0 8px', borderRadius: '999px', cursor: 'pointer',
                          border: `1.5px solid ${on ? NAVY : '#d3deec'}`, background: on ? NAVY : '#fff',
                          color: on ? '#fff' : '#16294a', fontSize: '14px', fontWeight: 700 }}>
                        {c.id !== 'any' && <Face id={c.id} size={28} />}
                        {c.first_name}
                      </button>
                    )
                  })}
                </div>
                {!wayFlow && <div style={{ fontSize: '13px', color: '#56647d', marginTop: '6px', lineHeight: 1.5 }}>
                  {coachFilter === 'any' ? t('booking.anyCoachHint') : t('booking.oneCoachHint', { name: coachName(coachFilter) })}
                </div>}
              </div>
            )}
            {fixedPath && renderFixedPicker()}
            {!groupFlow && !fixedPath && elsewhereNote(elsewhereMonth(), r => voucherRange
              ? t('booking.loc.elsewhereRange', { here: herePoolName, there: r.name, n: r.n })
              : t('booking.loc.elsewhereMonth', { here: herePoolName, there: r.name, n: r.n, month: t('date.month.' + (calMonth + 1)) }))}
            {!groupFlow && !fixedPath && <div ref={calCardRef} data-no-tab-swipe
              onTouchStart={e => { const t0 = e.touches[0]; calTouchRef.current = { x: t0.clientX, y: t0.clientY } }}
              onTouchEnd={e => {
                const s0 = calTouchRef.current; calTouchRef.current = null
                if (!s0) return
                const t1 = e.changedTouches[0]; const dx = t1.clientX - s0.x, dy = t1.clientY - s0.y
                if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftMonth(dx < 0 ? 1 : -1)
              }}
              style={{ background: '#fff', borderRadius: '16px', padding: isPhone ? '14px 12px' : '24px', marginBottom: '20px', border: '1px solid #e3ebf6', overflow: 'hidden', touchAction: 'pan-y' }}>
              <style>{`@keyframes msaCalL { from { opacity: 0; transform: translateX(28px) } to { opacity: 1; transform: none } }
                @keyframes msaCalR { from { opacity: 0; transform: translateX(-28px) } to { opacity: 1; transform: none } }
                @media (prefers-reduced-motion: reduce) { .msa-cal-anim { animation: none !important } }`}</style>
              {voucherRange ? (
                <div style={{ textAlign: 'center', marginBottom: '16px', fontSize: '16px', fontWeight: 700, color: '#16294a' }}>
                  {t('booking.makeUp.range', {
                    from: fmtDate(voucherRange.from, dateLoc, { month: 'short', day: 'numeric' }),
                    to: fmtDate(voucherRange.to, dateLoc, { month: 'short', day: 'numeric' }),
                  })}
                </div>
              ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
                <button onClick={() => shiftMonth(-1)} disabled={!canPrevMonth}
                  aria-label={t('booking.cal.prevMonth')} style={{ background: 'transparent', border: 'none', color: canPrevMonth ? '#56647d' : '#9aa6ba', fontSize: '22px', cursor: canPrevMonth ? 'pointer' : 'default', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>‹</button>
                <span style={{ fontSize: '16px', fontWeight: 700, color: '#16294a' }}>{t('booking.calMonth', { month: t('date.month.' + (calMonth + 1)), year: calYear })}</span>
                <button onClick={() => shiftMonth(1)} disabled={!canNextMonth}
                  aria-label={t('booking.cal.nextMonth')} style={{ background: 'transparent', border: 'none', color: canNextMonth ? '#56647d' : '#9aa6ba', fontSize: '22px', cursor: canNextMonth ? 'pointer' : 'default', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>›</button>
              </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px', marginBottom: '8px' }}>
                {[0, 1, 2, 3, 4, 5, 6].map(d => (
                  <div key={d} style={{ textAlign: 'center', fontSize: '13px', fontWeight: 600, color: '#56647d', padding: '4px 0' }}>{t('date.weekdayShort.' + d)}</div>
                ))}
              </div>
              <div key={`${calYear}-${calMonth}`} ref={calDaysRef} onKeyDown={calDaysKeys} role="group"
                aria-label={voucherRange ? undefined : t('booking.calMonth', { month: t('date.month.' + (calMonth + 1)), year: calYear })}
                className="msa-cal-anim" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px', animation: calSlide ? `${calSlide === 'l' ? 'msaCalL' : 'msaCalR'} .28s ease` : undefined }}>
                {/* In the current month the weeks already gone are left out: the
                    grid starts on the Sunday of this week, as the group calendar does. */}
                {calCells.map((date, j) => {
                  if (!date) return <div key={`e-${j}`} />
                  const i = date.getDate() - 1
                  const dsC = localDs(date)
                  // In a voucher's run of days the month is named where it
                  // starts, and on the first day shown.
                  const monthTag = !!voucherRange && (i === 0 || calCells.findIndex(c => c) === j)
                  const openHere = privateFlow && openings && lessonLength === 30 ? coachesOn(dsC) : null
                  const dotsHere = openHere ?? (privateFlow && openings && lessonLength === 60 ? coachesOnForHour(dsC) : null)
                  // Nothing at this pool but a time at another: the day can
                  // still be tapped, and its empty list says where to look.
                  // A hollow ring marks it, never the other pool's coach dots.
                  const elsewhere = openHere && openHere.length === 0 && isDateAvailable(date) ? elsewhereOpen(dsC) : []
                  // A voucher's calendar shows only days with a time it can book,
                  // so a 60-minute make-up also needs a free hour that day.
                  // One lesson at a time, a date past the window is not open
                  // yet (BK15): drawn as closed, and a tap says when it opens.
                  const locked = singlePath && dsC > singleMax && isDateAvailable(date)
                  const available = !locked && !(privateFlow && openingsErr) && isDateAvailable(date) && (openHere == null || openHere.length > 0 || elsewhere.length > 0)
                    && !(makeUp && dotsHere != null && dotsHere.length === 0 && elsewhere.length === 0)
                  const isSelected = selectedDate?.toDateString() === date.toDateString()
                  const isTodayDate = date.toDateString() === today.toDateString()
                  // This calendar has no per-slot cells to mark, so the day itself
                  // carries the state: solid gold once a lesson on it is chosen,
                  // dashed while the repeat shortcut is only proposing one. Without
                  // this the shortcut's own hint pointed at cells that do not exist
                  // here, and a paged calendar gave no sign which days were already
                  // in the basket.
                  const dsX = localDs(date)
                  const hasPick = batchFlow && [...recurSel.keys()].some(k => k.startsWith(dsX + '|'))
                  const hasGhost = batchFlow && !hasPick && [...ghost.keys()].some(k => k.startsWith(dsX + '|'))
                  return (
                    // A keyboard parent could not see which day had focus (the
                    // inline outline beat any stylesheet; .kb-focus wins with
                    // !important), and a screen reader heard a bare "15" with no
                    // month, no selection and no way to tell a closed day. A day
                    // with nothing to book says so with aria-disabled -- not the
                    // disabled attribute, which can swallow the touch that starts
                    // a month swipe on the card (found 2026-10-15).
                    <button key={dsC} className="kb-focus"
                      title={elsewhere.length > 0 ? t('booking.loc.elsewhereTip', { there: elsewhere.map(x => x.name).join(', ') }) : undefined}
                      // What the dots and the grey say, in words too (50-role test, 2026-11-05).
                      aria-label={fmtDate(date, dateLoc, { weekday: 'long', month: 'long', day: 'numeric' }) + (locked ? t('booking.aria.notOpen') : available && dotsHere && dotsHere.length > 0 ? t('booking.aria.hasTimes') : '')}
                      aria-pressed={isSelected}
                      aria-current={isTodayDate ? 'date' : undefined}
                      aria-disabled={(!available && !locked) || undefined}
                      onClick={() => {
                        if (locked) { setLockSheet(dsC); return }
                        // Re-clicking the day already open would clear its times and never refetch them.
                        if (!available || (selectedDate && selectedDate.getTime() === date.getTime())) return
                        toTimes.current = true
                        setSelectedDate(date); setSelectedSlot(null); setTimeSlots([]); setSlotsLoading(true)
                      }}
                      style={{
                        // A voucher's calendar shows only the days it can use (owner, 2026-10-03).
                        visibility: makeUp && !available ? 'hidden' : undefined,
                        padding: '10px 4px', minHeight: '48px', borderRadius: '10px',
                        border: hasPick ? `2px solid ${GOLD}` : hasGhost ? `2px dashed ${GOLD}99` : '2px solid transparent',
                        background: isSelected ? NAVY : hasPick ? `${GOLD}20` : 'transparent',
                        color: isSelected ? '#fff' : hasPick ? GOLD : elsewhere.length > 0 ? '#5f6b80' : available ? NAVY : locked ? '#5f6b80' : '#b7c2d4',
                        fontSize: '16px', fontWeight: isSelected || hasPick ? 700 : 500,
                        cursor: available || locked ? 'pointer' : 'not-allowed',
                        outline: isTodayDate && !isSelected && !hasPick && !hasGhost ? `1.5px solid ${GOLD}` : 'none', outlineOffset: '-1.5px',
                      }}
                    >{monthTag && <span style={{ display: 'block', fontSize: '10px', fontWeight: 800, lineHeight: 1.2, color: isSelected ? '#fff' : GOLD }}>{fmtDate(date, dateLoc, { month: 'short' })}</span>}<span>{i + 1}</span>{dotsHere && dotsHere.length > 0 && isDateAvailable(date) && !isSelected && !locked && (
                      <span style={{ display: 'flex', justifyContent: 'center', gap: '2px', marginTop: '2px' }}>
                        {dotsHere.slice(0, 4).map(id => <span key={id} style={{ width: '4px', height: '4px', borderRadius: '50%', background: coachColor(id) }} />)}
                      </span>
                    )}{elsewhere.length > 0 && !isSelected && (
                      <span aria-hidden style={{ display: 'block', width: '5px', height: '5px', borderRadius: '50%', border: '1px solid #7b879c', margin: '2px auto 0' }} />
                    )}{groupFlow && groupDates.includes(localDs(date)) && !isSelected && (
                      <span style={{ display: 'block', width: '4px', height: '4px', borderRadius: '50%', margin: '2px auto 0', backgroundColor: myBandColor }} />
                    )}</button>
                  )
                })}
              </div>
              {singlePath && (
                <p style={{ margin: '14px 0 0', textAlign: 'center', fontSize: '12.5px', color: '#56647d', lineHeight: 1.5 }}>{t('booking.lock.legend', { n: SINGLE_DAYS })}</p>
              )}
              {voucherMonthEmpty() && elsewhereMonth().length === 0 && (
                <p style={{ margin: '14px 0 0', textAlign: 'center', fontSize: '13px', color: '#56647d' }}>{t('booking.makeUp.noDays')}</p>
              )}
            </div>}

            {/* Only while the picked day is in the month on screen. Paging to
                the next month used to leave last month's day and its times
                underneath, reading as if they belonged to the new month. */}
            {!groupFlow && !fixedPath && selectedDate && (voucherRange || (selectedDate.getFullYear() === calYear && selectedDate.getMonth() === calMonth)) && (
              <div ref={timesRef}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                  <div id="bk-times-h" tabIndex={-1} style={{ fontSize: '14px', fontWeight: 600, color: '#56647d', outline: 'none' }}>
                    {t('booking.availableTimes', { date: fmtDate(selectedDate, dateLoc, { weekday: 'long', month: 'short', day: 'numeric' }) })}
                  </div>
                  {/* The Swim Assessment is 30 minutes, full stop. It rides on the
                      1-on-1 course type, which is why it used to get this switch. */}
                  {/* Not while moving a lesson: it keeps its length. A 30-minute
                      lesson moved as an hour was booked as a NEW hour and charged,
                      the old one left in place (found 2026-10-03). */}
                  {!isTrial && !makeUp && !isReschedule && (selectedCourse?.slug === '1on1'
                    || (selectedCourse?.slug === '1on2' && !!selectedStudent2)) && (<>
                    <div style={{ display: 'inline-flex', border: '1px solid #e3ebf6', borderRadius: '8px', overflow: 'hidden' }}>
                      {([30, 60] as const).map(v => {
                        const locked = recurSel.size > 0 && lessonLength !== v
                        return (
                        <button key={v} disabled={locked}
                          aria-pressed={lessonLength === v} className="kb-focus-in"
                          aria-describedby={locked ? 'bk-len-locked' : undefined}
                          title={locked ? t('booking.lenLocked') : undefined}
                          onClick={() => { setLessonLength(v); setSelectedSlot(null); setSelectedHour(null); setRecurOpen(false) }}
                          style={{ padding: '6px 14px', fontSize: '13px', fontWeight: 700, border: 'none', cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.45 : 1,
                            background: lessonLength === v ? NAVY : '#fff', color: lessonLength === v ? '#fff' : '#56647d' }}>
                          {t('booking.lenMin', { n: v })}</button>
                        )
                      })}
                    </div>
                    {/* Said on the page, not only in the tooltip: a phone never
                        shows a title, and the locked button did nothing with no
                        reason given (found 2026-10-15). */}
                    {recurSel.size > 0 && (
                      <div id="bk-len-locked" style={{ flexBasis: '100%', fontSize: '12px', color: '#56647d', lineHeight: 1.5 }}>{t('booking.lenLocked')}</div>
                    )}
                  </>)}
                </div>
                {lessonLength === 60 && (() => {
                  const rows = hourSlots
                    .filter((h: HourPick) => bookableNow(localDs(selectedDate), String(h.start_time).slice(0, 5)))
                    .map((h: any) => ({ ...h, opts: (h.options || []).filter((o: any) => coachFilter === 'any' || o.coach1_id === coachFilter)
                      // Same order as the coach chips and the 30-minute faces.
                      .sort((a: any, b: any) => coachRank(a.coach1_id) - coachRank(b.coach1_id)) }))
                    .filter((h: any) => h.opts.length > 0)
                    .map((h: any) => {
                      const solo = h.opts.filter((o: any) => !o.relay)
                      const lead = solo.length ? spreadPick(localDs(selectedDate), solo.map((o: any) => o.coach1_id)) : null
                      return { ...h, pick: solo.find((o: any) => o.coach1_id === lead) || h.opts[0] }
                    })
                  // The server prices every hour slot and sends the figure with
                  // it, so nothing here has to guess. The cheapest one on offer
                  // decides whether the family can book an hour at all; when
                  // they cannot, saying so beats a wall of grey buttons.
                  const cheapest = rows.length ? Math.min(...rows.map((h: any) => Number(h.points) || 0)) : 0
                  const canAffordHour = isReschedule || !!makeUp || (rows.length > 0 && (hourCovered || hourBalance >= cheapest))
                  return (
                    <div style={{ marginBottom: '16px' }}>
                      {/* A voucher pays for the make-up, so the points line would only
                          make the family think points are taken (owner, 2026-10-03). */}
                      {!makeUp && !isReschedule && (
                        <div style={{ fontSize: '13px', color: '#56647d', marginBottom: '10px' }}>
                          {t('booking.hour.cost')} · {t('booking.balance', { have: have(hourBalance) })}
                        </div>
                      )}
                      {!hourLoading && rows.length > 0 && !canAffordHour && (
                        <div style={{ background: '#eef4fc', border: '1px solid #c9d8ee', borderRadius: '10px', padding: '14px 16px', marginBottom: '12px' }}>
                          <div style={{ fontSize: '14px', fontWeight: 700, color: GOLD, marginBottom: '4px' }}>{t('booking.short.title')}</div>
                          <div style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.5 }}>
                            {t('booking.short.body', { have: have(hourBalance), need: nf(cheapest) })}
                          </div>
                          <BuyPointsLink label={t('booking.short.cta')} />
                        </div>
                      )}
                      {hourLoading ? (
                        <p style={{ color: '#56647d', fontSize: '15px' }}>{t('booking.hourLoading')}</p>
                      ) : rows.length === 0 ? (
                        <div style={{ background: '#fff', borderRadius: '12px', padding: '20px', textAlign: 'center', border: '1px dashed #e3ebf6' }}>
                          <p style={{ color: '#56647d', fontSize: '14px', margin: 0 }}>{t('booking.noHourOptions')}</p>
                        </div>
                      ) : (
                        <AmPmColumns items={rows} time={h => String(h.start_time)} render={h => {
                            const o = h.pick
                            // By date and time: basket keys carry the coach (2026-10-05).
                            const sel = hourBasket ? !!basketAt(localDs(selectedDate), h.start_time) : selectedHour?.start_time === h.start_time
                            const affordable = isReschedule || !!makeUp || hourCovered || hourBalance >= (Number(h.points) || 0)
                            const usable = affordable && !h.is_current
                            const w24 = isWithin24Hours(localDs(selectedDate), h.start_time)
                            return (
                              <button key={h.start_time} type="button" disabled={!usable} aria-pressed={sel}
                                onClick={() => {
                                  // With a fixed class already in the basket, an
                                  // hour tapped here is one more lesson IN the
                                  // basket. It used to become the highlighted
                                  // single while Continue booked only the basket,
                                  // so the hour vanished without a word (found
                                  // 2026-10-03).
                                  if (hourBasket) { addHourToBasket(h); return }
                                  const c1 = coaches.find(x => x.id === o.coach1_id)
                                  if (c1) setSelectedCoach(c1)
                                  setSelectedHour({ ...h, ...o })
                                  setSelectedSlot({ time: h.start_time, label: `${formatTime(h.start_time)} – ${formatTime(h.end_time)}`, available: true, enrolled: 0, max: 1, within24h: w24 })
                                }}
                                style={{
                                  padding: '12px 8px', borderRadius: '10px', textAlign: 'center',
                                  border: `2px solid ${sel ? GOLD : usable ? '#e3ebf6' : '#e3ebf6'}`,
                                  background: sel ? `${GOLD}20` : usable ? '#fff' : '#f6f9fd',
                                  color: sel ? GOLD : usable ? '#16294a' : '#9aa6ba',
                                  fontSize: '14px', fontWeight: 600, cursor: usable ? 'pointer' : 'not-allowed',
                                }}>
                                {h.is_current && (
                                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: GOLD, letterSpacing: '0.06em', marginBottom: '2px' }}>{t('booking.currentTime')}</div>
                                )}
                                {/* Start time only, as the 30-minute grid shows it.
                                    The end time is in the summary once one is picked. */}
                                <TimeLabel tm={h.start_time} />
                                {!isReschedule && !makeUp && h.points != null && (
                                  <span style={{ display: 'block', fontSize: '12px', marginTop: '3px', fontVariantNumeric: 'tabular-nums', color: usable ? GOLD : '#9aa6ba' }}>
                                    {t('points.unit', { n: nf(h.points) })}
                                  </span>
                                )}
                                {h.off_peak && (
                                  <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.1em', color: '#56647d', marginTop: '3px' }}>{t('booking.offPeak')}</div>
                                )}
                                {!isTrial && usable && w24 && (
                                  <div style={{ fontSize: '11.5px', color: GOLD, marginTop: '2px', fontWeight: 700 }}>24h</div>
                                )}
                                {isReschedule && (
                                  <div style={{ fontSize: '11.5px', color: '#56647d', marginTop: '2px', fontWeight: 700 }}>{t('booking.noExtraCharge')}</div>
                                )}
                                {/* Every coach who can teach the whole hour, not only
                                    the one pre-picked -- the same faces the 30-minute
                                    grid shows. The coach is chosen below once a time is. */}
                                <CoachNames ids={(h.opts as { coach1_id: string }[]).map(x => x.coach1_id)} first={h.pick?.coach1_id} />
                              </button>
                            )
                          }} />
                      )}
                      {(() => {
                        const cur = selectedHour ? rows.find((h: any) => h.start_time === selectedHour.start_time) : null
                        if (!cur || coachFilter !== 'any' || hourBasket) return null
                        return (
                          <div style={{ marginTop: '12px', background: '#fff', border: `1px solid ${GOLD}66`, borderRadius: '12px', padding: '12px 14px' }}>
                            <div style={{ fontSize: '13.5px', color: '#56647d', marginBottom: '10px' }}>
                              {t('booking.coachesAt', { time: formatTime(cur.start_time) })}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                              {cur.opts.map((x: any) => {
                                const on = selectedHour?.coach1_id === x.coach1_id
                                return (
                                  <button key={x.coach1_id}
                                    onClick={() => {
                                      if (on) return
                                      const c1 = coaches.find(c => c.id === x.coach1_id)
                                      if (c1) setSelectedCoach(c1)
                                      setSelectedHour({ ...cur, ...x })
                                    }}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '40px', padding: '0 14px 0 6px', borderRadius: '999px', cursor: on ? 'default' : 'pointer',
                                      border: `1.5px solid ${on ? GOLD : '#e3ebf6'}`, background: on ? `${GOLD}20` : 'transparent',
                                      color: on ? '#16294a' : '#56647d', fontSize: '14px', fontWeight: 700 }}>
                                    <Face id={x.coach1_id} size={26} />{coachName(x.coach1_id)}
                                  </button>
                                )
                              })}
                            </div>
                            {selectedCoach && (
                              <div style={{ fontSize: '13px', color: '#56647d', marginTop: '10px' }}>
                                {t('booking.coachPicked', { name: selectedCoach.first_name })}
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </div>
                  )
                })()}
                {!isTrial && (privateFlow && openings && coachFilter === 'any'
                  ? lessonLength === 30 && Object.keys(openings.days[localDs(selectedDate)] || {}).some(tm => bookableNow(localDs(selectedDate), tm) && isWithin24Hours(localDs(selectedDate), tm))
                  : timeSlots.some(sl => sl.available && sl.within24h)) && (
                  <div style={{ background: '#eef4fc', border: '1px solid #c9d8ee', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px', display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                    <span style={{ fontSize: '16px', color: '#a36100' }}><Icon name="warn" /></span>
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: GOLD, marginBottom: '4px' }}>{t('booking.within24.title')}</div>
                      <div style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.5 }}>{t('booking.within24.body')}</div>
                    </div>
                  </div>
                )}
                {groupFlow ? (
                  groupLoading ? (
                    <p style={{ color: '#56647d', fontSize: '15px' }}>{t('booking.groupLoading')}</p>
                  ) : (() => {
                    const ds2 = localDs(selectedDate)
                    const visible = groupClasses.filter((gc: any) => meetsLeadTime(ds2, gc.time))
                    if (visible.length === 0) return (
                      <div style={{ background: '#fff', borderRadius: '12px', padding: '24px', textAlign: 'center', border: '1px dashed #e3ebf6' }}>
                        <p style={{ color: '#56647d', fontSize: '15px' }}>
                          {myGroupBand ? t('booking.group.noneBand', { min: myGroupBand.min, max: myGroupBand.max }) : t('booking.group.none')}
                        </p>
                      </div>
                    )
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {visible.map((gc: any) => {
                          const w24 = isWithin24Hours(ds2, gc.time)
                          const sel = selectedSlot?.time === gc.time && selectedCoach?.id === gc.coach_id
                          const clickable = !gc.full && !gc.already_booked
                          const wKey = 'g:' + (gc.waitlist_session_id || '')
                          const canWait = gc.full && !gc.already_booked && !!gc.waitlist_session_id && !isReschedule && !makeUp
                          return (
                            <div key={gc.coach_id + gc.time}>
                            <button
                              onClick={() => {
                                if (!clickable) return
                                const c = coaches.find(x => x.id === gc.coach_id)
                                if (!c) return
                                setSelectedCoach(c)
                                setSelectedSlot({ time: gc.time, label: formatTime(gc.time), available: true, enrolled: gc.enrolled, max: gc.max, session_id: gc.session_id, within24h: w24 })
                              }}
                              disabled={!clickable}
                              style={{
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
                                padding: '14px 16px', borderRadius: '10px', textAlign: 'left', cursor: clickable ? 'pointer' : 'not-allowed',
                                border: `2px solid ${sel ? GOLD : clickable ? myBandColor + '55' : '#e3ebf6'}`,
                                background: sel ? `${GOLD}20` : clickable ? myBandColor + '18' : '#f6f9fd',
                              }}>
                              <span>
                                <span style={{ display: 'block', fontSize: '15px', fontWeight: 700, color: sel ? GOLD : clickable ? '#16294a' : '#56647d' }}>
                                  {formatTime(gc.time)} – {formatTime(gc.end_time)}
                                </span>
                                <span style={{ display: 'block', fontSize: '13px', color: clickable ? '#56647d' : '#9aa6ba', marginTop: '2px' }}>
                                  {t('booking.group.coachBand', { name: gc.coach_name, min: myGroupBand?.min ?? '', max: myGroupBand?.max ?? '' })}
                                </span>
                              </span>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                {!isReschedule && (() => { const pr = priceAt(ds2, gc.time, 30); return pr ? (
                                  <span style={{ textAlign: 'right' }}>
                                    <PriceTag price={pr} dim={!clickable} />
                                    {pr.offPeak && <span style={{ display: 'block', fontSize: '11px', fontWeight: 700, letterSpacing: '0.1em', color: '#56647d' }}>{t('booking.offPeak')}</span>}
                                  </span>
                                ) : null })()}
                                {w24 && clickable && <span style={{ fontSize: '11.5px', fontWeight: 700, color: GOLD }}>24h</span>}
                                <span style={{ fontSize: '12px', fontWeight: 700, padding: '3px 10px', borderRadius: '12px',
                                  color: gc.already_booked ? '#56647d' : gc.full ? '#56647d' : myBandColor,
                                  background: gc.already_booked || gc.full ? '#f6f9fd' : myBandColor + '22' }}>
                                  {gc.already_booked ? t('booking.booked') : gc.full ? t('booking.full') : t('booking.spotsLeft', { n: gc.max - gc.enrolled })}
                                </span>
                              </span>
                            </button>
                            {canWait && (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', marginTop: '6px' }}>
                                {waitState[wKey] && waitState[wKey] !== 'busy' && (
                                  <span role="status" style={{ fontSize: '12.5px', color: waitState[wKey] === 'ok' ? '#1f7a57' : '#c0392b' }}>{waitText(waitState[wKey])}</span>
                                )}
                                {waitState[wKey] !== 'ok' && (
                                  <button type="button" className="tap-auto" disabled={waitState[wKey] === 'busy'}
                                    onClick={() => joinWaitlist(wKey, { kind: 'group', class_session_id: gc.waitlist_session_id })}
                                    style={{ fontSize: '13px', fontWeight: 700, color: '#1f5fbf', background: '#eef3fb', border: '1px solid #cfdcef', borderRadius: '999px', padding: '6px 14px', cursor: 'pointer' }}>
                                    {t('wait.join')}
                                  </button>
                                )}
                              </div>
                            )}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })()
                ) : (privateFlow && openings && coachFilter === 'any') ? (lessonLength === 60 ? null : (() => {
                  const ds0 = localDs(selectedDate)
                  const day = openings.days[ds0] || {}
                  const times = Object.keys(day).filter(tm => bookableNow(ds0, tm)).sort()
                  if (times.length === 0) return (
                    <div style={{ background: '#fff', borderRadius: '12px', padding: '24px', textAlign: 'center', border: '1px dashed #e3ebf6' }}>
                      <p style={{ color: '#56647d', fontSize: '15px' }}>{t('booking.noSlots')}</p>
                    </div>
                  )
                  // This grid is one cell per time across coaches, so it asks the
                  // basket by date and time (keys carry the coach since 2026-10-05).
                  const curIds = selectedSlot ? (day[selectedSlot.time] || []) : []
                  const curShown = !!selectedSlot && curIds.length > 0 && (!batchFlow || !!basketAt(ds0, selectedSlot.time))
                  return (
                    <>
                      {batchFlow && (
                        <div style={{ fontSize: '13px', color: '#56647d', marginBottom: '8px' }}>{t('booking.oneADay')}</div>
                      )}
                      <AmPmColumns items={times} time={tm => tm} render={tm => {
                          const ids = day[tm]
                          const hit0 = basketAt(ds0, tm)
                          const inBasket = batchFlow && !!hit0
                          const on = inBasket || (!batchFlow && selectedSlot?.time === tm)
                          const pr = (isReschedule || isTrial) ? null : priceAt(ds0, tm, 30)
                          const cost0 = pr?.charged ?? 0
                          const affordable0 = !batchFlow || inBasket
                            || dueOf([...recurSel.values()].filter(x => x.date !== ds0).concat({ date: ds0, time: tm, label: '', points: cost0, coachId: '' }), 30) <= balance
                          const w24 = isWithin24Hours(ds0, tm)
                          const chosenCoach = inBasket ? hit0!.coachId : null
                          return (
                            <button key={tm} type="button" disabled={!affordable0} aria-pressed={on}
                              onClick={() => {
                                const cid = chosenCoach
                                  || spreadPick(ds0, ids)
                                const c = coaches.find(x => x.id === cid)
                                if (!c) return
                                choosePrivate(ds0, { time: tm, label: formatTime(tm), available: true, enrolled: 0, max: selectedCourse?.max_students ?? 1, within24h: w24 }, c)
                              }}
                              style={{
                                padding: '8px 4px', borderRadius: '10px', textAlign: 'center', minWidth: 0,
                                border: `2px ${batchFlow && !affordable0 ? 'dashed' : 'solid'} ${on ? GOLD : affordable0 ? '#e3ebf6' : '#e3ebf6'}`,
                                background: on ? `${GOLD}20` : affordable0 ? '#fff' : '#f6f9fd',
                                color: on ? GOLD : affordable0 ? '#16294a' : '#9aa6ba',
                                fontSize: '15px', fontWeight: 700, cursor: affordable0 ? 'pointer' : 'not-allowed', fontVariantNumeric: 'tabular-nums',
                              }}>
                              {inBasket ? <span aria-hidden="true">✓ </span> : ''}<TimeLabel tm={tm} />
                              {pr && <PriceTag price={pr} dim={!affordable0} onlyOff />}
                              {pr?.offPeak && (
                                <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.1em', color: '#56647d', marginTop: '3px' }}>{t('booking.offPeak')}</div>
                              )}
                              {!isTrial && w24 && <div style={{ fontSize: '11.5px', color: GOLD, marginTop: '2px', fontWeight: 700 }}>24h</div>}
                              <CoachNames ids={chosenCoach ? [chosenCoach] : ids}
                                first={chosenCoach || spreadPick(ds0, ids)} />
                            </button>
                          )
                        }} />
                      {curShown && (
                        <div style={{ marginTop: '12px', background: '#fff', border: `1px solid ${GOLD}66`, borderRadius: '12px', padding: '12px 14px' }}>
                          <div style={{ fontSize: '13.5px', color: '#56647d', marginBottom: '10px' }}>
                            {t('booking.coachesAt', { time: selectedSlot!.label })}
                          </div>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            {curIds.map(id => {
                              const on = selectedCoach?.id === id
                              return (
                                <button key={id}
                                  onClick={() => {
                                    if (on) return
                                    const c = coaches.find(x => x.id === id)
                                    if (c) choosePrivate(ds0, selectedSlot!, c)
                                  }}
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '40px', padding: '0 14px 0 6px', borderRadius: '999px', cursor: on ? 'default' : 'pointer',
                                    border: `1.5px solid ${on ? GOLD : '#e3ebf6'}`, background: on ? `${GOLD}20` : 'transparent',
                                    color: on ? '#16294a' : '#56647d', fontSize: '14px', fontWeight: 700 }}>
                                  <Face id={id} size={26} />{coachName(id)}
                                </button>
                              )
                            })}
                          </div>
                          {selectedCoach && (
                            <div style={{ fontSize: '13px', color: '#56647d', marginTop: '10px' }}>
                              {t('booking.coachPicked', { name: selectedCoach.first_name })}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )
                })()) : shownTimeSlots.length === 0 ? (
                  <div style={{ background: '#fff', borderRadius: '12px', padding: '8px', textAlign: 'center', border: '1px dashed #e3ebf6' }}>
                    {(slotsError || (privateFlow && openingsErr)) ? <LoadFailed onRetry={() => { setSlotsError(false); if (openingsErr) setSlotsRefresh(x => x + 1); else loadTimeSlots() }} />
                      : slotsLoading ? <SkeletonTimes />
                      : <MascotEmpty small text={t('booking.noSlots')} />}
                  </div>
                ) : (
                  <>
                  {batchFlow && (
                    <div style={{ fontSize: '13px', color: '#56647d', marginBottom: '8px' }}>{t('booking.oneADay')}</div>
                  )}
                  {lessonLength !== 60 && <AmPmColumns items={shownTimeSlots} time={slot => slot.time} render={slot => {
                      const ds0 = selectedDate ? localDs(selectedDate) : ''
                      // This grid is ONE coach's times: only that coach's lesson
                      // shows ticked here (found 2026-10-05).
                      const key0 = slotKey(ds0, slot.time, selectedCoach?.id ?? '')
                      const inBasket = batchFlow && recurSel.has(key0)
                      const on = inBasket || (!batchFlow && selectedSlot?.time === slot.time)
                      const cost0 = (batchFlow && selectedDate) ? (priceAt(ds0, slot.time, 30)?.charged ?? 0) : 0
                      // One private lesson per day. Two on the same date leaves
                      // "every Thursday at 10:20" with no single meaning -- the
                      // shortcut can only repeat one of them, and the family has
                      // no way to know which before pressing it. Picking a second
                      // time on a day REPLACES the first, so the affordability
                      // test has to give back what it would drop.
                      const sameDay = batchFlow ? [...recurSel.values()].filter(x => x.date === ds0) : []
                      const affordable0 = !batchFlow || inBasket
                        || dueOf([...recurSel.values()].filter(x => x.date !== ds0).concat({ date: ds0, time: slot.time, label: '', points: cost0, coachId: '' }), 30) <= balance
                      const usable0 = slot.available && affordable0
                      const wKey = `s:${selectedCoach?.id}|${ds0}|${slot.time}`
                      const waitBtn = !slot.available && slot.waitable && selectedCoach && selectedCourse ? (
                        waitState[wKey] && waitState[wKey] !== 'busy'
                          ? <span role="status" style={{ display: 'block', fontSize: '11.5px', marginTop: '4px', color: waitState[wKey] === 'ok' ? '#1f7a57' : '#c0392b' }}>{waitText(waitState[wKey])}</span>
                          : <button type="button" className="tap-auto" disabled={waitState[wKey] === 'busy'}
                              onClick={() => joinWaitlist(wKey, { kind: 'slot', coach_id: selectedCoach.id, course_type_id: selectedCourse.id, date: ds0, time: slot.time, minutes: 30 })}
                              style={{ display: 'block', width: '100%', marginTop: '4px', fontSize: '12px', fontWeight: 700, color: '#1f5fbf', background: '#eef3fb', border: '1px solid #cfdcef', borderRadius: '8px', padding: '5px 6px', cursor: 'pointer' }}>
                              {t('wait.join')}
                            </button>
                      ) : null
                      const cell = (
                        <button key={slot.time} type="button" aria-pressed={on}
                        onClick={() => {
                          if (!slot.available || !selectedDate || !selectedCoach) return
                          if (batchFlow && !affordable0) return
                          choosePrivate(ds0, slot, selectedCoach)
                        }}
                        disabled={!usable0}
                        style={{
                          width: '100%', boxSizing: 'border-box',
                          padding: '10px 4px', borderRadius: '10px',
                          border: `2px ${batchFlow && !affordable0 && !inBasket && slot.available ? 'dashed' : 'solid'} ${on ? GOLD : usable0 ? (slot.fill ? slot.fill + '55' : '#e3ebf6') : '#e3ebf6'}`,
                          background: on ? `${GOLD}20` : usable0 ? (slot.fill ? slot.fill + '22' : '#fff') : '#f6f9fd',
                          color: on ? GOLD : usable0 ? '#16294a' : '#9aa6ba',
                          fontSize: '15px', fontWeight: 700, cursor: usable0 ? 'pointer' : 'not-allowed',
                          textAlign: 'center', fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {inBasket ? <span aria-hidden="true">✓ </span> : ''}<TimeLabel tm={slot.time} />
                        {(() => {
                          if (isReschedule || isTrial || !selectedDate) return null
                          const pr = priceAt(localDs(selectedDate), slot.time, 30)
                          if (!pr) return null
                          return (
                            <>
                              <PriceTag price={pr} dim={!slot.available} onlyOff />
                              {pr.offPeak && (
                                <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.1em', color: slot.available ? '#56647d' : '#9aa6ba', marginTop: '3px' }}>{t('booking.offPeak')}</div>
                              )}
                            </>
                          )
                        })()}
                        {!isTrial && slot.available && slot.within24h && (
                          <div style={{ fontSize: '11.5px', color: GOLD, marginTop: '2px', fontWeight: 700 }}>24h</div>
                        )}
                        {selectedCourse && (selectedCourse.slug === '1on4' || selectedCourse.slug === 'team') && (
                          <div style={{ fontSize: '11.5px', color: '#56647d', marginTop: '2px' }}>{t('booking.spotsLeft', { n: slot.max - slot.enrolled })}</div>
                        )}
                      </button>
                      )
                      return waitBtn ? <div key={slot.time}>{cell}{waitBtn}</div> : cell
                    }} />}
                  </>
                )}
                {elsewhereNote(elsewhereDay(localDs(selectedDate)), r => t('booking.loc.elsewhereDay', {
                  here: herePoolName, there: r.name, n: r.n,
                  date: fmtDate(selectedDate, dateLoc, { month: 'short', day: 'numeric' }),
                }), selectedDate)}
              </div>
            )}

            {groupFlow && !fixedPath && (() => {
              const byDate: Record<string, any[]> = {}
              for (const d of groupWeeks) byDate[d.date] = d.classes || []
              const todayDs = localDs(today)
              // A make-up voucher whose dates hold no class it can book: said,
              // with a way to the desk -- the cells alone were all hidden and
              // the calendar looked broken (20-role test, 2026-12-01).
              const makeUpEmpty = !!makeUp && !groupWeeksErr && groupWeeksFor === groupClassesUrl(location ?? null)
                && !groupWeeks.some((d: any) => d.date >= todayDs && makeUpDateOk(d.date)
                  && (d.classes || []).some((c: any) => meetsLeadTime(d.date, c.time) && !c.full && !c.already_booked))
              return (
                <div>
                  {elsewhereNote(elsewhereGroup(), r => t('booking.loc.elsewhereGroup', { here: herePoolName, there: r.name, n: r.n }))}
                  {groupWeeksErr && <LoadFailed onRetry={() => setSlotsRefresh(x => x + 1)} />}
                  {makeUpEmpty && (
                    <div role="status" style={{ textAlign: 'center', margin: '6px 0 14px' }}>
                      <p style={{ margin: '0 0 10px', fontSize: 14, color: '#56647d' }}>{t('booking.makeUp.noDays')}</p>
                      <button type="button" className="tap-auto" onClick={() => openChat()}
                        style={{ minHeight: 44, padding: '0 18px', borderRadius: 10, border: '1px solid #d3deec', background: '#fff', color: NAVY, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
                        {t('dash.up.messageUs')}
                      </button>
                    </div>
                  )}
                  {/* One continuous run of weeks, starting with the week we are in.
                      Past weeks are gone, and a new month does not start a new
                      grid -- it just carries on in the same rows, with the 1st of
                      the month labelled -- so there are no blank cells between
                      September and October. A ticked lesson in September still
                      stays in view while the family looks at October. */}
                  {(() => {
                    // With a make-up voucher the calendar covers the voucher's own
                    // dates and nothing else (owner, 2026-10-03): from the week its
                    // window opens (or this week) to the week it expires.
                    const winFrom = makeUp?.usableFrom && makeUp.usableFrom > todayDs ? new Date(makeUp.usableFrom + 'T00:00:00') : today
                    const weekStart0 = new Date(winFrom.getFullYear(), winFrom.getMonth(), winFrom.getDate() - winFrom.getDay())
                    const lastDay = makeUp ? new Date(makeUp.expiresOn + 'T00:00:00') : new Date(today.getFullYear(), today.getMonth() + monthsShown, 0)
                    const days: Date[] = []
                    for (const d = new Date(weekStart0); d <= lastDay || days.length % 7 !== 0; d.setDate(d.getDate() + 1)) days.push(new Date(d))
                    // A row the month line runs above gets extra room, and the
                    // line sits in the middle of it rather than squeezed into the
                    // 4px gap between cells.
                    const GAP = 4, EXTRA = 14
                    const rowEdge = Array.from({ length: days.length / 7 }, (_, r) =>
                      r > 0 && days.slice(r * 7, r * 7 + 7).some((d, k) => days[(r - 1) * 7 + k].getMonth() !== d.getMonth()))
                    const lineTop = (r: number) => -((rowEdge[r] ? GAP + EXTRA : GAP) / 2) - 1.5
                    const lineAt = (r: number) => `${lineTop(r)}px`
                    return (
                      <div style={{ marginBottom: '18px' }}>
                        {/* Pinned under the site's 64px navbar (top: 0 put it BEHIND the
                            navbar, so it never showed once you scrolled), so the
                            weekdays stay in view all the way down the calendar. */}
                        <div style={{ position: 'sticky', top: 'var(--nav-cover, 64px)', transition: 'top .55s cubic-bezier(.25,.8,.25,1)', zIndex: 3, background: PAGE_TINT, padding: '10px 0 6px', marginBottom: '4px', borderBottom: '1px solid #e3ebf6', boxShadow: '0 6px 10px -6px rgba(18,37,74,0.18)' }}>
                          {/* The page title rides along with the weekdays, like the
                              month name above the weekday letters in a phone's
                              calendar. The dark band reaches into the left margin so
                              the month names there slide under it, not over it. */}
                          {!isPhone && <div aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: '-120px', width: '120px', background: PAGE_TINT }} />}
                          <h2 style={{ fontFamily: FONT_DISPLAY, fontSize: 'clamp(20px,2.5vw,28px)', fontWeight: 900, color: '#16294a', margin: '0 0 14px' }}>{t('booking.s4.title')}</h2>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px', position: 'relative' }}>
                          {[0, 1, 2, 3, 4, 5, 6].map(d => (
                            <div key={d} style={{ textAlign: 'center', fontSize: isPhone ? '13px' : '14px', fontWeight: 700, letterSpacing: '1px', color: d === 0 || d === 6 ? '#16294a' : '#56647d', padding: '4px 0' }}>{t('date.weekdayShort.' + d)}</div>
                          ))}
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px', position: 'relative' }}>
                          {days.map((dt, idx) => {
                            const y = dt.getFullYear()
                            const m = dt.getMonth()
                            const i = dt.getDate() - 1
                            const mm2 = String(m + 1).padStart(2, '0')
                            const ds = `${y}-${mm2}-${String(i + 1).padStart(2, '0')}`
                            // The month is named where it starts, and on the very
                            // first cell so the top row is never nameless.
                            const monthTag = idx === 0 || i === 0
                            const weekend = dt.getDay() === 0 || dt.getDay() === 6
                            const monthLabel = fmtDate(dt, dateLoc, { month: 'short' })
                            // A gold line where one month meets the next: along the
                            // top of any day whose week-above is the old month, and
                            // down the left of the 1st. Together they step round the
                            // month like a staircase, so October reads as a block.
                            const above = idx >= 7 ? days[idx - 7] : null
                            const before = idx % 7 !== 0 ? days[idx - 1] : null
                            const edgeTop = !!above && above.getMonth() !== m
                            const edgeLeft = !!before && before.getMonth() !== m
                            const row = Math.floor(idx / 7)
                            // A voucher shows only what it can book: no full or
                            // already-booked times, and no day outside its dates or
                            // with nothing left -- those cells are left empty, not
                            // greyed (owner, 2026-10-03). The empty cell keeps the
                            // weekday columns in line.
                            const slots = (byDate[ds] || []).filter((c: any) => meetsLeadTime(ds, c.time)
                              && (!makeUp || (!c.full && !c.already_booked)))
                            const isPast = ds < todayDs
                            const hideDay = (!!makeUp && (isPast || !makeUpDateOk(ds) || slots.length === 0)) || (isReschedule && !rescheduleDateOk(ds))
                            const isToday2 = ds === todayDs
                            const open = openDay === ds
                            const anyPicked = slots.some((sl: any) => recurSel.has(slotKey(ds, sl.time, sl.coach_id)))
                            // The phone's time panel opens under the week the day is in.
                            const endsWeek = idx % 7 === 6
                            const rowStart = idx - (idx % 7)
                            const openInThisWeek = isPhone && openDay != null
                              && days.slice(rowStart, idx + 1).some(x => localDs(x) === openDay)
                            const openSlots = openInThisWeek ? (byDate[openDay!] || []).filter((c: any) => meetsLeadTime(openDay!, c.time)
                              && (!makeUp || (!c.full && !c.already_booked))) : []
                            return (
                              <React.Fragment key={ds}>
                              <div style={{ visibility: hideDay ? 'hidden' : undefined, opacity: singlePath && ds > singleMax ? 0.45 : undefined, backgroundColor: '#fff', backgroundImage: isPast ? 'repeating-linear-gradient(135deg, rgba(18,37,74,0.05) 0px, rgba(18,37,74,0.05) 2px, transparent 2px, transparent 10px)' : 'none', border: `1px solid ${open ? GOLD : anyPicked && isPhone ? GOLD + '77' : isToday2 ? GOLD + '66' : '#e3ebf6'}`, borderRadius: isPhone ? '9px' : '10px', padding: isPhone ? '0' : '8px 6px 7px', minHeight: isPhone ? '60px' : '100px', minWidth: 0, position: 'relative', marginTop: rowEdge[row] ? `${EXTRA}px` : 0 }}>
                                {!isPhone && (idx === 0 || (edgeTop && idx % 7 === 0)) && (
                                  // On a wide screen the month sits in the margin, level with
                                  // the start of its line. A phone has no margin to spare, so
                                  // there the 1st of the month carries a small tag instead.
                                  <span style={{ position: 'absolute', right: 'calc(100% + 14px)', top: idx === 0 ? '2px' : `${lineTop(row) + 1.5 - 12}px`,
                                    lineHeight: '24px', whiteSpace: 'nowrap', fontSize: '19px', fontWeight: 800, color: GOLD }}>{monthLabel}</span>
                                )}
                                {edgeTop && <span aria-hidden style={{ position: 'absolute', top: lineAt(row), left: idx % 7 === 0 ? 0 : '-4px', right: idx % 7 === 6 ? 0 : '-4px', height: '3px', borderRadius: '2px', background: AMBER, zIndex: 1 }} />}
                                {edgeLeft && <span aria-hidden style={{ position: 'absolute', left: '-4px', top: lineAt(row), bottom: lineAt(row + 1), width: '3px', borderRadius: '2px', background: AMBER, zIndex: 1 }} />}
                                {isPhone ? (
                                  <button onClick={() => { if (slots.length === 0) return; setOpenDay(open ? null : ds) }}
                                    disabled={slots.length === 0}
                                    style={{ width: '100%', minHeight: '60px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '6px', background: 'transparent', border: 'none', borderRadius: '8px', padding: '4px 0', cursor: slots.length === 0 ? 'default' : 'pointer' }}>
                                    <span style={{ fontSize: '17px', lineHeight: 1.1, color: anyPicked ? GOLD : isToday2 ? GOLD : isPast ? '#9aa6ba' : weekend ? '#16294a' : '#56647d', fontWeight: weekend ? 800 : 600 }}>{monthTag && <span style={{ display: 'block', width: 'fit-content', margin: '0 auto 3px', fontSize: '10px', fontWeight: 800, color: NAVY, background: AMBER, borderRadius: '4px', padding: '1px 5px', lineHeight: 1.25 }}>{monthLabel}</span>}{i + 1}</span>
                                    <span style={{ display: 'flex', gap: '4px', height: '7px', alignItems: 'center' }}>
                                      {slots.map((sl: any) => {
                                        const picked = recurSel.has(slotKey(ds, sl.time, sl.coach_id))
                                        const prop = !picked && ghost.has(slotKey(ds, sl.time, sl.coach_id))
                                        const gone = sl.full || sl.already_booked
                                        return <span key={sl.coach_id + sl.time} style={{ width: '7px', height: '7px', borderRadius: '50%', background: picked ? AMBER : (gone || prop) ? 'transparent' : myBandColor, border: prop ? `1px solid ${GOLD}` : gone ? '1px solid #e3ebf6' : 'none' }} />
                                      })}
                                    </span>
                                  </button>
                                ) : (
                                  <>
                                    {/* Saturdays and Sundays in a lighter shade, weekdays in full
                                        white, as a phone calendar does -- the column tells you the
                                        day without a word in every cell. */}
                                    <div style={{ textAlign: 'center', fontSize: '17px', lineHeight: 1.2, fontWeight: weekend ? 800 : 600, marginBottom: '7px', color: isToday2 ? GOLD : isPast ? '#9aa6ba' : weekend ? '#16294a' : '#56647d' }}>{i + 1}</div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                      {slots.map((sl: any) => {
                                        const w24 = isWithin24Hours(ds, sl.time)
                                        const key = slotKey(ds, sl.time, sl.coach_id)
                                        const inBasket = recurSel.has(key)
                                        const cost = priceAt(ds, sl.time, 30)?.charged ?? 0
                                        // Outside a make-up voucher's dates a cell looks as unavailable as it is.
                                        // Another coach's lesson at this date and time would be swapped
                                        // out at the same price, so that cell stays affordable.
                                        const affordable = makeUpDateOk(ds) && rescheduleDateOk(ds) && (isReschedule || inBasket || !!basketAt(ds, sl.time) || dueWith({ date: ds, time: sl.time, label: '', points: cost, coachId: sl.coach_id }) <= balance)
                                        const clickable = !sl.full && !sl.already_booked && affordable
                                        const proposed = !inBasket && ghost.has(key)
                                        const cellBorder = inBasket ? GOLD : proposed ? `${GOLD}99` : sl.full || sl.already_booked ? 'rgba(255,255,255,0.06)' : !affordable ? 'rgba(255,255,255,0.10)' : myBandColor + '55'
                                        return (
                                          <button key={sl.coach_id + sl.time}
                                            onClick={() => toggleSlot(ds, dt, sl)}
                                            disabled={!clickable}
                                            style={{
                                              padding: '6px 4px', borderRadius: '7px', textAlign: 'center',
                                              border: `2px ${proposed || (!affordable && !inBasket && !sl.full && !sl.already_booked) ? 'dashed' : 'solid'} ${cellBorder}`,
                                              background: inBasket ? `${GOLD}20` : proposed ? `${GOLD}0d` : clickable ? myBandColor + '18' : '#f6f9fd',
                                              cursor: clickable ? 'pointer' : 'not-allowed',
                                            }}>
                                            {/* Each of the seven columns is about 47px on a phone, so the
                                                time and the seat count get a line each. They were side by
                                                side with no whitespace between the two spans -- which gives
                                                the browser nowhere to break, so "4 left" was painted outside
                                                the cell rather than wrapped inside it. */}
                                            <span style={{ display: 'block', fontSize: '13px', lineHeight: 1.25, fontWeight: 700, color: inBasket ? GOLD : proposed ? `${GOLD}cc` : clickable ? '#16294a' : '#56647d' }}>
                                              <span style={{ display: 'block', whiteSpace: 'nowrap' }}>{inBasket ? '✓ ' : ''}{formatTime(sl.time)}</span>
                                              <span style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, marginTop: '2px', whiteSpace: 'nowrap', color: sl.already_booked ? '#56647d' : sl.full ? '#56647d' : inBasket ? GOLD : !affordable ? '#9aa6ba' : myBandColor }}>
                                                {sl.already_booked ? '✓' : sl.full ? t('booking.full') : !affordable ? (!makeUpDateOk(ds) ? t('booking.makeUp.outside') : arrearsBlocks ? t('booking.arrears.slot') : t('booking.group.tooDear')) : t('booking.spotsLeft', { n: sl.max - sl.enrolled })}
                                              </span>
                                              {w24 && clickable ? <span style={{ display: 'block', fontSize: '11px', marginTop: '1px', color: GOLD }}>24h</span> : null}
                                            </span>
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </>
                                )}
                              </div>
                              {isPhone && endsWeek && openInThisWeek && (
                                <div style={{ gridColumn: '1 / -1', background: '#fff', border: `1px solid ${GOLD}55`, borderRadius: '14px', padding: '14px 14px 12px', margin: '4px 0 6px', position: 'relative', zIndex: 2 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', gap: '8px' }}>
                                    <span style={{ fontSize: '16px', fontWeight: 700, color: '#16294a' }}>
                                      {fmtDate(new Date(openDay! + 'T00:00:00'), dateLoc, { weekday: 'long', month: 'long', day: 'numeric' })}
                                    </span>
                                    <button onClick={() => setOpenDay(null)} style={{ background: 'none', border: 'none', padding: '8px 4px', minHeight: '40px', fontSize: '14px', color: '#56647d', cursor: 'pointer' }}>{t('common.close')}</button>
                                  </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                    {openSlots.map((sl: any) => {
                                      const key = slotKey(openDay!, sl.time, sl.coach_id)
                                      const inBasket = recurSel.has(key)
                                      const pr = priceAt(openDay!, sl.time, 30)
                                      const cost = pr?.charged ?? 0
                                      const affordable = makeUpDateOk(openDay!) && rescheduleDateOk(openDay!) && (isReschedule || inBasket || !!basketAt(openDay!, sl.time) || dueWith({ date: openDay!, time: sl.time, label: '', points: cost, coachId: sl.coach_id }) <= balance)
                                      const clickable = !sl.full && !sl.already_booked && affordable
                                      const w24 = isWithin24Hours(openDay!, sl.time)
                                      return (
                                        <button key={sl.coach_id + sl.time}
                                          onClick={() => toggleSlot(openDay!, new Date(openDay! + 'T00:00:00'), sl)}
                                          disabled={!clickable}
                                          style={{ minHeight: '62px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '11px 14px', borderRadius: '12px', textAlign: 'left',
                                            border: `2px solid ${inBasket ? GOLD : clickable ? myBandColor + '55' : '#e3ebf6'}`,
                                            background: inBasket ? `${GOLD}20` : clickable ? myBandColor + '14' : '#f6f9fd',
                                            cursor: clickable ? 'pointer' : 'not-allowed' }}>
                                          <span>
                                            <span style={{ display: 'block', fontSize: '17px', fontWeight: 700, color: inBasket ? GOLD : clickable ? '#16294a' : '#56647d' }}>{formatTime(sl.time)}</span>
                                            <span style={{ display: 'block', fontSize: '13px', marginTop: '3px', color: clickable ? '#56647d' : '#9aa6ba' }}>
                                              {sl.already_booked ? t('booking.booked') : sl.full ? t('booking.full') : !affordable ? (!makeUpDateOk(openDay!) ? t('booking.makeUp.outside') : arrearsBlocks ? t('booking.arrears.slot') : t('booking.group.tooDear')) : t('booking.spotsLeft', { n: sl.max - sl.enrolled })}
                                              {w24 && clickable ? ' · 24h' : ''}
                                            </span>
                                          </span>
                                          <span style={{ display: 'flex', alignItems: 'center', gap: '9px', flexShrink: 0 }}>
                                            {pr && !isReschedule && !makeUp && <PriceTag price={pr} dim={!clickable} />}
                                            <span style={{ width: '28px', height: '28px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '15px', fontWeight: 700,
                                              border: inBasket ? 'none' : '1.5px solid #e3ebf6', background: inBasket ? AMBER : 'transparent', color: NAVY }}>{inBasket ? '✓' : ''}</span>
                                          </span>
                                        </button>
                                      )
                                    })}
                                  </div>
                                </div>
                              )}
                              </React.Fragment>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })()}

                  {/* Not on the one-lesson path: it books 14 days ahead only (2026-11-04). */}
                  {monthsShown < 6 && !makeUp && !singlePath && (
                    <button onClick={() => setMonthsShown(n => n + 1)}
                      style={{ width: '100%', marginBottom: '16px', padding: '11px', background: 'transparent', border: '1px dashed #e3ebf6', borderRadius: '10px', color: '#56647d', fontSize: '13.5px', fontWeight: 600, cursor: 'pointer' }}>
                      {t('booking.group.loadMore')}
                    </button>
                  )}
                  {singlePath && (
                    <div style={{ fontSize: '12.5px', color: '#56647d', marginBottom: '8px', lineHeight: 1.5 }}>{t('booking.lock.legend', { n: SINGLE_DAYS })}</div>
                  )}
                  <div style={{ fontSize: '13px', color: '#56647d', marginBottom: '8px' }}>
                    {myGroupBand ? t('booking.group.showingBand', { name: selectedStudent?.full_name || '', min: myGroupBand.min, max: myGroupBand.max }) : t('booking.group.showing', { name: selectedStudent?.full_name || '' })}
                  </div>
                  {/* "Ready" only for a lesson that can be booked as a single;
                      a date past the window is being set up as a fixed class
                      in the panel below, and nothing is ready yet. */}
                  {selectedSlot && selectedDate && selectedCoach && !fixedOnly && (
                    <div style={{ background: `${GOLD}12`, border: `1px solid ${GOLD}55`, borderRadius: '10px', padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '14px', fontWeight: 600, color: '#16294a' }}>
                        {fmtDate(selectedDate, dateLoc, { weekday: 'short', month: 'short', day: 'numeric' })} · {selectedSlot.label}
                        <span style={{ fontSize: '13px', fontWeight: 400, color: '#56647d', marginLeft: '8px' }}>{t('booking.group.withCoach', { name: selectedCoach.first_name })}</span>
                      </span>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: GOLD }}>{t('booking.group.ready')}</span>
                    </div>
                  )}
                </div>
              )
            })()}

                {/* The basket. Without it, picking a second weekday looks like
                    it replaced the first, and the family books twice. Only
                    from the second lesson on (owner, 2026-11-01): with one,
                    the bar at the foot already says "1 lesson · 65 points". */}
                {fixedFlow && (fixedPath ? recurSel.size > 0 : recurSel.size > 1) && !recurOpen && (
                  <div style={{ marginTop: '10px', background: '#fff', border: `1px solid ${GOLD}55`, borderRadius: '12px', padding: fixedPath ? '4px 12px 12px' : '14px 16px' }}>
                    {/* Every week holds one class, and the bar below says the
                        count and total: no heading row there. */}
                    {!fixedPath && <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                      {/* The sticky bar carries the total; this line carries
                          the count, because the chips below it are the thing
                          being counted and "8 lessons" is what the parent is
                          deciding about. */}
                      <span style={{ fontSize: '13px', letterSpacing: '0.08em', color: '#56647d' }}>
                        {t('booking.recur.basketTitle')}
                        <span style={{ marginLeft: '8px', letterSpacing: 0, color: GOLD, fontWeight: 700 }}>
                          {t('booking.recur.basketCount', { n: recurSel.size })}
                        </span>
                      </span>
                      <button onClick={() => setRecurSel(new Map())}
                        style={{ background: 'none', border: 'none', padding: 0, fontSize: '13px', color: '#56647d', cursor: 'pointer', textDecoration: 'underline' }}>
                        {t('booking.recur.clearAll')}
                      </button>
                    </div>}
                    {basketSplit.lines.map(l => (
                      <div key={l.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginTop: '10px', padding: '9px 11px', borderRadius: '8px', background: `${GOLD}12`, border: `1px solid ${GOLD}44` }}>
                        {/* Tap the class to open it again and change its dates
                            (owner, 2026-11-02). */}
                        <button type="button" onClick={() => editFixed(l.key)} disabled={recurBusy}
                          style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: GOLD }}>
                          <span style={{ display: 'block', fontSize: '13.5px', fontWeight: 700, lineHeight: 1.5 }}>{l.text}</span>
                          <span style={{ display: 'block', fontSize: '13px', fontWeight: 800, marginTop: '2px', textDecoration: 'underline' }}>{t('booking.recur.editFixed')}</span>
                        </button>
                        <button aria-label={t('booking.recur.removeFixed')}
                          onClick={() => setRecurSel(prev => { const n = new Map(prev); for (const [k, v] of prev) if (v.fixed === l.key) n.delete(k); return n })}
                          style={{ background: 'none', border: 'none', padding: '2px 6px', fontSize: '15px', color: '#56647d', cursor: 'pointer' }}>×</button>
                      </div>
                    ))}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px' }}>
                      {basketSplit.singles.map(x => (
                        <button key={x.date + x.time}
                          onClick={() => setRecurSel(prev => { const n = new Map(prev); n.delete(slotKey(x.date, x.time, x.coachId)); return n })}
                          style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, padding: '5px 9px', borderRadius: '6px', background: `${GOLD}18`, border: `1px solid ${GOLD}44`, color: GOLD, cursor: 'pointer' }}>
                          {fmtDate(new Date(x.date + 'T00:00:00'), locale === 'en' ? 'en-US' : locale, { month: 'short', day: 'numeric' })}
                          {basketTimes.size > 1 ? ` · ${x.label}` : ''}
                          {basketCoaches.size > 1 ? ` · ${x.coachName || ''}` : ''}
                          <span aria-hidden style={{ color: '#56647d' }}>×</span>
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize: '13px', color: '#56647d', marginTop: '10px', lineHeight: 1.6 }}>
                      {/* A voucher books one lesson and takes no points: the
                          ordinary basket line ("add more, charged at once,
                          balance after") was wrong for it. */}
                      {makeUp ? t('booking.makeUp.basketHint') : fixedPath ? t('booking.fixed.oneOnly') : t('booking.recur.basketHint', { points: nf(Math.max(0, balance - basketTotal)) })}
                    </div>
                  </div>
                )}
                {recurMsg && (
                  <div style={{ marginTop: '10px', background: '#e6f4ee', border: '1px solid #b7e0cc', borderRadius: '10px', padding: '12px 16px', color: '#1f7a57', fontSize: '14px', fontWeight: 600 }}>{recurMsg}</div>
                )}
                {fixedFlow && selectedSlot && selectedDate && selectedCoach && !recurOpen && !makeUp && !fixedPath && (
                  <button disabled={recurBusy}
                    onClick={() => { setFixedOnly(false); openFixed(localDs(selectedDate), selectedSlot.time, selectedCoach.id) }}
                    style={{ marginTop: '10px', width: '100%', padding: '13px', background: 'transparent', border: `1px solid ${GOLD}`, borderRadius: '10px', color: GOLD, fontSize: '14px', fontWeight: 700, cursor: recurBusy ? 'wait' : 'pointer' }}>
                    {recurBusy ? t('booking.recur.loading') : t('booking.recur.cta', { weekday: fmtDate(selectedDate, locale === 'en' ? 'en-US' : locale, { weekday: 'long' }), time: selectedSlot.label })}
                  </button>
                )}
                {fixedFlow && recurOpen && selectedSlot && selectedDate && selectedCoach && (
                  <div ref={fixedPanelRef} style={{ marginTop: '10px', background: '#fff', border: `1px solid ${GOLD}66`, borderRadius: '12px', padding: '16px', boxShadow: '0 12px 30px rgba(18,37,74,0.12)' }}>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: GOLD }}>
                      {t('booking.recur.everyWeekday', { weekday: fmtDate(selectedDate, locale === 'en' ? 'en-US' : locale, { weekday: 'long' }), time: selectedSlot.label })}
                      {/* A fixed class is one coach, so the panel names them. */}
                      {` · ${selectedCoach.first_name}`}
                    </div>
                    <div style={{ fontSize: '13px', color: '#56647d', marginTop: '4px' }}>
                      {t('booking.recur.skipHint')}
                    </div>
                    {/* Every week holds one class: say which one this replaces. */}
                    {fixedPath && (() => {
                      const here = `${selectedDate.getDay()}|${selectedSlot.time}|${selectedCoach.id}`
                      const old = basketSplit.lines.find(l => l.key !== here)
                      return old ? (
                        <div style={{ fontSize: '13px', color: '#9a5b00', background: '#fdf3e1', border: '1px solid #f3dcae', borderRadius: '8px', padding: '8px 10px', marginTop: '10px', lineHeight: 1.6 }}>
                          {t('booking.fixed.replaces', { line: old.text })}
                        </div>
                      ) : null
                    })()}
                    {fixedOnly && (
                      <div style={{ fontSize: '13px', color: '#9a5b00', background: '#fdf3e1', border: '1px solid #f3dcae', borderRadius: '8px', padding: '8px 10px', marginTop: '10px', lineHeight: 1.6 }}>
                        {t('booking.recur.singleOnly14', { n: SINGLE_DAYS })}
                      </div>
                    )}

                    {/* The dates as a calendar, one row a month (owner,
                        2026-11-02, version A of three): only the day of the
                        month in each cell -- no points; the total is below --
                        and every date the grid has read is on screen, with no
                        box of its own to scroll. A tap skips that week or
                        takes it back. Ten come pre-ticked. */}
                    {(() => {
                      const firstOn = recurShown.find((c: any) => subSel.has(c.date) || (c.status === 'ok' && ghostSel.has(slotKey(c.date, selectedSlot.time, selectedCoach.id))))
                      // The weeks this coach cannot take, up to the last week
                      // chosen (or the first ten when none is), and who could
                      // take each at the same time. One row per coach, with
                      // the weeks that coach can take (owner, 2026-11-02, A).
                      const chosenDates = [...chosen.keys()].map(k => k.split('|')[0]).sort()
                      const horizon = chosenDates[chosenDates.length - 1] || recurShown[Math.min(recurShown.length, FIXED_CLASS_MIN_LESSONS) - 1]?.date || ''
                      const gaps = recurShown.filter((c: any) => c.status !== 'ok' && Array.isArray(c.alts) && c.alts.length > 0 && c.date <= horizon)
                      const altRows = new Map<string, string[]>()
                      for (const c of gaps) for (const cid of c.alts as string[]) {
                        const taken = subSel.get(c.date)
                        if (taken && taken !== cid) continue
                        altRows.set(cid, [...(altRows.get(cid) || []), c.date])
                      }
                      const rows = [...altRows].sort((a, b) => b[1].length - a[1].length || coachRank(a[0]) - coachRank(b[0]))
                      const months: { ym: string; days: any[] }[] = []
                      for (const c of recurShown) {
                        const ym = String(c.date).slice(0, 7)
                        if (months[months.length - 1]?.ym !== ym) months.push({ ym, days: [] })
                        months[months.length - 1].days.push(c)
                      }
                      return (
                        <>
                          <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#3c4b66', margin: '14px 0 10px' }}>
                            {firstOn ? t('booking.recur.pickedFrom', { n: chosen.size, date: mdOf(firstOn.date) }) : t('booking.recur.pickedNone')}
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {/* One row a month, each cell its own 11/03 -- no month
                                column (owner, 2026-11-02). Five columns: a month
                                has at most five of one weekday. */}
                            {months.map(m => (
                              <div key={m.ym} role="group" aria-label={fmtDate(new Date(m.ym + '-01T00:00:00'), dateLoc, { month: 'long' })}
                                style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '6px' }}>
                                  {m.days.map((c: any) => {
                                    const key = slotKey(c.date, selectedSlot.time, selectedCoach.id)
                                    const dd = mdOf(c.date)
                                    const cell: React.CSSProperties = { minWidth: 0, height: '46px', borderRadius: '10px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontSize: '14.5px', fontWeight: 800, fontVariantNumeric: 'tabular-nums', padding: 0 }
                                    // A week this coach cannot take: closed, saying
                                    // why -- or, moved to another coach, in that
                                    // coach's own colour and name (tap to undo).
                                    if (c.status !== 'ok') {
                                      const sub = subSel.get(c.date)
                                      if (sub) return (
                                        <button key={key} data-fd={c.date} type="button" aria-pressed
                                          aria-label={`${fmtDate(new Date(c.date + 'T00:00:00'), dateLoc, { month: 'long', day: 'numeric' })} ${coachName(sub)}`}
                                          onClick={() => setSubSel(prev => { const n = new Map(prev); n.delete(c.date); return n })}
                                          style={{ ...cell, border: `2px solid ${SUB_COLOR}`, background: SUB_COLOR, color: '#fff', fontSize: '14px', lineHeight: 1.05, cursor: 'pointer' }}>
                                          {dd}<span style={{ fontSize: '10px', fontWeight: 800, maxWidth: '100%', padding: '0 3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{coachName(sub)}</span>
                                        </button>
                                      )
                                      const why = c.status === 'time_off' ? t('booking.recur.offShort') : c.status === 'no_class' ? t('booking.recur.noClassShort') : t('booking.recur.takenShort')
                                      return (
                                        <div key={key} data-fd={c.date} title={why} style={{ ...cell, border: '1px solid #e8edf4', background: '#f1f3f7', color: '#9aa6ba', fontSize: '13.5px', lineHeight: 1.1 }}>
                                          {dd}<span style={{ fontSize: '9.5px', fontWeight: 700 }}>{why}</span>
                                        </div>
                                      )
                                    }
                                    const on = ghostSel.has(key)
                                    const cost = recurQuote.get(c.date) ?? 0
                                    // A ticked date can always be unticked; only a
                                    // new one has to fit inside what is left.
                                    const room = on || otherTotal + chosenTotal + cost <= balance
                                    return (
                                      <button key={key} data-fd={c.date} type="button" disabled={!room} aria-pressed={on}
                                        aria-label={fmtDate(new Date(c.date + 'T00:00:00'), dateLoc, { month: 'long', day: 'numeric' })}
                                        onClick={() => setGhostSel(prev => {
                                          const n = new Set(prev)
                                          if (n.has(key)) n.delete(key); else n.add(key)
                                          return n
                                        })}
                                        style={{ ...cell, cursor: room ? 'pointer' : 'not-allowed',
                                          border: on ? `2px solid ${GOLD}` : `1.5px dashed ${room ? '#c3cfe1' : '#e3ebf6'}`,
                                          background: on ? GOLD : '#fff', color: on ? '#fff' : room ? '#56647d' : '#b7c2d4' }}>
                                        {dd}
                                      </button>
                                    )
                                  })}
                              </div>
                            ))}
                          </div>
                          {rows.length > 0 && (
                            <div style={{ marginTop: '12px', border: '1px solid #d8cdf3', background: '#f6f3fd', borderRadius: '10px', padding: '10px 12px' }}>
                              <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#4b3a8c' }}>
                                {t('booking.recur.altTitle', { coach: selectedCoach.first_name })}
                              </div>
                              {rows.map(([cid, ds]) => {
                                const mine = ds.every(d => subSel.get(d) === cid)
                                const add = ds.filter(d => !subSel.has(d))
                                const addCost = add.reduce((a, d) => a + (recurQuote.get(d) ?? 0), 0)
                                const can = mine || otherTotal + chosenTotal + addCost <= balance
                                return (
                                  <div key={cid} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '8px', background: '#fff', border: '1px solid #e3dcf6', borderRadius: '9px', padding: '8px 10px' }}>
                                    <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#16294a', minWidth: 0 }}>{joinList(locale, ds.map(mdOf))}</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '13.5px', fontWeight: 800, color: '#16294a' }}>
                                        <span aria-hidden style={{ width: 9, height: 9, borderRadius: '50%', background: coachColor(cid) }} />{coachName(cid)}
                                      </span>
                                      <button type="button" disabled={!can} className="tap-auto"
                                        onClick={() => setSubSel(prev => {
                                          const n = new Map(prev)
                                          if (mine) { for (const d of ds) n.delete(d) } else { for (const d of add) n.set(d, cid) }
                                          return n
                                        })}
                                        style={{ minHeight: '34px', padding: '0 12px', borderRadius: '999px', fontSize: '12.5px', fontWeight: 800, cursor: can ? 'pointer' : 'not-allowed', opacity: can ? 1 : 0.5,
                                          border: `1px solid ${SUB_COLOR}`, background: mine ? SUB_COLOR : '#fff', color: mine ? '#fff' : SUB_COLOR }}>
                                        {mine ? t('booking.recur.altOn') : t('booking.recur.altAdd')}
                                      </button>
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </>
                      )
                    })()}
                    <button disabled={recurBusy} type="button"
                      onClick={() => { moreFromRef.current = recurShown[recurShown.length - 1]?.date ?? ''; openFixed(fixedStart, selectedSlot.time, selectedCoach.id, fixedWeeks + FIXED_WEEKS_STEP, new Set(ghostSel), planMinutes, new Map(subSel)) }}
                      style={{ marginTop: '10px', background: 'none', border: 'none', padding: '4px 0', fontSize: '14px', fontWeight: 700, color: GOLD, cursor: recurBusy ? 'wait' : 'pointer' }}>
                      {recurBusy ? t('booking.recur.loading') : t('booking.recur.later')}
                    </button>
                    <div style={{ fontSize: '12.5px', color: '#56647d', marginTop: '4px', lineHeight: 1.5 }}>
                      {t('booking.recur.gridHint', { n: FIXED_CLASS_MIN_LESSONS })}
                    </div>
                    {/* Ten is the smallest class. If the wallet cannot cover
                        the first ten open dates, say so here rather than
                        leaving a button that can never light up. */}
                    {tenCost > 0 && otherTotal + tenCost > balance && (
                      <div style={{ fontSize: '13px', color: '#c0392b', background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '8px', padding: '8px 10px', marginTop: '8px', lineHeight: 1.6 }}>
                        {t('booking.recur.notEnoughFor10', { n: FIXED_CLASS_MIN_LESSONS, need: nf(tenCost), have: haveAfter(otherTotal) })}
                        <div><BuyPointsLink label={t('booking.short.cta')} /></div>
                      </div>
                    )}

                    {/* One line, not three (owner, 2026-11-02: shorter screens). */}
                    <div style={{ marginTop: '12px', padding: '10px 12px', borderRadius: '9px', background: '#f6f9fd', display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', fontSize: '13.5px', fontVariantNumeric: 'tabular-nums' }}>
                      <span style={{ fontWeight: 800, color: '#16294a' }}>{t('booking.recur.basket', { n: chosen.size, points: otherTotal + chosenTotal })}</span>
                      <span style={{ color: '#56647d' }}>{t('booking.recur.leftAfter', { n: nf(Math.max(0, balance - otherTotal - chosenTotal)) })}</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '13px' }}>
                      <button disabled={chosen.size < FIXED_CLASS_MIN_LESSONS}
                        onClick={() => {
                          const fixedKey = `${selectedDate.getDay()}|${selectedSlot.time}|${selectedCoach.id}`
                          setRecurSel(prev => {
                            // Every week: one weekday, one time -- a new class
                            // replaces the one chosen before (owner, 2026-11-02:
                            // two at once "seems to break").
                            const n = fixedPath ? new Map<string, PlanSlot>() : new Map(prev)
                            // Whatever the grid says about this slot is now the
                            // truth about it, so unticking the anchor date in
                            // here actually drops it.
                            // slotKeys are date|time; basket keys carry the coach
                            // (2026-10-05), so match on the lesson's own fields.
                            for (const [k, v] of prev) if (slotKeys.has(`${v.date}|${v.time}`)) n.delete(k)
                            for (const [key, points] of chosen) {
                              // key is date|time|coach; the coach is re-read below.
                              const [date, time] = key.split('|')
                              // One private lesson per day still holds: this
                              // slot's date displaces anything else that day.
                              if (!groupFlow) for (const k of [...n.keys()]) if (k.startsWith(date + '|')) n.delete(k)
                              const cid = key.split('|')[2] || selectedCoach.id
                              n.set(slotKey(date, time, cid), { date, time, label: selectedSlot.label, points, coachId: cid, coachName: coachName(cid), fixed: fixedKey })
                            }
                            return n
                          })
                          setRecurOpen(false)
                        }}
                        style={{ minHeight: '44px', borderRadius: '9px', background: chosen.size < FIXED_CLASS_MIN_LESSONS ? '#f6f9fd' : AMBER, color: chosen.size < FIXED_CLASS_MIN_LESSONS ? '#56647d' : NAVY, fontSize: '14px', fontWeight: 700, border: 'none', cursor: chosen.size < FIXED_CLASS_MIN_LESSONS ? 'not-allowed' : 'pointer' }}>
                        {chosen.size < FIXED_CLASS_MIN_LESSONS
                          ? t('booking.recur.needMore', { n: FIXED_CLASS_MIN_LESSONS, m: FIXED_CLASS_MIN_LESSONS - chosen.size })
                          : t('booking.recur.takeAll', { n: chosen.size })}
                      </button>
                      <button onClick={() => setRecurOpen(false)}
                        style={{ minHeight: '40px', borderRadius: '9px', border: '1px solid #e3ebf6', background: 'transparent', color: '#56647d', fontSize: '13.5px', cursor: 'pointer' }}>
                        {/* It only closes the panel: not 取消, which read as cancelling a lesson (run-2 J65). */}
                        {t('booking.recur.close')}
                      </button>
                    </div>
                  </div>
                )}

            {/* Loading more months makes this page thousands of pixels long, and
                the summary and the way forward used to sit at the bottom of all
                of it: pick a December lesson and you had to scroll past
                everything to act on it, or scroll back to see what you had
                chosen. Sticking the bar to the viewport means the page's length
                only affects browsing, never operating. Collapsing months would
                not have fixed this, and would have hidden chosen lessons -- the
                same fault as the pager we removed. */}
            {/* Every week, nothing chosen yet: no bar. Its 繼續 could only be
                off, and 更改 on the 上課方式 line is the way back -- so the page
                fits the screen (owner, 2026-11-02). */}
            {/* Nor while the panel is open: its own 就選這 N 堂 / 取消 decide,
                and a 繼續 under it booked the class chosen before (owner,
                2026-11-02: "what happens if I tap 5:25 now?"). */}
            {/* One lesson at a time, nothing chosen: no bar either, so the
                calendar fits a small phone with large text (14-role test 2, J51). */}
            {!(fixedPath && (recurSel.size === 0 || recurOpen)) && !(singlePath && !canContinue) && (
            <div className="msa-book-bar" style={{
              position: 'sticky', bottom: 0, zIndex: 5, marginTop: '24px',
              paddingTop: '12px', paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
              // The page's own colour, so it reads as part of the page until
              // content scrolls under it; a white slab here looked like a box.
              background: PAGE_TINT, borderTop: '1px solid #d6e0ee',
            }}>
              {fixedFlow && recurSel.size > 0 && (
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                  <span style={{ fontSize: '15px', fontWeight: 700, color: GOLD }}>
                    {/* Lessons a voucher pays for are said, not only "0 pts" (J99). */}
                    {makeUp ? t('booking.makeUp.basket', { n: recurSel.size })
                      : basketVoucherN > 0 ? t('booking.recur.basketVoucher', { n: recurSel.size, points: basketTotal, v: basketVoucherN })
                      : t('booking.recur.basket', { n: recurSel.size, points: basketTotal })}
                  </span>
                  {!makeUp && (
                    <span style={{ fontSize: '13px', color: '#56647d', fontVariantNumeric: 'tabular-nums' }}>
                      {t('booking.price.after')} {haveAfter(basketTotal)}
                    </span>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', gap: '12px' }}>
                <button onClick={() => {
                  // A reschedule or a make-up has no course step to go back to (the
                  // course is fixed -- a make-up is booked as the voucher's own kind
                  // of lesson), so its way out is back to the family's page.
                  // Back where they came from, as Android's back does (J64).
                  if (isReschedule || makeUp) {
                    if (window.history.length > 1) { window.history.back(); return }
                    router.push(isReschedule ? '/dashboard/schedule' : '/dashboard/me'); return
                  }
                  // Back to "how", which is the step before this one (BK15).
                  if (wayFlow && way) { resetWay(); return }
                  setStep(1); setSelectedDate(null); setSelectedSlot(null); setRecurOpen(false); setRecurPlan([]); setRecurSel(new Map())
                }} style={{
                  flex: 1, padding: '14px', background: '#fff',
                  color: '#16294a', border: '1px solid #d3deec',
                  borderRadius: '10px', fontSize: '14px', fontWeight: 600, cursor: 'pointer',
                }}>{isReschedule ? t('booking.cancelMove') : t('booking.back')}</button>
                <button
                  onClick={goToConfirm}
                  disabled={!canContinue}
                  style={{
                    flex: 2, padding: '14px',
                    // A button that cannot be pressed yet looks like every other
                    // one in the app: the same amber, faded (50-role test, 2026-11-05).
                    background: AMBER, color: NAVY, opacity: canContinue ? 1 : 0.45,
                    border: 'none', borderRadius: '10px',
                    fontSize: '15px', fontWeight: 800,
                    cursor: canContinue ? 'pointer' : 'not-allowed',
                  }}
                >{t('booking.continue')}</button>
              </div>
            </div>
            )}
          </div>
        )}

        {step === 4 && (() => {
          // Where the lesson is, once there is more than one pool to be at.
          const locNow = showLoc ? locList.find(l => l.id === location) : undefined
          return (
          <div ref={confirmRef}>
            <SectionTitle title={t('booking.s5.title')} gap={14} />
            <style>{`.bk-dates summary::-webkit-details-marker { display: none }
.bk-dates .bk-dates-less, .bk-dates[open] .bk-dates-more { display: none }
.bk-dates[open] .bk-dates-less { display: inline }`}</style>
            {arrearsNotice}
            {/* One summary card, each thing said once (owner, 2026-11-04, 問題 7
                選項 A): who, what, when, then the points; the 確定 bar stays on
                the screen. It used to be a table under the answered lines, so
                the swimmer, the course and the points each came two or three
                times and 確定 was two screens down. */}
            <div className="bk-sum" style={{ background: '#fff', borderRadius: '16px', padding: '18px 20px', border: '1px solid #e3ebf6', marginBottom: '14px' }}>
              {(() => {
                const fmtEnd = (start: string, mins: number) => { const [h, m] = start.split(':').map(Number); const e = h * 60 + m + mins; return `${formatTime(start)} – ${formatTime(`${String(Math.floor(e / 60)).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`)}` }
                const longDay = (d: Date) => fmtDate(d, dateLoc, { weekday: 'long', month: 'long', day: 'numeric' })
                const many = !planOne && recurPlan.length > 0
                const who = (planOne || many)
                  ? (siblingPair ? `${selectedStudent?.full_name} & ${selectedStudent2?.full_name}` : selectedStudent?.full_name)
                  : hourRoster.length > 1 ? hourRoster.map((x: any) => x.full_name).join(' & ')
                  : selectedCourse?.slug === '1on2' && pair2 ? `${selectedStudent?.full_name} & ${pair2.full_name}`
                  : selectedStudent?.full_name
                // A Swim Assessment is booked as a 1-on-1 slot; it is named as what the parent chose.
                const course = isTrial ? t('common.assessment') : (selectedCourse ? tDb(locale, 'course_types', selectedCourse.id, selectedCourse.name) : '')
                const minutes = planOne ? planMinutes : many ? (groupFlow ? (selectedCourse?.duration_minutes ?? 0) : planMinutes) : (selectedHour ? 60 : selectedCourse?.duration_minutes ?? 0)
                const coach = planOne ? (planOne.coachName || selectedCoach?.first_name)
                  : many ? (planSplit.lines.length > 0 ? null : planCoaches.length > 0 ? joinList(locale, planCoaches) : selectedCoach?.first_name)
                  : selectedHour?.relay ? `${selectedHour.coach1_name} → ${selectedHour.coach2_name}` : selectedCoach?.first_name
                const sub = [course, t('booking.lenMin', { n: minutes }), coach ? t('dash.up.coach', { name: coach }) : null, locNow ? locationLine(locNow) : null].filter(Boolean).join(' · ')
                const when: string[] = planOne
                  ? [longDay(new Date(planOne.date + 'T00:00:00')), fmtEnd(planOne.time, planMinutes)]
                  : many
                  ? [...planSplit.lines.map(l => l.text),
                     ...(planSplit.lines.length > 0 && planSplit.singles.length > 0 ? [t('booking.recur.singleLine', { n: planSplit.singles.length })] : []),
                     ...(planSplit.lines.length === 0 ? [planTimes.size > 1 ? t('booking.sum.timeMultiple', { n: planTimes.size }) : (recurPlan[0]?.label || '')] : [])]
                  : [selectedDate ? longDay(selectedDate) : '', selectedHour || !selectedSlot ? (selectedSlot?.label || '') : fmtEnd(selectedSlot.time, selectedCourse?.duration_minutes ?? 30)]
                return (
                  <>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '20px', fontWeight: 900, color: '#16294a', lineHeight: 1.3 }}>{who}</div>
                        <div style={{ fontSize: '13.5px', color: '#56647d', marginTop: '2px', lineHeight: 1.5 }}>{sub}</div>
                      </div>
                      <button type="button" onClick={() => { setStep(3); setRecurPlan([]) }}
                        style={{ background: 'none', border: 'none', color: GOLD, fontSize: '14px', fontWeight: 700, cursor: 'pointer', padding: '0 4px', minHeight: '36px', flexShrink: 0 }}>{t('booking.change')}</button>
                    </div>
                    {isReschedule && rescheduleFrom && (
                      <div style={{ fontSize: '13.5px', color: '#56647d', marginTop: '10px', textDecoration: 'line-through' }}>
                        {t('booking.sum.movingFrom')} · {longDay(new Date(rescheduleFrom.date + 'T00:00:00'))} {formatTime(rescheduleFrom.start)}
                      </div>
                    )}
                    <div style={{ marginTop: '10px', fontSize: '16px', fontWeight: 800, color: '#16294a', lineHeight: 1.5 }}>
                      {when.filter(Boolean).map((w, i) => <div key={i}>{w}</div>)}
                    </div>
                    {(isTrial || isReschedule) && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #e3ebf6' }}>
                        <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.sum.price')}</span>
                        <span style={{ fontSize: '15px', fontWeight: 800, color: '#16294a' }}>{isTrial ? (trialHasCredit ? t('booking.sum.prepaid') : `$${TRIAL_PRICE_CENTS / 100}`) : t('booking.noExtraCharge')}</span>
                      </div>
                    )}
                  </>
                )
              })()}
              {makeUp && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: '1px solid #e3ebf6' }}>
                  <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.makeUp.payLabel')}</span>
                  <span style={{ fontSize: '14px', fontWeight: 700, color: '#1f7a57' }}>{t('booking.makeUp.pay')}</span>
                </div>
              )}
              {/* Every date, spelled out. This is the last screen before the
                  credits are spent, so "3 lessons" is not enough -- a parent has
                  to be able to see that one of them lands on a week they are away. */}
              {planMany && (() => {
                const ds = recurPlan.map(x => x.date).sort()
                const md = (d: string) => fmtDate(new Date(d + 'T00:00:00'), dateLoc, { month: 'numeric', day: 'numeric' })
                const anyOther = recurPlan.some(x => !!x.fixed && x.coachId !== x.fixed.split('|')[2])
                return (
                <details className="bk-dates" open={anyOther} style={{ marginTop: '10px', background: '#eef3fa', borderRadius: '10px', padding: '0 12px' }}>
                  <summary style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', minHeight: '42px', cursor: 'pointer', fontSize: '14px', fontWeight: 700, color: '#16294a', listStyle: 'none' }}>
                    <span>{t('booking.confirm.range', { from: md(ds[0]), to: md(ds[ds.length - 1]), n: recurPlan.length })}</span>
                    <span className="bk-dates-more" style={{ color: GOLD, whiteSpace: 'nowrap' }}>{t('booking.confirm.seeDates')} ▾</span>
                    <span className="bk-dates-less" style={{ color: GOLD, whiteSpace: 'nowrap' }}>{t('booking.confirm.hideDates')} ▴</span>
                  </summary>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '2px 0 12px' }}>
                    {recurPlan.map(x => {
                      // A week with another coach than the class's own, in
                      // that colour here too (owner, 2026-11-02).
                      const other = !!x.fixed && x.coachId !== x.fixed.split('|')[2]
                      return (
                      <span key={x.date + x.time} style={{ fontSize: '13px', fontWeight: other ? 800 : 600, padding: '5px 10px', borderRadius: '6px', background: other ? SUB_COLOR : `${GOLD}18`, border: `1px solid ${other ? SUB_COLOR : `${GOLD}44`}`, color: other ? '#fff' : GOLD }}>
                        {recurCover.has(lessonKey(x)) ? <><Icon name="ticket" /> </> : ''}
                        {fmtDate(new Date(x.date + 'T00:00:00'), dateLoc, { weekday: 'short', month: 'short', day: 'numeric' })}
                        {planTimes.size > 1 ? ` · ${x.label}` : ''}
                        {planCoaches.length > 1 ? ` · ${x.coachName || ''}` : ''}
                      </span>
                      )
                    })}
                  </div>
                </details>
                )
              })()}
              {/* The breakdown. Discounts are written as percentages, not as
                  "-4 pts, -3 pts": they are multiplied together and rounded down
                  once, so per-line whole numbers would not add up to the total
                  and a parent subtracting them would find us out. */}
              {!isTrial && !isReschedule && (planOne ? onePrice : recurPlan.length === 0 && bookingPrice) && (() => { const bookingPrice = (planOne ? onePrice : bookingPriceSingle)!; const covered = planOne ? recurCover.has(lessonKey(planOne)) : (!!selectedHour && hourCovered); const bookingCost = planOne ? (covered ? 0 : planOne.points) : bookingCostSingle; return (
                <div style={{ paddingTop: '6px', marginTop: '10px', borderTop: '1px solid #e3ebf6' }}>
                  {/* The base line only when something came off it: otherwise
                      it is the same number as the total right under it. */}
                  {(bookingPrice.offPeak || covered ? [
                    { k: 'base', label: bookingPrice.seats > 1 ? t('booking.price.baseSeats', { n: bookingPrice.seats }) : t('booking.price.base'), value: String(bookingPrice.base * bookingPrice.seats), dim: true },
                    ...(bookingPrice.offPeak ? [{ k: 'off', label: t('booking.price.offPeak'), value: `−${Math.round(bookingPrice.offPeakPct * 100)}%`, dim: true }] : []),
                    ...(covered ? [{ k: 'voucher', label: t('booking.voucherAuto.row', { n: 1 }), value: t('booking.voucherAuto.free'), dim: true }] : []),
                  ] : []).map(row => (
                    <div key={row.k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' }}>
                      <span style={{ fontSize: '14px', color: '#56647d' }}>{row.label}</span>
                      <span style={{ fontSize: '14px', color: '#56647d', fontVariantNumeric: 'tabular-nums' }}>{row.value}</span>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0 2px', ...(bookingPrice.offPeak || covered ? { borderTop: '1px solid #e3ebf6', marginTop: '6px' } : {}) }}>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: '#16294a' }}>{t('booking.price.total')}</span>
                    <span style={{ fontSize: '19px', fontWeight: 800, color: GOLD, fontVariantNumeric: 'tabular-nums' }}>{t('points.unit', { n: nf(bookingCost) })}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.price.after')}</span>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: '#56647d', fontVariantNumeric: 'tabular-nums' }}>{haveAfter(bookingCost)}</span>
                  </div>
                  {/* An invitation charges nobody until it is accepted (found
                      2026-10-07: "balance after booking" read as taken now). */}
                  {(selectedStudent2 as any)?.isPartner && (
                    <div style={{ fontSize: '12.5px', color: '#56647d', marginTop: '6px', lineHeight: 1.5 }}>{t('booking.price.partnerLater')}</div>
                  )}
                </div>
              )})()}
              {/* The batch's own breakdown. Every lesson is priced on its own
                  line above; this says what the whole thing costs and what the
                  discounts took off, because one lesson's percentages cannot
                  describe a batch where half the lessons are off-peak. */}
              {planMany && (
                <div style={{ paddingTop: '6px', marginTop: '10px', borderTop: '1px solid #e3ebf6' }}>
                  {recurBase > recurTotal && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' }}>
                    <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.price.batchBase', { n: recurPlan.length })}</span>
                    <span style={{ fontSize: '14px', color: '#56647d', fontVariantNumeric: 'tabular-nums' }}>{recurBase}</span>
                  </div>
                  )}
                  {recurBase > recurGross && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' }}>
                      <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.price.batchDiscount')}</span>
                      <span style={{ fontSize: '14px', color: myBandColor, fontVariantNumeric: 'tabular-nums' }}>−{recurBase - recurGross}</span>
                    </div>
                  )}
                  {recurSaved > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' }}>
                      <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.voucherAuto.row', { n: recurCover.size })}</span>
                      <span style={{ fontSize: '14px', color: '#1f7a57', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>−{recurSaved}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0 2px', ...(recurBase > recurTotal ? { borderTop: '1px solid #e3ebf6', marginTop: '6px' } : {}) }}>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: '#16294a' }}>{t('booking.price.total')}</span>
                    <span style={{ fontSize: '19px', fontWeight: 800, color: GOLD, fontVariantNumeric: 'tabular-nums' }}>{t('points.unit', { n: nf(recurTotal) })}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', color: '#56647d' }}>{t('booking.price.after')}</span>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: '#56647d', fontVariantNumeric: 'tabular-nums' }}>{haveAfter(recurTotal)}</span>
                  </div>
                </div>
              )}
            </div>
            {!isTrial && !isReschedule && !makeUp && !arrearsBlocks && (recurPlan.length > 0 ? recurTotal > balance : bookingCost > balance) && (
              <div style={{ background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '10px', padding: '14px 18px', marginBottom: '20px', fontSize: '14px', color: '#c0392b' }}>
                <Icon name="warn" /> {t('booking.short.body', { have: have(), need: nf(recurPlan.length > 0 ? recurTotal : bookingCost) })}
                <div><BuyPointsLink label={t('booking.short.cta')} /></div>
              </div>
            )}
            {voucherCould > 0 && (
              <label style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', background: '#eef8f1', border: '1px solid #bfe3cb', borderRadius: '10px', padding: '12px 16px', marginBottom: '20px', cursor: 'pointer' }}>
                <input type="checkbox" checked={payWithVouchers} onChange={e => setPayWithVouchers(e.target.checked)}
                  style={{ marginTop: '3px', width: '18px', height: '18px', accentColor: '#1f7a57', flexShrink: 0 }} />
                <span style={{ fontSize: '14px', color: '#16294a', lineHeight: 1.6 }}>
                  <b><Icon name="ticket" /> {t('booking.voucherAuto.use', { n: voucherCould })}</b><br />
                  <span style={{ color: '#56647d', fontSize: '13px' }}>
                    {payWithVouchers ? t('booking.voucherAuto.on', { n: voucherUsing }) : t('booking.voucherAuto.off')}
                  </span>
                </span>
              </label>
            )}
            {/* The hold is short and the payment page shows no clock, so it is
                said before the family goes there (owner, 2026-10-08). */}
            {isTrial && !trialHasCredit && (
              <div style={{ background: `${GOLD}1f`, border: `1px solid ${GOLD}66`, borderRadius: '10px', padding: '12px 16px', marginBottom: '12px', fontSize: '13px', color: '#16294a', lineHeight: 1.6 }}>
                <Icon name="clock" style={{ verticalAlign: '-2px', marginRight: 4 }} />{t('booking.assessHold', { n: TRIAL_HOLD_MINUTES })}
              </div>
            )}
            <div style={{ padding: '0 4px', marginBottom: '14px' }}>
              <span style={{ fontSize: '12.5px', color: '#56647d', lineHeight: 1.6 }}>
                {isTrial ? t('booking.policy.assessment')
                  : makeUp ? t('booking.policy.makeUp')
                  // Shared with another family: that lesson has its own rule
                  // (owner, 2026-10-07). The single-lesson text promised a grace
                  // cancel inside 24 hours, which a shared 1-on-2 never offers.
                  : ((selectedStudent2 as any)?.isPartner || (isReschedule && reschedulePartnerBookingIdRef.current)) ? t('booking.crossAccountRule')
                  // A lesson a voucher pays for is a make-up: its cancellation rule
                  // is the voucher's, not the points refund of a single lesson.
                  : [planSplit.lines.length > 0 ? t('booking.policy.fixed') + ' ' + t('booking.policy.fixedEnd') : null,
                     (planSplit.singles.some(x => !recurCover.has(lessonKey(x))) || (planSplit.lines.length === 0 && voucherUsing === 0)) ? t('booking.policy.single') : null,
                     voucherUsing > 0 ? t('booking.policy.makeUp') : null].filter(Boolean).join(' ')}{' '}
                <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ color: GOLD, textDecoration: 'underline', fontWeight: 600 }}>
                  {t('booking.viewTerms')}
                </a>
              </span>
            </div>
            {/* The mascot's tip before the last tap (owner, 2026-10-26). */}
            <div style={{ margin: '0 0 14px' }}><MascotTip>{t('booking.tip.bring')}</MascotTip></div>
            {/* 確定 sits where 繼續 was: a double tap on 繼續 must not land on
                it (20-role test, 2026-12-01) -- the bar takes no tap for its
                first moment, as a sheet's first moment (msa-sheet-guard). */}
            <div className="msa-book-bar" style={{
              position: 'sticky', bottom: 0, zIndex: 5, marginTop: '8px', display: 'flex', gap: '12px',
              paddingTop: '12px', paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
              background: PAGE_TINT, borderTop: '1px solid #d6e0ee', animation: 'msa-sheet-guard .45s',
            }}>
              <button onClick={() => { setStep(3); setRecurPlan([]) }} disabled={submitting} style={{
                flex: 1, padding: '14px', background: '#fff', opacity: submitting ? 0.5 : 1,
                color: '#16294a', border: '1px solid #d3deec',
                borderRadius: '10px', fontSize: '14px', fontWeight: 600, cursor: 'pointer',
              }}>{t('booking.back')}</button>
              <button
                onClick={handleConfirm}
                disabled={submitting || arrearsBlocks || (!isTrial && !isReschedule && (recurPlan.length > 0 ? recurTotal : bookingCost) > balance)}
                aria-busy={submitting || undefined}
                style={{
                  flex: 2, padding: '14px',
                  // Working keeps the button's colour and turns a ring in it
                  // (globals.css aria-busy; owner, 2026-12-18).
                  background: AMBER,
                  color: NAVY,
                  border: 'none', borderRadius: '10px',
                  fontSize: '15px', fontWeight: 800,
                  cursor: submitting || arrearsBlocks ? 'not-allowed' : 'pointer',
                  opacity: arrearsBlocks ? 0.5 : 1,
                }}
              >{submitting ? (isTrial && !trialHasCredit ? t('booking.redirecting') : t('booking.submitting')) : planMany ? t('booking.recur.yesBook', { n: recurPlan.length }) : isTrial ? (trialHasCredit ? t('booking.confirmBooking') : t('booking.continueToPayment')) : isReschedule ? t('booking.confirmReschedule') : t('booking.confirmBooking')}</button>
            </div>
          </div>
          )
        })()}
      </div>
      <NoticeModal title={t('common.noticeTitle')} message={notice && notice.startsWith('err.') ? t(notice) : notice} closeLabel={t('common.close')} onClose={() => { setNotice(null); setNoticeCheck(false) }}
        action={noticeCheck ? { label: t('dash.trial.toSchedule'), onClick: () => router.push('/dashboard/schedule') } : undefined} />
    </div>
  )
}
