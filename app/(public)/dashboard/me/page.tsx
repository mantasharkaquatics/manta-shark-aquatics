'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTabPanel } from '@/lib/tab-panel'
import { useOnRefresh } from '@/lib/refresh'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useLocale, useT } from '@/lib/i18n/provider'
import { tDb, joinList } from '@/lib/i18n'
import { ACCT_CSS } from '@/components/brand/AcctStyles'
import { appLook } from '@/lib/native-app'
import { REPORT_SHEET_CSS } from '../report-sheet-css'
import { SuggestionSheet, PointsCard, ReferralCard, VoucherListSheet, type WalletSummary } from '../FamilySheets'
import { Bone, SkeletonArea } from '@/components/ui/Skeleton'
import TeamCard, { TeamSwipe } from '../TeamCard'
import { findFamily, myFamilyRole, signedInUser } from '@/lib/my-parent'
import { BRAND } from '@/lib/brand'
import { fmtDate } from '@/lib/fmt-date'
import { getTodayLA, getNowMinutesLA, formatTime12h } from '@/lib/date'
import QRModal, { warmQr, type QrStatus } from '../CheckinQr'
import { useDialogFocus } from '@/lib/use-dialog-focus'
import { useFamilyRole } from '@/lib/use-viewer'
import Sheet from '@/components/ui/Sheet'
import Icon from '@/components/ui/Icon'
import LoadFailed from '@/components/LoadFailed'
import { usePayReturn } from '@/lib/pay-redirect'
import { lookOf } from '@/lib/swimmer-look'
import { useMeSeen, markMeSeen } from '@/lib/me-seen'
import CountUp from '@/components/ui/CountUp'
import { BASE_POINTS } from '@/lib/points'

/* 我的, the app's last tab (owner, 2026-10-27): everything about the family
   that is not a lesson -- the account, points and receipts, notifications,
   booking with another family, referring a friend, the suggestion box -- and
   the school's own pages (programs, prices, policies), which the app has no
   website bar for. Signing out is at the foot of 帳號與孩子 (owner,
   2026-11-09); the language is the top bar's
   button, not a section here (owner, 2026-11-02). In a browser the
   page works as well; nothing links to it there.
   Owner, 2026-11-01 (version 2): the family's money is all here -- the points
   at the top (tap: the statement; 儲值: top up) and 我的方案 under them, each
   plan a row that goes where it is used (a fixed class to its page, the
   make-up vouchers to booking with one, the swim team to its card). The
   home tab no longer shows any of it. */

const css = `
.mx { max-width: 560px; margin: 0 auto; padding: 12px 16px 6px; display: flex; flex-direction: column; }
html.msa-app:has(.mx), html.msa-app:has(.mx) body { overscroll-behavior: none; }
html.msa-app body:has(.mx), html.msa-app body:has(.mx) .rn-space { background: #e9eff7; }
html.msa-app .ac-root:has(.mx) { background: #e9eff7; }
/* The member card (owner, 2026-11-03, 樣貌一 of five). */
.mx-card { position: relative; display: block; width: 100%; border: 0; text-align: left; font-family: inherit; cursor: pointer; border-radius: 20px; padding: 16px 18px 14px; color: #fff; text-decoration: none; overflow: hidden;
  background: radial-gradient(120% 140% at 100% 0%, #2f5fb3 0%, #1b3570 45%, ${BRAND.navy} 100%); box-shadow: 0 10px 24px rgba(18,37,74,.25); }
.mx-card::after { content: ''; position: absolute; right: -36px; bottom: -48px; width: 170px; height: 170px; border-radius: 50%;
  border: 24px solid rgba(255,255,255,.06); pointer-events: none; }
.mx-card .t { font-size: 11px; letter-spacing: .18em; font-weight: 800; opacity: .75; }
.mx-card .n { display: block; font-size: 17px; font-weight: 800; margin-top: 6px; padding-right: 64px; overflow-wrap: anywhere; }
.mx-card .p { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; margin-top: 8px; }
.mx-card .p b { font-size: 36px; font-weight: 900; letter-spacing: -.5px; font-variant-numeric: tabular-nums; line-height: 1.05; }
.mx-card .p .u { font-size: 14px; font-weight: 800; opacity: .9; }
.mx-card .g { font-size: 12px; font-weight: 800; color: #1f7a57; background: #e6f6ec; border-radius: 999px; padding: 2px 8px; }
.mx-card .low { display: block; font-size: 12.5px; font-weight: 800; color: #ffd28a; margin-top: 4px; }
.mx-card .run { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 12.5px; font-weight: 600; color: rgba(255,255,255,.75); }
.mx-card .run .pill { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; background: rgba(120,220,160,.18); color: #9be8b8; font-weight: 800; white-space: nowrap; }
.mx-card .owe { display: block; font-size: 12.5px; font-weight: 800; color: #ffb4ab; margin-top: 4px; }
.mx-card .ft { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; font-size: 12px; opacity: .8; }
.mx-card .ft span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-card .ft span:last-child { flex: none; }
.mx-qr { position: absolute; top: 14px; right: 14px; z-index: 1; width: 52px; height: 52px; border-radius: 10px; border: 0; padding: 6px;
  background: #fff; cursor: pointer; display: grid; place-items: center; }
.mx-qr svg { width: 100%; height: 100%; display: block; }
/* The red dot that matches the 我的 tab's (owner, 2026-12-19): on the card
   that needs the family, gone once tapped (lib/me-seen.ts). */
.mx-pl a, .mx-pl .mx-plc { position: relative; }
.mx-dot { position: absolute; top: 4px; right: 4px; width: 9px; height: 9px; border-radius: 50%; background: #d93825; border: 2px solid #fff; box-sizing: content-box; }
.mx-dot.in { position: static; display: inline-block; vertical-align: 1px; margin-right: 6px; border-color: transparent; }
/* The word under the mark (audit 2026-12-19 #12): the same 52px square. */
.mx-qr { padding: 5px 6px 3px; grid-template-rows: minmax(0, 1fr) auto; gap: 1px; }
.mx-qr svg { width: auto; height: 100%; aspect-ratio: 1; justify-self: center; }
.mx-qr span { font-size: 10px; font-weight: 800; line-height: 1.1; color: #12254a; white-space: nowrap; }
html[lang="en"] .mx-qr span { font-size: 9px; letter-spacing: -.2px; }
.mx-card:focus-visible, .mx-qr:focus-visible, .mx-r a:focus-visible, .mx-pl a:focus-visible, .mx-mini a:focus-visible { outline: 3px solid #f7b733; outline-offset: 2px; }
/* Four round shortcuts. */
/* Three: 點數明細 is the member card itself (owner, 2026-11-04: a fourth
   circle opening the same sheet showed it twice). */
.mx-r { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 14px 0 2px; }
.mx-r a, .mx-r button { border: 0; background: none; padding: 0; font-family: inherit; cursor: pointer; }
.mx-r a, .mx-r button { display: flex; flex-direction: column; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 800; color: ${BRAND.ink}; text-decoration: none;
  text-align: center; line-height: 1.2; padding: 0 2px; }
.mx-r em { font-style: normal; display: grid; place-items: center; width: 50px; height: 50px; border-radius: 50%; background: #fff; font-size: 22px;
  box-shadow: 0 3px 10px rgba(18,37,74,.1); }
.mx-r a.amb em { background: #f09800; color: #12254a; }
.mx-r em { color: #2050a0; }
/* 決定 10: line icons on a pale blue round, as the tab bar draws them. */
.mx-mini .ic { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: #e8f0fb; color: #2050a0; flex: none; font-size: 15px; }
.mx-r button:focus-visible, .mx-mini button:focus-visible { outline: 3px solid #f7b733; outline-offset: 2px; }
.mx-sec { display: flex; justify-content: space-between; align-items: baseline; font-size: 14px; font-weight: 800; color: ${BRAND.navy}; margin: 16px 2px 8px; }
.mx-sec small { font-size: 12px; font-weight: 700; color: ${BRAND.mute}; }
/* 我的方案: a row that slides sideways, one small card per plan. */
.mx-pl { display: flex; gap: 10px; overflow-x: auto; overscroll-behavior-x: contain; scroll-snap-type: x mandatory; scroll-padding-inline: 16px;
  margin: 0 -16px; padding: 2px 16px 6px; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
.mx-pl::-webkit-scrollbar { display: none; }
.mx-pl a, .mx-pl .mx-plc { flex: none; width: 168px; scroll-snap-align: start; background: #fff; border-radius: 16px; padding: 11px 12px; text-decoration: none;
  color: ${BRAND.ink}; border: 1px solid ${BRAND.line}; display: flex; flex-direction: column; }
.mx-pl .k { align-self: flex-start; font-size: 11px; font-weight: 800; color: ${BRAND.blue}; background: #e8eef9; border-radius: 6px; padding: 1px 7px; }
.mx-pl b { font-size: 14.5px; font-weight: 800; color: ${BRAND.navy}; margin-top: 6px; line-height: 1.3; }
.mx-pl small { font-size: 12px; color: ${BRAND.mute}; font-weight: 600; line-height: 1.45; }
.mx-pl small.soon { color: #a36100; font-weight: 800; } .mx-pl small.bad { color: #c0392b; font-weight: 800; }
.mx-pl .bar { height: 5px; border-radius: 3px; background: #e3ebf6; margin: 7px 0 5px; overflow: hidden; }
.mx-pl .bar i { display: block; height: 100%; background: #2fb36b; border-radius: 3px; }
.mx-pl .go { margin-top: auto; padding-top: 6px; font-size: 12.5px; font-weight: 800; color: ${BRAND.blue}; }
.mx-pl .go.renew { color: #a36100; }
.mx-pl a.fx .top { display: flex; align-items: center; justify-content: space-between; gap: 4px 6px; flex-wrap: wrap; }
.mx-pl a.fx .k { white-space: nowrap; }
.mx-pl a.fx .pill { font-size: 11.5px; font-weight: 800; color: #11703e; background: #e3f5ea; border-radius: 999px; padding: 2px 8px; white-space: nowrap; }
.mx-pl a.fx .when { margin-top: 7px; font-weight: 700; }
.mx-pl a.fx .big { display: flex; align-items: baseline; gap: 4px; margin: 1px 0 6px; color: ${BRAND.navy}; }
.mx-pl a.fx .big b { margin: 0; font-size: 32px; line-height: 1; letter-spacing: -1px; font-variant-numeric: tabular-nums; }
.mx-pl a.fx .big span { font-size: 13px; font-weight: 800; }
.mx-pl a.fx .bar { height: 7px; border-radius: 99px; margin: 0; }
.mx-pl a.fx .bar i { background: ${BRAND.blue}; border-radius: 99px; }
.mx-pl a.fx .ends { display: flex; justify-content: space-between; font-size: 11.5px; color: ${BRAND.mute}; font-weight: 600; margin-top: 5px; }
.mx-pl a.fx .foot { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-top: auto; padding-top: 7px; font-size: 12px; color: ${BRAND.mute}; font-weight: 600; }
.mx-pl a.fx .foot .who { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-pl a.fx .foot .go { margin: 0; padding: 0; flex: none; }
.mx-pl button.mx-plc-btn { font: inherit; text-align: left; cursor: pointer; min-height: 0; }
.mx-pl button.mx-plc-btn:focus-visible { outline: 3px solid #f7b733; outline-offset: 2px; }
.mx-pl a.empty { width: auto; flex: 1; flex-direction: row; align-items: center; gap: 12px; padding: 12px 14px; }
/* Nothing yet: one line -- an icon, what a weekly class is for, a button
   (owner, 2026-12-18, next-batch item 4; it was a large card with a grey
   line at the top and a link at the bottom). */
.mx-pl a.empty .ic { flex: none; width: 40px; height: 40px; border-radius: 50%; background: #e8f0fb; color: ${BRAND.blue}; display: grid; place-items: center; font-size: 20px; }
.mx-pl a.empty .tx { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mx-pl a.empty .tx b { margin: 0; font-size: 14.5px; }
.mx-pl a.empty .go { flex: none; margin: 0; padding: 8px 14px; border-radius: 999px; background: ${BRAND.navy}; color: #fff; font-size: 13px; }
/* Four small buttons. */
.mx-mini { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
.mx-mini button { border: 0; font-family: inherit; cursor: pointer; text-align: left; }
.mx-mini a, .mx-mini button { display: flex; align-items: center; gap: 8px; background: #fff; border-radius: 14px; padding: 12px; font-size: 14px; font-weight: 800;
  color: ${BRAND.ink}; text-decoration: none; min-width: 0; }
/* Two lines rather than cut off (50-role test, 2026-11-05). */
.mx-mini a span, .mx-mini button span { min-width: 0; overflow-wrap: normal; word-break: keep-all; hyphens: manual; line-height: 1.25; }
/* Whose QR, when there is more than one swimmer. */
/* 我的's choice of swimmer is a sheet (決定 9): its rows. */
.mx-pick-list button { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 14px; margin-bottom: 8px; border-radius: 12px;
  background: #fff; border: 1px solid #d6e0ee; box-shadow: 0 1px 2px rgba(14,29,59,0.06); font: inherit; font-size: 15.5px; font-weight: 800; color: ${BRAND.ink}; text-decoration: none; cursor: pointer; }
/* English runs longer: a little tighter, so 我的 still fits one screen (J53). */
html[lang="en"] .mx-mini a, html[lang="en"] .mx-mini button { font-size: 13px; }
html[lang="en"] .mx-pl small { font-size: 11.5px; }
/* A short phone: tighter, so it still fits. */
@media (max-height: 720px) {
  .mx { padding-top: 4px; padding-bottom: 0; }
  .mx-card { padding: 12px 16px 10px; } .mx-card .p { margin-top: 4px; } .mx-card .p b { font-size: 28px; }
  .mx-card .run { display: none; }
  .mx-card .ft { margin-top: 6px; } .mx-qr { width: 44px; height: 44px; }
  .mx-r { margin-top: 8px; } .mx-r a, .mx-r button { gap: 4px; font-size: 11.5px; } .mx-r em { width: 40px; height: 40px; font-size: 18px; }
  .mx-sec { margin: 8px 2px 6px; }
  .mx-pl a, .mx-pl .mx-plc { padding: 9px 11px; } .mx-pl .who { display: none; } .mx-pl b { margin-top: 4px; }
  .mx-mini { margin-top: 6px; gap: 6px; } .mx-mini a, .mx-mini button { padding: 9px 12px; }
}
`

/* A plain QR mark for the card's corner: the real code is the swimmer's,
   drawn on 首頁 when it is tapped. */
const QR_MARK = (
  <svg viewBox="0 0 21 21" aria-hidden="true" shapeRendering="crispEdges">
    <path fill="#12254a" d="M0 0h7v7H0zM14 0h7v7h-7zM0 14h7v7H0z" />
    <path fill="#fff" d="M1 1h5v5H1zM15 1h5v5h-5zM1 15h5v5H1z" />
    <path fill="#12254a" d="M2 2h3v3H2zM16 2h3v3h-3zM2 16h3v3H2zM9 0h2v2H9zM8 3h2v3H8zM11 4h2v2h-2zM9 8h3v2H9zM0 9h2v2H0zM4 8h3v2H4zM14 9h3v2h-3zM18 8h3v3h-3zM9 12h2v3H9zM12 13h3v2h-3zM16 13h2v2h-2zM19 14h2v3h-2zM13 17h3v2h-3zM9 17h2v4H9zM17 18h2v3h-2zM12 19h1v2h-1z" />
  </svg>
)

type Wallet = WalletSummary
type Fixed = { id: string; weekday: number; time: string; coachName: string; left: number; total?: number; next?: string | null; last: string | null; renewOpen: boolean; studentNames: string[] }
type Voucher = { id: string; studentId: string; student2Id: string | null; studentNames: string[]; expiresOn: string
  courseSlug: string; minutes: number; reason: string; usableFrom?: string | null; fromDate?: string | null; fromTime?: string | null }
type Team = { id: string; student_id: string; student_name?: string; tier_name?: string; team_tier_id?: string | null; status?: string; is_prepaid?: boolean; expires_at?: string | null; cancels_at?: string | null
  invoices?: { date: string; period_end: string | null; url: string | null }[]; state?: 'lapsed' | 'past_due' | 'active'; monthly_price_cents?: number
  weekly_slots?: { weekday: number; start_time: string; end_time: string; coach_name: string; location_id?: string | null }[] }
type Kid = { id: string; full_name: string; current_level: number | null; gender?: string | null; avatar_look?: unknown }

const todayLA = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
const plusDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
// A no-break space: "9:10 / AM" never splits (14-role test 2, J53, J117).
const time12 = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')}\u00a0${h >= 12 ? 'PM' : 'AM'}` }
const noSubscribe = () => () => {}

const qrAsked = { current: false }

export default function MePage() {
  const t = useT()
  const locale = useLocale()
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const app = useSyncExternalStore(noSubscribe, appLook, () => false)
  const [me, setMe] = useState<{ name: string; email: string; family?: string } | null>(null)
  // The family could not be read (no connection): said, with 再試一次.
  const [meErr, setMeErr] = useState(false)
  const [meTry, setMeTry] = useState(0)
  const [role, setRole] = useState<'main' | 'full' | 'viewer' | null>(null)
  const [wallet, setWallet] = useState<Wallet | null>(null)
  // The balance did not arrive: say so on the card, tap to try again (50-role
  // test, 2026-11-05: it showed "— 點" and the card did nothing).
  const [walletErr, setWalletErr] = useState(false)
  const reloadWallet = () => {
    setWalletErr(false)
    fetch('/api/parent/wallet', { cache: 'no-store' }).then(x => (x.ok ? x.json() : null)).catch(() => null)
      .then(w => { if (w) setWallet(w); else setWalletErr(true) })
  }
  const [kids, setKids] = useState<Kid[]>([])
  /* What lights the 我的 tab's dot (/api/parent/attention): the card that
     shows each one carries the same red dot until it is tapped (owner,
     2026-12-19), and the tab's dot goes with it (lib/me-seen.ts). */
  const [alerts, setAlerts] = useState<string[]>([])
  const seenKeys = useMeSeen()
  const unseen = (keys?: string[]) => (keys || []).filter(k => !seenKeys.has(k))
  const loadAlerts = () => {
    fetch('/api/parent/attention', { cache: 'no-store' }).then(x => (x.ok ? x.json() : null))
      .then(d => { if (d && Array.isArray(d.items)) setAlerts(d.items) }).catch(() => {})
  }
  const [pickQr, setPickQr] = useState(false)
  /* The sheets 我的 opens over itself (owner, 2026-11-04: over 首頁 the tab
     changed under them): the statement alone, refer-a-friend alone, the
     suggestion box. */
  const [sheet, setSheet] = useState<null | 'points' | 'refer' | 'suggest'>(null)
  // Focus into each sheet, kept there, and back to its button on close (50-role test, 2026-11-05).
  const sheetBox = useDialogFocus(sheet === 'points' || sheet === 'refer', () => setSheet(null))
  const [plans, setPlans] = useState<{ fixed: Fixed[]; vouchers: Voucher[]; team: Team[]; at: number } | null>(null)
  // A read that failed is not "no plans" (14-role test 2, J13).
  const [plansErr, setPlansErr] = useState(false)
  const loadPlans = () => {
    setPlansErr(false)
    const get = (u: string) => fetch(u, { cache: 'no-store' }).then(x => (x.ok ? x.json() : null)).catch(() => null)
    Promise.all([get('/api/parent/fixed-classes'), get('/api/parent/vouchers'), get('/api/parent/team-memberships')]).then(([f, v, tm]) => {
      setPlansErr(!f || !v || !tm)
      setPlans({ fixed: f?.classes || [], vouchers: v?.vouchers || [], team: tm?.memberships || [], at: Date.now() })
    })
  }

  /* In the app's pager this page stays loaded on other tabs, where points
     and plans change (a booking, a top-up): read them again, quietly, when
     it comes back on screen. */
  const panel = useTabPanel()
  const again = useRef<() => void>(() => {})
  useEffect(() => { again.current = () => { if (wallet || walletErr) reloadWallet(); if (plans || plansErr) loadPlans(); if (role && role !== 'viewer') loadAlerts() } })
  // Back from paying, or from a bank app after a Zelle: the card's points again.
  usePayReturn(() => again.current())
  const wasActive = useRef(panel?.active ?? true)
  useEffect(() => {
    const now = panel?.active ?? true
    if (now && !wasActive.current) again.current()
    wasActive.current = now
  }, [panel?.active])
  useOnRefresh(() => again.current(), panel?.active ?? true)

  useEffect(() => {
    let live = true
    ;(async () => {
      // No connection is not "signed out" (20-role test, 2026-12-01).
      const who = await signedInUser(supabase)
      const user = who.user
      if (who.failed) { if (live) setMeErr(true); return }
      if (!user) { router.replace('/login?next=/dashboard/me'); return }
      const [fam, r] = await Promise.all([findFamily(supabase, user.id), myFamilyRole(supabase)])
      if (fam.failed) { if (live) setMeErr(true); return }
      if (live) setMeErr(false)
      const pid = fam.id
      let name = ''
      let familyFirst = ''
      let ks: Kid[] = []
      if (pid) {
        const [{ data }, { data: st }] = await Promise.all([
          supabase.from('parents').select('first_name, last_name').eq('id', pid).maybeSingle(),
          supabase.from('students').select('id, full_name, current_level, gender, avatar_look').eq('parent_id', pid).eq('is_active', true).order('sort_order'),
        ])
        name = [data?.first_name, data?.last_name].filter(Boolean).join(' ')
        familyFirst = String(data?.first_name || '')
        ks = (st || []) as Kid[]
      }
      // A second guardian or a view-only member is not the parents row: their
      // own name, as the dashboard greets them (50-role test, 2026-11-05).
      const um = user.user_metadata || {}
      if (r && r !== 'main' && um.first_name) name = [um.first_name, um.last_name].filter(Boolean).map(String).join(' ')
      if (!live) return
      setRole(r)
      setKids(ks)
      if (ks.length) warmQr(ks.map(k => k.id))
      setMe({ name, email: String((user as { email?: string }).email || ''), family: familyFirst })
      const get = (u: string) => fetch(u, { cache: 'no-store' }).then(x => (x.ok ? x.json() : null)).catch(() => null)
      if (r !== 'viewer') loadAlerts()
      const [w, f, v, tm] = await Promise.all([r === 'viewer' ? null : get('/api/parent/wallet'), get('/api/parent/fixed-classes'),
        get('/api/parent/vouchers'), get('/api/parent/team-memberships')])
      if (!live) return
      if (w) setWallet(w)
      else if (r !== 'viewer') setWalletErr(true)
      // What did arrive is shown; a part that did not is said (J13).
      setPlansErr(!f || !v || !tm)
      setPlans({ fixed: f?.classes || [], vouchers: v?.vouchers || [], team: tm?.memberships || [], at: Date.now() })
    })().catch(() => {})
    return () => { live = false }
  }, [supabase, router, meTry])

  // The role remembered for the tab answers at once; this page's own read
  // confirms it. The points and the top-up row wait until it is known to be
  // one that pays (14-role test 2, J08).
  const cachedRole = useFamilyRole()
  const roleNow = role ?? cachedRole
  const viewer = roleNow === 'viewer'
  const pays = roleNow === 'main' || roleNow === 'full'

  /* 我的方案: one card per fixed class, one per child's make-up vouchers, one
     per swim-team place -- each going where it is used. */
  const shortDate = (d: string) => fmtDate(new Date(d + 'T12:00:00Z'), locale === 'en' ? 'en-US' : locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).replace(/ /g, '\u00a0')
  type Card = { key: string; href: string; kind: string; title: string; who: string; sub: string; subCls?: string; done?: number; act: string; actCls?: string
    /** Opens here instead of going to href: a child's vouchers, two or more (決定 8). */
    list?: Voucher[]
    /** A Swim Team place: its card opens over 我的. */
    team?: Team
    /** A fixed class, Rocket-style (owner, 2026-12-18, item 5): lessons
        still to come in large type, a pill with the next date, and the
        counts under the bar. */
    big?: { left: number; total?: number; next?: string | null; last: string | null }
    /** The attention keys this card shows: a red dot until tapped. */
    alert?: string[] }
  const cards: Card[] = []
  if (plans) {
    for (const f of plans.fixed) cards.push({
      key: 'f' + f.id, href: `/dashboard/fixed-class/${f.id}${f.renewOpen ? '?renew=1' : ''}`, kind: t('dash.tag.fixed'),
      title: t('dash.plan.when', { weekday: fmtDate(new Date(`2026-01-${String(4 + f.weekday).padStart(2, '0')}T12:00:00Z`), locale === 'en' ? 'en-US' : locale, { weekday: locale === 'en' ? 'short' : 'long', timeZone: 'UTC' }), time: time12(f.time) }),
      who: joinList(locale, f.studentNames),
      sub: t('me.plan.left', { n: f.left, date: f.last ? shortDate(f.last) : '—' }),
      // The bar is what is left, so a full bar means plenty (2026-11-04).
      done: f.total ? Math.max(0, Math.min(1, f.left / f.total)) : undefined,
      act: t(viewer ? 'voucher.lineLink' : f.renewOpen ? 'fixed.renew' : 'fixed.manage'), actCls: f.renewOpen && !viewer ? 'renew' : undefined,
      big: { left: f.left, total: f.total, next: f.next, last: f.last },
      alert: alerts.filter(k => k.startsWith('renew:' + f.id + ':')),
    })
    const byOwner = new Map<string, Voucher[]>()
    for (const v of plans.vouchers) { const k = [v.studentId, v.student2Id].filter(Boolean).sort().join('+'); byOwner.set(k, [...(byOwner.get(k) || []), v]) }
    for (const [k, vs] of byOwner) {
      const first = [...vs].sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))[0]
      // One voucher: straight to booking with it, its dates said (a leave
      // voucher's window). Two or more: the list, each with its own button
      // (owner, 2026-12-01, 決定 8: only the earliest could be reached).
      const win = vs.length === 1 && first.usableFrom && first.usableFrom > todayLA()
      cards.push({
        key: 'v' + k, href: `/booking?voucher=${first.id}`, kind: t('me.plan.voucher'),
        title: t(vs.length === 1 ? 'me.plan.voucherOne' : 'me.plan.voucherN', { n: vs.length }), who: joinList(locale, first.studentNames),
        sub: win ? t('voucher.window', { from: shortDate(first.usableFrom!), to: shortDate(first.expiresOn) })
          : t(vs.length === 1 ? 'dash.plan.expires' : 'dash.plan.firstExpires', { date: shortDate(first.expiresOn) }),
        subCls: first.expiresOn <= plusDays(todayLA(), 7) ? 'soon' : undefined, act: t(vs.length === 1 ? 'voucher.book' : 'me.plan.voucherSee'),
        list: vs.length > 1 ? vs : undefined,
        alert: vs.map(v => 'voucher:' + v.id).filter(k => alerts.includes(k)),
      })
    }
    // Swim Team is one card however many swimmers (owner, 2026-12-01, as on
    // 課表): the swimmers a swipe apart inside. A problem with any of them
    // (failed payment, run out) is what the card says, with whose it is.
    const teamLines = plans.team.map(m => {
      const exp = m.is_prepaid && m.expires_at ? new Date(m.expires_at) : null
      // A view-only member is told lapsed or failed too, without dates (決定 11).
      const lapsed = viewer ? m.state === 'lapsed' : !!m.is_prepaid && (m.status === 'expired' || (!!exp && exp.getTime() < plans.at))
      const failed = viewer ? m.state === 'past_due' : !m.is_prepaid && m.status === 'past_due'
      const fmt = (d: Date) => fmtDate(d, locale === 'en' ? 'en-US' : locale, { month: 'short', day: 'numeric' })
      const ask = me?.family || t('team.viewer.main')
      return {
        m, bad: failed || lapsed, soon: !viewer && !!m.cancels_at,
        sub: viewer && (lapsed || failed) ? t(lapsed ? 'team.viewer.lapsed' : 'team.viewer.pastDue', { name: ask })
          : failed ? t('dash.plan.teamPastDue') : exp ? t(lapsed ? 'team.expired' : 'team.paidThru', { date: fmt(exp) })
          // Cancelled: when it ends (20-role test: it read "active").
          : !viewer && m.cancels_at ? t('team.cancels', { date: fmt(new Date(m.cancels_at)) })
          // A monthly place: when it is next charged (J20).
          : !viewer && m.invoices?.[0]?.period_end ? t('team.nextCharge', { date: fmt(new Date(m.invoices[0].period_end)) })
          : t('team.active'),
        // What the button does: look (view-only, or a prepaid place still
        // running), renew (a prepaid place run out), or manage (monthly).
        act: t(viewer ? 'voucher.lineLink' : m.is_prepaid ? (lapsed ? 'team.renew' : 'voucher.lineLink') : 'team.manage'),
      }
    })
    if (teamLines.length === 1) {
      const { m, bad, soon, sub, act } = teamLines[0]
      cards.push({
        // Opens over 我的 (20-role test: it went to 首頁 and stayed there).
        key: 't' + m.id, href: `/dashboard?team=${m.student_id}`, kind: t('team.title'), team: m,
        title: m.tier_name ? (m.team_tier_id ? tDb(locale, 'team_tiers', m.team_tier_id, m.tier_name) : m.tier_name) : t('team.title'),
        who: m.student_name || '', sub, subCls: bad ? 'bad' : soon ? 'soon' : undefined, act,
        alert: alerts.filter(k => k === 'team:' + m.id),
      })
    } else if (teamLines.length > 1) {
      const lead = teamLines.find(x => x.bad) || teamLines.find(x => x.soon)
      const names = [...new Set(teamLines.map(x => x.m.student_name || '').filter(Boolean))]
      cards.push({
        key: 'team', href: `/dashboard?team=${(lead || teamLines[0]).m.student_id}`, kind: t('team.title'), team: (lead || teamLines[0]).m,
        title: t('me.plan.teamN', { n: names.length || teamLines.length }), who: joinList(locale, names),
        sub: lead ? (lead.m.student_name ? lead.m.student_name + (locale === 'en' ? ': ' : '：') : '') + lead.sub : t('team.active'),
        subCls: lead ? (lead.bad ? 'bad' : 'soon') : undefined,
        act: lead ? lead.act : t('voucher.lineLink'),
        alert: alerts.filter(k => plans.team.some(m => k === 'team:' + m.id)),
      })
    }
  }

  // The card's QR: the swimmer's own check-in code, shown right here (owner,
  // 2026-11-04: it used to go to 首頁 first, and closing left the family
  // there); with several swimmers, which one first.
  const [qrKid, setQrKid] = useState<Kid | null>(null)
  const [voucherList, setVoucherList] = useState<Voucher[] | null>(null)
  const [teamOpen, setTeamOpen] = useState<Team | null>(null)
  const [teamName, setTeamName] = useState('')
  // Who has a lesson today, and when: those come first in the picker, and one
  // alone opens at once (50-role test, 2026-11-05: the desk scanned swimmers
  // with nothing booked). Read when the QR is asked for.
  // Each swimmer's lesson today, read the way 首頁 reads it (14-role test 2,
  // J66): one still to end and not checked in is "open"; checked in, "done";
  // ended, left out. Time and coach, as 首頁 shows them.
  const [today, setToday] = useState<Record<string, { time: string; coach: string; done: boolean; id: string }>>({})
  // The code opens at once, from the phone; today's lesson is read beside
  // it and filled in when it arrives (20-role test, 2026-12-01: on a weak
  // signal 報到 here looked dead while it waited). 4 seconds at most.
  const [qrBusy, setQrBusy] = useState(false)
  const [todayRead, setTodayRead] = useState<'no' | 'ok' | 'failed'>('no')
  const openQr = async () => {
    if (kids.length === 0 || qrBusy) return
    if (kids.length === 1) setQrKid(kids[0]); else setPickQr(true)
    setQrBusy(true)
    const map: Record<string, { time: string; coach: string; done: boolean; id: string }> = {}
    let ok = true
    try {
      const tdy = getTodayLA(), now = getNowMinutesLA()
      const mins = (x: string) => { const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m }
      const { data: bs, error } = await supabase.from('bookings')
        .select('id, student_id, class_sessions!inner(session_date, start_time, end_time, coaches(first_name))')
        .in('student_id', kids.map(k => k.id)).eq('status', 'confirmed').eq('class_sessions.session_date', tdy)
        .abortSignal(AbortSignal.timeout(4000))
      if (error) throw error
      type Row = { id: string; student_id: string; class_sessions: { start_time: string; end_time: string; coaches: { first_name: string } | null } | null }
      const rows = ((bs || []) as unknown as Row[]).filter(b => b.class_sessions && mins(b.class_sessions.end_time) > now)
      let inIds = new Set<string>()
      if (rows.length) {
        const r = await fetch('/api/parent/attendance?booking_ids=' + rows.map(b => b.id).join(','), { signal: AbortSignal.timeout(4000) }).then(x => (x.ok ? x.json() : null)).catch(() => null)
        inIds = new Set<string>(r?.checkedInBookingIds || [])
      }
      for (const b of rows) {
        const cs = b.class_sessions!, prev = map[b.student_id], done = inIds.has(b.id)
        // The first lesson still to check in for, else the one checked in.
        if (!prev || (prev.done && !done) || (prev.done === done && cs.start_time < prev.time)) map[b.student_id] = { time: cs.start_time, coach: cs.coaches?.first_name || '', done, id: b.id }
      }
    } catch { ok = false }
    setToday(map); setTodayRead(ok ? 'ok' : 'failed'); setQrBusy(false)
    // Several children and only one with a lesson to check in for: theirs,
    // unless the family has already picked.
    const withLesson = kids.filter(k => map[k.id] && !map[k.id].done)
    if (kids.length > 1 && withLesson.length === 1) {
      setPickQr(p => { if (p) setQrKid(withLesson[0]); return false })
    }
  }
  const qrStatus = (id: string): QrStatus | undefined => {
    const l = today[id]
    if (!l) return todayRead === 'ok' ? 'none' : undefined
    if (l.done) return 'done'
    const [h, m] = l.time.slice(0, 5).split(':').map(Number)
    return h * 60 + m - 30 > getNowMinutesLA() ? 'early' : 'open'
  }
  const openAtOf = (id: string) => {
    const l = today[id]
    if (!l) return undefined
    const [h, m] = l.time.slice(0, 5).split(':').map(Number), x = h * 60 + m - 30
    return formatTime12h(`${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`)
  }
  const lessonOf = (id: string) => {
    const l = today[id]
    return l && !l.done ? [formatTime12h(l.time), l.coach ? t('dash.up.coach', { name: l.coach }) : ''].filter(Boolean).join(' · ') : null
  }
  useEffect(() => {
    if (!pickQr && !sheet) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPickQr(false); if (sheet !== 'suggest') setSheet(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickQr, sheet])
  // The app icon's 報到 QR shortcut lands here with ?qr=1 (owner, 2026-12-18):
  // the same as tapping the card's QR, once the swimmers are in.
  // Kept outside the component: the tab pager may draw this page twice
  // while it starts the tab afresh, and the first one removes ?qr=.
  useEffect(() => {
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('qr') !== '1') return
    qrAsked.current = true
    try { const u = new URL(window.location.href); u.searchParams.delete('qr'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  useEffect(() => {
    if (!qrAsked.current || kids.length === 0) return
    qrAsked.current = false
    openQr()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kids])

  const owe = !!wallet && (wallet.arrears > 0 || wallet.balance < 0)
  const name = me ? (me.name || me.email) : t('common.loading')

  if (meErr && !me) return (
    <div className="ac-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60dvh', padding: '0 16px' }}>
      <LoadFailed onRetry={() => { setMeErr(false); setMeTry(n => n + 1) }} />
    </div>
  )

  return (
    <div className="ac-root">
      <style>{ACCT_CSS + REPORT_SHEET_CSS + css}</style>
      {/* 我的 as a member card (owner, 2026-11-03, 樣貌一 of five): the card,
          four round shortcuts, the plans sliding sideways, four small
          buttons. One screen, nothing to scroll. */}
      <div className="mx">
        <h1 className="sr-only">{t('app.tab.me')}</h1>
        <div style={{ position: 'relative' }}>
          <button type="button" className="mx-card tap-auto" aria-live="polite" aria-busy={!me || undefined}
            onClick={() => { markMeSeen(alerts.filter(k => k.startsWith('owe:'))); if (viewer) router.push('/dashboard/account'); else if (walletErr) reloadWallet(); else if (wallet) setSheet('points') }}>
            <span className="t">{t('me.card.member')}</span>
            {/* While the family loads: grey bars where the name and points go (owner, 2026-12-02). */}
            <span className="n">{me ? name : <Bone dark w={150} h={20} style={{ marginTop: 2 }} />}</span>
            {viewer && me?.family && <span className="low" style={{ color: '#cfe0ff' }}>{t('dash.viewer.short', { name: me.family })}</span>}
            {pays && <span className="p">
              {walletErr && !wallet ? <span className="u">{t('me.card.walletErr')}</span>
                : wallet ? <><b style={{ position: 'relative' }}><CountUp value={wallet.balancePurchased} id="bought" /></b><span className="u">{t('dash.pointsUnit')}</span></>
                : <Bone dark w={110} h={34} r={10} />}
              {wallet && wallet.balanceGranted > 0 && <span className="g">{t('dash.pointsGift', { n: wallet.balanceGranted.toLocaleString() })}</span>}
            </span>}
            {owe && wallet ? <span className="owe">{t('points.card.arrearsTitle', { n: wallet.arrears.toLocaleString() })}</span>
              /* With the figure, as the website's line says it (100-role review,
                 2026-12-19: "快用完了" said nothing about how soon). */
              : wallet?.runway ? <span className="low">{t(wallet.runway.weeksLeft < 1 ? 'dash.lowBal.under1' : 'dash.lowBal.about1')}</span>
              /* What the points are worth in lessons (owner, 2026-12-18,
                 Rocket-style item 4): 1-on-1 at its 30-minute price. */
              : pays && wallet && Math.floor(wallet.balance / BASE_POINTS['1on1']) >= 1
                ? <span className="run"><span className="pill">{t('me.card.lessonsLeft', { n: Math.floor(wallet.balance / BASE_POINTS['1on1']) })}</span><span>{t('me.card.perLesson', { n: BASE_POINTS['1on1'] })}</span></span>
                : null}
            <span className="ft"><span>{me?.name ? me.email : ''}</span><span>{unseen(alerts.filter(k => k.startsWith('owe:'))).length > 0 && <i className="mx-dot in" aria-hidden="true" />}{viewer ? t('app.me.account') : t('app.me.points')} ›</span></span>
          </button>
          {kids.length > 0 && (
            <button type="button" className="mx-qr tap-auto" onClick={openQr} aria-busy={qrBusy || undefined} aria-label={t('dash.viewQr')}>{QR_MARK}<span aria-hidden="true">{t('dash.checkIn')}</span></button>
          )}
        </div>

        {pays && (
          <nav className="mx-r" aria-label={t('points.card.title')}>
            <Link href="/plans#buy" className="amb"><em aria-hidden="true"><Icon name="card" /></em>{t('dash.topUp')}</Link>
            <button type="button" className="tap-auto" onClick={() => setSheet('refer')}><em aria-hidden="true"><Icon name="gift" /></em>{t('dash.more.refer')}</button>
            <Link href="/dashboard/partnerships"><em aria-hidden="true"><Icon name="people" /></em>{t('quick.partnerships')}</Link>
          </nav>
        )}

        <p className="mx-sec">{t('dash.plans.title')}{cards.length > 1 && <small>{t('me.plans.swipe')}</small>}</p>
        {/* A card reached by Tab slides into view (J76). */}
        <nav className="mx-pl" aria-label={t('dash.plans.title')}
          onFocusCapture={e => { const c = (e.target as HTMLElement).closest('a, .mx-plc'); c?.scrollIntoView({ inline: 'start', block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }}>
          {cards.map(c => viewer && c.key.startsWith('v') ? (
            // A view-only member cannot book with a voucher: shown, not linked.
            <span key={c.key} className="mx-plc">
              <span className="k">{c.kind}</span>
              <b>{c.title}</b>
              {c.who && <small className="who">{c.who}</small>}
              <small className={c.subCls}>{c.sub}</small>
            </span>
          ) : c.team ? (
            <button key={c.key} type="button" className="mx-plc mx-plc-btn tap-auto" onClick={() => { markMeSeen(c.alert || []); setTeamOpen(c.team!) }}>{unseen(c.alert).length > 0 && <i className="mx-dot" aria-hidden="true" />}
              <span className="k">{c.kind}</span>
              <b>{c.title}</b>
              {c.who && <small className="who">{c.who}</small>}
              <small className={c.subCls}>{c.sub}</small>
              <span className="go">{c.act} ›</span>
            </button>
          ) : c.list ? (
            <button key={c.key} type="button" className="mx-plc mx-plc-btn tap-auto" onClick={() => { markMeSeen(c.alert || []); setVoucherList(c.list!) }}>{unseen(c.alert).length > 0 && <i className="mx-dot" aria-hidden="true" />}
              <span className="k">{c.kind}</span>
              <b>{c.title}</b>
              {c.who && <small className="who">{c.who}</small>}
              <small className={c.subCls}>{c.sub}</small>
              <span className="go">{c.act} ›</span>
            </button>
          ) : (
            c.big ? (
            <Link key={c.key} href={c.href} className="fx" onClick={() => markMeSeen(c.alert || [])}>{unseen(c.alert).length > 0 && <i className="mx-dot" aria-hidden="true" />}
              <span className="top"><span className="k">{c.kind}</span>{c.big.next && c.big.left > 0 && <span className="pill">{t('me.plan.next', { date: fmtDate(new Date(c.big.next + 'T12:00:00Z'), locale === 'en' ? 'en-US' : locale, { month: locale === 'en' ? 'short' : 'numeric', day: 'numeric', timeZone: 'UTC' }) })}</span>}</span>
              <small className="when">{c.title}</small>
              <span className="big"><b>{c.big.left}</b><span>{t('me.plan.toGo')}</span></span>
              {c.done != null && <span className="bar" aria-hidden="true"><i style={{ width: `${Math.round(c.done * 100)}%` }} /></span>}
              <span className="ends">{c.big.total
                ? <><span>{t('me.plan.done', { n: Math.max(0, c.big.total - c.big.left) })}</span><span>{t('me.plan.of', { n: c.big.total })}</span></>
                : <span>{t('me.plan.until', { date: c.big.last ? shortDate(c.big.last) : '—' })}</span>}</span>
              <span className="foot"><span className="who">{c.who}</span><span className={'go' + (c.actCls ? ' ' + c.actCls : '')}>{c.act} ›</span></span>
            </Link>
            ) :
            <Link key={c.key} href={c.href} onClick={() => markMeSeen(c.alert || [])}>{unseen(c.alert).length > 0 && <i className="mx-dot" aria-hidden="true" />}
              <span className="k">{c.kind}</span>
              <b>{c.title}</b>
              {c.who && <small className="who">{c.who}</small>}
              {c.done != null && <span className="bar" aria-hidden="true"><i style={{ width: `${Math.round(c.done * 100)}%` }} /></span>}
              <small className={c.subCls}>{c.sub}</small>
              <span className={'go' + (c.actCls ? ' ' + c.actCls : '')}>{c.act} ›</span>
            </Link>
          ))}
          {!plans && !plansErr && (
            // Two plan cards in grey while the plans load (owner, 2026-12-02).
            <SkeletonArea style={{ display: 'flex', gap: 10 }}>
              {[0, 1].map(i => (
                <span key={i} className="mx-plc" style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 112, boxSizing: 'border-box' }}>
                  <Bone w={44} h={16} r={6} />
                  <Bone w="80%" h={15} />
                  <Bone w="60%" h={12} />
                  <Bone w="45%" h={12} style={{ marginTop: 'auto' }} />
                </span>
              ))}
            </SkeletonArea>
          )}
          {plansErr && <div style={{ flex: '1 0 100%', background: '#fff', borderRadius: 16 }}><LoadFailed onRetry={loadPlans} /></div>}
          {plans && !cards.length && !plansErr && (
            viewer
              ? <span className="empty" style={{ flex: 1, background: '#fff', borderRadius: 16, padding: 14, textAlign: 'center', color: BRAND.mute, fontSize: 13.5, fontWeight: 700 }}>{t('me.plans.empty')}</span>
              : <Link href="/booking" className="empty"><span className="ic" aria-hidden="true"><Icon name="calendar" /></span><span className="tx"><b>{t('me.plans.empty')}</b><small>{t('me.plans.emptyHint')}</small></span><span className="go">{t('me.plans.book')}</span></Link>
          )}
        </nav>

        <nav className="mx-mini">
          <Link href="/dashboard/account"><span aria-hidden="true" className="ic"><Icon name="user" /></span><span>{t('app.me.account')}</span></Link>
          {app && <Link href="/dashboard/me/notifications"><span aria-hidden="true" className="ic"><Icon name="bell" /></span><span>{t('push.settings.title')}</span></Link>}
          <Link href="/dashboard/me/school"><span aria-hidden="true" className="ic"><Icon name="school" /></span><span>{t('app.me.school')}</span></Link>
          <button type="button" className="tap-auto" onClick={() => setSheet('suggest')}><span aria-hidden="true" className="ic"><Icon name="mail" /></span><span>{t('suggest.link')}</span></button>
        </nav>

        {/* 登出 lives at the foot of 帳號與孩子 (owner, 2026-11-09, 選項 A:
            here it was too easy to see and tap). */}
      </div>

      {sheet === 'points' && wallet && (
        <div className="msa-sheet-back" onClick={() => setSheet(null)}>
          <div ref={sheetBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('me.r.history')}>
            <div className="msa-sheet-head">
              <h2>{t('me.r.history')}</h2>
              <button className="msa-sheet-x" onClick={() => setSheet(null)} aria-label={t('common.close')}>✕</button>
            </div>
            <PointsCard w={wallet} onBuy={() => router.push('/plans#buy')} zelle={kids.some(k => k.current_level != null)} historyFirst />
          </div>
        </div>
      )}
      {sheet === 'refer' && (
        <div className="msa-sheet-back" onClick={() => setSheet(null)}>
          <div ref={sheetBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('dash.more.refer')}>
            <div className="msa-sheet-head">
              <h2>{t('dash.more.refer')}</h2>
              <button className="msa-sheet-x" onClick={() => setSheet(null)} aria-label={t('common.close')}>✕</button>
            </div>
            <ReferralCard focus={false} />
          </div>
        </div>
      )}
      {sheet === 'suggest' && <SuggestionSheet onClose={() => setSheet(null)} />}
      {voucherList && <VoucherListSheet vouchers={voucherList} onClose={() => setVoucherList(null)} />}
      {teamOpen && plans && (() => {
        const asCard = (m: Team) => ({ ...m, student_name: m.student_name || '', tier_name: m.tier_name || '', team_tier_id: m.team_tier_id || undefined, status: m.status || 'active' })
        const ids = [...new Set(plans.team.map(m => m.student_id))]
        const names = ids.map(id => plans.team.find(m => m.student_id === id)?.student_name || '')
        return (
          // Every swimmer's card a swipe apart, opened on the one the card
          // names (owner, 2026-12-01; TeamSwipe, as on 課表).
          <Sheet title={t('team.title') + (ids.length > 1 && teamName ? ' · ' + teamName : '')} onClose={() => setTeamOpen(null)}>
            <TeamSwipe ids={ids} names={names} start={teamOpen.student_id} title={() => null} onAt={setTeamName}
              card={id => <TeamCard memberships={plans.team.filter(m => m.student_id === id).map(asCard)} viewer={viewer} mainName={me?.family || ''} openAll />} />
          </Sheet>
        )
      })()}
      {/* A decision: kind ② (決定 9), the way out left, 登出 right. */}
      {qrKid && <QRModal key={qrKid.id} student={qrKid} onClose={() => setQrKid(null)} lesson={lessonOf(qrKid.id)} look={lookOf(qrKid)}
        status={qrStatus(qrKid.id)} openAt={openAtOf(qrKid.id)}
        watch={today[qrKid.id] && !today[qrKid.id].done ? [today[qrKid.id].id] : []}
        onCheckedIn={() => setToday(m => (m[qrKid.id] ? { ...m, [qrKid.id]: { ...m[qrKid.id], done: true } } : m))}
        others={kids.filter(k => k.id !== qrKid.id && lessonOf(k.id)).map(k => ({ id: k.id, name: k.full_name }))}
        onSwitch={id => { const k = kids.find(x => x.id === id); if (k) setQrKid(k) }} />}
      {/* Whose code: a choice to look at, kind ① (決定 9). */}
      {pickQr && (
        <Sheet title={t('me.qr.pick')} onClose={() => setPickQr(false)} className="mx-picksheet">
          {qrBusy && <p role="status" style={{ margin: '0 0 10px', fontSize: 13, color: '#56647d' }}>{t('me.qr.checking')}</p>}
          {todayRead === 'failed' && <p role="status" style={{ margin: '0 0 10px', fontSize: 13, color: '#8a5300' }}>{t('me.qr.unknown')}</p>}
          <div className="mx-pick-list">
            {[...kids].sort((a, b) => (lessonOf(a.id) ? 0 : 1) - (lessonOf(b.id) ? 0 : 1)).map(k => {
              const open = !!lessonOf(k.id), done = !!today[k.id]?.done
              return (
              <button key={k.id} type="button" className="tap-auto" onClick={() => { setPickQr(false); setQrKid(k) }} style={open || Object.keys(today).length === 0 ? undefined : { opacity: 0.6 }}>
                <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>{k.full_name}
                  {Object.keys(today).length > 0 && <small style={{ fontSize: 12, fontWeight: 700, color: open ? '#1f7a57' : '#56647d' }}>
                    {open ? t('me.qr.todayAt', { time: formatTime12h(today[k.id].time) }) : done ? t('dash.up.checkedIn') : t('me.qr.noneToday')}</small>}
                </span><span aria-hidden="true">›</span></button>
              )
            })}
          </div>
        </Sheet>
      )}
    </div>
  )
}
