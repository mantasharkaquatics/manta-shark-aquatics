'use client'
import { SafetyEditor } from '@/components/SafetyFields'
import { masteryOf, masteryKey, MASTERY_COLOR } from '@/lib/mastery'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useRef, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { createPortal } from 'react-dom'
import { usePathname, useRouter } from 'next/navigation'
import { useTabPanel } from '@/lib/tab-panel'
import { useOnRefresh } from '@/lib/refresh'
import { TIMES_SEEN_KEY } from '@/lib/swim-times'
import { createClient } from '@/lib/supabase/client'
import dynamic from 'next/dynamic'
import { getTodayLA, getNowMinutesLA, formatTime12h } from '@/lib/date'
import { isWithin24Hours } from '@/lib/booking-time'
import { allRows, allRowsIn } from '@/lib/db-paging'
import LoadFailed from '@/components/LoadFailed'
import { priceLesson, REFERRAL_POINTS, ASSESSMENT_CREDIT_DAYS } from '@/lib/points'
import SettleArrearsButton from '@/components/SettleArrearsButton'
import { bandColorOf, bandRange } from '@/lib/zone-colors'
import { useLocale, useT } from '@/lib/i18n/provider'
import { tDb, dateTag, joinList, getT, isLocale, browserLocale, LOCALE_COOKIE, type Locale } from '@/lib/i18n'
import { errorKey, errorKeyFor } from '@/lib/i18n/errors'
import { loadDict } from '@/lib/i18n/load'
import NoticeModal from '@/components/NoticeModal'
import { showToast } from '@/components/ui/Toast'
import { Bone, SkeletonArea } from '@/components/ui/Skeleton'
import TeamCard, { TeamSwipe } from './TeamCard'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import Sheet from '@/components/ui/Sheet'
import { LEVEL_COLORS, stageProgress, resolveStage, stageNameKey, type StageProgress } from '@/lib/levels'
import { REPORT_SHEET_CSS } from './report-sheet-css'
import { MascotEmpty } from '@/components/MascotHelper'
import type { MonthlyReport } from './MonthlyReportSheet'

// Opened from a button, never on first paint: fetched the first time a family
// opens them rather than with the page (2026-10-05). The skill map alone is
// ~740 lines; the QR library loads the same way, inside QRModal.
const StrokeMap = dynamic(() => import('./StrokeMap'), { ssr: false })
const Celebration = dynamic(() => import('./Celebration'), { ssr: false })
const MonthlyReportSheet = dynamic(() => import('./MonthlyReportSheet'), { ssr: false })
// The app's 3D swimmer cards (owner, 2026-10-29): three.js and the model load
// only inside the app, on 首頁 -- never on the website or 課表.
const SwimmerDeck = dynamic(() => import('@/components/swimmer/SwimmerDeck'), { ssr: false })
import { BRAND, FONT_BODY, FONT_DISPLAY } from '@/lib/brand'
import { openChat, ACCOUNT_CHANGED_EVENT, chatIsOpen, onChatStateChange } from '@/lib/chat-open'
import { useDialogFocus } from '@/lib/use-dialog-focus'
import QRModal, { warmQr, type QrStatus } from './CheckinQr'
import { DEFAULT_LOCATION_ID, lessonPoolShown, locationMapUrl, poolHasDetails, type Location } from '@/lib/locations'
import { findFamily, myFamilyRole, signedInUser } from '@/lib/my-parent'
import { openPayment, PAY_RETURN_EVENT } from '@/lib/pay-redirect'
import { useIsViewer } from '@/lib/use-viewer'
import { appLook, canAskLocation } from '@/lib/native-app'
import { SuggestionSheet, PointsCard, ReferralCard, type WalletSummary } from './FamilySheets'
import AddToCalendar from '@/components/AddToCalendar'
import { lookOf, type SwimmerLook } from '@/lib/swimmer-look'
import { fmtDate } from '@/lib/fmt-date'
import Icon from '@/components/ui/Icon'
import PushAsk from '@/components/PushAsk'

/* The phone layout lives here rather than in inline styles, because an inline
   style beats a media query and these three sections have to be shaped
   differently on a phone than on a desktop. Anything that stays inline is a
   colour the component computes; anything that changes with width is a class. */
const MOBILE_CSS = `
${REPORT_SHEET_CSS}

/* The child's next step on the card (owner, 2026-10-26). */
.msa-mcard-next { margin-top: 12px; border-radius: 14px; background: rgba(255,255,255,0.08) }
.msa-mcard-next button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 12px; border: 0; background: none; color: #fff;
  font-family: inherit; text-align: left; cursor: pointer }
.msa-mcard-next button + button { border-top: 1px solid rgba(255,255,255,0.1) }
.msa-mcard-next .ic { width: 30px; height: 30px; flex: none; border-radius: 9px; background: rgba(255,255,255,0.14); display: grid; place-items: center; font-size: 15px }
.msa-mcard-next .tx { flex: 1; min-width: 0 }
.msa-mcard-next .k { display: block; font-size: 12px; font-weight: 700; color: rgba(255,255,255,0.65) }
.msa-mcard-next .v { display: block; font-size: 15px; font-weight: 800; line-height: 1.3 }
.msa-mcard-next .go { color: rgba(255,255,255,0.6); font-size: 18px }
.msa-mcard-none { display: flex; align-items: center; gap: 10px; padding: 10px 12px }
.msa-mcard-none .v { color: rgba(255,255,255,0.55) }
.msa-mcard-hint { margin: 12px 0 0; font-size: 13px; line-height: 1.6; color: rgba(255,255,255,0.78) }
/* The last row of buttons sits on the card's bottom edge, level with the
   cards beside it however much is above it. */
.msa-mcard-end { margin-top: auto; padding-top: 14px }
.msa-mcard-end + .msa-mcard-end { margin-top: 8px; padding-top: 0 }
.msa-mcard-btns .msa-mcard-book { background: #f09800; color: #12254a }
@media (hover: hover) { .msa-mcard-btns .msa-mcard-book:hover { background: #d98900 } }
@media (hover: hover) { .msa-mcard-next button:hover { background: rgba(255,255,255,0.06) } }

/* The week view of the upcoming lessons (owner, 2026-10-26): a card per
   day, big times, swipe sideways, this week and next. */
.msa-week { display: flex; gap: 12px; overflow-x: auto; scroll-snap-type: x mandatory; padding: 2px 2px 10px; scrollbar-width: none; -webkit-overflow-scrolling: touch }
.msa-week::-webkit-scrollbar { display: none }
.msa-wday { flex: 0 0 min(300px, 80%); scroll-snap-align: start; background: #fff; border: 1px solid #e3ebf6; border-radius: 18px; padding: 14px; min-height: 180px }
/* A shadow that fits the scroll box's own bottom room, so it is not cut flat (50-role test). */
.msa-wday.today { border: 2px solid #2050a0; box-shadow: 0 4px 8px rgba(32,80,160,.12) }
.msa-wday.past { opacity: .6 }
.msa-wday-h { display: flex; align-items: baseline; gap: 8px; margin-bottom: 10px }
.msa-wday-h b { font-size: 21px; font-weight: 900; color: #12254a }
.msa-wday-h span { font-size: 15px; color: #56647d }
.msa-wday-h em { margin-left: auto; font-style: normal; font-size: 12.5px; font-weight: 800; color: #fff; background: #2050a0; padding: 3px 10px; border-radius: 999px }
.msa-wnone { text-align: center; color: #8794ab; font-size: 15px; padding: 34px 0; margin: 0 }
.msa-wles { display: block; width: 100%; text-align: left; border: 0; background: #eef4fb; border-radius: 14px; padding: 12px 14px; margin-bottom: 8px; cursor: pointer; font: inherit; color: #12254a }
.msa-wles .tm { display: block; font-size: 25px; font-weight: 900; letter-spacing: -.01em; line-height: 1.1 }
.msa-wles .tm small { font-size: 14px; font-weight: 700; color: #56647d; margin-left: 4px }
.msa-wles .who { display: block; font-size: 16px; font-weight: 800; margin-top: 3px }
.msa-wles .what { display: block; font-size: 14px; color: #56647d; margin-top: 2px; line-height: 1.4 }
.msa-wles:focus-visible { outline: 3px solid #f7b733 }

/* Every :hover below sits in @media (hover: hover): on a phone a tapped
   card or button kept its hover colour and read as selected (AGENTS.md). */
.msa-rail { display: grid; gap: 16px }
.msa-addkid { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  min-height: 212px; border-radius: 20px; border: 1.5px dashed #a9bfdc; background: transparent;
  color: #2050a0; font-size: 13.5px; font-weight: 800; text-decoration: none;
  transition: border-color .15s, color .15s }
@media (hover: hover) { .msa-addkid:hover { border-color: #2050a0; background: rgba(32,80,160,0.04) } }
.msa-addkid.msa-deck-add { min-height: 0; flex-direction: row; gap: 5px; padding: 3px 10px 3px 4px; border-width: 1px; border-radius: 999px; font-size: 12px }
.msa-addkid.msa-deck-add .msa-addkid-plus { width: 20px; height: 20px; font-size: 14px }
.msa-addkid-plus { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center;
  font-size: 22px; font-weight: 400; background: #12254a; color: #fff }
/* 「我的方案」 (owner, 2026-10-02): what the family already holds -- each fixed
   class and the make-up vouchers -- as small white cards under the booking
   bar, each with its own button. They used to be centred lines of small type
   between the bar and the lesson list. */
/* Two classes: .msa-sec-h comes later in this sheet and sets margin: 0 0 14px,
   which a single-class rule here would lose to. */
.msa-plansum { display: flex; align-items: center; gap: 12px; width: 100%; margin-top: 16px; padding: 12px 16px; background: #fff;
  border: 1px solid #d3deec; border-radius: 16px; font-family: inherit; font-size: 12.5px; line-height: 1.45; color: #3f4d66; text-align: left; cursor: pointer }
@media (hover: hover) { .msa-plansum:hover { border-color: #c9d8ee; background: #fbfcfe } }
.msa-plansum:focus-visible { outline: 2px solid #2050a0; outline-offset: 2px }
.msa-plansum-chev { flex: 0 0 auto; font-size: 20px; font-weight: 900; color: #9aa7bd; transition: transform .15s }
.msa-plansum-chev.on { transform: rotate(90deg) }
.msa-plansum + .msa-plans { margin-top: 12px }
/* One card per child (owner, 2026-10-03): with three children each holding
   a fixed class and vouchers, one card per plan made six or seven boxes and
   a phone had to swipe through them. Now the number of cards is the number
   of children -- a sibling 1-on-2 gets its own card named for both -- and
   each plan is a row with its own button. The cards stack on a phone.
   auto-fit: a one-child family's card takes the whole row instead of a
   third of it, so its lines do not wrap. */
.msa-plans { display: grid; gap: 14px; align-items: start;
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)) }
.msa-plan { background: #fff; border: 1px solid #d3deec; border-radius: 16px; overflow: hidden; color: #3f4d66 }
.msa-plan-h { display: flex; align-items: center; gap: 8px; padding: 11px 16px; border-bottom: 1px solid #e6edf6;
  font-size: 14.5px; font-weight: 900; color: #12254a; overflow-wrap: anywhere }
.msa-plan-av { flex: 0 0 auto; width: 24px; height: 24px; border-radius: 50%; background: #12254a; color: #fff;
  display: grid; place-items: center; font-size: 11px; font-weight: 800 }
.msa-plan-av + .msa-plan-av { margin-left: -12px; box-shadow: 0 0 0 2px #fff }
.msa-plan-row { display: flex; align-items: center; gap: 12px; padding: 11px 16px; font-size: 12.5px; line-height: 1.4 }
.msa-plan-row + .msa-plan-row { border-top: 1px solid #eef2f8 }
.msa-plan-ic { flex: 0 0 auto; font-size: 15px }
.msa-plan-tx { flex: 1; min-width: 0; overflow-wrap: anywhere }
.msa-plan-tx b { display: block; font-size: 14px; font-weight: 900; color: #12254a; font-variant-numeric: tabular-nums }
.msa-plan-soon { color: #b86e00; font-weight: 700 }
/* A failed swim-team charge or a lapsed prepaid team (owner, 2026-10-08). */
.msa-plan-bad { color: #c0392b; font-weight: 700 }
.msa-plan-btn { flex: 0 0 auto }
.msa-plan-btn a, .msa-plan-btn button { display: inline-block; border: 1px solid #c9d8ee; border-radius: 999px;
  padding: 7px 14px; background: #fff; color: #2050a0; font-family: inherit; font-size: 13px; font-weight: 800;
  text-decoration: none; cursor: pointer; white-space: nowrap }
@media (hover: hover) { .msa-plan-btn a:hover, .msa-plan-btn button:hover { border-color: #2050a0 } }
.msa-plan-btn .renew { background: #f09800; border-color: #f09800; color: #12254a }
@media (hover: hover) { .msa-plan-btn .renew:hover { background: #d98900; border-color: #d98900 } }
/* The optional things -- book with another family, refer a friend, the
   suggestion box -- as one list at the foot of the page. Each row is a
   single tap target. */
.msa-more { margin: 8px 0 0; display: flex; justify-content: center; gap: 8px }
.msa-more-row { flex: 0 1 140px; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 4px;
  background: none; border: 0; border-radius: 14px; font-family: inherit; text-align: center; text-decoration: none; cursor: pointer }
@media (hover: hover) { .msa-more-row:hover { background: #fff } }
.msa-more-row:focus-visible { outline: 2px solid #2050a0; outline-offset: 2px }
.msa-more-ico { width: 44px; height: 44px; border-radius: 50%; background: #fff; border: 1px solid #d3deec; display: grid; place-items: center; font-size: 19px; color: #2050a0 }
.msa-more-link { color: #2050a0; font-size: 13px; font-weight: 800; line-height: 1.3 }
.msa-more-text { color: #56647d; font-size: 11.5px; line-height: 1.3; margin-top: -4px }
.msa-act { display: grid; grid-template-columns: 1fr auto; gap: 10px; margin-top: 16px }
.msa-act.solo { grid-template-columns: 1fr }
.msa-act-book { background: #f09800; color: #12254a; border: none; border-radius: 999px; padding: 16px;
  font-size: 16px; font-weight: 900; cursor: pointer; transition: background .15s }
@media (hover: hover) { .msa-act-book:hover { background: #d98900 } }
.msa-act-pts { display: flex; align-items: center; gap: 14px; background: #fff; border-radius: 999px;
  border: 1px solid #d3deec; padding: 10px 20px; cursor: pointer; color: #56647d; font-size: 12px }
@media (hover: hover) { .msa-act-pts:hover { border-color: #c9d8ee } }
.msa-act-pts b { font-size: 19px; color: #12254a; font-variant-numeric: tabular-nums }
.msa-act-pts em { font-style: normal; font-weight: 700; color: #2050a0 }
.msa-act-pts.owe { border-color: #f5c2bd }
.msa-gift { font-size: 12px; font-weight: 700; color: #1f7a57; background: #e6f4ee;
  border: 1px solid #b7e0cc; border-radius: 999px; padding: 3px 9px; white-space: nowrap;
  font-variant-numeric: tabular-nums }
.msa-act-pts.owe b, .msa-act-pts.owe em { color: #c0392b }
/* Points running low (owner, 2026-10-14): the same pill in amber, with the
   one-line hint under it. Not a pop-up -- it stays out of the way.
   "Top up" was #b86e00, 3.8:1 on the pill (found 2026-10-15); #a36100 is the
   same amber just dark enough for 4.5:1. So is the pop-up's eyebrow. */
.msa-act-pts.low { border: 2px solid #f09800; background: #fff8ec; padding: 9px 19px }
.msa-act-pts.low b { color: #8a5300 }
.msa-act-pts.low em { color: #a36100 }
.msa-low { grid-column: 2; justify-self: end; display: inline-flex; align-items: center; gap: 6px;
  background: none; border: none; padding: 0 6px; margin-top: -2px; cursor: pointer;
  font-size: 13px; font-weight: 600; color: #8a5300 }
.msa-low i { width: 7px; height: 7px; border-radius: 50%; background: #f09800; flex: none }
.msa-low b { font-weight: 800; color: #2050a0 }
@media (hover: hover) { .msa-low:hover b { text-decoration: underline } }
/* Version 4, "member cards" (owner, 2026-09-26): a light page under the
   floating nav, the greeting in plain navy type, and the dark colour moved
   into each swimmer's card -- one navy card per child, like a membership card. */
.msa-hello { position: relative }
.msa-hello-in { position: relative; max-width: 1100px; margin: 0 auto; padding: 36px clamp(20px,5vw,48px) 0 }
.msa-hello h1 { font-family: var(--font-display), var(--cjk), serif; font-size: clamp(28px,3vw,36px); font-weight: 900; margin: 0; color: #12254a }
.msa-hello h1 em { color: #d98900 }
.msa-hello-date { font-size: 11px; font-weight: 800; letter-spacing: 2.5px; text-transform: uppercase; margin-bottom: 8px }
.msa-main { max-width: 1100px; margin: 0 auto; padding: clamp(24px,4vw,40px) clamp(20px,5vw,48px) clamp(40px,5vw,64px) }
.msa-kids { margin-bottom: 36px }

/* The app's home (owner, 2026-10-31, version C): one screen that does not
   scroll up and down -- only the cards move, sideways. The page is exactly
   the screen between the top bar and the tabs; the greeting is one line; the
   cards take the rest (SwimmerDeck sizes the swimmer's picture to it) and
   the booking / points / plans tiles sit under them. On a screen too short
   for all of it the middle scrolls rather than cutting anything off. */
html.msa-app:has(.msa-root[data-view="home"]) { overscroll-behavior-y: none }
html.msa-app .msa-root[data-view="home"] { height: calc(100dvh - var(--app-tab-h)); min-height: 0 !important; display: flex; flex-direction: column; overflow: hidden }
/* With the phone's largest text on a small phone the swimmer has shrunk as
   far as it goes and a notice can still push the next lesson under the tabs:
   then the page scrolls rather than hide it (14-role test 2, J52). */
html.msa-app[data-text-size] .msa-root[data-view="home"] { overflow-y: auto }
html.msa-app [data-view="home"] .msa-hello-in { display: flex; align-items: baseline; flex-wrap: wrap; column-gap: 10px; padding: 12px 20px 0 }
html.msa-app [data-view="home"] .msa-hello h1 { font-size: 21px; line-height: 1.25; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
/* The greeting stays one line (the date wraps under it instead), so large text
   or a long English greeting never pushes 報到 under the tabs (50-role test). */
html.msa-app [data-view="home"] .msa-hello-date { order: 1; margin: 0; font-size: 12.5px; letter-spacing: .5px }
html.msa-app [data-view="home"] .msa-main { flex: 1 1 0; min-height: 0; width: 100%; display: flex; flex-direction: column;
  overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; padding: 10px 20px 12px }
html.msa-app [data-view="home"] .msa-kids { flex: 1 0 auto; display: flex; flex-direction: column; margin: 0 }
html.msa-app [data-view="home"] .msa-viewnote, html.msa-app [data-view="home"] .msa-newrep { margin-bottom: 10px }
.msa-viewnote-d { display: block !important; padding: 10px 14px !important; }
.msa-viewnote-d summary { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; font-weight: 700; }
.msa-viewnote-d summary::-webkit-details-marker { display: none; }
.msa-viewnote-d summary i { font-style: normal; margin-left: auto; opacity: .7; }
.msa-viewnote-d p { margin: 8px 0 0; font-size: 13px; line-height: 1.55; }
/* Over the swimmer's picture: the name and level along the bottom. */
.msa-deck-name { position: absolute; left: 14px; right: 14px; bottom: 10px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; color: #fff }
.msa-deck-name .msa-mcard-name { min-height: 0; max-width: 100%; -webkit-line-clamp: 1; line-clamp: 1; font-size: 27px; line-height: 1.1;
  text-shadow: 0 1px 10px rgba(10,24,52,.35) }
.msa-deck-name .msa-mcard-lv { margin-top: 0; background: rgba(13,30,62,.5) }
/* Large text: the level stays one line and the greeting a size smaller, so
   換造型 never sits on the name and the greeting keeps the name (50-role test). */
html[data-text-size] .msa-deck-name .msa-mcard-lv { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block }
html[data-text-size] .msa-deck-name .msa-mcard-lv i { display: inline-block; margin-right: 7px; vertical-align: middle }
html.msa-app[data-text-size] [data-view="home"] .msa-hello h1 { font-size: 17px }
/* The card's own row of small tiles. */
.msa-mcard-tiles { display: flex; gap: 6px; margin-top: 10px }
.msa-mcard-news, .msa-mcard-door { position: relative; display: flex; align-items: center; gap: 8px; width: 100%; margin-top: 8px; border: 0; border-radius: 12px;
  font-family: inherit; text-align: left; cursor: pointer }
.sw-stage + .msa-mcard-news { margin-top: 0 }
/* The one reminder: white on the navy card, so it is the first thing read. */
.msa-mcard-news { min-height: 42px; margin-bottom: 8px; padding: 8px 12px; background: #fff; color: #12254a; font-size: 14px; font-weight: 800 }
.msa-mcard-news .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #e05a4a }
.msa-mcard-news .tx { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.msa-mcard-news b { flex: none; color: #2050a0; font-weight: 900 }
/* The door: quiet when there is nothing new, a touch stronger under a reminder.
   Always at the foot of the card, so it sits in the same place on every card. */
.msa-mcard-door { margin-top: auto; min-height: 46px; padding: 0 14px; background: rgba(255,255,255,0.12); color: #fff; font-size: 15px; font-weight: 900 }
.msa-mcard-door.strong { background: rgba(255,255,255,0.2) }
.msa-mcard-door .tx { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.msa-mcard-door em { flex: none; font-style: normal; font-size: 12px; font-weight: 900; padding: 2px 8px; border-radius: 999px; background: #d93825; color: #fff }
.msa-mcard-door i { flex: none; font-style: normal; font-size: 20px; line-height: 1; opacity: .8 }
.msa-mcard-news:focus-visible, .msa-mcard-door:focus-visible { outline: 2px solid #f7b733; outline-offset: 2px }
@media (hover: hover) { .msa-mcard-door:hover { background: rgba(255,255,255,0.24) } }
/* 「<name> 的學習」 sheet: one row per thing to read. */
/* One sheet whose pages slide inside it (owner, 2026-11-19, 方案 A): the
   same height from the first frame, so nothing around the content moves. */
.msa-sheet.msa-hub { height: 86vh; height: 86dvh; display: flex; flex-direction: column; overflow: hidden; padding-bottom: 0 }
@media (max-width: 640px) { .msa-sheet.msa-hub { height: 88vh; height: 88dvh; padding-bottom: 0 } }
.msa-hub-head { flex: none; position: relative; top: 0; margin-bottom: 0; z-index: 3 }
.msa-hub-head h2 { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.msa-hub-head.on-page h2 { text-align: center }
.msa-hub-back { flex: 0 1 auto; max-width: 38%; display: inline-flex; align-items: center; gap: 2px; min-height: 44px; padding: 8px 12px 8px 0; margin: -6px 0; border: 0; background: none;
  color: #2050a0; font: inherit; font-size: 13.5px; font-weight: 800; cursor: pointer; min-width: 0 }
.msa-hub-back span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.msa-hub-back svg { flex: none; width: 18px; height: 18px }
/* On a page: ‹ back left, the title in the middle, ✕ right. */
.msa-hub-head.on-page { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 8px }
.msa-hub-head.on-page .msa-hub-back { justify-self: start; max-width: 100% }
.msa-hub-head.on-page h2 { max-width: 46vw }
.msa-hub-head.on-page .msa-sheet-x { justify-self: end }
.msa-hub-body { position: relative; flex: 1; min-height: 0; margin: 0 -20px; overflow: hidden }
.msa-hub-pane { position: absolute; inset: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
  padding: 14px 20px calc(24px + env(safe-area-inset-bottom)); background: #f6f9fd }
.msa-hub-list { transition: transform .26s cubic-bezier(.2,.8,.2,1), opacity .26s, visibility 0s }
.msa-hub-list.away { transform: translateX(-28%); opacity: .4; visibility: hidden;
  transition: transform .26s cubic-bezier(.2,.8,.2,1), opacity .26s, visibility 0s .26s }
.msa-hub-page { z-index: 1; box-shadow: -8px 0 24px rgba(14,29,59,.08) }
.msa-hub-page.in { animation: msa-hub-in .26s cubic-bezier(.2,.8,.2,1) }
.msa-hub-page.out { animation: msa-hub-out .26s cubic-bezier(.4,0,.6,1) forwards; pointer-events: none }
@keyframes msa-hub-in { from { transform: translateX(100%) } to { transform: none } }
@keyframes msa-hub-out { from { transform: none } to { transform: translateX(100%) } }
@media (prefers-reduced-motion: reduce) { .msa-hub-list, .msa-hub-list.away { transition: none } .msa-hub-page.in, .msa-hub-page.out { animation: none } }
.msa-hub-grp { margin: 10px 4px 6px; font-size: 12.5px; font-weight: 800; color: #6b7690 }
.msa-sheet-head + .msa-hub-grp { margin-top: 2px }
.msa-hub-row { display: flex; align-items: center; gap: 12px; width: 100%; margin-bottom: 8px; padding: 11px 12px; border: 1px solid #e3e8f0; border-radius: 14px;
  background: #fff; color: #12254a; font-family: inherit; text-align: left; cursor: pointer }
.msa-hub-row .ic { flex: none; display: flex; align-items: center; justify-content: center; width: 38px; height: 38px; border-radius: 11px; background: #e8f0fb; color: #2050a0; font-size: 19px }
.msa-hub-row .tx { flex: 1; min-width: 0 }
.msa-hub-row b { display: block; font-size: 15px; font-weight: 900 }
.msa-hub-row small { display: block; margin-top: 1px; font-size: 12.5px; font-weight: 600; color: #6b7690; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.msa-hub-row .pill { flex: none; padding: 2px 8px; border-radius: 999px; background: #d93825; color: #fff; font-size: 11.5px; font-weight: 900 }
.msa-hub-row i { flex: none; font-style: normal; font-size: 20px; color: #a8b1c2 }
.msa-hub-row:focus-visible { outline: 2px solid #2050a0; outline-offset: 2px }
@media (hover: hover) { .msa-hub-row:hover { background: #f6f9fd } }
.sw-stage + .msa-mcard-tiles { margin-top: 0 }
.msa-mcard-tiles button { position: relative; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  min-height: 54px; padding: 6px 3px; border: 0; border-radius: 12px; background: rgba(255,255,255,0.12); color: #fff; font-family: inherit;
  font-size: 12px; font-weight: 800; line-height: 1.15; text-align: center; cursor: pointer }
.msa-mcard-tiles button.wide { flex-grow: 1.35 }
.msa-mcard-tiles button.wide.pending { background: #f09800; color: #12254a }
.msa-mcard-first p { margin: 10px 2px 8px; font-size: 13px; line-height: 1.45; color: #c9d6ec }
.msa-mcard-first button { width: 100%; min-height: 48px; border: 0; border-radius: 12px; background: #f09800; color: #12254a; font: inherit; font-size: 15.5px; font-weight: 900; cursor: pointer }
.msa-mcard-first button:focus-visible { outline: 2px solid #f7b733; outline-offset: 2px }
.sw-stage + .msa-mcard-first p { margin-top: 0 }
.msa-mcard-tiles i { font-style: normal; font-size: 18px; line-height: 1 }
.msa-mcard-tiles span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere }
.msa-mcard-tiles .msa-new-dot { position: absolute; top: 4px; right: 4px; margin: 0 }
.msa-mcard-tiles button:focus-visible { outline: 2px solid #f7b733; outline-offset: 2px }
@media (hover: hover) { .msa-mcard-tiles button:hover { background: rgba(255,255,255,0.2) } }
.msa-practice { width: 100%; display: flex; align-items: center; gap: 8px; text-align: left; margin: 0 0 10px; padding: 6px 12px; min-height: 44px;
  background: #fff; border: 1px solid #e3ebf6; border-radius: 12px; font: inherit; font-size: 13px; color: #16294a; cursor: pointer }
.msa-practice .ic { color: #56647d; font-size: 15px; flex: none; display: flex }
.msa-practice .tx { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; column-gap: 8px; line-height: 1.35 }
.msa-practice b { font-weight: 800 }
.msa-practice small { font-size: 12.5px; color: #56647d; font-weight: 600 }
.msa-practice .go { color: #9aa6ba; flex: none }
/* Today in the month: the date in a filled circle, the day framed (owner, 2026-12-01: "看很久才知道今天是哪一天"). */
.msa-today-n { display: inline-grid; place-items: center; min-width: 26px; height: 26px; padding: 0 5px; box-sizing: border-box; border-radius: 999px; background: #2050a0; color: #fff; font-weight: 900 }
.msa-busy-line { position: fixed; z-index: 70; left: 50%; transform: translateX(-50%); top: calc(var(--nav-space, 0px) + 10px); background: #12254a; color: #fff; font-size: 14px; font-weight: 700; padding: 9px 18px; border-radius: 999px; box-shadow: 0 6px 18px rgba(18,37,74,.25); white-space: nowrap }
/* The family's next lesson, one line under the cards; amber with 報到 on the day. */
.msa-nextline { margin-top: 10px; background: #fff; border: 1px solid #d3deec; border-radius: 16px }
.msa-nextline.hot { background: #fff8ec; border: 2px solid #f09800 }
.msa-nextline-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-right: 10px }
.msa-nextline.done { background: #f1faf5; border: 1px solid #b7e0cc }
.msa-nextline.done .msa-nextline-main .ic, .msa-nextline.done .msa-nextline-main small { color: #1f7a57 }
/* 13em of its own text before 報到 drops to a line of its own: with the
   phone's large text the time stays whole (J52). */
.msa-nextline-main { flex: 1 1 13em; font-size: 15px; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 11px 4px 11px 14px; border: 0; background: none;
  font-family: inherit; text-align: left; color: #12254a; cursor: pointer }
.msa-nextline-main .ic { font-size: 18px; flex: none }
.msa-dtile { width: 40px; height: 40px; border-radius: 11px; background: #e8f0fb; color: #12254a; display: grid; align-content: center; justify-items: center; line-height: 1; flex: none }
.msa-dtile small { font-size: 10px; font-weight: 800; color: #2050a0; letter-spacing: .5px }
.msa-dtile b { font-size: 17px; font-weight: 800; margin-top: 2px }
.msa-rpill { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12.5px; font-weight: 800; white-space: nowrap; flex: none }
.msa-rpill.g { background: #e3f5ea; color: #11703e }
.msa-rpill.b { background: #e8f0fb; color: #2050a0 }
.msa-rpill-sm { height: 20px; font-size: 11.5px; padding: 0 8px }
.msa-up7 { background: #fff; border: 1px solid #e3ebf6; border-radius: 20px; padding: 18px 16px 14px; margin: 0 0 18px; box-shadow: 0 6px 18px rgba(18,37,74,.06) }
.msa-up7 h3 { margin: 0; font-size: 20px; font-weight: 800; color: #12254a }
.msa-up7 p { margin: 4px 0 12px; font-size: 14px; color: #56647d; line-height: 1.5 }
.msa-up7-cal { border: 1px solid #e3ebf6; border-radius: 14px; padding: 8px 4px 6px; display: grid; grid-template-columns: repeat(7, 1fr); row-gap: 4px; text-align: center }
.msa-up7-cal .w { font-size: 11px; color: #8a96ab; font-weight: 700; padding-bottom: 2px }
.msa-up7-cal .d { position: relative; width: 34px; height: 34px; margin: 0 auto; display: grid; place-items: center; border-radius: 50%; font-size: 14px; font-weight: 600; color: #16294a }
.msa-up7-cal .d.past { color: #b3bccb }
.msa-up7-cal .d.today { background: #12254a; color: #fff; font-weight: 800 }
.msa-up7-cal .d.has { background: #e8f0fb; color: #2050a0; font-weight: 800 }
.msa-up7-cal .d.has::after, .msa-up7-cal .d.dot::after { content: ''; position: absolute; bottom: 3px; width: 5px; height: 5px; border-radius: 50%; background: #f09800 }
.msa-nextline-main .tx { flex: 1; min-width: 0 }
/* With the phone's large text the home still fits one screen (J52): the
   second line drops the coach (20-role test: the whole line went, 已報到
   and "in 20 min" with it), the name and the time take two lines if they
   must, and 報到 stays beside them. */
html[data-text-size] .msa-nextline-row { flex-wrap: nowrap }
html[data-text-size] .msa-nextline-main { flex: 1 1 0 }
html[data-text-size] .msa-nextline-main small .co { display: none }
html[data-text-size] .msa-nextline-in { padding: 0 12px; margin: 0 }
/* The time is never cut (J52): with large text it moves to its own line. */
.msa-nextline-main b { display: block; font-size: 15px; font-weight: 900; font-variant-numeric: tabular-nums }
.msa-nextline-main b .nw { white-space: nowrap }
.msa-nextline-main small { display: block; margin-top: 1px; font-size: 12.5px; font-weight: 700; color: #56647d; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.msa-nextline.hot .msa-nextline-main small { color: #8a5300 }
.msa-nextline-main .go { flex: none; font-size: 20px; font-weight: 900; color: #9aa7bd }
.msa-nextline-in { flex: none; margin: 8px 0 8px auto; min-height: 40px; padding: 0 18px; border: 0; border-radius: 999px; background: #f09800; color: #12254a;
  font-family: inherit; font-size: 15px; font-weight: 900; cursor: pointer }
.msa-nextline-in:disabled { opacity: .7; cursor: progress }
.msa-nextline-msg { padding: 0 14px 10px; font-size: 12.5px; line-height: 1.5; color: #8a5300 }
.msa-nextline-msg.ok { color: #1f7a57; font-weight: 800 }
/* The way to the QR when 我到了 fails: a full-width button, not small text (20-role test). */
.msa-nextline-qr { display: block; width: 100%; min-height: 44px; margin-top: 8px; border-radius: 10px; border: 1px solid #d3deec; background: #fff; padding: 0 12px; font: inherit; font-weight: 800; color: #12254a; cursor: pointer }
.msa-nextline-main:focus-visible, .msa-nextline-in:focus-visible { outline: 2px solid #2050a0; outline-offset: 2px }
/* 課表 in the app moves only when it has more than one screen of lessons
   (owner, 2026-11-14: the month view moved a little though everything was
   on screen). The room for the tabs is the page's own (body padding), so
   the 40-64px under the last section only made a page that fits scroll. */
html.msa-app [data-view="schedule"] .msa-main { padding-bottom: 0 }
/* A short phone (iPhone SE): everything a little tighter, so the swimmer keeps what room there is. */
@media (max-height: 700px) {
  html.msa-app [data-view="home"] .msa-hello-in { padding-top: 8px }
  html.msa-app [data-view="home"] .msa-main { padding-top: 8px; padding-bottom: 8px }
  .msa-mcard-tiles button { min-height: 48px; padding: 4px 3px }
  .msa-mcard-tiles i { font-size: 16px }
  .msa-mcard-news { min-height: 38px }
  .msa-mcard-door { min-height: 42px }
}
.msa-mcard { position: relative; overflow: hidden; border-radius: 20px; padding: 20px; color: #fff; min-height: 212px;
  background: linear-gradient(145deg, #1d3f7c, #12254a 65%); box-shadow: 0 16px 34px rgba(18,37,74,0.28);
  display: flex; flex-direction: column }
/* A glow in the swimmer's level colour, so two cards side by side differ at a glance. */
.msa-mcard::before { content: ''; position: absolute; right: -40px; bottom: -50px; width: 220px; height: 220px; border-radius: 50%;
  pointer-events: none; background: radial-gradient(closest-side, color-mix(in srgb, var(--lv) 55%, transparent), transparent) }
.msa-mcard > * { position: relative }
.msa-mcard-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px }
.msa-mcard-qr { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; border: 0; border-radius: 999px;
  background: #fff; color: #12254a; padding: 7px 12px; font-family: inherit; font-size: 12.5px; font-weight: 900; cursor: pointer }
@media (hover: hover) { .msa-mcard-qr:hover { background: #fff3dc } }
/* Always two lines tall (owner, 2026-10-26): a long name used to push its
   card's level pill a line lower than its neighbours'. A third line is cut. */
.msa-mcard-name { font-family: var(--font-display), var(--cjk), serif; font-size: 26px; font-weight: 900; line-height: 1.15;
  margin: 0; min-width: 0; overflow-wrap: anywhere; min-height: calc(2em * 1.15);
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden }
.msa-mcard-lv { display: inline-flex; align-items: center; gap: 7px; align-self: flex-start; margin-top: 12px;
  background: rgba(255,255,255,0.12); border-radius: 999px; padding: 5px 11px; font-size: 12.5px; font-weight: 800 }
.msa-mcard-lv i { width: 9px; height: 9px; border-radius: 50%; background: var(--lv); flex-shrink: 0 }
.msa-mcard-bar { height: 6px; border-radius: 3px; background: rgba(255,255,255,0.15); margin-top: 14px; overflow: hidden }
.msa-mcard-bar i { display: block; height: 100%; background: #f7b733; border-radius: 3px; transition: width .3s ease }
.msa-mcard-meta { display: flex; justify-content: space-between; gap: 10px; margin-top: 6px; font-size: 11.5px; color: rgba(255,255,255,0.7) }
.msa-mcard-meta b { color: #f7b733 }
.msa-mcard-btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px }
.msa-new-dot { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 5px; margin-left: 6px;
  border-radius: 9px; background: #d93825; color: #fff; font-size: 11px; font-weight: 800; line-height: 1; vertical-align: 1px }
.msa-newrep { display: flex; align-items: center; gap: 10px; width: 100%; margin: 0 0 12px; padding: 12px 14px; border: 1px solid #f3c9c2;
  border-radius: 12px; background: #fff5f3; color: #16294a; font-size: 14px; text-align: left; cursor: pointer }
.msa-newrep b { color: #b4321f; font-size: 13px; white-space: nowrap }
.msa-newrep.msa-safebar { background: #fff7e6; border-color: #f3dfb4 }
.msa-newrep.msa-safebar b { color: #8a5300 }
/* Short lines of names and times break between words, not inside 教練 or a
   date (50-role test, 2026-11-05: 教／練 at large text). A run too long for
   the line still breaks (overflow-wrap). */
.msa-lesson, .msa-nextline, .msa-lsheet, .msa-plan { word-break: keep-all; overflow-wrap: anywhere }
/* The lesson sheet is a portal on <body>, outside .msa-root: it carries .msa-viewer itself. */
.msa-viewer .msa-lesson-actions { display: none !important }
.msa-viewnote { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 24px; padding: 14px 16px; border: 1px solid #c9d8ee;
  border-radius: 14px; background: #eef4fc; color: #16294a; font-size: 14px; line-height: 1.6 }
.msa-mcard-credit { margin-top: 12px; border: 1px solid rgba(94,214,150,0.45); background: rgba(94,214,150,0.12);
  border-radius: 10px; padding: 9px 12px; font-size: 13px; font-weight: 700; color: #d6f5e3; line-height: 1.45 }
.msa-mcard-btns button, .msa-mcard-btns a { flex: 1 1 0; min-width: 28%; border: 0; border-radius: 10px; padding: 10px 6px; background: rgba(255,255,255,0.12);
  color: #fff; font-family: inherit; font-size: 13px; font-weight: 800; cursor: pointer; transition: background .15s;
  display: flex; align-items: center; justify-content: center; text-align: center; text-decoration: none; box-sizing: border-box }
@media (hover: hover) { .msa-mcard-btns button:hover, .msa-mcard-btns a:hover { background: rgba(255,255,255,0.2) } }
.msa-mcard-here { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 12px;
  border: 0; border-radius: 12px; padding: 12px; background: #f09800; color: #12254a; font-family: inherit;
  font-size: 14px; font-weight: 900; cursor: pointer; transition: background .15s }
@media (hover: hover) { .msa-mcard-here:hover:not(:disabled) { background: #d98900 } }
.msa-mcard-here:disabled { opacity: .75; cursor: progress }
.msa-mcard-here.done { background: rgba(46,157,106,0.22); color: #bff0d6; cursor: default; font-weight: 800 }
.msa-mcard-heremsg { margin-top: 8px; font-size: 12.5px; line-height: 1.5; color: #ffd9a0 }
.msa-mcard-here:focus-visible, .msa-mcard-qr:focus-visible, .msa-mcard-btns button:focus-visible { outline: 2px solid #f7b733; outline-offset: 2px }
.msa-sec-h { font-size: 16px; font-weight: 900; color: #12254a; margin: 0 0 14px }
.msa-rail-students { grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)) }
.msa-rail-credits  { grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)) }
.msa-dots { display: none }

/* Two columns, two rows. The head spans both so the status pill reaches the
   corner; the name and the buttons then share the second row instead of the
   buttons taking a row of their own with empty space beside the name. */
.msa-lesson { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center;
              column-gap: 14px; row-gap: 4px; border-radius: 14px; padding: 14px 18px }
.msa-lesson-head { grid-column: 1 / -1 }
.msa-lesson-date { width: 52px; height: 52px; border-radius: 12px; display: flex; flex-direction: column;
                   align-items: center; justify-content: center; flex-shrink: 0 }
/* row-gap 20px: when the buttons wrap (English, a narrow phone) each one's
   ::after reaches 10px past it, and at a 6px gap the lower button's area
   covered the bottom of the upper one -- a tap low on Reschedule opened Cancel
   (found 2026-10-15). 20px is the two reaches exactly; it only shows when
   they wrap. Sideways the reach is 3px, half the 6px gap, for the same reason. */
.msa-lesson-actions { display: flex; flex-wrap: wrap; gap: 20px 6px; justify-content: flex-end }
/* The lesson buttons (請假 / 取消 / 改期) are the size of the status pill above
   them and sit right under it (owner, 2026-10-03) -- a full-width red bar read
   as the main thing on the card. !important because each one carries its own
   inline padding, and the site's 44px tap floor has to give way here; the
   ::after below keeps the area a thumb can hit bigger than what is drawn. */
.msa-lesson-actions > button, .msa-lesson-actions > div, .msa-lesson-actions > a {
  border-radius: 20px !important; padding: 3px 10px !important; font-size: 11px !important; font-weight: 700 !important;
  letter-spacing: 1px; line-height: 1.5; min-height: 0 !important; white-space: nowrap; position: relative }
.msa-lesson-actions > button::after, .msa-lesson-actions > a::after { content: ''; position: absolute; inset: -10px -3px }
.msa-lesson-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap }
.msa-lesson-side { flex-direction: row; justify-content: flex-end; align-items: center; gap: 8px }
.msa-lesson-status { display: flex; align-items: center; gap: 8px }
.msa-lesson-status-inline { margin-left: auto; display: flex; align-items: center; gap: 8px }
/* A lesson card answers "whose lesson is this?" first. The swimmer's name is
   the largest thing on it, in the same colour that swimmer has in the calendar;
   what kind of lesson, when and with whom is one quiet line above it. */
.msa-lesson-head { display: flex; align-items: flex-start; gap: 10px }
.msa-lesson-meta { font-size: 13px; line-height: 1.55; color: #56647d; min-width: 0 }
.msa-lesson-meta b { font-weight: 700; color: #16294a }
/* Its own margin sat on top of the card's 10px gap, so the name floated with
   about 20px under it. The leading is tightened instead of the space removed --
   the line above and the buttons below still get room. */
.msa-lesson-name { font-size: 17px; font-weight: 800; letter-spacing: -0.2px; line-height: 1.2; margin: 0 }
.msa-lesson-pill { flex-shrink: 0; margin-left: auto }
.msa-day-head { display: flex; align-items: center; gap: 8px; margin: 14px 2px 0 }
.msa-lesson-soon { display: flex; width: fit-content; align-items: center; gap: 5px; font-size: 12px; font-weight: 800; color: #8a5300; background: #fdecc8; border-radius: 999px; padding: 3px 10px; margin-bottom: 6px; white-space: nowrap }
/* The lesson sheet (app only, see lessonSheet). In the list the card is one
   big tap target with a › on its right; its buttons wait in the sheet. */
.msa-lesson-tap { position: relative; cursor: pointer; padding-right: 40px !important; -webkit-tap-highlight-color: transparent }
.msa-lesson-tap:active { background: #f6f9fd !important }
.msa-lesson-tap:not(.waiting) .msa-lesson-actions { display: none !important }
.msa-lesson-tap:has(.msa-lesson-side > .msa-lesson-actions) { grid-template-columns: minmax(0, 1fr) !important }
.msa-lesson-chev { position: absolute; top: 0; bottom: 0; right: 0; width: 40px; border: 0; background: transparent; color: #6b778c;
  font-size: 24px; line-height: 1; cursor: pointer; padding: 0 }
.msa-lesson-chev:focus-visible { outline: 3px solid #f7b733; outline-offset: -3px; border-radius: 14px }
.msa-lsheet-wrap { position: fixed; inset: 0; z-index: 950; background: rgba(14,29,59,0.45); display: flex; align-items: flex-end;
  animation: msa-sheet-guard .35s }
.msa-lsheet { width: 100%; max-height: 86vh; max-height: 86dvh; overflow-y: auto; overscroll-behavior: contain; background: #fff;
  border-radius: 22px 22px 0 0; padding: 10px 18px calc(18px + env(safe-area-inset-bottom)); box-sizing: border-box; outline: none;
  animation: msa-lsheet-in .22s ease-out }
@keyframes msa-lsheet-in { from { transform: translateY(40px); opacity: .4 } }
@media (prefers-reduced-motion: reduce) { .msa-lsheet { animation: none } }
.msa-lsheet-grab { width: 40px; height: 5px; border-radius: 9px; background: #d5deea; margin: 0 auto 14px }
.msa-lsheet-h { font-size: 17px; font-weight: 700; color: #12254a }
.msa-lsheet-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; touch-action: none }
.msa-lsheet .msa-lesson { display: flex !important; flex-direction: column; align-items: stretch; gap: 10px; border: 0 !important; padding: 0 !important; background: transparent !important }
.msa-lsheet .msa-lesson-meta { font-size: 15px; line-height: 1.6 }
.msa-lsheet .msa-lesson-name { font-size: 24px }
.msa-lsheet .msa-lesson-row { flex-direction: column; align-items: stretch !important; flex-wrap: nowrap }
.msa-lsheet .msa-lesson-side { flex-direction: column !important; align-items: stretch !important; gap: 10px }
.msa-lsheet .msa-lesson-status { justify-content: flex-start }
/* 報到 is the thing to do once a lesson is under way: the sheet's big amber
   button; 課程進行中 is a quiet line, not a button (50-role test, 2026-11-05). */
.msa-lsheet .msa-lesson-status > button { width: 100%; min-height: 50px; font-size: 17px !important; border-radius: 12px !important }
.msa-lsheet .msa-lesson-actions > .msa-inprog { border: 0 !important; padding: 2px 0 !important; font-size: 14px !important; color: #56647d }
.msa-lsheet .msa-lesson-actions { flex-direction: column; align-items: stretch; gap: 10px; margin-top: 6px }
.msa-lsheet .msa-lesson-actions > button, .msa-lsheet .msa-lesson-actions > div, .msa-lsheet .msa-lesson-actions > a {
  padding: 13px 16px !important; font-size: 16px !important; border-radius: 12px !important; letter-spacing: 0; text-align: center;
  white-space: normal; text-transform: none }
.msa-lsheet .msa-lesson-actions > button::after, .msa-lsheet .msa-lesson-actions > a::after { content: none }
/* 取消 is the last button and stands a little apart from 改期. */
.msa-lsheet .msa-lesson-actions > :last-child:not(:first-child) { margin-top: 10px }
/* 請假 / 取消 is there when needed, never the thing the sheet offers
   (owner, 2026-11-20: a big red 請假 read like an invitation to take
   leave): small grey text, no frame, under the rest. The confirm that
   follows still says what it costs. */
.msa-lsheet .msa-lesson-actions > button.msa-quiet-x { align-self: center; border: 0 !important; background: none !important; color: #6b778c !important;
  font-size: 14px !important; font-weight: 600 !important; padding: 10px 18px !important; min-height: 44px !important }
.msa-lsheet-by { margin: 12px 2px 0; font-size: 12.5px; color: #6b778c; line-height: 1.5 }
.msa-lsheet-more { display: flex; gap: 10px; margin-top: 16px; padding-top: 14px; border-top: 1px solid #e3ebf6 }
.msa-lsheet-more button { flex: 1; min-height: 46px; border: 0; border-radius: 12px; background: #eef3fa; color: #2050a0; font: inherit;
  font-size: 15px; font-weight: 800; cursor: pointer }
.msa-lsheet-more button:focus-visible { outline: 3px solid #f7b733; outline-offset: 2px }
.msa-day-head:first-child { margin-top: 0 }
/* Stated once in the heading above, so the card does not repeat it: not as a
   chip on its left, not as a today/tomorrow badge, not trailing its time. */
.msa-lesson-date { display: none }
.msa-lesson-daybadge { display: none }
.msa-lesson-datesuffix { display: none }

/* A purchase line carries two dates, how many are left and the receipt. They sit
   on one row and wrap as two groups, so a narrow card never strands the button
   on a line of its own under a half-empty one. */
.msa-pkg { display: flex; align-items: baseline; justify-content: space-between;
           gap: 6px 8px; flex-wrap: wrap }
.msa-pkg-end { display: flex; align-items: center; gap: 6px; margin-left: auto }

@media (max-width: 640px) {
  /* Six full-width rows cost about 1140px of scrolling before the first
     swimmer. Three columns of icon-and-label cost about 200px. */

  /* One card at a time, with the next one's edge showing so it is obvious
     the row moves. The negative margin lets it run to the screen edge. */
  /* Booking and points side by side (owner, 2026-10-26: version 1). */
  .msa-act { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 8px }
  .msa-act.solo { grid-template-columns: 1fr }
  .msa-low { grid-column: 1 / -1; justify-self: center }
  .msa-act-book { border-radius: 16px; padding: 12px 8px; font-size: 15px }
  .msa-act-pts { border-radius: 16px; flex-wrap: wrap; justify-content: flex-start; align-content: center; gap: 2px 6px; padding: 8px 12px; text-align: left }
  .msa-act-pts.low { padding: 7px 11px }
  .msa-act-pts > span:first-child { flex-basis: 100% }
  .msa-act-pts b { font-size: 17px }
  .msa-act-pts .msa-gift { font-size: 11px; padding: 1px 7px }
  .msa-act-pts em { font-size: 12px }
  .msa-rail { display: flex; gap: 12px; overflow-x: auto; scroll-snap-type: x mandatory;
              padding: 2px clamp(20px,5vw,48px) 30px; margin: 0 calc(-1 * clamp(20px,5vw,48px)) -20px;
              scrollbar-width: none }
  .msa-rail::-webkit-scrollbar { display: none }
  .msa-rail > * { scroll-snap-align: center; flex: 0 0 92% }
  .msa-dots { display: flex; justify-content: center; gap: 6px; margin-top: 10px }
  .msa-dot { width: 6px; height: 6px; border-radius: 50%; background: #b9c6da; transition: width .18s, background .18s }
  .msa-dot-on { width: 18px; border-radius: 3px; background: #2050a0 }
  .msa-hello-in { padding-top: 24px }
  .msa-mcard { min-height: 196px; padding: 16px }

  /* Four things fought for one 240px row: course name, level badge, day badge and
     status pill, with the coach line and two buttons under them. The date block
     lies down into a strip, the pills get their own line, and the buttons take
     half the width each -- which is also the size a thumb wants. */
  /* Back to one column: the buttons want the full width under a thumb. */
  .msa-lesson { grid-template-columns: minmax(0, 1fr); row-gap: 10px; padding: 14px 16px }
  /* A card whose right side is only its small buttons keeps two columns, so
     the buttons stay under the status pill beside the swimmer's name. Other
     right-side contents (a payment countdown, a held cart) still drop below. */
  .msa-lesson:has(.msa-lesson-side > .msa-lesson-actions) { grid-template-columns: minmax(0, 1fr) auto; row-gap: 6px }
  .msa-lesson-row { flex-wrap: nowrap; gap: 8px }
  .msa-lesson-side { flex-direction: column; align-items: flex-end }
  .msa-lesson-status { justify-content: flex-end }

  /* A day sheet belongs at the bottom of a phone, under the thumb. */
  .msa-sheet-wrap { align-items: flex-end !important; padding: 0 !important }
  .msa-sheet { max-width: none !important; border-radius: 20px 20px 0 0 !important }
}
`

// Palette B (2026-09). GOLD was the old accent and is still the name the
// page uses for it; it is now the LOGO blue. Filled buttons use AMBER.
const NAVY = BRAND.navy
const GOLD = BRAND.blue
const AMBER = BRAND.amber


/* The columns the page reads, never '*' (14-role test 2, J01): a family
   member's phone must not receive health notes, lesson needs, the address,
   the emergency contact or the desk's notes. Those columns are not even
   readable with a family's login any more (docs/migration-family-columns.sql);
   /api/parent/safety hands them to the main and full accounts. */
const PARENT_COLS = 'id, auth_user_id, first_name, last_name, email, phone, preferred_language, newsletter_subscribed, referral_code, registered_at'
const STUDENT_COLS = 'id, parent_id, full_name, date_of_birth, gender, current_level, current_stage, is_active, sort_order, trial_used_at, added_by_parent, is_account_holder, reports_seen_at, avatar_look, created_at'
interface Parent { id: string; first_name: string; last_name: string; email: string; phone?: string | null }
interface Student { id: string; full_name: string; date_of_birth: string; current_level: number | null; current_stage: number | null; gender: string | null; avatar_look?: unknown; trial_used_at: string | null
  /** When the family last opened this swimmer's lesson records (docs/migration-reports-seen.sql); null = never. */
  reports_seen_at?: string | null }
interface SkillProgress {
  skill_id: string
  skill_name: string
  progress_percent: number
  sort_order: number
  /** The skill's score before this lesson (the swimmer's previous report
   *  that had it); absent when this lesson is its first. */
  prev?: number
}
interface ProgressRecord {
  session_date: string
  /** When a manager approved the report: newer than the swimmer's
   *  reports_seen_at = a new report (owner, 2026-10-23). */
  reviewed_at?: string | null
  lesson_key?: string
  start_time?: string
  course_name?: string
  course_type_id?: string
  minutes?: number
  note?: string
  /** A Swim Assessment: its course_name is the translated "Swim Assessment",
   *  re-set when the language changes (see relocalizeNotes). */
  is_trial?: boolean
  skills: SkillProgress[]
}
interface StageSkill {
  stage: number
  skill_id: string
  skill_name: string
  percent: number
}
interface StudentProgress {
  student_id: string
  records: ProgressRecord[]
  // Where the swimmer stands right now, per stage of their current level.
  stages: StageProgress[]
  // Every skill of the current level, so a family can open a stage and read it.
  stageSkills: StageSkill[]
  /** every skill the coach has ever recorded, across all levels -- the learning
   *  map needs this because a coach may now record ahead of the current stage */
  allPercents: Record<string, number>
}

interface Booking {
  id: string; status: string
  session_date: string; start_time: string; end_time: string
  course_name: string; course_type_id?: string; coach_name: string; student_name?: string; _group?: Booking[]; lesson_group_id?: string | null; _hour?: boolean
  level_min?: number | null; level_max?: number | null
  points_charged?: number | null
  course_slug?: string
  student_id?: string
  is_trial?: boolean
  checked_in?: boolean
  pending_action?: string
  pending_new_session_id?: string
  partner_booking_id?: string
  pending_expires_at?: string
  new_session_date?: string
  new_start_time?: string
  new_end_time?: string
  new_coach_name?: string
  // Part of a fixed class (leave, not reschedule), or a make-up booked with a voucher.
  fixed_class_id?: string | null
  voucher_id?: string | null
  /** Which pool (class_sessions.location_id); new_location_id is the pool of a pending move's target. */
  location_id?: string | null
  new_location_id?: string | null
}

/** A skill as the dashboard reads it: enough to name it, place it in its level and stage, and sort it. */
type SkillRow = { id: string; name: string; sort_order: number; level_id: string; stage: number }

type MakeUpVoucher = { id: string; studentId: string; student2Id: string | null; studentNames: string[]; courseSlug: string; minutes: number; reason: string; expiresOn: string; usableFrom?: string | null; fromDate?: string | null; fromTime?: string | null }
/** Why a family holds a voucher, in their words. An unknown reason shows nothing rather than a code. */
const VOUCHER_REASONS = new Set(['leave', 'grace', 'admin', 'end_of_term', 'moved'])
/** Whose voucher: one child, or the two of a sibling 1-on-2 (the same key either way round). */
const voucherOwnerKey = (v: MakeUpVoucher) => [v.studentId, v.student2Id].filter(Boolean).sort().join('+')

/* The language the provider is about to show (lib/i18n/provider): the one the
   site remembers in its cookie (else the browser's, if FOLLOW_BROWSER_LANGUAGE). Until its words have
   loaded the page shows English. */
function upcomingLocale(current: Locale): Locale {
  if (typeof document === 'undefined') return current
  try {
    const m = document.cookie.match(new RegExp('(?:^|; )' + LOCALE_COOKIE + '=([^;]*)'))
    const fromCookie = m ? decodeURIComponent(m[1]) : null
    if (isLocale(fromCookie)) return fromCookie
    return browserLocale() ?? current
  } catch { return current }
}

function getInitials(name: string): string {
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
}

function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  // No break between the time and AM/PM (50-role test: 9:10 / AM at large text).
  return `${h12}:${String(m).padStart(2, '0')}\u00a0${ampm}`
}

// Dates in the parent's language: "Tue, Sep 29" in English, "9月29日 週二" in
// Chinese. These used to be English on every page, whatever the language.
const INTL_LOCALE: Record<string, string> = { en: 'en-US', 'zh-Hant': 'zh-TW', 'zh-Hans': 'zh-CN' }
const intlOf = (locale: string) => INTL_LOCALE[locale] || 'en-US'

function formatDate(d: string, loc = 'en-US'): string {
  const date = new Date(d + 'T00:00:00')
  return fmtDate(date, loc, { weekday: 'short', month: 'short', day: 'numeric' })
}

// Days from the SCHOOL's today. The phone's own date made a family abroad
// (Taiwan) see tomorrow's lesson as "today" -- grace wording, or locked as
// "cannot cancel online" -- for a lesson 32 hours away (found 2026-10-03).
function getDaysUntil(d: string): number {
  return Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(getTodayLA() + 'T12:00:00Z')) / 86400000)
}

/* A row of cards that becomes a swipeable rail on a phone. The dots are the
   only reason this needs state: they say how many cards there are and which
   one you are on, which a bare overflow-x row cannot. */
function Rail({ variant, count, children }: { variant: 'students' | 'credits'; count: number; children: React.ReactNode }) {
  const [active, setActive] = useState(0)
  return (
    <>
      <div className={`msa-rail msa-rail-${variant}`}
        onScroll={e => {
          const el = e.currentTarget
          const step = el.scrollWidth / Math.max(1, count)
          const next = Math.min(count - 1, Math.max(0, Math.round(el.scrollLeft / step)))
          setActive(prev => (prev === next ? prev : next))
        }}>
        {children}
      </div>
      {count > 1 && (
        <div className="msa-dots">
          {Array.from({ length: count }).map((_, i) => (
            <span key={i} className={`msa-dot${i === active ? ' msa-dot-on' : ''}`} />
          ))}
        </div>
      )}
    </>
  )
}

// A calendar cell is about 46px wide on a phone -- room for a time, not a name.
// Each swimmer gets a colour instead, keyed to the order they appear on the
// page, with a legend above the grid. One swimmer needs neither.
/* The most swimmers one family can hold. The account page enforces the same
   number; the home page hides its "add" card once it is reached. */
const MAX_SWIMMERS = 3

// Each readable as small text on the pale card (20-role test: the 2nd and 3rd were 3.7 and 3.0:1).
const SWIMMER_COLORS = ['#2050a0', '#a34f12', '#1f7a57', '#7b5ea7', '#c2185b']


// Dark enough to read as text on their own pale tint (50-role test, 2026-11-05).
const STATUS_COLORS: Record<string, string> = {
  confirmed: '#1f7a57',
  cancelled: '#b4321f',
  completed: '#5f6b80',
  pending: GOLD,
}

/* The red count on a "Lesson records" button: new reports (owner, 2026-10-23). */
function NewDot({ n }: { n: number }) {
  const t = useT()
  if (n <= 0) return null
  return <span className="msa-new-dot" aria-label={t('dash.newCountAria', { n })}>{n}</span>
}

// QR Modal Component
/* One swimmer's lessons, in one list.
 *
 * There used to be two: a "lesson records" drawer inside each card, which only
 * listed lessons a coach had written up, and a "lesson history" section at the
 * foot of the page listing every past booking for the whole family. A parent
 * looking for last Tuesday had to know which list it would be in. This is both,
 * for one swimmer: every past lesson, and where the coach wrote something, the
 * note and the skills open underneath it.
 *
 * Records are matched to bookings on date and start time; a record whose time
 * does not line up takes the only unmatched lesson on its date. Anything still
 * left over is listed on its own rather than dropped -- losing a coach's note
 * would be worse than showing a lesson twice. */
function RecordsSheet({ student, past, records, newSince, page, setPage, onClose, embedded = false }: {
  /** Inside 「的學習」 (owner, 2026-11-19): only the content; that sheet has the title, ‹ and ✕. */
  embedded?: boolean
  student: Student
  past: Booking[]
  records: ProgressRecord[]
  /** The family's last look before this one: reports approved after it are
   *  tagged New. undefined = tag nothing. */
  newSince?: string | null
  page: number
  setPage: (n: number) => void
  onClose: () => void
}) {
  const t = useT()
  const locale = useLocale()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [others, setOthers] = useState<Record<string, boolean>>({})
  // Focus into the sheet as it opens (found 2026-10-15: it stayed on the opener).
  const box = useDialogFocus(!embedded)
  // Reports the coach has written that a manager has not approved yet
  // (owner, 2026-10-22): "recorded, under review" instead of nothing.
  const [pendingReports, setPendingReports] = useState<{ date: string; start: string | null }[]>([])
  useEffect(() => {
    let live = true
    fetch(`/api/parent/pending-reports?student=${encodeURIComponent(student.id)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).then(d => { if (live && Array.isArray(d?.pending)) setPendingReports(d.pending) }).catch(() => {})
    return () => { live = false }
  }, [student.id])

  type Row = { key: string; date: string; start?: string; end?: string; course?: string; courseId?: string; coach?: string; b?: Booking; rec?: ProgressRecord }
  const hm = (x?: string) => (x || '').slice(0, 5)
  const rows: Row[] = past.map(b => ({
    key: b.id, date: b.session_date, start: b.start_time, end: b.end_time,
    course: b.is_trial ? t('common.assessment') : b.course_name, courseId: b.is_trial ? undefined : b.course_type_id,
    coach: b.coach_name, b,
  }))
  const leftover: ProgressRecord[] = []
  for (const r of records) {
    const exact = rows.find(x => !x.rec && x.date === r.session_date && r.start_time && hm(x.start) === hm(r.start_time))
    const sameDay = rows.filter(x => !x.rec && x.date === r.session_date)
    const hit = exact || (sameDay.length === 1 ? sameDay[0] : undefined)
    if (hit) hit.rec = r
    else leftover.push(r)
  }
  for (const r of leftover) rows.push({
    key: 'rec_' + r.session_date + '_' + (r.lesson_key || r.start_time || ''), date: r.session_date,
    start: r.start_time, course: r.course_name, courseId: r.course_type_id, rec: r,
  })
  rows.sort((a, b) => b.date.localeCompare(a.date) || (b.start || '').localeCompare(a.start || ''))

  const PER = 10
  const pages = Math.max(1, Math.ceil(rows.length / PER))
  const pg = Math.min(page, pages - 1)
  const shown = rows.slice(pg * PER, pg * PER + PER)
  const dateFmt = locale === 'en' ? 'en-US' : locale === 'zh-Hans' ? 'zh-CN' : 'zh-TW'
  const thisYear = String(new Date().getFullYear())
  // The newest new report opens already unfolded (100-role review, 2026-12-19:
  // 「看 ›」 landed on a list of closed rows).
  const autoOpen = newSince === undefined ? undefined : rows.find(x => !!x.rec?.reviewed_at && (newSince === null || x.rec.reviewed_at > newSince)
    && (!!x.rec.note || x.rec.skills.length > 0))?.key

  return (
    <div className={embedded ? undefined : 'msa-sheet-back'} onClick={embedded ? undefined : onClose}>
      <div ref={embedded ? undefined : box} className={embedded ? undefined : 'msa-sheet'} onClick={e => e.stopPropagation()}
        role={embedded ? undefined : 'dialog'} aria-modal={embedded ? undefined : true}
        aria-label={embedded ? undefined : t('dash.recordsOf', { name: student.full_name })}>
        {!embedded && <div className="msa-sheet-head">
          <b>{t('dash.recordsOf', { name: student.full_name })}</b>
          <button className="msa-sheet-x" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>}
        {rows.length === 0 && <MascotEmpty small text={t('dash.noRecordsYet')} />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {shown.map(r => {
            const b = r.b
            const attended = !!b && b.status === 'confirmed' && !!b.checked_in
            const absent = !!b && b.status === 'confirmed' && !b.checked_in
            const badgeColor = absent ? '#e05a4a' : (attended || b?.status === 'completed') ? '#1f7a57' : b ? (STATUS_COLORS[b.status] || '#9aa6ba') : ''
            // A database status is never shown raw (100-role review, 2026-12-19:
            // "completed" read in English on a Chinese page).
            const done = !!b && (b.status === 'completed' || attended)
            const stKey = b ? 'status.' + b.status : ''
            const badge = !b ? '' : absent ? t('status.absent') : done ? t('status.attended') : (t(stKey) !== stKey ? t(stKey) : '')
            const hasDetail = !!r.rec && (!!r.rec.note || r.rec.skills.length > 0)
            const underReview = !r.rec && !!b && pendingReports.some(p => p.date === r.date && (!p.start || hm(p.start) === hm(r.start)))
            const isOpen = open[r.key] ?? r.key === autoOpen
            const isNew = newSince !== undefined && !!r.rec?.reviewed_at && (newSince === null || r.rec.reviewed_at > newSince)
            return (
              <div key={r.key} style={{ border: '1px solid #e3ebf6', borderRadius: '10px', overflow: 'hidden', background: '#fff' }}>
                <button className="tap-auto" disabled={!hasDetail} aria-expanded={hasDetail ? isOpen : undefined}
                  onClick={() => hasDetail && setOpen(o => ({ ...o, [r.key]: !(o[r.key] ?? r.key === autoOpen) }))}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 12px',
                    background: 'transparent', border: 'none', textAlign: 'left', cursor: hasDetail ? 'pointer' : 'default' }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#16294a' }}>
                      {fmtDate(new Date(r.date + 'T00:00:00'), dateFmt, { ...(r.date.startsWith(thisYear) ? {} : { year: 'numeric' }), month: 'short', day: 'numeric', weekday: 'short' })}
                      {r.start ? ` · ${formatTime(r.start)}` : ''}
                    </span>
                    <span style={{ display: 'block', fontSize: '11.5px', color: '#56647d', marginTop: '2px' }}>
                      {r.course ? (r.courseId ? tDb(locale, 'course_types', r.courseId, r.course) : r.course) : ''}
                      {r.coach ? ` · ${t('dash.withCoach', { name: r.coach })}` : ''}
                    </span>
                  </span>
                  {isNew && <span style={{ fontSize: '10px', fontWeight: 800, color: '#fff', background: '#d93825', borderRadius: '10px', padding: '2px 8px', flexShrink: 0 }}>{t('dash.newTag')}</span>}
                  {r.rec?.note && <span style={{ fontSize: '10px', fontWeight: 700, color: GOLD, flexShrink: 0 }}>{t('dash.coachNote')}</span>}
                  {underReview && <span style={{ fontSize: '10px', fontWeight: 700, color: '#56647d', background: '#eef2f8', borderRadius: '10px', padding: '2px 8px', flexShrink: 0, whiteSpace: 'nowrap' }}>{t('dash.reportUnderReview')}</span>}
                  {badge && (
                    <span style={{ fontSize: '10px', fontWeight: 700, color: badgeColor, background: `${badgeColor}18`,
                      borderRadius: '10px', padding: '2px 8px', flexShrink: 0, whiteSpace: 'nowrap' }}>{badge}</span>
                  )}
                  {hasDetail && <span style={{ fontSize: '10px', color: '#56647d', flexShrink: 0 }}>{isOpen ? '▲' : '▼'}</span>}
                </button>
                {hasDetail && isOpen && r.rec && (
                  <div style={{ padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: '7px' }}>
                    {r.rec.note && (
                      <div style={{ background: `${GOLD}14`, border: `1px solid ${GOLD}40`, borderRadius: '8px', padding: '9px 11px' }}>
                        <div style={{ fontSize: '10px', color: GOLD, fontWeight: 700, letterSpacing: '0.5px', marginBottom: '3px' }}>{t('dash.coachNote')}</div>
                        <div style={{ fontSize: '12px', color: '#16294a', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{r.rec.note}</div>
                      </div>
                    )}
                    {/* What this lesson moved first, with from → to; the rest
                        folded; never taught left out (owner, 2026-12-01, 決定 15:
                        every record listed the whole level and looked the same). */}
                    {(() => {
                      const rec = r.rec!
                      const up = rec.skills.filter(sk => sk.progress_percent > 0 && masteryOf(sk.progress_percent) > masteryOf(sk.prev ?? 0))
                      const rest = rec.skills.filter(sk => sk.progress_percent > 0 && !up.includes(sk))
                      const skillRow = (sk: SkillProgress, moved: boolean) => (
                        <div key={sk.skill_id}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '3px' }}>
                            <span style={{ fontSize: '12.5px', color: moved ? '#16294a' : '#56647d', fontWeight: moved ? 700 : 400 }}>{sk.skill_id ? tDb(locale, 'skills', sk.skill_id, sk.skill_name) : sk.skill_name}</span>
                            <span style={{ fontSize: '12px', fontWeight: 700, flexShrink: 0, color: MASTERY_COLOR[masteryOf(sk.progress_percent)] }}>
                              {moved && <span style={{ color: '#1f7a57' }}>↑ {sk.prev ? t(masteryKey(masteryOf(sk.prev))) + ' → ' : ''}</span>}
                              {t(masteryKey(masteryOf(sk.progress_percent)))}
                            </span>
                          </div>
                          <div style={{ height: '3px', background: '#eef2f8', borderRadius: '2px' }}>
                            <div style={{ height: '100%', width: sk.progress_percent + '%', background: sk.progress_percent >= 100 ? '#4caf72' : AMBER, borderRadius: '2px' }} />
                          </div>
                        </div>
                      )
                      const showRest = up.length === 0 || !!others[r.key]
                      return <>
                        {up.length > 0 && <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#1f7a57' }}>{t('dash.rec.moved')}</div>}
                        {up.map(sk => skillRow(sk, true))}
                        {rest.length > 0 && up.length > 0 && (
                          <button type="button" className="tap-auto" aria-expanded={showRest} onClick={() => setOthers(o => ({ ...o, [r.key]: !o[r.key] }))}
                            style={{ alignSelf: 'flex-start', minHeight: 40, padding: '6px 0', border: 0, background: 'none', color: GOLD, fontWeight: 700, fontSize: '12.5px', cursor: 'pointer', fontFamily: 'inherit' }}>
                            {t('dash.rec.others', { n: rest.length })} {showRest ? '▲' : '▼'}
                          </button>
                        )}
                        {showRest && rest.map(sk => skillRow(sk, false))}
                      </>
                    })()}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {pages > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginTop: '14px' }}>
            <button className="tap-auto" disabled={pg === 0} onClick={() => setPage(pg - 1)}
              style={{ minHeight: '44px', minWidth: '88px', padding: '10px 16px', borderRadius: '10px', border: '1px solid #e3ebf6', background: 'transparent',
                color: pg === 0 ? '#9aa6ba' : '#56647d', fontSize: '14px', cursor: pg === 0 ? 'default' : 'pointer' }}>
              ← {t('dash.prev')}
            </button>
            <span style={{ fontSize: '14px', color: '#56647d', fontVariantNumeric: 'tabular-nums' }}>{pg + 1} / {pages}</span>
            <button className="tap-auto" disabled={pg === pages - 1} onClick={() => setPage(pg + 1)}
              style={{ minHeight: '44px', minWidth: '88px', padding: '10px 16px', borderRadius: '10px', border: '1px solid #e3ebf6', background: 'transparent',
                color: pg === pages - 1 ? '#9aa6ba' : '#56647d', fontSize: '14px', cursor: pg === pages - 1 ? 'default' : 'pointer' }}>
              {t('dash.next')} →
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/* 「<name> 的學習」 (owner, 2026-11-19, proposal A, then 方案 A of three:
   "one sheet, its pages slide inside it" -- after sheets stacked on sheets
   kept flashing). One sheet, the same height throughout; a row slides its
   page in from the right (records, monthly report, learning map, assessment
   report, drawn with `embedded`), ‹ or a swipe from the left edge slides
   back to the list, ✕ / the dim area / a pull on the head close it all.
   Nothing but the content moves: no second sheet, no second dim. A row
   without a page (成績) does what it always did. */
type LearnItem = {
  key: string; group: 'often' | 'progress'; icon: string; label: string; sub: string; fresh: boolean; news?: string
  /** Opens it on its own: the card's reminder line, and rows without a page. */
  open: () => void
  /** Its page inside 「的學習」; `back` returns to the list. A page with a
      step of its own (a stroke of the learning map) hands it to `inner`, so
      the head's one ‹ leaves that step first. */
  view?: (back: () => void, inner: (step: HubInner | null) => void, keep: (on: boolean) => void) => React.ReactNode
  /** What opening it marks (seen, new since). */
  enter?: () => void
  /** The head's title on its page, when the row's label is not it (the
      monthly report's row names the newest month; its page has them all). */
  title?: string
}
type HubInner = { back: () => void; title: string }
const HUB_SLIDE_MS = 260
function LearnHub({ name, items, onClose }: { name: string; items: LearnItem[]; onClose: () => void }) {
  const t = useT()
  const [page, setPage] = useState<string | null>(null)
  // The page sliding out after ‹, kept drawn until it is gone.
  const [leaving, setLeaving] = useState<string | null>(null)
  const pageRef = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const backBtn = useRef<HTMLButtonElement | null>(null)
  const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  // A step inside the page (owner, 2026-11-20: the page's own ‹ sat right
  // under the head's -- two back buttons on top of each other). One ‹ only:
  // it, Esc, Android back and the edge swipe leave the step first.
  const [inner, setInner] = useState<HubInner | null>(null)
  const innerRef = useRef<HubInner | null>(null)
  useEffect(() => { innerRef.current = inner }, [inner])
  const [keep, setKeep] = useState(false)
  const back = useCallback(() => {
    const p = pageRef.current
    if (!p) return
    setKeep(false)
    pageRef.current = null
    innerRef.current = null; setInner(null)
    setPage(null); setLeaving(p)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setLeaving(null), HUB_SLIDE_MS)
    requestAnimationFrame(() => rowRefs.current[p]?.focus({ preventScroll: true }))
  }, [])
  const goBack = useCallback(() => {
    const step = innerRef.current
    if (step) { innerRef.current = null; step.back(); return }
    back()
  }, [back])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  // Esc and the Android back button: a page goes back to the list first.
  const box = useDialogFocus(true, () => (pageRef.current ? goBack() : onClose()))
  const go = (it: LearnItem) => {
    if (!it.view) { it.open(); return }
    it.enter?.()
    if (timer.current) clearTimeout(timer.current)
    setLeaving(null)
    pageRef.current = it.key
    setPage(it.key)
    requestAnimationFrame(() => backBtn.current?.focus({ preventScroll: true }))
  }
  // A swipe that starts at the left edge of a page goes back, as on iOS.
  const edge = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    const tch = e.touches[0]
    const left = (e.currentTarget as HTMLElement).getBoundingClientRect().left
    edge.current = tch.clientX - left < 28 ? { x: tch.clientX, y: tch.clientY } : null
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const s0 = edge.current; edge.current = null
    const tch = e.changedTouches[0]
    if (s0 && tch && tch.clientX - s0.x > 70 && Math.abs(tch.clientY - s0.y) < 60) goBack()
  }
  const current = items.find(i => i.key === (page || leaving))
  const row = (it: LearnItem) => (
    <button key={it.key} ref={el => { rowRefs.current[it.key] = el }} type="button" className="tap-auto msa-hub-row" onClick={() => go(it)}>
      <span className="ic" aria-hidden="true"><Icon name={it.icon} /></span>
      <span className="tx"><b>{it.label}</b><small>{it.sub}</small></span>
      {it.fresh && <span className="pill">{t('dash.newTag')}</span>}
      <i aria-hidden="true">›</i>
    </button>
  )
  const often = items.filter(i => i.group === 'often'), progress = items.filter(i => i.group === 'progress')
  const title = t('hub.door', { name })
  return (
    // A comment being written on a page (the monthly report) keeps the hub
    // open on a tap on the dim area or a pull (data-keep, SheetSwipe); ✕ and
    // Esc still close it (20-role test: the comment was lost).
    <div className="msa-sheet-back" onClick={() => { if (!keep) onClose() }}>
      <div ref={box} className="msa-sheet msa-hub" data-keep={keep ? '' : undefined} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className={'msa-sheet-head msa-hub-head' + (page ? ' on-page' : '')}>
          {page && current ? <>
            {/* Its name says what is on it, and the page's title follows
                (20-role test: it read only "back"). */}
            <button ref={backBtn} type="button" className="tap-auto msa-hub-back" onClick={goBack}
              aria-label={t('app.back') + ' ' + (inner ? (current.title || current.label) : title)} aria-describedby="msa-hub-title">
              <Icon name="back" /><span>{inner ? (current.title || current.label) : title}</span>
            </button>
            <h2 id="msa-hub-title">{inner ? inner.title : (current.title || current.label)}</h2>
          </> : <h2>{title}</h2>}
          <button type="button" className="msa-sheet-x tap-auto" onClick={onClose} aria-label={t('common.close')}><span aria-hidden="true">✕</span></button>
        </div>
        <div className="msa-hub-body">
          <div className={'msa-hub-pane msa-hub-list' + (page ? ' away' : '')} aria-hidden={page ? true : undefined} inert={page ? true : undefined}>
            {often.length > 0 && <div className="msa-hub-grp">{t('hub.grp.often')}</div>}
            {often.map(row)}
            {progress.length > 0 && <div className="msa-hub-grp">{t('hub.grp.progress')}</div>}
            {progress.map(row)}
          </div>
          {current?.view && (page || leaving) && (
            <div key={current.key} className={'msa-hub-pane msa-hub-page' + (page ? ' in' : ' out')}
              onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
              {current.view(back, setInner, setKeep)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** A Swim Assessment report, as the family reads it (lib/assessments). */
type AssessmentReport = {
  studentId: string
  assessedOn: string
  coachName: string | null
  level: number
  scoredLevel: number | null
  skills: { id: string; name: string; stage: number; sortOrder: number; percent: number }[]
  note: string | null
  course: string
  frequency: string
  reason: string | null
  credit: { status: 'pending' | 'awarded' | 'expired'; lessons: number; needed: number; points: number; deadline: string; daysLeft: number }
}

/** The credit is worth showing while it can still be earned, and once it has been. */
const creditLive = (r: AssessmentReport) => r.credit.status === 'pending' && r.credit.daysLeft > 0

function AssessmentSheet({ student, report: r, onClose, embedded = false }: { student: Student; report: AssessmentReport; onClose: () => void
  /** Inside 「的學習」 (owner, 2026-11-19): only the content; that sheet has the title, ‹ and ✕. */
  embedded?: boolean }) {
  const t = useT()
  const locale = useLocale()
  const viewer = useIsViewer()
  useEffect(() => {
    if (embedded) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, embedded])
  const box = useDialogFocus(!embedded)

  const longDate = (d: string) => fmtDate(new Date(d + 'T12:00:00'), intlOf(locale), { year: 'numeric', month: 'long', day: 'numeric' })
  // An old report: over four weeks, or the swimmer has moved on from its level.
  const old = Date.now() - new Date(r.assessedOn + 'T12:00:00').getTime() > 28 * 86400000 || Number(student.current_level) !== r.level
  const skillName = (s: { id: string; name: string }) => tDb(locale, 'skills', s.id, s.name)
  const levelName = t(`level.${r.level}.name`)

  /* Goals come from the scores, not from a writer: every stage-1 skill not yet
     mastered, aiming at the next milestone -- "on their own" (the step that
     opens the next skill) and then "mastered". When the admin placed the
     swimmer in a different level from the one the coach scored, those scores
     say nothing about the new level, so the goal is simply its first stage. */
  const goals: string[] = []
  if (r.scoredLevel == null || r.scoredLevel === r.level) {
    for (const s of r.skills.filter(x => x.stage === 1 && masteryOf(x.percent) < 5).slice(0, 3)) {
      const m = masteryOf(s.percent)
      goals.push(t('assess.report.goalSkill', { skill: skillName(s), from: t(masteryKey(m)), to: t(masteryKey(m < 3 ? 3 : 5)) }))
    }
    goals.push(t('assess.report.goalStage'))
  } else {
    goals.push(t('assess.report.goalLevel', { n: r.level }))
  }

  const card: React.CSSProperties = { background: '#fff', border: '1px solid #e3ebf6', borderRadius: '14px', padding: '16px' }
  const h: React.CSSProperties = { fontSize: '14px', fontWeight: 800, color: '#12254a', margin: '0 0 10px' }

  return (
    <div className={embedded ? undefined : 'msa-sheet-back'} onClick={embedded ? undefined : onClose}>
      <div ref={embedded ? undefined : box} className={embedded ? undefined : 'msa-sheet'} onClick={e => e.stopPropagation()}
        role={embedded ? undefined : 'dialog'} aria-modal={embedded ? undefined : true}
        aria-label={embedded ? undefined : t('assess.report.sheetTitle', { name: student.full_name })}>
        {!embedded && <div className="msa-sheet-head">
          <b>{t('assess.report.sheetTitle', { name: student.full_name })}</b>
          <button className="msa-sheet-x" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div className="msa-report-hero">
            <div className="msa-report-eyebrow">MANTA SHARK AQUATICS · {t('assess.report.eyebrow')}</div>
            <div className="msa-report-name">{student.full_name}</div>
            <div className="msa-report-meta">
              {r.coachName ? t('assess.report.meta', { date: longDate(r.assessedOn), coach: r.coachName }) : longDate(r.assessedOn)}
            </div>
            <div className="msa-report-result">
              <b>{t('level.badge', { n: r.level, name: levelName })}</b>
              <span>{t('assess.report.startsAt', { stage: t(stageNameKey(r.level, 1)) })}</span>
            </div>
          </div>

          {r.skills.length > 0 && (
            <div style={card}>
              <p style={h}>{t('assess.report.skillsTitle', { n: r.scoredLevel ?? r.level })}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {r.skills.map(s => {
                  const m = masteryOf(s.percent)
                  return (
                    <div key={s.id} className="msa-report-skill">
                      <span className="msa-report-skill-name">{skillName(s)}</span>
                      <span className="msa-report-skill-bar"><i style={{ width: Math.max(s.percent, 4) + '%', background: MASTERY_COLOR[m] }} /></span>
                      <span className="msa-report-skill-chip" style={{ color: MASTERY_COLOR[m], background: MASTERY_COLOR[m] + '1f' }}>{t(masteryKey(m))}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {r.note && (
            <div style={card}>
              <p style={h}>{t('dash.coachNote')}</p>
              <div style={{ borderLeft: `3px solid ${GOLD}`, background: '#f6f9fd', borderRadius: '0 8px 8px 0', padding: '10px 12px',
                fontSize: '13.5px', color: '#16294a', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{r.note}</div>
            </div>
          )}

          <div style={card}>
            <p style={h}>{t('assess.report.recTitle')}</p>
            <div style={{ background: '#f6f9fd', borderRadius: '10px', padding: '12px 14px' }}>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#12254a' }}>
                {t('assess.course.' + r.course)} · {t('assess.freq.' + r.frequency)}
              </div>
              {r.reason && <div style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.6, marginTop: '4px' }}>{r.reason}</div>}
            </div>
          </div>

          <div style={card}>
            {/* Months later the goals are what was set then, not what is
                next (20-role test: "the next 4 weeks: finish stage 1" for a
                swimmer now two levels up). */}
            <p style={h}>{t(old ? 'assess.report.goalsThen' : 'assess.report.goalsTitle')}</p>
            {old && <p style={{ margin: '-4px 0 10px', fontSize: '12.5px', color: '#667690' }}>{t('assess.report.asOf', { date: longDate(r.assessedOn) })}</p>}
            <ul style={{ margin: 0, paddingLeft: '20px', listStyle: 'disc', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '13.5px', color: '#16294a', lineHeight: 1.6 }}>
              {goals.map((g, i) => <li key={i}>{g}</li>)}
            </ul>
          </div>

          {/* Points are not a view-only member's (20-role test). */}
          {!viewer && creditLive(r) && (
            <div className="msa-report-credit">
              <p style={{ ...h, color: '#1f6b43', margin: '0 0 6px' }}><Icon name="gift" /> {t('assess.credit.title')}</p>
              <p style={{ fontSize: '13px', color: '#2c5a41', lineHeight: 1.6, margin: 0 }}>
                {t('assess.credit.body', { days: ASSESSMENT_CREDIT_DAYS, n: r.credit.needed, points: r.credit.points })}
              </p>
              <p style={{ fontSize: '11.5px', color: '#4d7a61', lineHeight: 1.5, margin: '4px 0 0' }}>{t('assess.credit.rule')}</p>
              <div className="msa-report-segs" aria-hidden="true">
                {Array.from({ length: r.credit.needed }, (_, i) => <i key={i} className={i < r.credit.lessons ? 'on' : ''} />)}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '12.5px', color: '#2c5a41', fontVariantNumeric: 'tabular-nums' }}>
                <span>{t('assess.credit.progress', { done: r.credit.lessons, n: r.credit.needed })}</span>
                <span>{t('assess.credit.deadline', { date: longDate(r.credit.deadline) })}</span>
              </div>
            </div>
          )}
          {!viewer && r.credit.status === 'awarded' && (
            <div className="msa-report-credit">
              <p style={{ ...h, color: '#1f6b43', margin: 0 }}><Icon name="gift" /> {t('assess.credit.awarded', { points: r.credit.points })}</p>
            </div>
          )}

          <p style={{ textAlign: 'center', fontSize: '11.5px', color: '#667690', margin: '4px 0 0' }}>{t('assess.report.footer')}</p>
        </div>
      </div>
    </div>
  )
}

/* A countdown that ticks by itself. The whole page used to re-render once a
   second -- every card, the calendar, every list -- for these few characters,
   and for days at a time when a paid assessment kept its old hold time
   (found 2026-10-08). Now only the countdown does. */
function Countdown({ until, children }: { until: string; children: (msLeft: number) => React.ReactNode }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [])
  return <>{children(Math.max(0, new Date(until).getTime() - now))}</>
}
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`


/* Where a lesson is, once the school teaches at more than one pool. The page
   reads /api/locations once; until a second pool is open to families `show`
   stays false and every PoolLink renders nothing, so the page is exactly what
   it was with one pool. A link to the map, because the point is that nobody
   drives to the wrong pool. `plain` is for lines that sit inside a button,
   where a link cannot go.
   `list` is every pool, hidden ones too: with one pool open, a lesson at a
   hidden one is still named (lessonPoolShown, found 2026-10-15, F66), and
   `show` is then "some lesson may be named". */
type PoolInfo = { list: Location[]; show: boolean }
const PoolsCtx = createContext<PoolInfo>({ list: [], show: false })
// Also shown when the pool has an address for this family: /api/locations
// sends one only to a family with a booking (owner, 2026-10-22).
const poolShown = (p: PoolInfo, id?: string | null) =>
  p.show && (lessonPoolShown(p.list, id) || poolHasDetails(p.list.find(l => l.id === (id || DEFAULT_LOCATION_ID))))
function PoolLink({ id, prefix, plain, style }: { id?: string | null; prefix?: string; plain?: boolean; style?: React.CSSProperties }) {
  const pools = useContext(PoolsCtx)
  const { list } = pools
  const t = useT()
  if (!poolShown(pools, id)) return null
  const loc = list.find(l => l.id === (id || DEFAULT_LOCATION_ID))
  if (!loc) return null
  const url = plain ? null : locationMapUrl(loc)
  return <>{prefix}{url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
      aria-label={t('dash.pool.mapAria', { name: loc.name })} title={t('dash.pool.mapAria', { name: loc.name })}
      style={{ color: 'inherit', whiteSpace: 'nowrap', textDecoration: 'underline', textDecorationColor: '#c9d8ee', textUnderlineOffset: '2px', ...style }}><Icon name="pin" /> {loc.name}</a>
  ) : <span style={{ whiteSpace: 'nowrap', ...style }}><Icon name="pin" /> {loc.name}</span>}</>
}
/** The pool's address, phone and arrival notes, under a lesson's details.
 *  Only a family with a booking is sent them (/api/locations), so for anyone
 *  else, and for a pool with none set, this renders nothing. */
function PoolDetails({ id }: { id?: string | null }) {
  const pools = useContext(PoolsCtx)
  const t = useT()
  if (!poolShown(pools, id)) return null
  const loc = pools.list.find(l => l.id === (id || DEFAULT_LOCATION_ID))
  if (!loc) return null
  const addr = (loc.address || '').trim()
  const realAddr = addr && addr.toLowerCase() !== loc.name.trim().toLowerCase() ? addr : ''
  const phone = (loc.phone || '').replace(/\D/g, '')
  const notes = (loc.directions || '').trim()
  if (!realAddr && phone.length !== 10 && !notes) return null
  const url = locationMapUrl(loc)
  const fmt = phone.length === 10 ? `(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}` : ''
  return (
    <div style={{ marginTop: '12px', background: '#f5f8fd', border: '1px solid #e3ebf6', borderRadius: '10px', padding: '10px 12px', fontSize: '13px', color: '#16294a', lineHeight: 1.55, display: 'grid', gap: '6px' }}>
      {realAddr && (url
        ? <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: '#16294a', fontWeight: 600 }}><Icon name="pin" /> {realAddr}</a>
        : <span style={{ fontWeight: 600 }}><Icon name="pin" /> {realAddr}</span>)}
      {fmt && <span>{t('dash.pool.phone')} <a href={`tel:+1${phone}`} style={{ color: '#1f5fbf', fontWeight: 600 }}>{fmt}</a></span>}
      {notes && <span style={{ whiteSpace: 'pre-wrap' }}><span style={{ color: '#56647d' }}>{t('dash.pool.directions')}</span> {notes}</span>}
    </div>
  )
}
type WaitItem = { id: string; kind: 'team' | 'group' | 'slot'; status: 'waiting' | 'offered'; studentName: string; course: string; coach: string; date: string | null; time: string | null; link: string; until: string | null; position: number
  courseTable?: 'course_types' | 'team_tiers'; courseRef?: string | null; courseName?: string; hour?: boolean }
/** The family's waitlist places (lib/waitlist.ts, owner 2026-10-22): an
 *  offer first, with its deadline and a button to book it; then the places
 *  still waiting, with where they are in line. Nothing when there are none. */
function WaitlistCard({ line = false }: { line?: boolean }) {
  const t = useT()
  const locale = useLocale()
  const [items, setItems] = useState<WaitItem[]>([])
  const load = useCallback(() => {
    fetch('/api/waitlist', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(d => { if (Array.isArray(d?.entries)) setItems(d.entries) }).catch(() => {})
  }, [])
  useEffect(() => { load() }, [load])
  // Leaving loses the place in line for good: asked first (audit 2026-12-19 #7).
  const [askLeave, setAskLeave] = useState<WaitItem | null>(null)
  const [leaving, setLeaving] = useState(false)
  // The app's home is one screen: one line there, the card in a sheet (audit #8).
  const [sheetOpen, setSheetOpen] = useState(false)
  if (items.length === 0) return null
  const leave = async (id: string) => {
    setLeaving(true)
    await fetch(`/api/waitlist?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null)
    setLeaving(false); setAskLeave(null)
    load()
  }
  const when = (w: WaitItem) => w.date
    ? `${fmtDate(new Date(w.date + 'T12:00:00'), intlOf(locale), { weekday: 'short', month: 'short', day: 'numeric' })} · ${w.time || ''}`
    : ''
  // Dates one way (fmtDate) and clock times 12-hour in every language
  // (20-role test: 简中 got 15:35).
  const until = (iso: string) => fmtDate(new Date(iso), intlOf(locale), { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric' })
    + ' ' + new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' })
  // The class or squad in the reader's language (20-role test: English).
  const courseOf = (w: WaitItem) => w.courseTable && w.courseRef
    ? tDb(locale, w.courseTable, w.courseRef, w.courseName || w.course) + (w.hour ? t('wait.min60') : '')
    : w.course
  const card = (
    <section role="region" aria-labelledby="wait-h" style={{ marginBottom: line ? 0 : '24px', background: '#fff', border: '1px solid #e3ebf6', borderRadius: '14px', padding: '16px 18px' }}>
      <h2 id="wait-h" style={{ margin: '0 0 10px', fontSize: '16px', fontWeight: 800, color: NAVY }}>{t('wait.cardTitle')}</h2>
      <div style={{ display: 'grid', gap: '10px' }}>
        {items.map(w => (
          <div key={w.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px', padding: '10px 12px', borderRadius: '10px',
            background: w.status === 'offered' ? '#fff7e6' : '#f6f9fd', border: `1px solid ${w.status === 'offered' ? '#f3dfb4' : '#e3ebf6'}` }}>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ fontSize: '14px', fontWeight: 700, color: NAVY }}>{w.studentName} · {courseOf(w)}</div>
              <div style={{ fontSize: '12.5px', color: '#56647d', marginTop: '2px' }}>
                {[when(w), w.coach ? t('dash.up.coach', { name: w.coach }) : ''].filter(Boolean).join(' · ')}
              </div>
              <div style={{ fontSize: '12.5px', fontWeight: 700, marginTop: '4px', color: w.status === 'offered' ? '#a86b00' : '#56647d' }}>
                {w.status === 'offered' && w.until ? t('wait.offered', { until: until(w.until) }) : t('wait.position', { n: w.position })}
              </div>
            </div>
            {w.status === 'offered' && (
              <a href={w.link.replace(/^https:\/\/www\.mantasharkaquatics\.net/, '')}
                style={{ padding: '9px 16px', borderRadius: '10px', background: AMBER, color: NAVY, fontWeight: 800, fontSize: '13px', textDecoration: 'none' }}>
                {t(w.kind === 'team' ? 'mail.wait.buttonTeam' : 'mail.wait.button')}
              </a>
            )}
            <button type="button" className="tap-auto" onClick={() => setAskLeave(w)}
              style={{ background: 'none', border: 'none', color: '#56647d', fontSize: '12.5px', textDecoration: 'underline', cursor: 'pointer', padding: '6px' }}>
              {t('wait.leave')}
            </button>
          </div>
        ))}
      </div>
    </section>
  )
  const confirm = askLeave && (
    <ConfirmDialog id="wait-leave" title={t('wait.leaveAsk')} noLabel={t('common.no')} yesLabel={t('wait.leave')} danger busy={leaving}
      onNo={() => setAskLeave(null)} onYes={() => leave(askLeave.id)}>
      {askLeave.studentName} · {courseOf(askLeave)}<br />{t('wait.leaveBody')}
    </ConfirmDialog>
  )
  if (!line) return <>{card}{confirm}</>
  const offer = items.find(w => w.status === 'offered')
  const first = offer || items[0]
  const label = offer && offer.until ? t('wait.lineOffered', { name: offer.studentName, until: until(offer.until) })
    : items.length === 1 ? t('wait.line', { name: first.studentName, n: first.position }) : t('wait.lineN', { n: items.length })
  return (
    <>
      <button type="button" className={'tap-auto msa-newrep msa-invbar msa-home' + (offer ? ' msa-safebar' : '')} onClick={() => setSheetOpen(true)}>
        <span aria-hidden="true"><Icon name="clock" /></span>
        <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
        <b>{t('dash.newReportsView')} ›</b>
      </button>
      {sheetOpen && <Sheet title={t('wait.cardTitle')} onClose={() => setSheetOpen(false)}>{card}</Sheet>}
      {confirm}
    </>
  )
}

/** Two pool ids are the same pool (a row read before the migration has none = the default pool). */
const samePool = (a?: string | null, b?: string | null) => (a || DEFAULT_LOCATION_ID) === (b || DEFAULT_LOCATION_ID)


/* The confirm and detail dialogs below were plain divs: VoiceOver stayed on the
   button that opened one and could read on into the page behind it (found
   2026-10-08). Each now carries role="dialog" + aria-modal, and useDialogFocus
   (lib/use-dialog-focus) moves focus into it and back to the opener. */

export default function DashboardPage() {
  const supabase = createClient()
  const locale = useLocale()
  const t = useT()
  const [parent, setParent] = useState<Parent | null>(null)
  /* A view-only family member (owner, 2026-10-23): the schedule and the
     swimmers' learning, without points, payments or anything that books,
     cancels or moves a lesson. The server refuses those either way. */
  const [viewer, setViewer] = useState(false)
  const [mainName, setMainName] = useState('')
  const [students, setStudents] = useState<Student[]>([])
  // Inside the phone app the home cards carry the 3D swimmer (SwimmerDeck).
  const [inApp, setInApp] = useState(false)
  useEffect(() => { setInApp(appLook()) }, [])
  /* The lesson sheet (owner, 2026-11-04, 問題 3 選項 A): in the app a lesson
     card is tapped as a whole and its details and buttons open from the
     bottom, the buttons big and 取消 last; the card in the list keeps only
     what it says. A move waiting on an answer keeps its buttons on the card. */
  const [lessonSheet, setLessonSheet] = useState<string | null>(null)
  // Focus in, kept in, back to the lesson on close (50-role test, 2026-11-05).
  const lessonSheetRef = useDialogFocus(!!lessonSheet, () => setLessonSheet(null))
  const swimmerItems = useMemo(() => students.map(s => ({ id: s.id, name: s.full_name, look: lookOf(s) })), [students])
  const [wallet, setWallet] = useState<WalletSummary | null>(null)
  const [teamMemberships, setTeamMemberships] = useState<any[]>([])
  // The pools, read once (PoolLink). Nothing is set while only one is open.
  const [pools, setPools] = useState<PoolInfo>({ list: [], show: false })
  useEffect(() => {
    let live = true
    fetch('/api/locations', { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
      .then(j => {
        const hidden: Location[] = Array.isArray(j?.hidden) ? j.hidden : []
        if (live && (j?.show || j?.details || hidden.length > 0)) setPools({ list: [...(j.locations || []), ...hidden], show: true })
      })
      .catch(() => {})
    return () => { live = false }
  }, [])
  // Whose swim team card is open (a student id), from 我的方案.
  const [teamSheet, setTeamSheet] = useState<string | null>(null)
  const [upcomingBookings, setUpcomingBookings] = useState<Booking[]>([])
  const [pastBookings, setPastBookings] = useState<Booking[]>([])
  /* 列表 / 週 / 月曆 is remembered on this phone or browser (owner,
     2026-11-10: leaving 課表 or closing the app went back to 列表). Read
     after the first paint (the server cannot know it); the lessons arrive
     later than that, so nothing is seen switching. */
  const [lessonView, setLessonViewState] = useState<'list' | 'week' | 'month'>('list')
  const setLessonView = (v: 'list' | 'week' | 'month') => {
    setLessonViewState(v)
    try { localStorage.setItem('msa_lesson_view', v) } catch {}
  }
  useEffect(() => {
    let v: string | null = null
    try { v = localStorage.getItem('msa_lesson_view') } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (v === 'week' || v === 'month') setLessonViewState(v)
  }, [])
  const [lessonDetail, setLessonDetail] = useState<Booking | null>(null)
  const [daySheet, setDaySheet] = useState<string | null>(null)
  const firstName = (n?: string) => (n || '').split(',')[0].trim().split(' ')[0]
  /* One colour per swimmer, keyed to the order they appear on the page, used by
     both the calendar cells and the lesson cards so the two agree. */
  const swimmerColor = (n?: string) => {
    const i = students.findIndex(st => firstName(st.full_name) === firstName(n))
    return i >= 0 ? SWIMMER_COLORS[i % SWIMMER_COLORS.length] : GOLD
  }
  // Open on this month in LA, not on the device clock (found 2026-10-05).
  const [lvMonth, setLvMonth] = useState(() => Number(getTodayLA().slice(5, 7)) - 1)
  const [lvYear, setLvYear] = useState(() => Number(getTodayLA().slice(0, 4)))
  const [loading, setLoading] = useState(true)
  const [greeting, setGreeting] = useState('morning')
  const router = useRouter()
  /* Two tabs of the app share this page (owner, 2026-10-27): /dashboard is
     首頁 without the lesson list, /dashboard/schedule is 課表 with only it
     (the .msa-home / .msa-sched rules in app/globals.css). In a browser both
     show the whole page, as before. */
  // Inside the app's pager (components/TabPager) each copy knows its own tab;
  // the address there is whichever tab is on screen.
  const panel = useTabPanel()
  const pathNow = usePathname()
  const pathView = pathNow === '/dashboard/schedule' ? 'schedule' : 'home'
  const view = panel ? (panel.tab === 'schedule' ? 'schedule' : 'home') : pathView

  /* Assessment reports come back in the page's language (the coach's note and
     the recommendation line are translated), so they reload with fetchAll and
     only the newest load may write -- the same race fetchAll guards against. */
  /* The page no longer re-runs the whole fetchAll when the language changes
     (found 2026-10-05) -- only these two and the lesson notes reload. Each has
     its own sequence so the newest call wins whoever made it, and each reads
     the language at call time from localeRef rather than its render's closure. */
  /* The language those reads ask for. The page renders English first and
     switches to the family's language once its words have loaded, and every
     visit used to read the reports and notes twice, once in each (found
     2026-10-08). They are asked for in the language the page is about to
     switch to -- the one the site remembers, as the language provider picks
     it -- and follow the page's language from the moment it gets there, or
     from any other change. */
  const [bootLang] = useState<Locale>(() => upcomingLocale(locale))
  const [firstLang] = useState<Locale>(locale)
  const [langBooted, setLangBooted] = useState(false)
  if (!langBooted && (locale === bootLang || locale !== firstLang)) setLangBooted(true)
  const dataLang: Locale = langBooted || locale === bootLang || locale !== firstLang ? locale : bootLang
  /* The guess holds only until its words have loaded (found 2026-10-08). By
     then the page shows it, if it is still the language wanted; if not --
     the bar applied the account's language first, which for a signed-in
     parent is the one that counts (owner, 2026-09-29) -- the page stays where
     it is and the reads follow it. Without this, a Chinese browser on an
     English account kept reading the notes and reports in Chinese under an
     English page for the whole visit. */
  useEffect(() => {
    if (langBooted) return
    let live = true
    const settle = () => { if (live) setLangBooted(true) }
    loadDict(bootLang).then(settle, settle)
    return () => { live = false }
  }, [bootLang, langBooted])
  const localeRef = useRef(dataLang)
  localeRef.current = dataLang
  const assessSeq = useRef(0)
  const monthlySeq = useRef(0)
  async function loadAssessments() {
    const seq = ++assessSeq.current
    try {
      const r = await fetch('/api/parent/assessments?lang=' + encodeURIComponent(localeRef.current))
      if (!r.ok) return
      const j = await r.json()
      if (seq === assessSeq.current) setAssessReports(Object.fromEntries((j.reports || []).map((x: AssessmentReport) => [x.studentId, x])))
    } catch {}
  }

  /* Monthly reports, also in the page's language, under the same guard. */
  async function loadMonthlyReports() {
    const seq = ++monthlySeq.current
    try {
      const r = await fetch('/api/parent/monthly-reports?lang=' + encodeURIComponent(localeRef.current))
      if (!r.ok) return
      const j = await r.json()
      if (seq === monthlySeq.current) setMonthlyReports(j.reports || [])
    } catch {} finally { setMonthlyRead(true) }
  }

  /* The wallet read takes a second or two, longer than the lesson list, so
     after a cancel the lesson was gone while the balance still showed the old
     figure (found 2026-10-07). The newest read wins (an older one finishing
     late cannot put the old balance back), and a cancel waits for it before
     it lets go of the button. */
  const walletSeq = useRef(0)
  const walletReq = useRef<Promise<void> | null>(null)
  function loadWallet() {
    const seq = ++walletSeq.current
    walletReq.current = (async () => {
      try {
        // The balance only: the points sheet reads the statement itself,
        // when it is opened (found 2026-10-08).
        const res = await fetch('/api/parent/wallet', { cache: 'no-store' })
        if (seq !== walletSeq.current) return
        if (res.ok) setWallet(await res.json())
      } catch {}
    })()
    return walletReq.current
  }
  /* Swim team, read on its own and only on a full load: a lesson cancel or an
     accepted invitation changes the balance, never the squad, and every one of
     them was reading the team, its invoices and the practice timetable again
     (found 2026-10-08). */
  const teamSeq = useRef(0)
  async function loadTeam() {
    const seq = ++teamSeq.current
    try {
      const r = await fetch('/api/parent/team-memberships', { cache: 'no-store' })
      if (seq !== teamSeq.current || !r.ok) return
      const j = await r.json()
      setTeamMemberships(j.memberships || [])
    } catch {}
  }
  /* Team practice is the same hour every week and the squad card below already
     states it. Drawing it into every cell of the month buried the thing the
     calendar is actually for -- the lessons a family booked and can still move.
     The API still expands practice days on request (?month=); nothing here asks
     for them. */
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [reschedulingId, setReschedulingId] = useState<string | null>(null)
  const [rescheduleActionModal, setRescheduleActionModal] = useState<{ bookingId: string; type: 'reject' | 'cancel'; title: string; message: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Good news after a cancellation (a voucher added or given back) -- not an
  // error, so not the "something went wrong" notice.
  const [doneMsg, setDoneMsg] = useState<string | null>(null)
  // The voucher just made, so the notice can book the make-up (J45).
  const [doneVoucher, setDoneVoucher] = useState<string | null>(null)
  const [doneSub, setDoneSub] = useState<string | null>(null)
  // A sibling's lesson the same day, offered after a leave (100-role review,
  // 2026-12-19: a sick child usually means the other stays home too).
  const [doneAsk, setDoneAsk] = useState<{ label: string; onClick: () => void } | null>(null)
  // Done: one line at the foot (components/ui/Toast; owner, 2026-12-18), no
  // 完成了 sheet to close. A voucher's line carries 預約補課.
  useEffect(() => {
    if (!doneMsg) return
    const v = doneVoucher
    showToast({ text: doneMsg, sub: doneSub, action: v ? { label: t('dash.toast.bookMakeup'), onClick: () => router.push('/booking?voucher=' + v) } : undefined, ask: doneAsk })
    setDoneMsg(null); setDoneVoucher(null); setDoneSub(null); setDoneAsk(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneMsg])
  // Server errors arrive in English. A known one becomes its translation; the
  // fallback key covers an empty body. Unknown text still shows, on purpose.
  const errText = (raw: string | null | undefined, fallbackKey: string) => {
    const k = errorKey(raw)
    return k ? t(k) : (raw || t(fallbackKey))
  }
  const [cancelTarget, setCancelTarget] = useState<{ id: string; courseName: string; courseTypeId?: string; date: string; time: string; type?: 'cancel' | 'reject'; isLate?: boolean; points?: number | null; kind?: string; studentName?: string; voucher?: string; voucherBy?: string; voucherFrom?: string; fixed?: boolean; src?: Booking; changed?: boolean } | null>(null)
  const [infoModal, setInfoModal] = useState<{ title: string; message: string; actionLabel?: string; onAction?: () => void; closeLabel?: string; eyebrow?: string; lesson?: Booking } | null>(null)
  const [qrStudent, setQrStudent] = useState<Student | null>(null)
  // Every swimmer's check-in code, drawn ahead (once, while online) so 報到
  // opens at once and still opens with no connection at the pool (J72).
  useEffect(() => {
    if (students.length) warmQr(students.map(s => s.id))
  }, [students])
  // The "cancel this unpaid assessment?" confirm, by booking id.
  const [pendingCancelConfirm, setPendingCancelConfirm] = useState<string | null>(null)

  /* "I'm here": a one-tap check-in from the pool. The server says which
     swimmers have a lesson open for check-in right now (30 minutes before
     until it ends); the button only appears on those cards. Looked up again
     every minute and whenever the page comes back to the front, because a
     parent opens this page in the car park, not at home. */
  type HereState = { open: boolean; lessonTime: string | null; checkedInTime: string | null }
  const [here, setHere] = useState<Record<string, HereState>>({})
  const [hereBusy, setHereBusy] = useState<string | null>(null)
  const [hereMsg, setHereMsg] = useState<{ id: string; text: string } | null>(null)
  const [hereOk, setHereOk] = useState<string | null>(null)
  const hereOkTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    let alive = true
    // An app build without the location permission cannot do 我到了 (iOS
    // refuses without asking): it keeps the QR (owner, 2026-12-01, 決定 5).
    if (!canAskLocation()) return
    // A school with no check-in venue set up answers enabled: false, and that
    // does not change while the page is open: asking every minute anyway was
    // a request a minute for nothing (found 2026-10-08).
    const stop = () => { clearInterval(iv); document.removeEventListener('visibilitychange', onVis) }
    async function load() {
      try {
        const r = await fetch('/api/checkin/self')
        if (!r.ok) return
        const j = await r.json()
        if (!alive) return
        setHere(j.enabled ? j.students || {} : {})
        if (!j.enabled) stop()
      } catch {}
    }
    const iv = setInterval(load, 60000)
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    load()
    return () => { alive = false; stop() }
  }, [])

  function checkInHere(student: Student) {
    setHereMsg(null)
    if (!('geolocation' in navigator)) { setHereMsg({ id: student.id, text: t('dash.here.denied') }); return }
    setHereBusy(student.id)
    navigator.geolocation.getCurrentPosition(async pos => {
      try {
        const r = await fetch('/api/checkin/self', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ student_id: student.id, lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
        })
        const j = await r.json().catch(() => ({}))
        if (r.ok && j.success) {
          setHere(h => ({ ...h, [student.id]: { open: false, lessonTime: null, checkedInTime: (j.lesson_times || [])[0] || '' } }))
          setHereOk(student.full_name)
          if (hereOkTimer.current) clearTimeout(hereOkTimer.current)
          hereOkTimer.current = setTimeout(() => setHereOk(null), 5000)
          // A checked-in lesson can no longer be cancelled: reload so its
          // Cancel button goes now, not at the next refresh (found 2026-10-07).
          fetchAll({ progress: false })
        } else {
          if (j.code === 'already_checked_in') { setHereMsg(null); fetchAll({ progress: false }); return }
          const key = j.code === 'too_far' ? 'dash.here.tooFar' : j.code === 'weak_gps' ? 'dash.here.weak'
            : j.code === 'not_open' || j.code === 'no_lesson_today' ? 'dash.here.closed' : 'dash.here.error'
          // At the other pool: say which one the lesson is at (pool names stay as-is).
          setHereMsg({ id: student.id, text: j.code === 'wrong_pool' && j.pool ? t('dash.here.wrongPool', { pool: j.pool }) : t(key) })
        }
      } catch {
        setHereMsg({ id: student.id, text: t('dash.here.error') })
      } finally {
        setHereBusy(null)
      }
    }, err => {
      setHereBusy(null)
      setHereMsg({ id: student.id, text: t(err.code === 1 ? 'dash.here.denied' : 'dash.here.weak') })
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 })
  }
  const [studentProgressMap, setStudentProgressMap] = useState<Record<string, StudentProgress>>({})
  /* A stage passed since this phone last looked (owner, 2026-10-26): the
     celebration plays once for it. Remembered per device, by swimmer, level
     and stage. The first time a device sees the dashboard it only records
     what is already passed -- old ribbons are not celebrated all at once. */
  const [celebrate, setCelebrate] = useState<{ name: string; level: number; stage: number }[]>([])
  useEffect(() => {
    if (!students.length || !Object.keys(studentProgressMap).length) return
    const KEY = 'msa_celebrated'
    let seen: string[] | null = null
    try { const raw = localStorage.getItem(KEY); seen = raw ? JSON.parse(raw) : null } catch { return }
    const now: { id: string; name: string; level: number; stage: number }[] = []
    for (const st of students) {
      const lvl = Number(st.current_level)
      const prog = studentProgressMap[st.id]
      if (!lvl || !prog || prog.stages.length !== 3) continue
      for (const sp of prog.stages) if (sp.complete) now.push({ id: `${st.id}:${lvl}.${sp.stage}`, name: st.full_name, level: lvl, stage: sp.stage })
    }
    const fresh = seen ? now.filter(x => !seen!.includes(x.id)) : []
    const all = [...new Set([...(seen || []), ...now.map(x => x.id)])].slice(-300)
    try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* no memory: no celebration either */ }
    if (fresh.length) setCelebrate(fresh.map(({ name, level, stage }) => ({ name, level, stage })))
  }, [students, studentProgressMap])
  // Which stage a family has opened on a student's card, keyed by student id.
  const [recordsFor, setRecordsFor] = useState<Student | null>(null)
  const [assessReports, setAssessReports] = useState<Record<string, AssessmentReport>>({})
  const [reportFor, setReportFor] = useState<Student | null>(null)
  const [monthlyReports, setMonthlyReports] = useState<MonthlyReport[]>([])
  // The first read has finished (with or without reports): a ?report= link
  // can be settled, found or not.
  const [monthlyRead, setMonthlyRead] = useState(false)
  const [monthlyFor, setMonthlyFor] = useState<{ student: Student; id: string } | null>(null)
  /* Monthly reports opened on this device, so a new one carries a 1 on the
     card until it is read (owner, 2026-10-26). Per device, like the
     celebrations: there is no read mark on the server. */
  const MONTHLY_SEEN = 'msa_monthly_seen'
  const [monthlySeen, setMonthlySeen] = useState<string[]>([])
  useEffect(() => {
    try { const raw = localStorage.getItem(MONTHLY_SEEN); if (raw) setMonthlySeen(JSON.parse(raw)) } catch { /* none */ }
  }, [])
  /* 成績 (owner, 2026-11-17): the tile shows once a swimmer has a time;
     a dot while there are more than this phone has seen on the page
     (lib/swim-times.ts). Read again whenever 首頁 comes back on screen,
     also from the 成績 page itself (a page outside the tabs). */
  const [timeCounts, setTimeCounts] = useState<Record<string, number>>({})
  const [timesSeen, setTimesSeen] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!(panel?.active ?? true)) return
    let live = true
    fetch('/api/parent/swim-times', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(d => {
      if (!live || !d?.counts) return
      setTimeCounts(d.counts)
      const seen: Record<string, number> = {}
      for (const id of Object.keys(d.counts)) { try { seen[id] = Number(localStorage.getItem(TIMES_SEEN_KEY + id)) || 0 } catch { seen[id] = 0 } }
      setTimesSeen(seen)
    }).catch(() => {})
    return () => { live = false }
  }, [panel?.active, pathNow])
  const markMonthlySeen = (id: string) => {
    setMonthlySeen(list => {
      if (list.includes(id)) return list
      const next = [...list, id].slice(-60)
      try { localStorage.setItem(MONTHLY_SEEN, JSON.stringify(next)) } catch { /* fine */ }
      return next
    })
  }
  const openMonthly = (student: Student, id: string) => {
    setMonthlyFor({ student, id })
    markMonthlySeen(id)
  }
  // 我的方案 folded into one line (owner, 2026-10-26); null = not touched
  // yet, which opens it when something there needs the family.
  const [plansOpen, setPlansOpen] = useState<boolean | null>(null)
  const [suggestOpen, setSuggestOpen] = useState(false)
  // 我的 -> 意見箱 in the app (/dashboard/me) lands here with ?suggest=1.
  useEffect(() => {
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('suggest') !== '1') return
    setSuggestOpen(true)
    try { const u = new URL(window.location.href); u.searchParams.delete('suggest'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  // Make-up vouchers, and which children have used this month's grace -- the
  // two facts every lesson's leave/cancel button depends on.
  const [vouchers, setVouchers] = useState<MakeUpVoucher[]>([])
  const [graceUsed, setGraceUsed] = useState<Set<string>>(new Set())
  // The lesson each child's grace went on this month (run-2 J87).
  const [graceOn, setGraceOn] = useState<Record<string, { date: string; time: string | null }>>({})
  const [voucherSheet, setVoucherSheet] = useState(false)
  /* Which child's vouchers the sheet shows -- null for all of them. Each child
     gets their own card under 我的方案 (owner, 2026-10-03). */
  const [voucherKey, setVoucherKey] = useState<string | null>(null)
  // By the lesson's month (owner, 2026-12-01, 決定 14): 'YYYY-MM-01' -> who.
  const [graceByMonth, setGraceByMonth] = useState<Record<string, { used: string[]; on: Record<string, { date: string; time: string | null }> }>>({})
  // Not read (yet, or it failed): a late cancel is not offered as if the
  // pass were there (20-role test, 2026-12-01).
  const [vouchersState, setVouchersState] = useState<'loading' | 'ok' | 'err'>('loading')
  const loadVouchers = useCallback(async () => {
    try {
      const r = await fetch('/api/parent/vouchers')
      if (!r.ok) { setVouchersState('err'); return }
      const j = await r.json()
      setVouchers(j.vouchers || [])
      setGraceUsed(new Set(j.graceUsed || []))
      setGraceOn(j.graceUsedOn || {})
      setGraceByMonth(j.graceByMonth || {})
      setVouchersState('ok')
    } catch { setVouchersState('err') }
  }, [])
  const monthOf = (d: string) => d.slice(0, 8) + '01'
  /** Who has used the pass of this lesson's month. */
  const usedFor = (date?: string | null) => (date && graceByMonth[monthOf(date)] ? new Set(graceByMonth[monthOf(date)].used) : graceUsed)
  const onFor = (date?: string | null) => (date && graceByMonth[monthOf(date)] ? graceByMonth[monthOf(date)].on : graceOn)
  useEffect(() => { loadVouchers() }, [loadVouchers])
  // Fixed classes with lessons to come: one line each, opening the class page
  // (renew / change slot).
  const [fixedClasses, setFixedClasses] = useState<{ id: string; weekday: number; time: string; coachName: string; left: number; last: string | null; renewOpen: boolean; studentId: string; student2Id: string | null; studentNames: string[]; courseSlug: string; minutes: number; locationId?: string | null }[]>([])
  // Read again after a leave (found 2026-10-08: "N left" stayed at the old
  // number until a reload) and when the page is refreshed.
  const loadFixedClasses = useCallback(async () => {
    try {
      const r = await fetch('/api/parent/fixed-classes')
      if (!r.ok) return
      const j = await r.json()
      setFixedClasses(j?.classes || [])
    } catch {}
  }, [])
  useEffect(() => { loadFixedClasses() }, [loadFixedClasses])
  // The "we replied in the chat" email's button lands here with ?chat=1
  // (app/api/cron/chat-reply-email): the chat opens on the reply.
  useEffect(() => {
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('chat') !== '1') return
    openChat()
    try { const u = new URL(window.location.href); u.searchParams.delete('chat'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  // 我的 -> a swim-team row lands here with ?team=<swimmer id>: that swimmer's team card.
  useEffect(() => {
    const want = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('team')
    if (!want) return
    setTeamSheet(want)
    try { const u = new URL(window.location.href); u.searchParams.delete('team'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  // 我的 -> the member card's QR lands here with ?qr=<swimmer id>: that
  // swimmer's check-in QR, once the swimmers are in.
  const qrWant = useRef<string | null>(null)
  useEffect(() => {
    const want = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('qr')
    if (!want) return
    qrWant.current = want
    try { const u = new URL(window.location.href); u.searchParams.delete('qr'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  useEffect(() => {
    if (!qrWant.current || !students.length) return
    const s = students.find(x => x.id === qrWant.current)
    qrWant.current = null
    if (s) setQrStudent(s)
  }, [students])
  // The reminder email's button lands here with ?vouchers=1.
  useEffect(() => {
    if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('vouchers') !== '1') return
    setVoucherSheet(true)
    try { const u = new URL(window.location.href); u.searchParams.delete('vouchers'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  const voucherKind = (slug?: string | null, minutes?: number) =>
    // A sibling 1-on-2 hour lesson gives a 60-minute 1-on-2 voucher; it read
    // as a plain "1-on-2" and would not apply to a 30-minute booking with no
    // visible reason (found 2026-10-07).
    t('voucher.kind.' + (slug || '1on1') + (slug === '1on1' || !slug ? '.' + (minutes === 60 ? 60 : 30) : slug === '1on2' && minutes === 60 ? '.60' : ''))
  const shortDate = (d: string) => fmtDate(new Date(d + 'T12:00:00Z'), intlOf(locale), { month: 'short', day: 'numeric', timeZone: 'UTC' })
  // 「我的方案」 by whose they are: one group per child, and one per sibling
  // pair holding a 1-on-2 together, in the order the children's cards are in
  // (a pair after the later of its two children). The key matches
  // voucherOwnerKey, so a group's 查看 opens the sheet on its own vouchers.
  type PlanGroup = { key: string; ids: string[]; names: string[]; fixed: typeof fixedClasses; vouchers: MakeUpVoucher[]; team: any[] }
  const planGroups = (() => {
    const by = new Map<string, PlanGroup>()
    const groupOf = (a: string, b: string | null, names: string[]) => {
      const ids = [a, b].filter((x): x is string => !!x)
      const key = [...ids].sort().join('+')
      let g = by.get(key)
      if (!g) { g = { key, ids, names, fixed: [], vouchers: [], team: [] }; by.set(key, g) }
      return g
    }
    for (const f of fixedClasses) groupOf(f.studentId, f.student2Id, f.studentNames).fixed.push(f)
    for (const v of vouchers) groupOf(v.studentId, v.student2Id, v.studentNames).vouchers.push(v)
    /* Swim team gets its own row too (owner, 2026-10-08). It lived only in
       the points sheet, behind "Top up", so a failed monthly charge -- which
       sends the family no email -- showed nowhere a parent would look. */
    for (const m of teamMemberships) if (m.student_id) groupOf(m.student_id, null, [m.student_name || '']).team.push(m)
    const rank = (id: string) => { const i = students.findIndex(s => s.id === id); return i < 0 ? 999 : i }
    const last = (g: PlanGroup) => Math.max(...g.ids.map(rank))
    return [...by.values()].sort((a, b) => last(a) - last(b) || a.ids.length - b.ids.length || a.key.localeCompare(b.key))
  })()
  const plus28 = (d: string) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 28); return x.toISOString().slice(0, 10) }
  // A window that opened in the past is shown from today.
  const laterOf = (a: string, b: string) => (a > b ? a : b)
  const plusDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  /**
   * What cancelling this lesson online would do (docs/fixed-class-spec.md):
   *   refund      a single lesson, 24h+ ahead
   *   leave       a fixed-class lesson, 24h+ ahead -> make-up voucher
   *   grace       inside 24h, on this child's grace of the month -> voucher
   *   makeupBack  a make-up, 24h+ ahead -> its voucher comes back
   *   makeupLose  a make-up inside 24h -> the voucher is spent
   *   pair / noGrace  cannot be done online
   */
  type CancelKind = 'refund' | 'leave' | 'grace' | 'makeupBack' | 'makeupLose' | 'pair' | 'noGrace'
  // Under way: a lesson stays under "upcoming" until it ENDS, but the server
  // refuses a cancel once it has started (found 2026-10-08) -- the card
  // offered the grace cancel and the dialog's confirm was then refused.
  const lessonStarted = (b: { session_date: string; start_time: string }) => {
    const today = getTodayLA()
    if (b.session_date !== today) return b.session_date < today
    const [h, m] = String(b.start_time).slice(0, 5).split(':').map(Number)
    return h * 60 + m <= getNowMinutesLA()
  }
  // kids: whose grace a late cancel spends -- both children of a sibling
  // 1-on-2 (owner, 2026-10-03), otherwise the lesson's own child.
  const cancelKindOf = (b: Booking, late: boolean, kids?: string[]): CancelKind => {
    if (b.voucher_id) return late ? 'makeupLose' : 'makeupBack'
    if (late) {
      if (b.partner_booking_id || b.points_charged == null) return 'pair'
      const used = usedFor(b.session_date)
      if ((kids && kids.length ? kids : [b.student_id || '']).some(k => used.has(k))) return 'noGrace'
      return 'grace'
    }
    return b.fixed_class_id ? 'leave' : 'refund'
  }
  // The email's button opens the dashboard on its report (?report=<id>), once.
  const reportLink = useRef<string | null>(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('report') : null)
  // Set as the link's sheet is asked for, until it is open (the low-balance
  // notice below runs in the same pass and must not open first).
  const reportOpening = useRef(false)
  useEffect(() => {
    const want = reportLink.current
    if (!want || !monthlyRead || students.length === 0) return
    reportLink.current = null
    const r = monthlyReports.find(x => x.id === want)
    const st = r ? students.find(x => x.id === r.studentId) : undefined
    if (r && st) { reportOpening.current = true; openMonthly(st, r.id) }
    try { const u = new URL(window.location.href); u.searchParams.delete('report'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [monthlyReports, monthlyRead, students])
  const [recordsPage, setRecordsPage] = useState(0)
  /* New lesson reports (owner, 2026-10-23): approved after the family last
     opened that swimmer's records. seenNow holds the marks made on this
     visit, so the red dot goes the moment the records open; recordsNewSince
     is the mark from before, so the open sheet can still tag what was new. */
  const [seenNow, setSeenNow] = useState<Record<string, string>>({})
  const [recordsNewSince, setRecordsNewSince] = useState<string | null | undefined>(undefined)
  const newReportCount = (st: Student) => {
    const seen = seenNow[st.id] ?? st.reports_seen_at ?? null
    return (studentProgressMap[st.id]?.records || []).filter(r => r.reviewed_at && (seen === null || r.reviewed_at > seen)).length
  }
  /* The records are being opened (on their own or inside 「的學習」): note what
     was new, clear the red mark, tell the server. */
  const markRecordsSeen = (st: Student) => {
    setRecordsNewSince(newReportCount(st) > 0 ? (seenNow[st.id] ?? st.reports_seen_at ?? null) : undefined)
    setRecordsPage(0)
    if (newReportCount(st) > 0) {
      setSeenNow(m => ({ ...m, [st.id]: new Date().toISOString() }))
      fetch('/api/parent/reports-seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ student_id: st.id }) }).catch(() => {})
    }
  }
  const openRecords = (st: Student) => {
    markRecordsSeen(st)
    setRecordsFor(st)
  }
  // A lesson-report push opens the dashboard on that swimmer's records
  // (?records=<student id>, lib/push-text.ts), once.
  const recordsLink = useRef<string | null>(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('records') : null)
  useEffect(() => {
    const want = recordsLink.current
    // Waits for the swimmer's reports too, so opening them clears the red dot.
    if (!want || students.length === 0 || !studentProgressMap[want]) return
    recordsLink.current = null
    const st = students.find(x => x.id === want)
    if (st) openRecords(st)
    try { const u = new URL(window.location.href); u.searchParams.delete('records'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [students, studentProgressMap])
  const [pointsOpen, setPointsOpen] = useState(false)
  // Safety information still missing (owner, 2026-10-22): a banner until each
  // swimmer has answered the medical question and an emergency contact is on
  // file. Asked after paint; a failed read shows nothing.
  const [safetyMissing, setSafetyMissing] = useState(false)
  const [safetyOpen, setSafetyOpen] = useState(false)
  useEffect(() => {
    if (!parent?.id) return
    fetch('/api/parent/safety', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) setSafetyMissing(!!d.missing) }).catch(() => {})
  }, [parent?.id, students.length])
  // Opened from the "refer a friend" line: scroll the sheet to that card.
  const [referralFocus, setReferralFocus] = useState(false)
  // The low-balance email's button lands here with ?points=1 (lib/low-balance.ts),
  // and so does the payment-reversed email's "Pay by card" (lib/email.ts).
  useEffect(() => {
    const want = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('points')
    if (want !== '1' && want !== 'refer') return
    // 'refer': 我的 -> 介紹朋友 in the app (/dashboard/me), straight to that card.
    if (want === 'refer') setReferralFocus(true)
    setPointsOpen(true)
    try { const u = new URL(window.location.href); u.searchParams.delete('points'); window.history.replaceState(null, '', u.toString()) } catch {}
  }, [])
  useEffect(() => {
    if (!recordsFor && !pointsOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setRecordsFor(null); setPointsOpen(false) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [recordsFor, pointsOpen])
  /* The tree is a whole-curriculum view, so it opens over the page rather than
     inside a 280px card. One at a time: it is a reading surface, not a panel. */
  const [treeFor, setTreeFor] = useState<{ name: string; look: SwimmerLook | null; level: number; percents: Record<string, number> } | null>(null)
  /* The app's swimmer card has one door and at most one reminder (owner,
     2026-11-19, proposal A 「一扇門＋一個提醒」: five tiles were too many).
     learnItems lists everything there is to read about a swimmer -- the
     card shows the first new one as a line, and 「<name> 的學習」 opens them
     all (hubFor) with a one-line summary and 新. A new kind of thing to
     read is added here, never as another button on the card. */
  const [hubFor, setHubFor] = useState<Student | null>(null)
  /* While the list is open the 3D swimmer behind the dim rests (the event
     TabPager sends during a swipe), and the pages its rows open are fetched
     now, so opening one only draws it (owner, 2026-11-19: opening the
     learning map stuttered). */
  useEffect(() => {
    if (!hubFor) return
    window.dispatchEvent(new CustomEvent('msa:tab-swipe', { detail: { moving: true } }))
    import('./StrokeMap').catch(() => {})
    import('./MonthlyReportSheet').catch(() => {})
    return () => { window.dispatchEvent(new CustomEvent('msa:tab-swipe', { detail: { moving: false } })) }
  }, [hubFor])
  const learnItems = (student: Student): LearnItem[] => {
    const hasLevel = !!student.current_level && Number(student.current_level) >= 1
    const hasPast = pastBookings.some(b => b.student_id === student.id)
    const lvl = Number(student.current_level)
    const prog: StudentProgress = studentProgressMap[student.id] || { student_id: student.id, records: [], stages: [], stageSkills: [], allPercents: {} }
    const stages: StageProgress[] = prog.stages.length === 3
      ? prog.stages
      : [1, 2, 3].map(n => ({ stage: n as 1 | 2 | 3, percent: 0, complete: false, skillCount: 0 }))
    const md = (d: string) => fmtDate(new Date(d.slice(0, 10) + 'T12:00:00Z'), intlOf(locale), { month: 'numeric', day: 'numeric', timeZone: 'UTC' })
    const out: LearnItem[] = []
    if (hasLevel || hasPast) {
      const latest = [...prog.records].sort((a, b) => b.session_date.localeCompare(a.session_date))[0]
      const n = newReportCount(student)
      const seen = seenNow[student.id] ?? student.reports_seen_at ?? null
      const newest = n > 0 ? [...prog.records].filter(r => r.reviewed_at && (seen === null || r.reviewed_at > seen))
        .sort((a, b) => b.session_date.localeCompare(a.session_date))[0] : undefined
      out.push({ key: 'records', group: 'often', icon: 'clipboard', label: t('dash.records'),
        sub: latest ? [md(latest.session_date), latest.course_type_id ? tDb(locale, 'course_types', latest.course_type_id, latest.course_name || '') : latest.course_name].filter(Boolean).join(' · ') : t('hub.records.empty'),
        fresh: n > 0, news: newest ? t('hub.news.report', { date: md(newest.session_date) }) : undefined,
        open: () => openRecords(student),
        enter: () => markRecordsSeen(student),
        view: back => (
          <RecordsSheet embedded student={student} past={pastBookings.filter(b => b.student_id === student.id)}
            records={prog.records} newSince={recordsNewSince} page={recordsPage} setPage={setRecordsPage} onClose={back} />
        ) })
    }
    const monthly = monthlyReports.filter(m => m.studentId === student.id)
    if (monthly.length > 0) {
      const month = fmtDate(new Date(monthly[0].month + 'T12:00:00Z'), intlOf(locale), { month: 'short', timeZone: 'UTC' })
      const fresh = !monthlySeen.includes(monthly[0].id)
      out.push({ key: 'monthly', group: 'often', icon: 'note', label: t('monthly.cardLine', { month }), sub: t('hub.monthly.sub'),
        title: t('hub.monthly.title'),
        fresh, news: fresh ? t('hub.news.monthly', { month }) : undefined, open: () => openMonthly(student, monthly[0].id),
        enter: () => markMonthlySeen(monthly[0].id),
        view: (back, _inner, keep) => (
          <MonthlyReportSheet embedded onKeep={keep} studentName={student.full_name} initialId={monthly[0].id} reports={monthly} onClose={back}
            onFeedback={(id, feedback, comment) => setMonthlyReports(list => list.map(m => m.id === id ? { ...m, feedback, feedbackComment: comment || null } : m))} />
        ) })
    }
    if (hasLevel) {
      out.push({ key: 'map', group: 'progress', icon: 'map', label: t('dash.skillTree'),
        // No stage or percentage: the map has neither (owner, 2026-11-20:
        // families see the four strokes, not stages; 20-role test).
        sub: t('level.badge', { n: lvl, name: t(`level.${lvl}.name`) }),
        fresh: false, open: () => setTreeFor({ name: student.full_name, look: lookOf(student), level: lvl, percents: prog.allPercents }),
        view: (back, inner) => (
          <StrokeMap embedded onInner={inner} studentName={student.full_name} look={lookOf(student)} currentLevel={lvl} percentBySkillId={prog.allPercents} onClose={back} />
        ) })
    }
    const times = timeCounts[student.id] || 0
    if (times > 0) {
      const fresh = times > (timesSeen[student.id] || 0)
      out.push({ key: 'times', group: 'progress', icon: 'stopwatch', label: t('times.tile'), sub: t(times === 1 ? 'times.subOne' : 'times.sub', { n: times }),
        fresh, news: fresh ? t('hub.news.times') : undefined,
        open: () => router.push('/dashboard/swim-times?student=' + encodeURIComponent(student.id)) })
    }
    const report = assessReports[student.id]
    if (hasLevel && report) {
      out.push({ key: 'report', group: 'progress', icon: 'medal', label: t('assess.report.button'),
        sub: t('hub.report.sub', { date: md(report.assessedOn) }), fresh: false, open: () => setReportFor(student),
        view: back => <AssessmentSheet embedded student={student} report={report} onClose={back} /> })
    }
    return out
  }
  // Esc closes the dialog on top, as it already did for the records and points
  // sheets. Without it the only ways out were the X or a click on the backdrop,
  // and that click also landed on whatever sat underneath.
  useEffect(() => {
    if (!treeFor && !qrStudent && !infoModal && !cancelTarget && !rescheduleActionModal && !lessonDetail && !daySheet && !voucherSheet && !teamSheet) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setTreeFor(null); setQrStudent(null); setInfoModal(null)
      setCancelTarget(null); setRescheduleActionModal(null)
      // The calendar's lesson detail and day list, and the voucher list, had
      // no Esc (found 2026-10-08).
      setLessonDetail(null); setDaySheet(null); setVoucherSheet(false); setVoucherKey(null); setTeamSheet(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [treeFor, qrStudent, infoModal, cancelTarget, rescheduleActionModal, lessonDetail, daySheet, voucherSheet, teamSheet])
  // Focus into each of these dialogs as it opens, and back to what opened it.
  const infoBox = useDialogFocus(!!infoModal)
  /* Points running low (owner, 2026-10-15): a small notice, once per dip --
     the server remembers it was shown (any device), and forgets once the
     points are back above the line. Marked shown as it opens, so closing it
     any way (button, backdrop, Esc) counts. Not over another dialog.
     "Another dialog" was only the points sheet (found 2026-10-15): an email
     link that opens the vouchers (?vouchers=1), a monthly report (?report=)
     or the chat (?chat=1) put the notice underneath it, with focus on its
     hidden Later button, and it was recorded as seen. It now waits until no
     sheet, dialog or chat panel is open, nor a ?report= link still loading,
     and is recorded only when it actually opens. */
  const chatOpen = useSyncExternalStore(onChatStateChange, chatIsOpen, () => false)
  const lowPopupDone = useRef(false)
  useEffect(() => {
    const r = wallet?.runway
    if (monthlyFor) reportOpening.current = false
    if (!r?.popup || lowPopupDone.current || infoModal || pointsOpen) return
    if (qrStudent || recordsFor || reportFor || monthlyFor || suggestOpen || voucherSheet || treeFor || teamSheet
      || cancelTarget || rescheduleActionModal || pendingCancelConfirm || lessonDetail || daySheet) return
    if (reportLink.current || reportOpening.current || chatOpen || chatIsOpen()) return
    lowPopupDone.current = true
    fetch('/api/parent/low-balance-seen', { method: 'POST' }).catch(() => {})
    setInfoModal({
      eyebrow: t('dash.lowBal.popEyebrow'),
      title: t('dash.lowBal.popTitle'),
      message: t(r.weeksLeft < 1 ? 'dash.lowBal.popBody0' : 'dash.lowBal.popBody1', { n: (r.balance ?? wallet!.balance).toLocaleString() }),
      actionLabel: t('dash.topUp'),
      onAction: () => { window.location.href = '/plans#buy' },
      closeLabel: t('dash.lowBal.later'),
    })
  }, [wallet, infoModal, pointsOpen, t, qrStudent, recordsFor, reportFor, monthlyFor, suggestOpen, voucherSheet, treeFor, teamSheet,
    cancelTarget, rescheduleActionModal, pendingCancelConfirm, lessonDetail, daySheet, chatOpen, monthlyRead, students])
  const voucherBox = useDialogFocus(voucherSheet)
  const cancelBox = useDialogFocus(!!cancelTarget)
  const resActionBox = useDialogFocus(!!rescheduleActionModal)
  const dayBox = useDialogFocus(!!daySheet)
  const detailBox = useDialogFocus(!!lessonDetail)
  const teamBox = useDialogFocus(!!teamSheet)
  // These had none (found 2026-10-15). The points sheet waits for the wallet
  // it shows; the reschedule and unpaid-assessment confirms were not dialogs.
  const pointsBox = useDialogFocus(pointsOpen && !!wallet)
  const pendCancelBox = useDialogFocus(!!pendingCancelConfirm)
  // An hour invitation arrives as two rows (one per half). Show ONE card
  // spanning both, priced at the number of rows this family actually owes.
  // Confirming from it sends the first row's id; the server resolves the group.
  const mergePendingInvites = (rows: any[]): any[] => {
    const sessOf = (x: any) => Array.isArray(x.class_sessions) ? x.class_sessions[0] : x.class_sessions
    const groups = new Map<string, any[]>()
    for (const b of rows) {
      const key = b.lesson_group_id || `single:${b.id}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(b)
    }
    return Array.from(groups.values()).map(g => {
      const sorted = [...g].sort((a, b) =>
        String(sessOf(a)?.start_time || '').localeCompare(String(sessOf(b)?.start_time || '')))
      return { ...sorted[0], _seats: g.length, _endTime: sessOf(sorted[sorted.length - 1])?.end_time || null }
    })
  }
  const [pendingPartnerBookings, setPendingPartnerBookings] = useState<any[]>([])
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  /* The list opens on the next two days that have lessons and grows two days at
     a time. Counting lessons instead of days used to cut a busy Thursday in half. */
  const UPCOMING_DAYS = 2
  const UPCOMING_STEP = 2
  const [dayWindow, setDayWindow] = useState(UPCOMING_DAYS)
  /* Collapsing three weeks of lessons pulls the ground out from under you --
     whatever you were reading is suddenly above the viewport. Go back to the top
     of the section, which is where the list you are left with starts.
     
     The scroll has to happen AFTER the list has shrunk, not in the click. Asked
     for in the same tick it ran first, then the page lost most of its height and
     the browser clamped the scroll position to the new bottom -- which on a
     phone, where the collapsed page is barely taller than the screen, dropped
     you at the footer. */
  const upcomingRef = useRef<HTMLElement | null>(null)
  const invitesRef = useRef<HTMLElement | null>(null)
  const scrollUpcomingRef = useRef(false)
  // The home tab's invitation line lands on 課表 at the invitations.
  useEffect(() => {
    if (view !== 'schedule' || loading || window.location.hash !== '#invites') return
    const id = requestAnimationFrame(() => invitesRef.current?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(id)
  }, [view, loading])
  const collapseUpcoming = () => {
    scrollUpcomingRef.current = true
    setDayWindow(UPCOMING_DAYS)
  }
  useEffect(() => {
    if (!scrollUpcomingRef.current) return
    scrollUpcomingRef.current = false
    const id = requestAnimationFrame(() => upcomingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(id)
  }, [dayWindow])
  const [pendingPayBusy, setPendingPayBusy] = useState<string | null>(null)
  const [pendingPayMsg, setPendingPayMsg] = useState('')
  /* A Swim Assessment awaiting payment is checked against Stripe directly --
     once when the page loads (so a family back from paying sees it confirmed
     whether or not the webhook has arrived) and again when its hold runs out
     (so the slot is released on time). */
  const trialCheckedAt = useRef<Map<string, number>>(new Map())
  /* Assessments whose first check against Stripe is still out. A family back
     from paying used to see "awaiting payment · Pay now" for the second or two
     that check took, and read it as the payment having failed. */
  const [trialSynced, setTrialSynced] = useState<Set<string>>(new Set())
  async function syncTrial(id: string) {
    const first = !trialCheckedAt.current.has(id)
    trialCheckedAt.current.set(id, Date.now())
    try {
      const r = await fetch('/api/stripe/trial-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ booking_id: id }) })
      const j = await r.json().catch(() => ({}))
      if (j.state === 'confirmed' || j.state === 'released') { await fetchAll({ progress: false }); return }
      // Paid by bank transfer and still clearing: nothing to count down to.
      if (j.state === 'open' && !j.expiresAt) trialCheckedAt.current.set(id, Infinity)
    } catch { /* the next tick past the hold tries again */ }
    finally {
      if (first) setTrialSynced(prev => new Set(prev).add(id))
    }
  }
  useEffect(() => {
    const pend = upcomingBookings.filter(b => b.status === 'pending_payment')
    for (const b of pend) if (!trialCheckedAt.current.has(b.id)) syncTrial(b.id)
    const timed = pend.filter(b => b.pending_expires_at)
    if (timed.length === 0) return
    // Watched every second without re-rendering anything: when a hold runs
    // out, Stripe is asked again (and every 15s after, until it answers).
    const iv = setInterval(() => {
      const n = Date.now()
      for (const b of timed) {
        const last = trialCheckedAt.current.get(b.id)
        if (last === undefined) continue
        const ends = new Date(b.pending_expires_at!).getTime()
        if (n >= ends && last < ends && n - last > 3000) syncTrial(b.id)
        else if (n >= ends && last >= ends && n - last > 15000) syncTrial(b.id)
      }
    }, 1000)
    return () => clearInterval(iv)
  }, [upcomingBookings])
  /* Back from paying for the Swim Assessment (Stripe returns to
     ?trial=success or ?trial=cancelled): say so, with the lesson, instead of
     a page that looks as it did before (50-role test, 2026-11-05). */
  const trialReturn = useRef<string | null>(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('trial') : null)
  const [trialMsg, setTrialMsg] = useState<string | null>(null)
  // Payment not finished: the held time can still be paid for from here
  // (14-role test 2, J33).
  const [trialUnpaid, setTrialUnpaid] = useState<Booking | null>(null)
  const [bookingsErr, setBookingsErr] = useState(false)
  // The family itself could not be read (no connection): see fetchAll.
  const [familyErr, setFamilyErr] = useState(false)
  const [trialPayErr, setTrialPayErr] = useState('')
  useEffect(() => {
    const how = trialReturn.current
    if (!how || loading) return
    trialReturn.current = null
    try { const u = new URL(window.location.href); u.searchParams.delete('trial'); window.history.replaceState(null, '', u.toString()) } catch {}
    if (how !== 'success') {
      const held = upcomingBookings.find(x => x.is_trial && x.status === 'pending_payment' && x.pending_expires_at && new Date(x.pending_expires_at).getTime() > Date.now())
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (held) setTrialUnpaid(held); else setTrialMsg(t('dash.trial.released'))
      return
    }
    const b = upcomingBookings.find(x => x.is_trial)
    setTrialMsg(b ? t('dash.trial.paid', {
      name: b.student_name || '',
      when: fmtDate(new Date(b.session_date + 'T12:00:00Z'), intlOf(locale), { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' ' + formatTime(b.start_time),
      coach: b.coach_name || '',
    }) : t('dash.trial.paidPlain'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, upcomingBookings])
  // Back from a payment page opened over the page (the app's browser sheet):
  // the held assessment, the points and the Swim Team read again.
  useEffect(() => {
    const on = () => { fetchAll({ progress: false }) }
    window.addEventListener(PAY_RETURN_EVENT, on)
    return () => window.removeEventListener(PAY_RETURN_EVENT, on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /** Opens Stripe for an assessment held for payment; the error to show if it cannot. */
  async function payPending(id: string): Promise<string> {
    try {
      const res = await fetch('/api/bookings/pending-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'link', booking_id: id }) })
      const j = await res.json().catch(() => ({}))
      if (res.ok && j.url) { await openPayment(j.url); return '' }
      return errText(j.error, 'dash.pend.linkFailed')
    } catch { return t('dash.pend.network') }
  }
  /* Once a minute: the check-in window and the 24-hour cancel line are read
     from the clock at render and rely on this to move on time. The countdowns
     tick by themselves (Countdown); the whole page used to re-render every
     second while any lesson carried an expiry time -- which a paid assessment
     kept until the day of the lesson (found 2026-10-08). */
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    // LA time, not the device clock (found 2026-10-05).
    const hour = Math.floor(getNowMinutesLA() / 60)
    if (hour < 12) setGreeting('morning')
    else if (hour < 17) setGreeting('afternoon')
    else setGreeting('evening')
  }, [])

  /* The coach's note is read in the site's language, and so are the assessment
     and monthly reports, so a language switch has to reload them -- without it
     a parent who switches keeps the text they already had until a full reload.
     That used to be done by re-running ALL of fetchAll on every language change
     (and the page mounts in English and then switches, so every visit loaded
     everything twice). Now fetchAll runs once, and a language change reloads
     only the language-dependent parts (found 2026-10-05). */
  useEffect(() => { fetchAll() }, [])
  /* A tab left open in the background -- a phone keeps one for days -- showed
     yesterday's lessons as upcoming with their Cancel buttons, and none of
     today's bookings, invitations or vouchers (found 2026-10-08). Everything
     is read again when the page comes back to the front after five minutes
     or on another day, and when the day turns while it is open; the lesson
     list alone when a lesson on it has ended. */
  const refreshRef = useRef<(full: boolean) => void>(() => {})
  /* In the app's pager this page stays loaded while the family is on
     another tab -- where they may have just booked or cancelled. Coming back
     to it reads everything again, quietly (what it showed stays until the
     answer is in). */
  const wasActive = useRef(panel?.active ?? true)
  useEffect(() => {
    const now = panel?.active ?? true
    if (now && !wasActive.current) refreshRef.current(true)
    wasActive.current = now
  }, [panel?.active])
  // Pull-down in the app, and the connection coming back (lib/refresh).
  useOnRefresh(() => refreshRef.current(true), panel?.active ?? true)
  useEffect(() => {
    refreshRef.current = (full: boolean) => {
      fetchAll({ progress: full })
      if (full) { loadVouchers(); loadFixedClasses() }
    }
  })
  useEffect(() => {
    const check = () => {
      const l = lastLoad.current
      if (!l || document.visibilityState !== 'visible') return
      if (getTodayLA() !== l.day || Date.now() - l.at > 5 * 60000) refreshRef.current(true)
    }
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) check() }
    // The assistant cancelled a lesson or held an assessment from the chat
    // over this page (found 2026-10-08): the lesson stayed listed with its
    // Cancel button, and the balance stayed old, until a reload.
    const onAccount = () => { refreshRef.current(false); loadVouchers(); loadFixedClasses() }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', onShow)
    window.addEventListener(ACCOUNT_CHANGED_EVENT, onAccount)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, onAccount)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const l = lastLoad.current
    if (!l || document.visibilityState !== 'visible') return
    if (getTodayLA() !== l.day) { refreshRef.current(true); return }
    const nowMin = getNowMinutesLA()
    const ended = upcomingBookings.some(b => {
      if (b.session_date !== l.day || !b.end_time) return false
      const [eh, em] = b.end_time.split(':').map(Number)
      return eh * 60 + em <= nowMin
    })
    if (ended) refreshRef.current(false)
  }, [now])
  const langSeen = useRef(false)
  useEffect(() => {
    // The first run is the mount; fetchAll already loads both.
    if (!langSeen.current) { langSeen.current = true; return }
    loadAssessments()
    loadMonthlyReports()
  }, [dataLang])
  /* The language the progress map's notes are in. Whenever it differs from the
     page's -- a switch, or a fetchAll that read the language just before one --
     the notes (and the "Swim Assessment" label) are re-read in the new one. */
  const [notesLang, setNotesLang] = useState<Locale | null>(null)
  const relocSeq = useRef(0)
  async function relocalizeNotes(lang: Locale) {
    const seq = ++relocSeq.current
    // Only records that carry a note have a real lesson_key to look up.
    const keys = new Set<string>()
    for (const p of Object.values(studentProgressMap)) for (const r of p.records) if (r.note && r.lesson_key) keys.add(r.lesson_key)
    const noteByKey: Record<string, string> = {}
    if (keys.size > 0) {
      // In batches, like the first read (found 2026-10-08).
      const { data: notes, error } = await allRowsIn([...keys], c => supabase.from('lesson_notes')
        .select('id, student_id, lesson_key, language, note').in('lesson_key', c).eq('status', 'approved').order('id'))
      if (error) return
      for (const n of (notes as any[]) || []) noteByKey[`${n.student_id}|${n.lesson_key}`] = n.note || ''
      const foreignIds = ((notes as any[]) || []).filter(n => n.language !== lang).map(n => n.id)
      if (foreignIds.length > 0) {
        const { data: trans, error: tErr } = await allRowsIn(foreignIds, c => supabase.from('lesson_note_translations')
          .select('lesson_note_id, text').in('lesson_note_id', c).eq('language', lang).order('lesson_note_id'))
        if (tErr) return
        const keyById: Record<string, string> = {}
        for (const n of (notes as any[]) || []) keyById[n.id] = `${n.student_id}|${n.lesson_key}`
        for (const x of (trans as any[]) || []) { const k = keyById[x.lesson_note_id]; if (k && x.text) noteByKey[k] = x.text }
      }
    }
    if (seq !== relocSeq.current) return
    const tl = getT(lang)
    setStudentProgressMap(prev => {
      const out: Record<string, StudentProgress> = {}
      for (const [sid, p] of Object.entries(prev)) {
        out[sid] = { ...p, records: p.records.map(r => {
          const k = r.lesson_key ? `${sid}|${r.lesson_key}` : ''
          return { ...r, note: k && k in noteByKey ? noteByKey[k] : r.note, course_name: r.is_trial ? tl('common.assessment') : r.course_name }
        }) }
      }
      return out
    })
    setNotesLang(lang)
  }
  useEffect(() => {
    if (notesLang && notesLang !== dataLang) relocalizeNotes(dataLang)
  }, [dataLang, notesLang])

  /* Only the newest fetchAll may write. The page mounts in English and then
     switches to the reader's language, so two runs are always in flight, and
     whichever finished LAST won: a Chinese-reading parent was sometimes shown
     the English translation of a Chinese note (CC, 2026-09-14). A run that
     has been overtaken now drops its results.

     The progress part (scores, notes, the learning map) has its own sequence:
     a lessons-only run after an action must not throw away the progress a
     full run is still reading. */
  const fetchSeq = useRef(0)
  const progressSeq = useRef(0)
  // When the last full read finished, and on which school day: a tab left in
  // the background is read again when it comes back (see below).
  const lastLoad = useRef<{ at: number; day: string } | null>(null)

  /* progress: false after an action -- a cancel, an accepted invitation, a
     check-in. The lessons, the invitations and the balance change; the
     swimmers' scores and the coaches' notes do not, and every report ever
     written was being read again on each tap (found 2026-10-08). */
  async function fetchAll(opts: { progress?: boolean } = {}) {
    const withProgress = opts.progress !== false
    const seq = ++fetchSeq.current
    const pseq = withProgress ? ++progressSeq.current : 0
    const latest = () => seq === fetchSeq.current
    const progLatest = () => withProgress && pseq === progressSeq.current
    loadWallet()
    if (withProgress) { loadAssessments(); loadMonthlyReports(); loadTeam() }
    // The session this browser already holds. getUser() asked the auth server
    // again on every load, on top of the bar and the chat asking (found
    // 2026-10-08). The proxy has already checked the sign-in for /dashboard,
    // and the database limits every read below to this family either way.
    const who = await signedInUser(supabase)
    const user = who.user
    // A read that did not arrive is not "signed out" (20-role test,
    // 2026-12-01: a weak signal sent a signed-in family to the login page).
    // What the page already shows stays; with nothing yet it says so.
    const unreachable = () => { setFamilyErr(true); setLoading(false) }
    if (who.failed) { unreachable(); return }
    // Both of these used to be a bare `return`, which left loading at true and
    // the page on its spinner for ever. A coach or an admin who follows a link
    // here -- or anyone whose session has expired -- just watched it turn.
    if (!user) { router.replace('/login'); return }

    const [fam, role] = await Promise.all([findFamily(supabase, user.id), myFamilyRole(supabase)])
    if (fam.failed) { unreachable(); return }
    const familyId = fam.id
    const { data: parentData, error: parentErr } = familyId
      ? await supabase.from('parents').select(PARENT_COLS).eq('id', familyId).single()
      : { data: null, error: null }
    if (parentErr) { unreachable(); return }
    if (!parentData) {
      const { data: admin, error: aErr } = await supabase
        .from('admins').select('id').eq('auth_user_id', user.id).maybeSingle()
      if (admin) { router.replace('/admin'); return }
      const { data: coach, error: cErr } = await supabase
        .from('coaches').select('id, is_active').eq('auth_user_id', user.id).maybeSingle()
      // An inactive coach goes to the PIN page (which signs them out), not
      // to /coach, which sends them back here.
      if (coach) { router.replace(coach.is_active ? '/coach' : '/coach-login?inactive=1'); return }
      if (aErr || cErr) { unreachable(); return }
      router.replace('/login')
      return
    }
    setFamilyErr(false)
    // A second guardian (owner, 2026-10-22) is greeted by their own name,
    // kept on their login; everything else on the page is the family's.
    const familyFirst = String(parentData.first_name || '')
    if (parentData.auth_user_id && parentData.auth_user_id !== user.id && user.user_metadata?.first_name) {
      parentData.first_name = String(user.user_metadata.first_name)
    }
    if (latest()) { setViewer(role === 'viewer'); setMainName(familyFirst); setParent(parentData) }

    const today = getTodayLA()
    if (withProgress) lastLoad.current = { at: Date.now(), day: today }
    // Expired invitations and moves are the cleanup job's to clear: it also
    // writes to both families. The page used to delete and clear them itself
    // from the browser, which pre-empted those emails and needed the browser
    // to hold write access to bookings (found 2026-10-08). They are left out
    // of the lists below instead.
    const nowIso = new Date().toISOString()

    /* The swimmers first, on their own: the progress reads hang off them and
       start as soon as they arrive, beside the bookings rather than after. */
    const studsP = Promise.resolve(supabase.from('students').select(STUDENT_COLS).eq('parent_id', parentData.id).eq('is_active', true).order('sort_order'))
    const histPromise: Promise<{ data: any[] | null }> | null = withProgress
      ? studsP.then(async ({ data }): Promise<{ data: any[] | null }> => {
          const ids = (data || []).map((s: Student) => s.id)
          if (ids.length === 0) return { data: [] }
          /* Every approved record, a page at a time: past 1,000 rows the API
             quietly dropped the oldest, and skills last practised a level ago
             fell back to 0% (found 2026-10-08). id keeps the pages from
             overlapping. */
          return await allRows(() => supabase.from('progress_history')
            .select('student_id, session_date, snapshot, lesson_key, class_session_id, reviewed_at')
            .in('student_id', ids)
            .eq('status', 'approved')
            .order('session_date', { ascending: false })
            .order('id', { ascending: true }))
        })
      : null
    /* The curriculum for these swimmers' levels depends on nothing the history
       reads produce, so it is chained straight onto the swimmers and runs
       beside them instead of queueing behind. */
    const levelSkillsPromise: Promise<{ levelIdMap: Record<string, string>; skRows: SkillRow[] }> | null = withProgress
      ? studsP.then(async ({ data }) => {
          const levelIdMap: Record<string, string> = {}
          const nums = [...new Set((data || []).map((s: Student) => s.current_level).filter(Boolean))]
          if (nums.length === 0) return { levelIdMap, skRows: [] }
          const { data: levRows } = await supabase.from('levels').select('id, level_number').in('level_number', nums)
          for (const l of levRows || []) levelIdMap[String(l.level_number)] = l.id
          const ids = Object.values(levelIdMap)
          if (ids.length === 0) return { levelIdMap, skRows: [] }
          const { data: skRows } = await supabase
            .from('skills').select('id, name, sort_order, level_id, stage')
            .in('level_id', ids).order('sort_order')
          return { levelIdMap, skRows: (skRows || []) as SkillRow[] }
        })
      : null

    /* Every booking the family has, past and future, read a page at a time
       (lib/db-paging). One request stops at 1,000 rows without a word, and
       oldest-first meant the rows it dropped were the newest -- every upcoming
       lesson, with its cancel and reschedule buttons (found 2026-10-05). The
       id tiebreak makes the order unique, which paging needs; created_at
       first keeps the booking order the cards below were written for. */
    const [{ data: studs }, { data: rawBookings, error: bookErr }, { data: pendingRaw }] = await Promise.all([
      studsP,
      allRows(() => supabase.from('bookings')
        .select('id, status, student_id, points_charged, is_trial, class_session_id, partner_booking_id, pending_action, pending_new_session_id, pending_expires_at, lesson_group_id, fixed_class_id, voucher_id')
        .eq('parent_id', parentData.id)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })),
      supabase.from('bookings')
        .select('id, student_id, pending_expires_at, partner_parent_id, class_session_id, lesson_group_id')
        .eq('parent_id', parentData.id)
        .eq('status', 'pending_partner')
        .eq('pending_action', 'confirm')
        .gt('pending_expires_at', nowIso),
    ])

    // Check-ins need only the booking ids, so they are asked for now, beside
    // the sessions. A GET per 100 ids: every booking id in one URL grows with
    // the family's history until the request is too long to send.
    const bookingIdsEarly = (rawBookings || []).map((b: any) => b.id)
    const attendanceChunks: string[][] = []
    for (let i = 0; i < bookingIdsEarly.length; i += 100) attendanceChunks.push(bookingIdsEarly.slice(i, i + 100))
    const attendancePromise: Promise<(Response | null)[]> = Promise.all(attendanceChunks.map(ids =>
      fetch('/api/parent/attendance?booking_ids=' + ids.join(',')).catch(() => null)))

    // Query class_sessions and students separately
    const sessionIds = [...new Set((rawBookings || []).map((b: any) => b.class_session_id).filter(Boolean))] as string[]
    const studentIds = [...new Set((rawBookings || []).map((b: any) => b.student_id).filter(Boolean))] as string[]

    const newSessionIds = [...new Set((rawBookings || [])
      .filter((b: any) => b.pending_new_session_id)
      .map((b: any) => b.pending_new_session_id)
      .filter(Boolean))] as string[]
    const pendingSessionIds = [...new Set((pendingRaw || []).map((b: any) => b.class_session_id).filter(Boolean))]
    const pendingStudentIds = [...new Set((pendingRaw || []).map((b: any) => b.student_id).filter(Boolean))]

    // Chunked: the whole history's session ids in one .in() is past what the
    // API takes, and a failed read here left sessionMap empty -- which hides
    // every lesson, past and upcoming (found 2026-10-05).
    const [{ data: sessionsData, error: sessErr }, { data: studentsData }, { data: newSessionsData, error: newSessErr }, { data: pSessions }, { data: pStudents }] = await Promise.all([
      sessionIds.length > 0
        ? allRowsIn(sessionIds, chunk => supabase.from('class_sessions').select('id, session_date, start_time, end_time, level_min, level_max, location_id, course_types(id, name, slug), coaches(first_name)').in('id', chunk).order('id'))
        : Promise.resolve({ data: [], error: null }),
      studentIds.length > 0
        ? allRowsIn(studentIds, chunk => supabase.from('students').select('id, full_name').in('id', chunk).order('id'))
        : Promise.resolve({ data: [], error: null }),
      newSessionIds.length > 0
        ? allRowsIn(newSessionIds, chunk => supabase.from('class_sessions').select('id, session_date, start_time, end_time, level_min, level_max, location_id, course_types(id, name, slug), coaches(first_name)').in('id', chunk).order('id'))
        : Promise.resolve({ data: [], error: null }),
      pendingSessionIds.length > 0
        ? supabase.from('class_sessions').select('id, session_date, start_time, end_time, location_id, course_types(id, name, slug), coaches(first_name)').in('id', pendingSessionIds)
        : Promise.resolve({ data: [], error: null }),
      pendingStudentIds.length > 0
        ? supabase.from('students').select('id, full_name').in('id', pendingStudentIds)
        : Promise.resolve({ data: [], error: null }),
    ])

    const sessionMap: Record<string, any> = {}
    for (const s of sessionsData || []) {
      const ct = Array.isArray((s as any).course_types) ? (s as any).course_types[0] : (s as any).course_types
      const coach = Array.isArray((s as any).coaches) ? (s as any).coaches[0] : (s as any).coaches
      sessionMap[(s as any).id] = { ...(s as any), ct, coach }
    }
    const studentMap: Record<string, any> = {}
    for (const s of studentsData || []) { studentMap[(s as any).id] = s }

    // Merge pending-reschedule target sessions (fetched in the Promise.all above)
    for (const s of newSessionsData || []) {
      const ct = Array.isArray((s as any).course_types) ? (s as any).course_types[0] : (s as any).course_types
      const coach = Array.isArray((s as any).coaches) ? (s as any).coaches[0] : (s as any).coaches
      sessionMap[(s as any).id] = { ...(s as any), ct, coach }
    }

    if (latest()) setStudents(studs || [])

    // pendingRaw / pSessions / pStudents fetched in the Promise.all batches above

    // Early-start independent fetches (awaited later where needed).
    // Promise.resolve() forces lazy supabase builders to fire immediately.
    // 1-on-2 sessions only: the partner's name is shown for nothing else, and
    // sending every session asked the server about group classmates too.
    const on2IdsEarly = [...new Set((rawBookings || [])
      .filter((b: any) => b.status !== 'cancelled' && sessionMap[b.class_session_id]?.ct?.slug === '1on2')
      .map((b: any) => b.class_session_id)
      .filter(Boolean))]
    const partnerPromise: Promise<Response | null> = (on2IdsEarly.length > 0 && parentData?.id)
      ? fetch('/api/bookings/session-partners', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_ids: on2IdsEarly, parent_id: parentData.id }),
        }).catch(() => null)
      : Promise.resolve(null)
    const pSessionMap: Record<string, any> = {}
    for (const s of pSessions || []) {
      const ct = Array.isArray((s as any).course_types) ? (s as any).course_types[0] : (s as any).course_types
      const coach = Array.isArray((s as any).coaches) ? (s as any).coaches[0] : (s as any).coaches
      pSessionMap[(s as any).id] = { ...(s as any), course_types: ct, coaches: coach }
    }
    const pStudentMap: Record<string, any> = {}
    for (const s of pStudents || []) { pStudentMap[(s as any).id] = s }

    const studentOrder: Record<string, number> = {}
    ;(studs || []).forEach((s: any, i: number) => { studentOrder[s.id] = i })
    if (latest()) setPendingPartnerBookings((pendingRaw || []).map((b: any) => ({
      ...b,
      class_sessions: pSessionMap[b.class_session_id] || null,
      students: pStudentMap[b.student_id] || null,
    })).sort((a: any, b: any) => {
      const oa = studentOrder[a.student_id] ?? 999
      const ob = studentOrder[b.student_id] ?? 999
      if (oa !== ob) return oa - ob
      const ka = (a.class_sessions?.session_date || '') + (a.class_sessions?.start_time || '')
      const kb = (b.class_sessions?.session_date || '') + (b.class_sessions?.start_time || '')
      return ka.localeCompare(kb)
    }))

    // Fetch partner student names for 1-on-2 sessions (early-started above)
    try {
      const partnerRes = await partnerPromise
      if (partnerRes && partnerRes.ok) {
        const { partners } = await partnerRes.json()
        for (const b of rawBookings || []) {
          if (partners[b.class_session_id]) {
            (b as any)._partner_student_name = partners[b.class_session_id]
          }
        }
        // An invitation names who it would be with: a family linked to more
        // than one other could not tell from the card, and had 15 minutes to
        // find out from the email (found 2026-10-15). The invitee's row is
        // linked to the inviter's, so the same answer covers it.
        if (latest() && (pendingRaw || []).some((b: { class_session_id: string | null }) => !!b.class_session_id && !!partners[b.class_session_id])) {
          setPendingPartnerBookings(prev => prev.map(p => partners[p.class_session_id] ? { ...p, _partner_student_name: partners[p.class_session_id] } : p))
        }
      }
    } catch {}

    // A move request that has run out is no request (found 2026-10-08): the
    // cleanup job clears it and tells both families, up to 15 minutes later,
    // and until then the lesson showed "awaiting reply" with Accept / Decline
    // the server refuses, in place of its own Reschedule / Cancel. The row is
    // left for the job; the card reads as the lesson it still is.
    const moveLapsed = (b: { pending_action?: string | null; pending_expires_at?: string | null }) => (b.pending_action === 'reschedule' || b.pending_action === 'reschedule_initiator')
      && !!b.pending_expires_at && new Date(b.pending_expires_at).getTime() <= Date.parse(nowIso)
    const parseBookings = (data: any[]): Booking[] =>
      (data || []).map((row: any) => {
        const b = moveLapsed(row) ? { ...row, pending_action: null, pending_new_session_id: null, pending_expires_at: null } : row
        const cs = sessionMap[b.class_session_id]
        return {
          id: b.id,
          status: b.status,
          session_date: cs?.session_date,
          start_time: cs?.start_time,
          end_time: cs?.end_time,
          course_name: cs?.ct?.name,
          course_type_id: cs?.ct?.id,
          level_min: cs?.level_min ?? null, level_max: cs?.level_max ?? null,
          coach_name: cs?.coach?.first_name,
          student_name: studentMap[b.student_id]?.full_name ? ((cs?.ct?.slug === '1on2' && b._partner_student_name) ? studentMap[b.student_id].full_name + ', ' + b._partner_student_name : studentMap[b.student_id].full_name) : undefined,
          points_charged: b.points_charged,
          lesson_group_id: b.lesson_group_id,
          course_slug: cs?.ct?.slug,
          student_id: b.student_id,
          is_trial: b.is_trial,
          pending_action: b.pending_action,
          pending_new_session_id: b.pending_new_session_id,
          partner_booking_id: b.partner_booking_id,
          pending_expires_at: b.pending_expires_at,
          new_session_date: b.pending_new_session_id ? sessionMap[b.pending_new_session_id]?.session_date : undefined,
          new_start_time: b.pending_new_session_id ? sessionMap[b.pending_new_session_id]?.start_time : undefined,
          new_end_time: b.pending_new_session_id ? sessionMap[b.pending_new_session_id]?.end_time : undefined,
          new_coach_name: b.pending_new_session_id ? sessionMap[b.pending_new_session_id]?.coach?.first_name : undefined,
          fixed_class_id: b.fixed_class_id ?? null,
          voucher_id: b.voucher_id ?? null,
          location_id: cs?.location_id ?? null,
          new_location_id: b.pending_new_session_id ? sessionMap[b.pending_new_session_id]?.location_id ?? null : null,
        }
      }).filter(b => b.session_date)

    // Merge same session into one card (same-account 1-on-2)
    const mergeBySession = (bookings: Booking[]): Booking[] => {
      const map: Record<string, Booking> = {}
      const result: Booking[] = []
      for (const b of bookings) {
        // Cross-account 1-on-2 (has partner_booking_id): keep as-is, no merge
        if (b.partner_booking_id || b.pending_action) {
          result.push(b)
          continue
        }
        const raw = (rawBookings || []).find((r: any) => r.id === b.id)
        const sid = raw?.class_session_id || b.id
        if (map[sid]) {
          const base = map[sid]
          const grp = base._group || [base]
          const newName = b.student_name && !base.student_name?.includes(b.student_name) ? base.student_name + ', ' + b.student_name : base.student_name
          map[sid] = { ...base, student_name: newName, _group: [...grp, b] }
        } else {
          map[sid] = b
        }
      }
      // Same order on every card: the rows arrive in booking order, so one
      // sibling 1-on-2 listed NN first and the next one CC first.
      const sortedGroups = Object.values(map).map(b => {
        if (!b._group) return b
        const g = [...b._group].sort((x, y) => (x.student_name || '').localeCompare(y.student_name || ''))
        return { ...g[0], student_name: g.map(x => x.student_name).filter(Boolean).join(', '), _group: g }
      })
      return [...result, ...sortedGroups]
    }
    const nowMinutesLA = getNowMinutesLA()
    const isLessonPast = (b: Booking) => {
      if (b.session_date < today) return true
      if (b.session_date > today) return false
      // Today: check whether the lesson end time has passed
      const [eh, em] = b.end_time.split(':').map(Number)
      return (eh * 60 + em) <= nowMinutesLA
    }
    // Two linked halves are one 60-minute lesson to the family: show one card
    // spanning both, keeping the first half's id so actions hit the whole group.
    const mergeHours = (bookings: Booking[]): Booking[] => {
      const byGroup: Record<string, Booking[]> = {}
      const out: Booking[] = []
      for (const b of bookings) {
        if (!b.lesson_group_id) { out.push(b); continue }
        // Per child: the past list is not merged per session, so a sibling
        // 1-on-2 hour arrives as four rows, and keying on the group alone
        // folded both children into the first one's card.
        const k = b.lesson_group_id + '|' + (b._group ? 'both' : (b.student_id || ''))
        ;(byGroup[k] ||= []).push(b)
      }
      for (const halves of Object.values(byGroup)) {
        if (halves.length === 1) { out.push(halves[0]); continue }
        const sorted = [...halves].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
        const first = sorted[0], last = sorted[sorted.length - 1]
        const coaches = [...new Set(sorted.map(h => h.coach_name).filter(Boolean))]
        // A sibling 1-on-2 hour arrives here already merged per half (one card
        // per half holding both children), so each child's line has to span
        // both halves too -- it showed the first half's 30 minutes only.
        const lastG = last._group || [last]
        const grp = first._group?.map(m => {
          const twin = lastG.find(x => x.student_id === m.student_id)
          return { ...m, end_time: twin?.end_time || last.end_time, coach_name: coaches.join(' → '), _hour: true }
        })
        out.push({ ...first, ...(grp ? { _group: grp } : {}), end_time: last.end_time, coach_name: coaches.join(' → '), _hour: true })
      }
      return out
    }

    // An invitation that has run out waits for the cleanup job, which removes
    // it and tells both families; it is not shown meanwhile. (A lapsed move
    // request is dropped in parseBookings, keeping the lesson.)
    const lapsed = (b: Booking) => b.status === 'pending_partner' && !!b.pending_expires_at && new Date(b.pending_expires_at).getTime() <= Date.parse(nowIso)
    const allUpcoming = mergeHours(mergeBySession(parseBookings(rawBookings || []).filter(b => !isLessonPast(b) && !lapsed(b))))
    const allPast = mergeHours(parseBookings(rawBookings || []).filter(b => isLessonPast(b)))

    // Fetch attendance for ALL bookings (incl. today's) so Upcoming cards can show check-in status
    let checkedInSet = new Set<string>()
    {
      for (const res of await attendancePromise) {
        const json = res ? await res.json().catch(() => ({ checkedInBookingIds: [] })) : { checkedInBookingIds: [] }
        for (const id of (json.checkedInBookingIds || [])) {
          checkedInSet.add(id)
        }
      }
    }

    // Each child of a merged card carries its own check-in, so a checked-in
    // sibling's row stops offering Cancel (found 2026-10-07).
    for (const b of allUpcoming) for (const m of b._group || []) m.checked_in = checkedInSet.has(m.id)
    // A merged card reads "checked in" only when every child on it is: its id
    // is the first child's booking, so one sibling's scan used to tick the
    // whole card (found 2026-10-15). Each child's row carries its own mark.
    const cardIn = (b: Booking) => {
      if (!b._group) return checkedInSet.has(b.id)
      const live = b._group.filter(m => m.status !== 'cancelled')
      return live.length > 0 && live.every(m => m.checked_in)
    }
    /* A failed read is not an empty schedule (14-role test 2, J12): the
       lessons already shown stay, and the schedule says it could not load. */
    const readFailed = !!(bookErr || sessErr || newSessErr)
    if (latest()) setBookingsErr(readFailed)
    if (latest() && !readFailed) setUpcomingBookings(allUpcoming.map(b => ({ ...b, checked_in: cardIn(b) })).sort((a, b) => a.session_date.localeCompare(b.session_date) || (a.start_time || '').localeCompare(b.start_time || '')))

    const allPastWithCheckin = allPast.map(b => ({ ...b, checked_in: checkedInSet.has(b.id) }))
    // No display cap: the history list already paginates at 10 per page, and the
    // Month view reads this same array — capping it made older months lose lessons.
    if (latest() && !readFailed) setPastBookings(allPastWithCheckin.sort((a, b) => b.session_date.localeCompare(a.session_date) || (b.start_time || '').localeCompare(a.start_time || '')))
    if (!withProgress || !histPromise || !levelSkillsPromise) return
    // The language this progress map's notes and "Swim Assessment" label are
    // in, read now (not from this run's render closure). notesLang records it
    // so relocalizeNotes can catch up if the language changed meanwhile.
    const progLang: Locale = localeRef.current
    const tProg = getT(progLang)
    const { data: histRows } = await histPromise

    // Group all records by student
    const allByStudent: Record<string, { session_date: string; snapshot: Record<string, number>; lesson_key: string | null; class_session_id: string | null; reviewed_at: string | null }[]> = {}
    for (const row of histRows || []) {
      const sid = row.student_id
      if (!allByStudent[sid]) allByStudent[sid] = []
      allByStudent[sid].push({
        session_date: row.session_date,
        snapshot: row.snapshot || {},
        lesson_key: row.lesson_key || null,
        class_session_id: row.class_session_id || null,
        reviewed_at: row.reviewed_at || null,
      })
    }

    /* Names, levels and stages of every skill a record holds. The swimmers'
       current levels come with the curriculum read above; a skill recorded at
       another level -- before a level-up, or an assessment scored at one level
       and placed at another -- is looked up beside the notes below rather than
       after them. */
    const allSkillIds = [...new Set((histRows || []).flatMap(r => Object.keys(r.snapshot || {})))]
    const skillsReady = levelSkillsPromise.then(async ({ levelIdMap, skRows }) => {
      const known = new Set(skRows.map(sk => sk.id))
      const missing = allSkillIds.filter(id => !known.has(id))
      const { data: extra } = missing.length > 0
        ? await supabase.from('skills').select('id, name, sort_order, level_id, stage').in('id', missing)
        : { data: [] }
      return { levelIdMap, skRows, extraRows: (extra || []) as SkillRow[] }
    })

    // What lesson each record belongs to, and what the coach said about it.
    // Keyed on lesson_key so an hour lesson is one entry and two lessons on the
    // same day stay apart - a date alone cannot tell them apart.
    const lessonInfo: Record<string, { start_time: string; course_name: string; course_type_id: string; minutes: number }> = {}
    const noteByKey: Record<string, string> = {}
    const histSessionIds = [...new Set((histRows || []).map(r => r.class_session_id).filter(Boolean))]
    const histLessonKeys = [...new Set((histRows || []).map(r => r.lesson_key).filter(Boolean))]
    /* These two reads share no data, and the translations only need the notes.
       Issued one after another they cost three round trips before the progress
       panel could render; issued together they cost two. */
    /* In batches of IN_CHUNK ids: two years of lessons is more ids than one
       URL carries, and one refused read blanked every lesson's time, course
       and note at once (found 2026-10-08). */
    const [hSessionsRes, hNotesRes, hTrialRes] = await Promise.all([
      histSessionIds.length > 0
        ? allRowsIn(histSessionIds, c => supabase.from('class_sessions').select('id, start_time, course_types(id, name)').in('id', c).order('id'))
        : Promise.resolve({ data: null }),
      histLessonKeys.length > 0
        ? allRowsIn(histLessonKeys, c => supabase.from('lesson_notes').select('id, student_id, lesson_key, language, note').in('lesson_key', c).eq('status', 'approved').order('id'))
        : Promise.resolve({ data: null }),
      // Which of these lessons were a Swim Assessment. It sits in an ordinary
      // 1-on-1 slot, so the session's course alone reads "1-on-1 Private".
      histSessionIds.length > 0
        ? allRowsIn(histSessionIds, c => supabase.from('bookings').select('student_id, class_session_id').in('class_session_id', c).eq('is_trial', true).order('id'))
        : Promise.resolve({ data: null }),
    ])
    const trialLesson = new Set(((hTrialRes.data as any[] | null) || []).map((b: any) => `${b.student_id}|${b.class_session_id}`))
    {
      const hSessions = hSessionsRes.data as any[] | null
      for (const cs of hSessions || []) {
        const ct = Array.isArray(cs.course_types) ? cs.course_types[0] : cs.course_types
        lessonInfo[cs.id] = {
          start_time: cs.start_time || '',
          course_name: ct?.name || '',
          course_type_id: ct?.id || '',
          minutes: 30,
        }
      }
    }
    {
      const hNotes = hNotesRes.data as any[] | null
      /* Keyed by swimmer AND lesson. Two siblings in the same 1-on-2 share the
         lesson key, and a key on the lesson alone handed both of them
         whichever sibling's note happened to load last. */
      for (const n of hNotes || []) noteByKey[`${n.student_id}|${n.lesson_key}`] = n.note || ''

      /* The note is read in whatever language the family is reading the SITE
         in. Keying it off the account setting alone meant a parent could
         switch the page to English and still be handed a Chinese note, which
         reads as broken however deliberate it was. Every approved note is
         translated into all three of en / zh-Hant / zh-Hans on approval, and
         those are exactly the site's three locales, so the lookup always has
         something to find. The account setting stays as the fallback -- it is
         what a family who never touches the site switcher gets -- and a
         missing translation still falls through to the original. */
      const wantLang = progLang || parentData.preferred_language || 'en'
      const foreignIds = (hNotes || []).filter(n => n.language !== wantLang).map(n => n.id)
      if (foreignIds.length > 0) {
        const { data: hTrans } = await allRowsIn(foreignIds, c => supabase
          .from('lesson_note_translations')
          .select('lesson_note_id, text')
          .in('lesson_note_id', c)
          .eq('language', wantLang)
          .order('lesson_note_id'))
        const keyById: Record<string, string> = {}
        for (const n of hNotes || []) keyById[n.id] = `${n.student_id}|${n.lesson_key}`
        for (const tr of hTrans || []) {
          const k = keyById[tr.lesson_note_id]
          if (k && tr.text) noteByKey[k] = tr.text
        }
      }
    }

    const { levelIdMap, skRows, extraRows } = await skillsReady
    const skillInfo: Record<string, SkillRow> = {}
    for (const sk of [...skRows, ...extraRows]) skillInfo[sk.id] = sk
    // levelId -> its skills, stage first, then the order inside the stage.
    // sort_order alone interleaved the three stages, so a record listed a
    // stage 3 skill above the stage 1 skills the swimmer was actually working on.
    const levelSkillsMap: Record<string, SkillRow[]> = {}
    for (const sk of skRows) (levelSkillsMap[sk.level_id] ||= []).push(sk)
    const byStage = (a: SkillRow, b: SkillRow) => (Number(a.stage) || 1) - (Number(b.stage) || 1) || a.sort_order - b.sort_order
    for (const list of Object.values(levelSkillsMap)) list.sort(byStage)

    const progressMap: Record<string, StudentProgress> = {}
    for (const [sid, hists] of Object.entries(allByStudent)) {
      const st = (studs || []).find((x: Student) => x.id === sid)
      const levelId = st?.current_level ? levelIdMap[String(st.current_level)] : undefined
      const allLevelSkills = levelId ? (levelSkillsMap[levelId] || []) : []

      // Each skill's score before each lesson, so a record can say what this
      // lesson moved (owner, 2026-12-01, 決定 15).
      const asc = [...hists].sort((a, b) => a.session_date.localeCompare(b.session_date) || String(a.reviewed_at || '').localeCompare(String(b.reviewed_at || '')))
      const running: Record<string, number> = {}
      const prevOf = new Map<(typeof hists)[number], Record<string, number>>()
      for (const h of asc) { prevOf.set(h, { ...running }); for (const [k, v] of Object.entries(h.snapshot)) running[k] = Number(v) }
      const records: ProgressRecord[] = hists.map(hist => {
        const before = prevOf.get(hist) || {}
        /* A record is shown against the level it was scored at (found
           2026-10-08). Laying every lesson over the swimmer's CURRENT level
           turned each lesson before a level-up into the new level's skills,
           all "not started", with the coach's scores gone. The level most of
           the record's scores belong to is the one it was scored at: the
           current level shows in full (unscored skills at 0), any other shows
           the skills the coach scored. */
        const ids = Object.keys(hist.snapshot)
        const tally = new Map<string, number>()
        for (const id of ids) { const l = skillInfo[id]?.level_id; if (l) tally.set(l, (tally.get(l) || 0) + 1) }
        let recLevel = levelId
        let best = 0
        for (const [l, n] of tally) if (n > best || (n === best && l === levelId)) { best = n; recLevel = l }
        const skills = allLevelSkills.length > 0 && (ids.length === 0 || recLevel === levelId)
          ? allLevelSkills.map(sk => ({
              skill_id: sk.id,
              skill_name: sk.name,
              progress_percent: hist.snapshot[sk.id] ?? 0,
              sort_order: sk.sort_order,
              prev: before[sk.id],
            }))
          : ids.map(id => ({ id, sk: skillInfo[id] }))
              .sort((a, b) => (a.sk && b.sk ? byStage(a.sk, b.sk) : a.sk ? -1 : b.sk ? 1 : 0))
              .map(({ id, sk }) => ({
                skill_id: id,
                skill_name: sk?.name || id,
                progress_percent: hist.snapshot[id],
                sort_order: sk?.sort_order ?? 999,
                prev: before[id],
              }))
        const info = hist.class_session_id ? lessonInfo[hist.class_session_id] : null
        const isTrial = !!hist.class_session_id && trialLesson.has(`${sid}|${hist.class_session_id}`)
        return {
          session_date: hist.session_date,
          reviewed_at: hist.reviewed_at,
          lesson_key: hist.lesson_key || hist.class_session_id || hist.session_date,
          start_time: info?.start_time || '',
          course_name: isTrial ? tProg('common.assessment') : (info?.course_name || ''),
          is_trial: isTrial,
          course_type_id: isTrial ? '' : (info?.course_type_id || ''),
          // An hour is two sessions but one lesson; the record is stored
          // against the first half, so its own end time would read short.
          minutes: hist.lesson_key && hist.lesson_key !== hist.class_session_id ? 60 : 30,
          note: hist.lesson_key ? (noteByKey[`${sid}|${hist.lesson_key}`] || '') : '',
          skills,
        }
      })
      // The live percentage for a skill is whatever the most recent
      // lesson that touched it recorded. Snapshots arrive newest first, so
      // the first value wins and older lessons only fill the gaps.
      const currentPct: Record<string, number> = {}
      for (const hist of hists) {
        for (const [skId, pct] of Object.entries(hist.snapshot || {})) {
          if (!(skId in currentPct)) currentPct[skId] = pct
        }
      }
      progressMap[sid] = {
        student_id: sid,
        records,
        stages: stageProgress(allLevelSkills, currentPct),
        allPercents: currentPct,
        stageSkills: allLevelSkills.map(sk => ({
          stage: Number(sk.stage) || 1,
          skill_id: sk.id,
          skill_name: sk.name,
          percent: Math.max(0, Math.min(100, currentPct[sk.id] ?? 0)),
        })),
      }
    }
    if (progLatest()) {
      setStudentProgressMap(progressMap)
      setNotesLang(progLang)
      setLoading(false)
    }
  }

  const [resActionBusy, setResActionBusy] = useState(false)
  const [resActionErr, setResActionErr] = useState<string | null>(null)
  async function confirmPartnerBooking(bookingId: string, cost?: number | null) {
    setConfirmingId(bookingId)
    try {
      const res = await fetch('/api/bookings/confirm-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partner_booking_id: bookingId }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (res.status === 402) {
            setInfoModal({ title: t('points.short.title'), message: errText(data.error, 'points.short.message'), actionLabel: t('points.card.buy'), onAction: () => { window.location.href = '/plans#buy' } })
          } else if (res.status === 409) {
            setInfoModal({ title: t('dash.partner.confirmFailTitle'), message: errText(data.error, 'dash.partner.slotGone') })
          } else {
            setInfoModal({ title: t('dash.partner.confirmFailTitle'), message: errText(data.error, 'err.generic') })
          }
          await fetchAll({ progress: false })
          setConfirmingId(null)
          return
        }
    } catch {
      // Was hard-coded English (found 2026-10-05).
      setInfoModal({ title: t('dash.partner.confirmFailTitle'), message: t('cart.err.network') })
      setConfirmingId(null)
      return
    }
    // Said, with what it took (20-role test: points went with no word).
    setDoneMsg(cost != null ? t('dash.partner.confirmed', { points: cost.toLocaleString() }) : t('dash.partner.confirmedPlain'))
    await fetchAll({ progress: false })
    setConfirmingId(null)
  }

  async function rejectPartnerBooking(bookingId: string) {
    setRejectingId(bookingId)
    /* The answer is read (found 2026-10-15): a failed decline left the
       invitation listed with nothing said. 404 means it is already gone --
       withdrawn or expired -- which is what the parent wanted, so it stays
       quiet; the reload below removes it. */
    let msg: string | null = null
    try {
      const res = await fetch('/api/bookings/reject-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_id: bookingId }),
      })
      if (res.status === 409) msg = t('err.inviteDone')
      else if (!res.ok && res.status !== 404) msg = t('err.generic')
    } catch { msg = t('dash.pend.network') }
    await fetchAll({ progress: false })
    if (msg) setNotice(msg)
    setRejectingId(null)
  }

  // The dialog's kind as the server names the outcome (ExpectedOutcome in
  // lib/bookings/cancel.ts), and back.
  const EXPECT_OF: Record<string, string> = { refund: 'refund', leave: 'leave', grace: 'grace', makeupBack: 'restore', makeupLose: 'keep' }
  const KIND_OF: Record<string, CancelKind> = { refund: 'refund', leave: 'leave', grace: 'grace', restore: 'makeupBack', keep: 'makeupLose' }
  async function cancelBooking(bookingId: string, shown?: { kind?: string; src?: Booking; points?: number | null }) {
    setCancellingId(bookingId)
    // Cancel via server API (also cancels partner booking and refunds credit).
    // The result used to be ignored: a refused cancel just left the lesson on
    // the list with no word about why.
    try {
      const res = await fetch('/api/bookings/cancel-with-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // What the dialog promised. If the lesson has crossed the 24-hour line
        // since it opened, the server refuses rather than doing something else
        // (found 2026-10-07), and the dialog comes back with the new outcome.
        body: JSON.stringify({ booking_id: bookingId, ...(shown?.kind && EXPECT_OF[shown.kind] ? { expected_outcome: EXPECT_OF[shown.kind] } : {}) }),
        signal: AbortSignal.timeout(25000),
      })
      const j = await res.json().catch(() => ({}))
      // Another child's lesson that same day, still to come: asked about in
      // the toast, never cancelled from it -- the tap opens that lesson's
      // own dialog (or its sheet, when it cannot be cancelled online).
      const src = shown?.src
      const sib = res.ok && src ? upcomingBookings.find(b => b.id !== bookingId && b.session_date === src.session_date
        && b.status === 'confirmed' && b.student_id !== src.student_id && !lessonStarted(b)
        && !(src._group || []).some(m => m.id === b.id)) : undefined
      setDoneAsk(sib ? {
        label: t('dash.toast.sibAsk', { name: (sib.student_name || '').split(/[\s,]+/)[0], time: formatTime(sib.start_time) }),
        onClick: () => {
          const late = isWithin24Hours(sib.session_date, sib.start_time) || getDaysUntil(sib.session_date) < 1
          const ck = cancelKindOf(sib, late)
          if (ck !== 'pair' && ck !== 'noGrace') openCancel(sib, late, ck, (sib.points_charged ?? 0) * (sib._hour ? 2 : 1))
          else openLesson(sib)
        },
      } : null)
      // A server failure cannot say whether it was cancelled: look first
      // (20-role test, 2026-12-01); the list below is read again either way.
      if (res.status >= 500) setNotice(t('dash.cancelUnsure'))
      else if (res.status === 409 && j.error === 'OUTCOME_CHANGED' && shown?.src && KIND_OF[j.outcome_now]) {
        const kind = KIND_OF[j.outcome_now]
        openCancel(shown.src, kind === 'grace' || kind === 'makeupLose', kind, shown.points ?? 0, true)
      } else if (!res.ok) {
        setNotice(errText(j.error, 'dash.cancelFailed'))
      } else if (j.outcome === 'voucher' && j.voucher_expires) {
        setDoneVoucher(typeof j.voucher_id === 'string' && !viewer ? j.voucher_id : null)
        setDoneSub(j.voucher_from
          ? t('dash.toast.voucherWindow', { from: shortDate(laterOf(j.voucher_from, getTodayLA())), to: shortDate(j.voucher_expires) })
          : t('dash.toast.voucherUntil', { date: shortDate(j.voucher_expires) }))
        setDoneMsg(t('dash.toast.voucher'))
      } else if (j.outcome === 'restore') {
        setDoneMsg(t('dash.cancelDone.voucherBack'))
      } else {
        // A plain cancel says so too (2026-11-04: the lesson just vanished).
        const back = Number(j.refunded ?? j.points_refunded ?? shown?.points ?? 0)
        setDoneMsg(back > 0 ? t('dash.cancelDone.points', { n: back.toLocaleString() }) : t('dash.cancelDone.plain'))
      }
    } catch { setNotice(t('dash.cancelUnsure')) }
    await fetchAll({ progress: false })
    await Promise.all([loadVouchers(), loadFixedClasses(), walletReq.current])
    setCancellingId(null)
  }

  /* 改期 goes straight to the booking page's move mode (owner, 2026-11-06,
     run-2 J65 選項 A): the "change this booking?" dialog before it changed
     nothing, and its 保留課程 read as a warning. The page says the old
     lesson stays until the new time is confirmed, and asks once at the end. */
  function goReschedule(rescheduleTarget: { id: string; slug: string; studentId: string; partnerBookingId?: string; groupId?: string | null }) {
    // A 60-minute lesson shared with another family cannot be moved online:
    // the two halves and two families have no path that moves them together
    // (found 2026-10-03: the page offered no times at all). The desk does it.
    if (rescheduleTarget.partnerBookingId && rescheduleTarget.groupId) {
      setNotice(t('err.rescheduleContact'))
      return
    }
    // Go to booking page with old booking ID; old lesson is cancelled only after new one confirms
    const partnerParam = rescheduleTarget.partnerBookingId ? `&reschedule_partner_booking_id=${rescheduleTarget.partnerBookingId}` : ''
    // A 60-minute lesson travels as a group: the booking page needs the group id
    // so the server can move both halves and ignore this lesson's own sessions.
    const groupParam = rescheduleTarget.groupId ? `&reschedule_group_id=${rescheduleTarget.groupId}` : ''
    window.location.href = `/booking?reschedule_booking_id=${rescheduleTarget.id}&reschedule_slug=${rescheduleTarget.slug}&reschedule_student_id=${rescheduleTarget.studentId}${partnerParam}${groupParam}`
  }

  // Hooks stay above the early returns below.
  // ?lesson=<booking id> (the fixed-class page's 到課表): that lesson's
  // sheet, once the lessons are in (20-role test: it landed on the top).
  const lessonWant = useRef<string | null>(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('lesson') : null)
  useEffect(() => {
    if (!lessonWant.current || loading) return
    const id = lessonWant.current
    const b = upcomingBookings.find(x => x.id === id || x._group?.some(m => m.id === id))
    lessonWant.current = null
    try { const u = new URL(window.location.href); u.searchParams.delete('lesson'); window.history.replaceState(null, '', u.toString()) } catch {}
    // As openLesson (below, past the early returns) would.
    if (b) { if (inApp && b.status !== 'in_cart') setLessonSheet(b.id); else setLessonDetail(b) }
  }, [loading, upcomingBookings, inApp])
  /* Loading: the page's own shape in grey, a light sweeping across it
     (owner, 2026-12-02: skeleton screens, not the pulsing logo). 首頁 is the
     greeting, the swimmer card and the next-lesson line; 課表 the heading,
     its view switch and a few lessons. */
  if (loading) return (
    // dvh: iOS 100vh includes the area behind Safari's bars (found 2026-10-15).
    <div className="msa-fill" data-view={view} style={{ minHeight: '100dvh', background: 'linear-gradient(180deg, #f4f7fb 0, #e9eff7 640px)', marginTop: 'calc(-1 * var(--nav-space, 0px))', paddingTop: 'var(--nav-space, 0px)' }}>
      <SkeletonArea style={{ maxWidth: 1100, margin: '0 auto', padding: 'clamp(24px,4vw,40px) clamp(20px,5vw,48px)', display: 'flex', flexDirection: 'column', gap: 18 }}>
        {view === 'schedule' ? (<>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Bone w={130} h={28} />
            <Bone w={180} h={44} r={12} />
          </div>
          <Bone h={52} r={16} />
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="sk-card" style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Bone w={56} h={56} r={12} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 9 }}>
                <Bone w={i % 2 ? '50%' : '64%'} h={15} />
                <Bone w={i % 2 ? '38%' : '30%'} h={12} />
              </div>
            </div>
          ))}
        </>) : (<>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <Bone w={200} h={30} />
            <Bone w={96} h={16} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 18 }}>
            <Bone h={inApp ? 'min(56dvh, 470px)' : 380} r={24} />
            {!inApp && <Bone h={380} r={24} style={{ opacity: 0.7 }} />}
          </div>
          {inApp && <div style={{ display: 'flex', justifyContent: 'center', gap: 7 }}><Bone w={26} h={8} r={99} /><Bone w={8} h={8} r={99} /></div>}
          <div className="sk-card" style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Bone w={36} h={36} r={10} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Bone w="62%" h={15} />
              <Bone w="40%" h={12} />
            </div>
          </div>
        </>)}
      </SkeletonArea>
    </div>
  )

  // Nothing could be read at all (no connection) and nothing is on screen
  // yet: say so, never the login page (20-role test, 2026-12-01).
  if (familyErr && !parent) return (
    <div className="msa-fill" style={{ minHeight: '70dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 16px' }}>
      <LoadFailed onRetry={() => { setFamilyErr(false); setLoading(true); fetchAll() }} />
    </div>
  )

  // The button's name: a fixed-class lesson is taken leave of, not cancelled.
  const cancelLabel = (b: Booking, late: boolean) =>
    b.fixed_class_id && !b.voucher_id
      ? (late ? t('dash.up.leaveLate') : t('dash.up.leave'))
      : (late ? t('dash.up.cancelLate') : t('dash.up.cancel'))
  const openCancel = (b: Booking, late: boolean, kind: CancelKind, points: number, changed?: boolean) => {
    // The month's pass could not be read: not offered as if it were there
    // (20-role test, 2026-12-01; the server would refuse after the confirm).
    if (kind === 'grace' && vouchersState !== 'ok') {
      loadVouchers()
      setInfoModal({ eyebrow: t('dash.up.cancel'), title: t('dash.grace.unsureTitle'), message: t('dash.grace.unsure'), actionLabel: t('dash.up.messageUs'), onAction: () => chatAbout(b), closeLabel: t('common.close') })
      return
    }
    setCancelTarget({
      // src and changed: shown again with the new outcome when the server
      // says the clock has moved it (cancelBooking, OUTCOME_CHANGED).
      src: b, changed,
      id: b.id, courseName: b.course_name, courseTypeId: b.course_type_id,
      date: formatDate(b.session_date, intlOf(locale)), time: formatTime(b.start_time),
      isLate: late, points, kind,
      // A fixed-class lesson is taken as LEAVE, inside 24h too (its button says 請假).
      fixed: !!b.fixed_class_id,
      // Every child whose grace this spends: a sibling 1-on-2 names both.
      studentName: (b.student_name || '').split(',').map(x => x.trim()).filter(Boolean).join(' & '),
      voucher: voucherKind(b.course_slug, b.lesson_group_id ? 60 : 30),
      voucherBy: shortDate(plus28(b.session_date)),
      // Fixed-class leave in time: a make-up within 14 days either side of this lesson.
      voucherFrom: b.fixed_class_id && !b.voucher_id && !late ? shortDate(laterOf(plusDays(b.session_date, -14), getTodayLA())) : undefined,
      ...(b.fixed_class_id && !b.voucher_id && !late ? { voucherBy: shortDate(plusDays(b.session_date, 14)) } : {}),
    })
  }
  // Fixed class / make-up, shown beside the swimmer's name.
  const LessonTag = ({ b }: { b: Booking }) => (b.voucher_id || b.fixed_class_id) ? (
    <span style={{ marginLeft: '8px', fontSize: '10.5px', fontWeight: 700, letterSpacing: '0.04em', padding: '2px 7px', borderRadius: '999px', verticalAlign: '2px',
      color: b.voucher_id ? '#1f7a57' : GOLD, background: b.voucher_id ? '#e6f4ee' : `${GOLD}14`, border: `1px solid ${b.voucher_id ? '#b7e0cc' : `${GOLD}40`}` }}>
      {t(b.voucher_id ? 'dash.tag.makeUp' : 'dash.tag.fixed')}
    </span>
  ) : null

  // Why a lesson inside 24 hours can't be cancelled online. Silence here reads
  // as a bug -- the button greys out with nothing to explain it -- so the
  // greyed control becomes a "contact us" button carrying the real reason.
  // Which day the month's pass went on, and what not coming means (owner,
  // 2026-11-06, run-2 J87 選項 A).
  const lateLockHelp = (b: { course_slug?: string | null; partner_booking_id?: string | null; student_name?: string; student_id?: string | null; session_date?: string }) => {
    if (b.partner_booking_id) return t('dash.up.cancelPairHelp')
    const name = joinList(locale, (b.student_name || '').split(',').map(x => x.trim()).filter(Boolean))
    const on = b.student_id ? onFor(b.session_date)[b.student_id] : undefined
    const when = on ? fmtDate(new Date(on.date + 'T12:00:00Z'), intlOf(locale), { month: 'short', day: 'numeric', timeZone: 'UTC' }) + (on.time ? ' ' + formatTime(on.time) : '') : ''
    return (when ? t('dash.up.graceUsedOnHelp', { name, when }) : t('dash.up.graceUsedHelp', { name })) + '\n' + t('dash.up.noShowNote')
  }
  /* The inviter's own row of a 1-on-2 invitation the other family has not
     accepted yet (the invited family's row carries pending_action 'confirm'
     and is answered in the invitations box). Nothing has been charged, so the
     server lets the inviter withdraw it for free at any time
     (lib/bookings/cancel.ts). The page used to grey its Cancel out, and
     inside 24 hours said "a second family shares the slot" -- nobody had
     confirmed anything -- so the time and the child stayed held until the
     invitation expired (found 2026-10-05). */
  const isOwnInvite = (b: { status?: string; pending_action?: string | null }) =>
    b.status === 'pending_partner' && b.pending_action !== 'confirm'
  /* The other side of it: another family has invited this one's child, and
     the answer is given in the invitations box above. The lesson is listed
     with its own words -- it used to say "pending partner" (it is this
     family that has to answer) and, inside 24 hours, "can't cancel online",
     when declining above is all it takes (found 2026-10-08). */
  const isInviteToMe = (b: { status?: string; pending_action?: string | null }) =>
    b.status === 'pending_partner' && b.pending_action === 'confirm'
  /* 我的方案, worked out once for both the website's folded line and the
     app's tile and sheet. */
  const appHome = inApp && view === 'home'
  const hasPlans = fixedClasses.length > 0 || vouchers.length > 0 || teamMemberships.length > 0
  const teamBad = (m: any) => (!viewer && !m.is_prepaid && m.status === 'past_due')
    || (!!m.is_prepaid && (m.status === 'expired' || (!!m.expires_at && new Date(m.expires_at).getTime() < Date.now())))
  // A view-only member can act on none of it (20-role test).
  const plansAttention = viewer ? 0 : fixedClasses.filter(f => f.renewOpen).length + teamMemberships.filter(teamBad).length
  const firstVoucher = vouchers.map(v => v.expiresOn).sort()[0]
  const planParts: string[] = []
  if (fixedClasses.length) planParts.push(t(fixedClasses.length === 1 ? 'dash.plans.sumFixedOne' : 'dash.plans.sumFixed', { n: fixedClasses.length }))
  if (teamMemberships.length) planParts.push(t('dash.plans.sumTeam', { n: teamMemberships.length }))
  if (vouchers.length) planParts.push(t(vouchers.length === 1 ? 'dash.plan.voucherRowOne' : 'dash.plan.voucherRow', { n: vouchers.length }))
  const plansList = (
    <>
      {planGroups.map(g => {
        const soon = plusDays(getTodayLA(), 7)
        return (
          <div key={g.key} className="msa-plan">
            <div className="msa-plan-h">
              {g.names.map((n, i) => <span key={i} className="msa-plan-av" aria-hidden="true">{(Array.from(n.trim())[0] || '?').toUpperCase()}</span>)}
              <span>{g.names.join(' & ')}</span>
            </div>
            {g.fixed.map(f => (
              <div key={f.id} className="msa-plan-row">
                <span className="msa-plan-ic" aria-hidden="true"><Icon name="bookmark" /></span>
                <span className="msa-plan-tx">
                  <b>{t('dash.tag.fixed')} · {t('dash.plan.when', {
                    weekday: fmtDate(new Date(`2026-01-${String(4 + f.weekday).padStart(2, '0')}T12:00:00Z`), intlOf(locale), { weekday: 'long', timeZone: 'UTC' }),
                    time: formatTime12h(f.time),
                  })}</b>
                  {voucherKind(f.courseSlug, f.minutes)} · {t('dash.up.coach', { name: f.coachName })}<PoolLink id={f.locationId} prefix=" · " /> · {t(f.left === 1 ? 'dash.plan.leftOne' : 'dash.plan.left', { n: f.left, date: f.last ? shortDate(f.last) : '—' })}
                </span>
                {!viewer && <span className="msa-plan-btn">
                  <Link href={`/dashboard/fixed-class/${f.id}${f.renewOpen ? '?renew=1' : ''}`} className={f.renewOpen ? 'renew' : undefined}>
                    {f.renewOpen ? t('fixed.renew') : t('fixed.manage')} ›
                  </Link>
                </span>}
              </div>
            ))}
            {g.vouchers.length > 0 && (
              <div className="msa-plan-row">
                <span className="msa-plan-ic" aria-hidden="true"><Icon name="ticket" /></span>
                <span className="msa-plan-tx">
                  <b>{t(g.vouchers.length === 1 ? 'dash.plan.voucherRowOne' : 'dash.plan.voucherRow', { n: g.vouchers.length })}</b>
                  <span className={g.vouchers[0].expiresOn <= soon ? 'msa-plan-soon' : undefined}>
                    {t(g.vouchers.length === 1 ? 'dash.plan.expires' : 'dash.plan.firstExpires', { date: shortDate(g.vouchers[0].expiresOn) })}
                  </span>
                </span>
                <span className="msa-plan-btn">
                  <button className="tap-auto" onClick={() => { setVoucherKey(g.key); setVoucherSheet(true) }}>{t('voucher.lineLink')} ›</button>
                </span>
              </div>
            )}
            {g.team.map((m: any) => {
              const tier = m.team_tier_id ? tDb(locale, 'team_tiers', m.team_tier_id, m.tier_name) : m.tier_name
              const exp = m.is_prepaid && m.expires_at ? new Date(m.expires_at) : null
              const expDate = exp ? fmtDate(exp, intlOf(locale), { month: 'short', day: 'numeric' }) : ''
              const lapsed = !!m.is_prepaid && (m.status === 'expired' || (!!exp && exp.getTime() < Date.now()))
              const failed = !viewer && !m.is_prepaid && m.status === 'past_due'
              const line = failed ? t('dash.plan.teamPastDue')
                : m.is_prepaid ? (exp ? t(lapsed ? 'team.expired' : 'team.paidThru', { date: expDate }) : t('team.prepaid'))
                : m.cancels_at ? t('team.cancels', { date: fmtDate(new Date(m.cancels_at), intlOf(locale), { month: 'short', day: 'numeric' }) })
                : m.monthly_price_cents ? t('dash.team.perMonth', { price: '$' + (m.monthly_price_cents / 100).toLocaleString() })
                : t('team.active')
              return (
                <div key={m.id} className="msa-plan-row">
                  <span className="msa-plan-ic" aria-hidden="true"><Icon name="pool" /></span>
                  <span className="msa-plan-tx">
                    <b>{t('team.title')}{tier ? ' · ' + tier : ''}</b>
                    <span className={failed || lapsed ? 'msa-plan-bad' : undefined}>{line}</span>
                  </span>
                  <span className="msa-plan-btn">
                    <button className="tap-auto" onClick={() => setTeamSheet(m.student_id)}>{t(viewer ? 'voucher.lineLink' : 'team.manage')} ›</button>
                  </span>
                </div>
              )
            })}
          </div>
        )
      })}
    </>
  )
  const toInvites = () => invitesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const askWithdraw = (b: { id: string }) => setInfoModal({
    title: t('dash.up.withdrawTitle'),
    message: t('dash.up.withdrawHelp'),
    actionLabel: t('dash.up.withdraw'),
    onAction: () => { cancelBooking(b.id) },
  })
  // Why a button cannot do its job online, said in words first. It used to
  // open the chat straight away with the reason only in a hover tooltip,
  // which a phone never shows -- the family saw a chat window and no reason.
  /* Which lesson a message is about, at the head of it (owner, 2026-11-04):
     when, what, with whom, for whom -- and the pool once there is more than
     one (50-role test, 2026-11-05: the coach and pool were missing, and the
     dialogs' own 傳訊息給我們 carried nothing). */
  const aboutOf = (b: Booking) => {
    const names = joinList(locale, (b._group ? b._group.map(m => m.student_name) : [b.student_name]).filter(Boolean) as string[])
    const course = b.is_trial ? t('common.assessment') : (b.course_type_id ? tDb(locale, 'course_types', b.course_type_id, b.course_name) : b.course_name)
    const when = fmtDate(new Date(b.session_date + 'T12:00:00Z'), dateTag(locale), { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
    const pool = pools.show ? pools.list.find(l => l.id === b.location_id)?.name : null
    return [when + ' ' + formatTime(b.start_time), course, b.coach_name ? t('dash.up.coach', { name: b.coach_name }) : null, pool, names].filter(Boolean).join(' · ')
  }
  const chatAbout = (b?: Booking) => openChat('', b ? { about: aboutOf(b) } : {})
  const openChatOr = (msg: string, title?: string, b?: Booking) => {
    setInfoModal({
      title: title || t('dash.up.cancelLocked'),
      message: msg, lesson: b,
      actionLabel: t('dash.up.messageUs'), onAction: () => chatAbout(b),
    })
  }

  /* The lesson card and the lesson sheet, at the top level so the week,
     the month and the home card open the same sheet as the list
     (14-role test 2, J09). */
  const tappable = (b: Booking) => inApp && b.status !== 'in_cart'
  const tapProps = (b: Booking, inSheet: boolean) => {
    const waiting = b.pending_action === 'reschedule' || b.pending_action === 'reschedule_initiator'
    if (inSheet || !tappable(b)) return { className: 'msa-lesson' }
    return {
      className: 'msa-lesson msa-lesson-tap' + (waiting ? ' waiting' : ''),
      onClick: (e: React.MouseEvent) => { if (!(e.target as HTMLElement).closest('button, a, input, select, [role="dialog"]')) setLessonSheet(b.id) },
    }
  }
  // One lesson card. In the app a tap on it opens the lesson sheet
  // (owner, 2026-11-04, 問題 3 選項 A); the sheet draws the same card.
  const renderLesson = (booking: Booking, inSheet = false) => {
  const daysUntil = getDaysUntil(booking.session_date)
  const isToday = daysUntil === 0
  const isTomorrow = daysUntil === 1
  const statusColor = (booking.pending_action === 'reschedule' || booking.pending_action === 'reschedule_initiator') ? GOLD : (STATUS_COLORS[booking.status] || GOLD)
  // Today's lesson stands out and says how soon, as the home line does (owner,
  // 2026-12-18, third batch item 4): the last two hours "N 分鐘後開始", then
  // "正在上課" until it ends. Redrawn each minute by the page's clock.
  const live = isToday && booking.status === 'confirmed' && !booking.pending_action
  const soon = (() => {
    if (!live || !booking.start_time || !booking.end_time) return null
    const m = (x: string) => { const [h, mi] = x.split(':').map(Number); return h * 60 + mi }
    const now = getNowMinutesLA(), left = m(booking.start_time) - now
    if (left > 0) return left <= 120 ? t('dash.nextLine.inMin', { n: left }) : null
    return now < m(booking.end_time) ? t('dash.nextLine.now') : null
  })()
  return (
    <div key={booking.id} {...tapProps(booking, inSheet)} style={live
      ? { background: '#fffaf0', border: `1px solid ${GOLD}66`, boxShadow: `inset 4px 0 0 ${AMBER}` }
      : { background: '#fff', border: `1px solid ${isToday ? GOLD + '40' : '#e3ebf6'}` }}>
      {!inSheet && tappable(booking) && <button type="button" className="msa-lesson-chev tap-auto" aria-label={t('dash.lsheet.open', { name: booking.student_name || '', when: fmtDate(new Date(booking.session_date + 'T12:00:00'), intlOf(locale), { weekday: 'short', month: 'short', day: 'numeric' }) + ' ' + formatTime(booking.start_time) })} onClick={() => setLessonSheet(booking.id)}>›</button>}
      <div className="msa-lesson-date" style={{ background: isToday ? AMBER : '#f6f9fd' }}>
        <div style={{ fontSize: '9px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: isToday ? NAVY : '#56647d' }}>
          {fmtDate(new Date(booking.session_date + 'T00:00:00'), intlOf(locale), { month: 'short' })}
        </div>
        <div style={{ fontSize: '20px', fontWeight: 900, color: isToday ? NAVY : '#16294a', lineHeight: 1 }}>
          {new Date(booking.session_date + 'T00:00:00').getDate()}
        </div>
      </div>
        <div className="msa-lesson-head">
          <span className="msa-lesson-meta">
            {soon && <span className="msa-lesson-soon"><Icon name="clock" />{soon}</span>}
            <b>{booking.is_trial ? t('common.assessment') : (booking.course_type_id ? tDb(locale, 'course_types', booking.course_type_id, booking.course_name) : booking.course_name)}</b>
            {!booking._group && <> · {formatTime(booking.start_time)} – {formatTime(booking.end_time)}</>}
            {!booking._group && booking.coach_name ? <> · {t('dash.up.coach', { name: booking.coach_name })}</> : null}
            {!booking._group && <PoolLink id={booking.location_id} prefix=" · " />}
            {(() => { const bc = bandColorOf(booking.level_min, booking.level_max)
              // Every level (1–7) says nothing, so no chip; the text is the band's
              // colour darkened, for contrast (100-role review, 2026-12-19: 2.1:1).
              const all = (booking.level_min ?? 1) <= 1 && (booking.level_max ?? 7) >= 7
              return bc && !all && booking.level_min != null && booking.level_max != null ? <span style={{ fontSize: '10px', fontWeight: 700, marginLeft: '6px', background: `${bc}22`, color: `color-mix(in srgb, ${bc} 55%, #000)`, border: `1px solid ${bc}55`, borderRadius: '10px', padding: '2px 8px', whiteSpace: 'nowrap' }}>{t('dash.lesson.levelBadge', { r: bandRange(booking.level_min, booking.level_max) })}</span> : null })()}
          </span>
          {isToday && <span className="msa-lesson-daybadge" style={{ fontSize: '10px', fontWeight: 700, background: AMBER, color: NAVY, borderRadius: '10px', padding: '2px 8px' }}>{t('dash.up.today')}</span>}
          {isTomorrow && <span className="msa-lesson-daybadge" style={{ fontSize: '10px', fontWeight: 700, background: '#eef2f8', color: '#56647d', borderRadius: '10px', padding: '2px 8px' }}>{t('dash.up.tomorrow')}</span>}
          {booking._group && <span className="msa-lesson-status-inline msa-lesson-pill">
            {(() => {
              if (booking.checked_in) return <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: '#1f7a57', background: '#e6f4ee', border: '1px solid #b7e0cc', borderRadius: '20px', padding: '3px 10px' }}>&#10003; {t('dash.up.checkedIn')}</span>
              if (booking.session_date !== getTodayLA()) return null
              const [sh, sm] = booking.start_time.split(':').map(Number)
              const [eh, em] = booking.end_time.split(':').map(Number)
              const nowMin = getNowMinutesLA()
              if (nowMin >= sh * 60 + sm - 30 && nowMin < eh * 60 + em) {
                // Children together in one lesson: 報到 opens the first one
                // not checked in yet; its sheet switches to the others
                // (20-role test: this card had only a label).
                const first = booking._group!.find(m => !m.checked_in && m.status === 'confirmed')
                const kid = first && students.find(st => st.id === first.student_id)
                if (kid) return (
                  <button type="button" className="tap-auto" onClick={() => setQrStudent(kid)}
                    style={{ minHeight: '44px', fontSize: '13px', fontWeight: 900, color: NAVY, background: AMBER, border: 'none', borderRadius: '999px', padding: '0 16px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    {t('dash.checkIn')}
                  </button>
                )
                return <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: GOLD, background: `${GOLD}18`, border: `1px solid ${GOLD}40`, borderRadius: '20px', padding: '3px 10px' }}>{t('dash.up.checkinOpen')}</span>
              }
              if (nowMin < sh * 60 + sm - 30) return <span style={{ fontSize: '10px', color: '#56647d', whiteSpace: 'nowrap' }}>{t('dash.up.checkinSoon')}</span>
              return null
            })()}
            <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: statusColor, background: `${statusColor}18`, border: `1px solid ${statusColor}30`, borderRadius: '20px', padding: '3px 10px' }}>{t('dash.status.' + booking.status)}</span>
          </span>}
          {!booking._group && (
            <span className="msa-lesson-pill" style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', whiteSpace: 'nowrap', color: statusColor, background: `${statusColor}18`, border: `1px solid ${statusColor}30`, borderRadius: '20px', padding: '3px 10px' }}>
              {(booking.pending_action === 'reschedule' || booking.pending_action === 'reschedule_initiator') ? t('dash.up.pendingReschedule') : isInviteToMe(booking) ? (viewer ? t('dash.up.awaitingMain', { name: mainName }) : t('dash.up.awaitingYou')) : t('dash.status.' + booking.status)}
            </span>
          )}
        </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {!booking._group && booking.student_name && (
          <div className="msa-lesson-name" style={{ color: swimmerColor(booking.student_name) }}>{booking.student_name}<LessonTag b={booking} /></div>
        )}
        {(booking.pending_action === 'reschedule' || booking.pending_action === 'reschedule_initiator') && booking.new_coach_name ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '2px', flexWrap: 'wrap' }}>
            <div style={{ fontSize: '13px', fontWeight: 700 }}>
              <span style={{ color: '#56647d', textDecoration: 'line-through' }}>{t('dash.up.coach', { name: booking.coach_name })}</span>
              {booking.student_name ? <span style={{ color: '#9aa6ba', textDecoration: 'line-through' }}> · ({booking.student_name})</span> : ''}
            </div>
            <span style={{ color: '#56647d', fontSize: '14px' }}>→</span>
            <div style={{ fontSize: '13px', fontWeight: 700 }}>
              <span style={{ color: GOLD }}>{t('dash.up.coach', { name: booking.new_coach_name })}</span>
              {booking.student_name ? <span style={{ color: '#1d6fa5' }}> · ({booking.student_name})</span> : ''}
            </div>
          </div>
        ) : booking._group ? (
          <div style={{ marginBottom: '2px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {booking._group.map((m, mi) => {
              const late = isWithin24Hours(m.session_date, m.start_time) || daysUntil < 1
              // A sibling 1-on-2 is one lesson for both children:
              // its late cancel spends both children's grace.
              const pair = m.course_slug === '1on2'
                ? (booking._group || []).filter(x => x.course_slug === '1on2' && x.status !== 'cancelled') : [m]
              const ck = cancelKindOf(m, late, pair.map(x => x.student_id || ''))
              // Named in the modal and in the "grace used" note: both
              // children, or the one whose grace is already gone.
              const pairNames = pair.map(x => x.student_name).filter(Boolean).join(', ')
              const usedM = usedFor(m.session_date)
              const spentName = pair.filter(x => usedM.has(x.student_id || '')).map(x => x.student_name).filter(Boolean).join(', ') || m.student_name
              const cEnabled = ck !== 'pair' && ck !== 'noGrace' && cancellingId !== m.id && m.status !== 'pending_partner'
              // Checked in: the lesson is happening, nothing to cancel
              // (as on the single card). A sibling 1-on-2 is one
              // lesson, so either child checked in counts.
              const ckIn = pair.some(x => x.checked_in) || !!m.checked_in
              // A fixed-class lesson or a make-up is not moved: leave
              // turns it into a voucher instead.
              const noMove = !!(m.fixed_class_id || m.voucher_id)
              const rDis = reschedulingId === m.id || isWithin24Hours(m.session_date, m.start_time) || m.status === 'pending_partner'
              // Two siblings in a 1-on-2 are one lesson: cancelling
              // takes both seats and refunds both. This card groups
              // by session, so the pair's points are the group's --
              // quoting one seat's 47 for a 94-point refund would
              // have undersold every cancellation.
              // An hour is two halves charged alike: the refund is both
              // (the modal used to quote one half -- found 2026-10-03).
              const halves = booking._hour ? 2 : 1
              const refundPts = (m.course_slug === '1on2'
                ? (booking._group || []).filter(x => x.course_slug === '1on2' && x.status !== 'cancelled')
                    .reduce((a, x) => a + (x.points_charged ?? 0), 0)
                : (m.points_charged ?? 0)) * halves
              return (
                <div key={m.id} className="msa-lesson-row" style={{ paddingTop: mi > 0 ? '8px' : undefined, borderTop: mi > 0 && m.course_slug !== '1on2' ? '1px solid #e3ebf6' : 'none' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '15px', fontWeight: 800, letterSpacing: '-0.2px', color: swimmerColor(m.student_name) }}>{m.student_name || '—'}<LessonTag b={m} />{m.checked_in && <span role="img" aria-label={t('dash.up.checkedIn')} title={t('dash.up.checkedIn')} style={{ marginLeft: '6px', fontSize: '13px', color: '#1f7a57' }}>&#10003;</span>}</div>
                    <div style={{ fontSize: '12px', color: '#56647d', marginTop: '1px' }}>
                      {formatTime(m.start_time)} – {formatTime(m.end_time)} · <span style={{ whiteSpace: 'nowrap' }}>{t('dash.up.coach', { name: m.coach_name })}</span><PoolLink id={m.location_id} prefix=" · " />
                    </div>
                  </div>
                  {(m.course_slug === '1on2' && mi > 0) ? null : (
                    <div className="msa-lesson-actions">
                      {!noMove && <button
                        onClick={() => {
                          /* Greyed, but it says why (2026-11-04: a tap on it did nothing). */
                          if (rDis) {
                            if (reschedulingId === m.id) return
                            setInfoModal({ eyebrow: t('dash.up.reschedule'), title: t('dash.up.reschedNoTitle'), message: t(m.status === 'pending_partner' ? 'dash.up.reschedNoPartner' : 'dash.up.reschedNo24'), actionLabel: t('dash.up.messageUs'), onAction: () => chatAbout(m), closeLabel: t('common.close') })
                            return
                          }
                          goReschedule({ id: m.id, slug: m.course_slug || '', studentId: m.student_id || '', partnerBookingId: m.partner_booking_id, groupId: m.lesson_group_id })
                        }}
                        aria-disabled={rDis}
                        style={{ padding: '4px 10px', borderRadius: '8px', border: rDis ? '1px solid #e3ebf6' : '1px solid #c9d8ee', background: 'transparent', color: rDis ? '#9aa6ba' : GOLD, fontSize: '10px', fontWeight: 600, cursor: 'pointer' }}>
                        {reschedulingId === m.id ? '...' : t('dash.up.reschedule')}
                      </button>}
                      {ckIn ? null : lessonStarted(m) && !isOwnInvite(m) ? (
                        <div style={{ padding: '4px 10px', borderRadius: '8px', border: '1px solid #e3ebf6', color: '#56647d', fontSize: '10px', fontWeight: 600 }}>
                          {t('dash.up.inProgress')}
                        </div>
                      ) : isOwnInvite(m) ? (
                        <button
                          onClick={() => askWithdraw(m)}
                          disabled={cancellingId === m.id}
                          style={{ padding: '4px 10px', borderRadius: '8px', border: '1px solid #f5c2bd', background: 'transparent', color: '#c0392b', fontSize: '10px', fontWeight: 600, cursor: 'pointer' }}>
                          {cancellingId === m.id ? '...' : t('dash.up.withdraw')}
                        </button>
                      ) : cEnabled ? (
                        <button className="msa-quiet-x"
                          onClick={() => openCancel({ ...m, student_name: pairNames || m.student_name }, late, ck, refundPts)}
                          style={{ padding: '4px 10px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#6b778c', fontSize: '10px', fontWeight: 600, cursor: 'pointer' }}>
                          {cancellingId === m.id ? '...' : cancelLabel(m, late)}
                        </button>
                      ) : late ? (
                        <button
                          onClick={() => openChatOr(lateLockHelp({ ...m, student_name: spentName, student_id: pair.find(x => usedM.has(x.student_id || ''))?.student_id || m.student_id }), undefined, m)}
                          title={lateLockHelp({ ...m, student_name: spentName, student_id: pair.find(x => usedM.has(x.student_id || ''))?.student_id || m.student_id })}
                          style={{ padding: '4px 10px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#56647d', fontSize: '10px', fontWeight: 600, cursor: 'pointer' }}>
                          {t('dash.up.cancelLocked')}
                        </button>
                      ) : (
                        <div style={{ padding: '4px 10px', borderRadius: '8px', border: '1px solid #e3ebf6', color: '#9aa6ba', fontSize: '10px', fontWeight: 600, cursor: 'not-allowed' }}>{t('dash.up.cancel')}</div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          null
        )}
        {(booking.pending_action === 'reschedule' || booking.pending_action === 'reschedule_initiator') && booking.new_start_time ? (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '12px', color: '#56647d', textDecoration: 'line-through' }}>{formatTime(booking.start_time)} – {formatTime(booking.end_time)} · {formatDate(booking.session_date, intlOf(locale))}</span>
              <span style={{ color: '#56647d', fontSize: '14px' }}>→</span>
              <span style={{ fontSize: '12px', color: '#56647d' }}>{formatTime(booking.new_start_time)} – {formatTime(booking.new_end_time || '')} · {formatDate(booking.new_session_date || '', intlOf(locale))}{!samePool(booking.new_location_id, booking.location_id) && <PoolLink id={booking.new_location_id} prefix=" · " style={{ color: GOLD, fontWeight: 700 }} />}</span>
            </div>
            {booking.pending_expires_at && (
              <Countdown until={booking.pending_expires_at}>{ms => (
                <div style={{ fontSize: '11px', color: ms < 3 * 60000 ? '#c0392b' : GOLD, marginTop: '2px' }}><Icon name="clock" style={{ verticalAlign: '-2px', marginRight: 4 }} />{t('dash.up.rescheduleCountdown', { time: ms <= 0 ? t('dash.up.expired') : mmss(ms) })}</div>
              )}</Countdown>
            )}
          </div>
        ) : (
          <div>
            {(booking.pending_action === 'reschedule' || booking.pending_action === 'reschedule_initiator') && booking.pending_expires_at && (
              <Countdown until={booking.pending_expires_at}>{ms => (
                <div style={{ fontSize: '11px', color: ms < 3 * 60000 ? '#c0392b' : GOLD, marginTop: '2px' }}><Icon name="clock" style={{ verticalAlign: '-2px', marginRight: 4 }} />{t('dash.up.rescheduleCountdown', { time: ms <= 0 ? t('dash.up.expired') : mmss(ms) })}</div>
              )}</Countdown>
            )}
          {booking.status === 'pending_partner' && booking.pending_expires_at && (
              <Countdown until={booking.pending_expires_at}>{ms => (
                <div style={{ fontSize: '11px', color: ms < 3 * 60000 ? '#c0392b' : GOLD, marginTop: '2px' }}><Icon name="clock" style={{ verticalAlign: '-2px', marginRight: 4 }} />{t('dash.up.partnerCountdown', { time: ms <= 0 ? t('dash.up.expired') : mmss(ms) })}</div>
              )}</Countdown>
            )}
          </div>
        )}
      </div>
      <div className="msa-lesson-side" style={{ display: booking._group ? 'none' : 'flex' }}>
        <div className="msa-lesson-status">
        {(() => {
          if (booking.checked_in) return <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: '#1f7a57', background: '#e6f4ee', border: '1px solid #b7e0cc', borderRadius: '20px', padding: '3px 10px' }}>&#10003; {t('dash.up.checkedIn')}</span>
          if (booking.session_date !== getTodayLA()) return null
          const [sh, sm] = booking.start_time.split(':').map(Number)
          const [eh, em] = booking.end_time.split(':').map(Number)
          const nowMin = getNowMinutesLA()
          if (nowMin >= sh * 60 + sm - 30 && nowMin < eh * 60 + em) {
            /* Check-in open: the button itself, not a label saying
               it is open (owner, 2026-11-01: check-in sits with the
               lesson). It shows the swimmer's QR for the desk. */
            const kid = students.find(s => s.id === booking.student_id)
            if (kid && booking.status === 'confirmed') return (
              <button type="button" className="tap-auto" onClick={() => setQrStudent(kid)}
                style={{ minHeight: '44px', fontSize: '13px', fontWeight: 900, color: NAVY, background: AMBER, border: 'none', borderRadius: '999px', padding: '0 16px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {t('dash.checkIn')}
              </button>
            )
            return <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: GOLD, background: `${GOLD}18`, border: `1px solid ${GOLD}40`, borderRadius: '20px', padding: '3px 10px' }}>{t('dash.up.checkinOpen')}</span>
          }
          return null
        })()}
        </div>
        {(booking.pending_action === 'reschedule' || booking.pending_action === 'reschedule_initiator') ? (
          <div className="msa-lesson-actions">
            {booking.pending_action === 'reschedule' && <>
            {/* Busy while it runs, said when done, a dropped connection
                caught (20-role test: nothing showed either way). */}
            <button disabled={reschedulingId === booking.id}
              onClick={async () => {
                setReschedulingId(booking.id)
                try {
                  const res = await fetch('/api/bookings/confirm-reschedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ booking_id: booking.id }), signal: AbortSignal.timeout(25000) })
                  const json = await res.json().catch(() => ({}))
                  // A lost original lesson names the points returned (F81).
                  if (!res.ok) { const r = errorKeyFor(json); setNotice(r ? t(r.key, r.vars) : errText(json.error, 'dash.resAction.failed')) }
                  else setDoneMsg(booking.new_session_date && booking.new_start_time
                    ? t('dash.resAction.moved', { when: shortDate(booking.new_session_date) + ' ' + formatTime(booking.new_start_time) })
                    : t('dash.resAction.movedPlain'))
                } catch { setNotice(t('dash.cancelUnsure')) }
                finally {
                  await fetchAll({ progress: false })
                  setReschedulingId(null)
                }
              }}
              style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #b7e0cc', background: 'transparent', color: '#1f7a57', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
              {reschedulingId === booking.id ? t('dash.resAction.busy') : t('dash.up.acceptReschedule')}
            </button>
            <button
              onClick={async () => {
                setRescheduleActionModal({ bookingId: booking.id, type: 'reject', title: t('dash.resAction.declineTitle'), message: t('dash.resAction.keepsTime') })
              }}
              style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #f5c2bd', background: 'transparent', color: '#c0392b', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
              {t('dash.up.decline')}
            </button>
            </>}
            {booking.pending_action === 'reschedule_initiator' && (
              <button
                onClick={async () => {
                  setRescheduleActionModal({ bookingId: booking.id, type: 'cancel', title: t('dash.resAction.cancelTitle'), message: t('dash.resAction.keepsTime') })
                }}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #f5c2bd', background: 'transparent', color: '#c0392b', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                {t('dash.up.cancelReschedule')}
              </button>
            )}
          </div>
        ) : booking.status === 'pending_payment' && booking.is_trial && !trialSynced.has(booking.id) ? (
          <div style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #c9d8ee', background: '#eef4fc', color: '#56647d', fontSize: '11px', fontWeight: 600, alignSelf: 'flex-start' }}>
            ⏳ {t('dash.pend.checking')}
          </div>
        ) : booking.status === 'pending_payment' && !viewer ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #c9d8ee', background: '#eef4fc', color: GOLD, fontSize: '11px', fontWeight: 600 }}>
                <Icon name="clock" style={{ verticalAlign: '-2px', marginRight: 4 }} />{t('dash.pend.awaiting')}
                {booking.pending_expires_at && (
                  <Countdown until={booking.pending_expires_at}>{ms => ms <= 0 ? null : (
                    <span style={{ marginLeft: '6px', fontVariantNumeric: 'tabular-nums', color: ms < 5 * 60000 ? '#c0392b' : undefined }}>· {t('dash.pend.left', { time: mmss(ms) })}</span>
                  )}</Countdown>
                )}
              </div>
              <button
                onClick={async () => {
                  setPendingPayBusy(booking.id); setPendingPayMsg('')
                  try {
                    const res = await fetch('/api/bookings/pending-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'link', booking_id: booking.id }) })
                    const j = await res.json().catch(() => ({}))
                    if (res.ok && j.url) { if (await openPayment(j.url) === 'page') return }
                    else setPendingPayMsg(errText(j.error, 'dash.pend.linkFailed'))
                  } catch { setPendingPayMsg(t('dash.pend.network')) }
                  setPendingPayBusy(null)
                }}
                disabled={pendingPayBusy === booking.id}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #c9d8ee', background: AMBER, color: NAVY, fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}>
                {pendingPayBusy === booking.id ? '...' : t('dash.pend.payNow')}
              </button>
              <button
                onClick={() => { setPendingPayMsg(''); setPendingCancelConfirm(booking.id) }}
                disabled={pendingPayBusy === booking.id}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #f5c2bd', background: 'transparent', color: '#c0392b', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                {t('common.cancel')}
              </button>
            </div>
            {pendingPayMsg && <div style={{ fontSize: '11px', color: '#c0392b' }}>{pendingPayMsg}</div>}
            {pendingCancelConfirm === booking.id && (
              <div className="msa-dlg-back" onClick={() => { if (pendingPayBusy !== booking.id) setPendingCancelConfirm(null) }}>
                <div ref={pendCancelBox} className="msa-dlg" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dash-pend-title">
                  <div id="dash-pend-title" style={{ fontSize: '16px', fontWeight: 700, color: '#16294a', marginBottom: '8px' }}>{t('dash.pend.cancelTitle')}</div>
                  <div style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.6, marginBottom: '20px' }}>
                    {t('dash.pend.cancelBody')}
                  </div>
                  <div className="msa-dlg-acts">
                    <button
                      onClick={() => setPendingCancelConfirm(null)}
                      disabled={pendingPayBusy === booking.id}
                      className="msa-dlg-no">
                      {t('dash.pend.keep')}
                    </button>
                    <button
                      onClick={async () => {
                        setPendingPayBusy(booking.id); setPendingPayMsg('')
                        try {
                          const res = await fetch('/api/bookings/pending-payment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel', booking_id: booking.id }) })
                          const j = await res.json().catch(() => ({}))
                          if (res.ok) { window.location.reload(); return }
                          setPendingPayMsg(errText(j.error, 'dash.pend.cancelFailed'))
                        } catch { setPendingPayMsg(t('dash.pend.network')) }
                        setPendingPayBusy(null); setPendingCancelConfirm(null)
                      }}
                      disabled={pendingPayBusy === booking.id}
                      className="msa-dlg-yes danger">
                      {pendingPayBusy === booking.id ? t('dash.pend.cancelling') : t('dash.cancelModal.yesCancel')}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : booking.status === 'in_cart' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #c9d8ee', background: '#eef4fc', color: GOLD, fontSize: '11px', fontWeight: 600 }}>
              <Icon name="cart" /> {t('dash.cart.held')}
            </div>
          </div>
        ) : booking._group ? null : (
          <div className="msa-lesson-actions">
            {/* An assessment cannot be moved online (the booking page
                treats the move as a regular lesson, and the swimmer has no
                level yet), so its row offers one "message us" button below.
                A checked-in lesson is happening: nothing to move. */}
            {/* A fixed-class lesson has no 改期: say how to change the day, and
                the way to its class page (20-role test, 2026-12-01). */}
            {booking.fixed_class_id && !booking.voucher_id && !booking.checked_in && !lessonStarted(booking) && (
              <div className="msa-fc-note" style={{ flexBasis: '100%', fontSize: '12.5px', color: '#56647d', lineHeight: 1.5 }}>
                {t('dash.up.fixedNoMove')}{' '}
                <a href={`/dashboard/fixed-class/${booking.fixed_class_id}`} style={{ color: GOLD, fontWeight: 700, whiteSpace: 'nowrap' }}>{t('dash.up.toFixedClass')} ›</a>
              </div>
            )}
            {!booking.is_trial && !booking.checked_in && !booking.fixed_class_id && !booking.voucher_id && !isInviteToMe(booking) && !lessonStarted(booking) && (
            <button
              onClick={() => {
                /* Greyed, but it says why (as on the grouped rows). */
                if (isWithin24Hours(booking.session_date, booking.start_time) || booking.status === 'pending_partner') {
                  setInfoModal({ eyebrow: t('dash.up.reschedule'), title: t('dash.up.reschedNoTitle'), message: t(booking.status === 'pending_partner' ? 'dash.up.reschedNoPartner' : 'dash.up.reschedNo24'), actionLabel: t('dash.up.messageUs'), onAction: () => chatAbout(booking), closeLabel: t('common.close') })
                  return
                }
                goReschedule({ id: booking.id, slug: booking.course_slug || '', studentId: booking.student_id || '', partnerBookingId: booking.partner_booking_id, groupId: booking.lesson_group_id })
              }}
              disabled={reschedulingId === booking.id}
              aria-disabled={isWithin24Hours(booking.session_date, booking.start_time) || booking.status === 'pending_partner'}
              style={{ padding: '6px 12px', borderRadius: '8px', border: reschedulingId === booking.id || isWithin24Hours(booking.session_date, booking.start_time) || booking.status === 'pending_partner' ? '1px solid #e3ebf6' : '1px solid #c9d8ee', background: 'transparent', color: reschedulingId === booking.id || isWithin24Hours(booking.session_date, booking.start_time) || booking.status === 'pending_partner' ? '#9aa6ba' : GOLD, fontSize: '11px', fontWeight: 600, cursor: reschedulingId === booking.id || isWithin24Hours(booking.session_date, booking.start_time) || booking.status === 'pending_partner' ? 'not-allowed' : 'pointer' }}>
              {reschedulingId === booking.id ? '...' : t('dash.up.reschedule')}
            </button>
            )}
            {(() => {
              // Checked in means the lesson is happening: there is
              // nothing left to cancel.
              if (booking.checked_in) return null
              // A Swim Assessment is paid by card, not out of the
              // wallet, so there are no points to hand back, and it
              // cannot be moved online either. The parent tells us and
              // the front desk handles both. The API refuses both too.
              if (booking.is_trial) return (
                <button
                  title={t('dash.up.trialContactHelp')}
                  onClick={() => openChatOr(t('dash.up.trialContactHelp'), t('common.assessment'), booking)}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#56647d', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                  {t('dash.up.trialContact')}
                </button>
              )
              // Invited by another family: answered above.
              if (isInviteToMe(booking)) return (
                <button onClick={toInvites}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #d6cbf2', background: 'transparent', color: '#6d4fc2', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                  {t('dash.up.answerInvite')}
                </button>
              )
              // An invitation not yet accepted is withdrawn, not
              // cancelled: free, and never the 'pair' lock, which is
              // for a 1-on-2 both families have confirmed.
              if (isOwnInvite(booking)) return (
                <button
                  onClick={() => askWithdraw(booking)}
                  disabled={cancellingId === booking.id}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #f5c2bd', background: 'transparent', color: '#c0392b', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                  {cancellingId === booking.id ? '...' : t('dash.up.withdraw')}
                </button>
              )
              if (lessonStarted(booking)) return (
                <div className="msa-inprog" style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #e3ebf6', color: '#56647d', fontSize: '11px', fontWeight: 600 }}>
                  {t('dash.up.inProgress')}
                </div>
              )
              const late = isWithin24Hours(booking.session_date, booking.start_time) || daysUntil < 1
              const ck = cancelKindOf(booking, late)
              const enabled = ck !== 'pair' && ck !== 'noGrace' && cancellingId !== booking.id && booking.status !== 'pending_partner'
              return enabled ? (
                <button className="msa-quiet-x"
                  onClick={() => openCancel(booking, late, ck, (booking.points_charged ?? 0) * (booking._hour ? 2 : 1))}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#6b778c', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                  {cancellingId === booking.id ? '...' : cancelLabel(booking, late)}
                </button>
              ) : late ? (
                <button
                  onClick={() => openChatOr(lateLockHelp(booking), undefined, booking)}
                  title={lateLockHelp(booking)}
                  style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#56647d', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>
                  {t('dash.up.cancelLocked')}
                </button>
              ) : (
                <div style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #e3ebf6', background: 'transparent', color: '#9aa6ba', fontSize: '11px', fontWeight: 600, cursor: 'not-allowed' }}>
                  {t('dash.up.cancel')}
                </div>
              )
            })()}
          </div>
        )}
      </div>
    </div>
  )
  }
  const sheetB = lessonSheet ? upcomingBookings.find(b => b.id === lessonSheet) : undefined
  /** In the app a lesson still to come opens the lesson sheet, wherever it
      is tapped; a past one (and the website) opens the detail. */
  const openLesson = (b: Booking) => {
    if (inApp && b.status !== 'in_cart' && upcomingBookings.some(x => x.id === b.id)) setLessonSheet(b.id)
    else setLessonDetail(b)
  }
  const lessonSheetEl = inApp && sheetB && typeof document !== 'undefined' ? createPortal(
    <div className={'msa-lsheet-wrap' + (viewer ? ' msa-viewer' : '')} onClick={e => { if (e.target === e.currentTarget) setLessonSheet(null) }}>
      <div className="msa-lsheet" role="dialog" aria-modal="true" aria-labelledby="msa-lsheet-h" ref={lessonSheetRef} tabIndex={-1}
        onKeyDown={e => { if (e.key === 'Escape') setLessonSheet(null) }}
        onClickCapture={e => {
          // An action starts its own dialog or page: the sheet gives way to it.
          if ((e.target as HTMLElement).closest('.msa-lesson button')) window.setTimeout(() => setLessonSheet(null), 0)
        }}>
        <div className="msa-lsheet-grab" aria-hidden="true" />
        {/* The date, and the round ✕ every sheet has (決定 9: the
            關閉 at the bottom is gone). */}
        <div className="msa-lsheet-top">
          <div id="msa-lsheet-h" className="msa-lsheet-h">
            {fmtDate(new Date(sheetB.session_date + 'T00:00:00'), intlOf(locale), { weekday: 'long', month: 'long', day: 'numeric' })}
            {getDaysUntil(sheetB.session_date) === 0 ? ` · ${t('dash.up.today')}` : getDaysUntil(sheetB.session_date) === 1 ? ` · ${t('dash.up.tomorrow')}` : ''}
          </div>
          <button type="button" className="msa-sheet-x tap-auto" onClick={() => setLessonSheet(null)} aria-label={t('common.close')}><span aria-hidden="true">✕</span></button>
        </div>
        {renderLesson(sheetB, true)}
        {/* Until when it can still be cancelled in full (audit 2026-12-19 #3):
            the 24-hour rule was said once, at booking. Same clock time the
            day before; gone once inside the 24 hours, where the button says it. */}
        {!viewer && !sheetB.is_trial && !sheetB.checked_in && sheetB.status === 'confirmed' && !isInviteToMe(sheetB)
          && !isWithin24Hours(sheetB.session_date, sheetB.start_time) && (
          <p className="msa-lsheet-by">{t(sheetB.voucher_id ? 'dash.lsheet.byMakeup' : sheetB.fixed_class_id ? 'dash.lsheet.byLeave' : 'dash.lsheet.byCancel', {
            when: fmtDate(new Date(plusDays(sheetB.session_date, -1) + 'T12:00:00'), intlOf(locale), { weekday: 'short', month: 'numeric', day: 'numeric' }) + ' ' + formatTime(sheetB.start_time),
          })}</p>
        )}
        <div className="msa-lsheet-more">
          <button type="button" className="tap-auto" onClick={() => {
            /* The chat opens knowing which lesson (owner, 2026-11-04):
               it asks "this lesson?" above the box and heads the
               message with it, so the desk sees which one. */
            setLessonSheet(null)
            chatAbout(sheetB)
          }}>{t('dash.up.messageUs')}</button>
        </div>
      </div>
    </div>, document.body) : null

  return (
    <PoolsCtx.Provider value={pools}>
    <div className={'msa-root msa-fill' + (viewer ? ' msa-viewer' : '')} data-view={view} style={{ fontFamily: FONT_BODY, background: 'linear-gradient(180deg, #f4f7fb 0, #e9eff7 640px)', marginTop: 'calc(-1 * var(--nav-space, 0px))', paddingTop: 'var(--nav-space, 0px)', minHeight: '100vh' }}>
      {/* A cancel in progress (20-role test, 2026-12-01): in the app the
          lesson's own buttons are hidden and its sheet has closed, so nothing
          showed for the seconds it took. */}
      {cancellingId && <div className="msa-busy-line" role="status">{t('dash.cancelling')}</div>}
      {/* QR Modal */}
      {qrStudent && (() => {
        // Today's lesson for this swimmer, and the others who need their own code.
        const tdy = getTodayLA()
        const nowM = getNowMinutesLA()
        const toM = (x: string) => { const [h, m] = String(x).slice(0, 5).split(':').map(Number); return h * 60 + m }
        // Today's lessons still to finish, checked in or not (20-role test:
        // a swimmer already checked in read "no lesson today").
        const todays = upcomingBookings.filter(b => b.session_date === tdy && b.status === 'confirmed' && toM(b.end_time || b.start_time) > nowM)
        const seatsOf = (b: Booking) => (b._group || [b])
        const mineSeats = todays.flatMap(b => seatsOf(b).filter(x => x.student_id === qrStudent.id).map(x => ({ seat: x, b })))
        const mine = mineSeats.find(x => !x.seat.checked_in) || mineSeats[0]
        const mineB = mine?.b
        const status: QrStatus = !mine ? 'none' : mine.seat.checked_in ? 'done' : toM(mine.b.start_time) - 30 > nowM ? 'early' : 'open'
        const openAtM = mineB ? toM(mineB.start_time) - 30 : 0
        const others = students.filter(st => st.id !== qrStudent.id && todays.some(b => seatsOf(b).some(x => x.student_id === st.id && !x.checked_in)))
          .map(st => ({ id: st.id, name: st.full_name }))
        return <QRModal key={qrStudent.id} student={qrStudent} look={lookOf(qrStudent)} status={status}
          openAt={mineB ? formatTime(`${String(Math.floor(openAtM / 60)).padStart(2, '0')}:${String(openAtM % 60).padStart(2, '0')}`) : undefined}
          others={others} onSwitch={id => { const st = students.find(x => x.id === id); if (st) setQrStudent(st) }}
          watch={mineSeats.filter(x => !x.seat.checked_in).map(x => x.seat.id)}
          // The desk scanned it: the home line turns at once (20-role test).
          onCheckedIn={() => fetchAll({ progress: false })}
          onClose={() => { setQrStudent(null); fetchAll({ progress: false }) }}
          lesson={mineB ? [formatTime(mineB.start_time), mineB.coach_name ? t('dash.up.coach', { name: mineB.coach_name }) : null].filter(Boolean).join(' · ') : null} />
      })()}

      {hubFor && <LearnHub name={hubFor.full_name} items={learnItems(hubFor)} onClose={() => setHubFor(null)} />}
      {recordsFor && (
        <RecordsSheet
          student={recordsFor}
          past={pastBookings.filter(b => b.student_id === recordsFor.id)}
          records={studentProgressMap[recordsFor.id]?.records || []}
          newSince={recordsNewSince}
          page={recordsPage}
          setPage={setRecordsPage}
          onClose={() => setRecordsFor(null)}
        />
      )}

      {pointsOpen && wallet && (
        <div className="msa-sheet-back" onClick={() => { setPointsOpen(false); setReferralFocus(false) }}>
          <div ref={pointsBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('points.card.title')}>
            <div className="msa-sheet-head">
              <h2>{t('points.card.title')}</h2>
              <button className="msa-sheet-x" onClick={() => { setPointsOpen(false); setReferralFocus(false) }} aria-label={t('common.close')}>✕</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <PointsCard w={wallet} onBuy={() => { window.location.href = '/plans#buy' }} zelle={students.some(s => s.current_level != null)} />
              <ReferralCard focus={referralFocus} />
              {teamMemberships.length > 0 && <TeamCard memberships={teamMemberships} viewer={viewer} mainName={mainName} pool={id => <PoolLink id={id} prefix=" · " />} />}
            </div>
          </div>
        </div>
      )}

      {/* The swim team cards -- practice times, receipts, and Manage (the
          Stripe portal) -- opened on one swimmer, the others a swipe away
          (owner, 2026-12-01). From 我的方案's row or 課表's one practice line. */}
      {teamSheet && teamMemberships.some((m: any) => m.student_id === teamSheet) && (() => {
        const ids = [...new Set(teamMemberships.map((m: any) => m.student_id as string))]
        const names = ids.map(id => teamMemberships.find((m: any) => m.student_id === id)?.student_name || '')
        return (
          <div className="msa-sheet-back" onClick={() => setTeamSheet(null)}>
            <div ref={teamBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('team.title')}>
              <TeamSwipe ids={ids} names={names} start={teamSheet}
                title={name => (
                  <div className="msa-sheet-head">
                    <h2>{t('team.title')}{ids.length > 1 && name ? ' · ' + name : ''}</h2>
                    <button className="msa-sheet-x" onClick={() => setTeamSheet(null)} aria-label={t('common.close')}>✕</button>
                  </div>
                )}
                card={id => <TeamCard viewer={viewer} mainName={mainName} openAll pool={pid => <PoolLink id={pid} prefix=" · " />} memberships={teamMemberships.filter((m: any) => m.student_id === id)} />} />
            </div>
          </div>
        )
      })()}

      {/* Info Modal */}
      {infoModal && (
        <div className="msa-dlg-back" onClick={() => setInfoModal(null)}>
          <div ref={infoBox} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dash-info-title" aria-describedby="dash-info-msg" className="msa-dlg">
            <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '2px', textTransform: 'uppercase', color: infoModal.eyebrow ? '#a36100' : '#c0392b', marginBottom: '8px' }}>{infoModal.eyebrow || t('common.notice')}</div>
            <div id="dash-info-title" style={{ fontFamily: FONT_DISPLAY, fontSize: '20px', fontWeight: 900, color: '#16294a', marginBottom: '16px' }}>{infoModal.title}</div>
            {/* Which lesson, as the cancel dialog shows it (run-2 J87). */}
            {infoModal.lesson && (
              <div style={{ background: '#f6f9fd', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
                {infoModal.lesson.student_name && <div style={{ fontSize: '14px', fontWeight: 800, color: '#16294a', marginBottom: '2px' }}>{infoModal.lesson.student_name}</div>}
                <div style={{ fontSize: '14px', fontWeight: 600, color: '#16294a', marginBottom: '2px' }}>{infoModal.lesson.is_trial ? t('common.assessment') : infoModal.lesson.course_type_id ? tDb(locale, 'course_types', infoModal.lesson.course_type_id, infoModal.lesson.course_name) : infoModal.lesson.course_name}</div>
                <div style={{ fontSize: '12.5px', color: '#56647d' }}>{fmtDate(new Date(infoModal.lesson.session_date + 'T12:00:00Z'), intlOf(locale), { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })} · {formatTime(infoModal.lesson.start_time)}</div>
              </div>
            )}
            <p id="dash-info-msg" style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.6, marginBottom: '24px', whiteSpace: 'pre-line' }}>{infoModal.message}</p>
            <div className="msa-dlg-acts">
              <button onClick={() => setInfoModal(null)} className="msa-dlg-no">
                {infoModal.closeLabel || t('common.close')}
              </button>
              {infoModal.onAction && (
                <button onClick={() => { setInfoModal(null); infoModal.onAction?.() }} className="msa-dlg-yes">
                  {infoModal.actionLabel || t('common.ok')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Make-up vouchers */}
      {voucherSheet && (() => {
        const shown = voucherKey ? vouchers.filter(v => voucherOwnerKey(v) === voucherKey) : vouchers
        const closeSheet = () => { setVoucherSheet(false); setVoucherKey(null) }
        const inArrears = (wallet?.arrears || 0) > 0
        return (
        // Pop-up kind ①, a sheet (決定 9).
        <div className="msa-sheet-back" onClick={closeSheet}>
          <div ref={voucherBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('voucher.sheetTitle')} style={{ background: '#fff', maxWidth: '440px' }}>
            <div className="msa-sheet-head" style={{ background: '#fff', marginBottom: '6px' }}>
              <h2>{t('voucher.sheetTitle')}{voucherKey && shown[0] ? ' · ' + shown[0].studentNames.join(' & ') : ''}</h2>
              <button type="button" className="msa-sheet-x tap-auto" onClick={closeSheet} aria-label={t('common.close')}><span aria-hidden="true">✕</span></button>
            </div>
            <p style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.6, margin: '0 0 16px' }}>{t('voucher.sheetHint')}</p>
            {/* A wallet in arrears books nothing, a make-up included (owner,
                2026-10-08): say so here, with the button that fixes it,
                instead of a Book link the server would refuse. */}
            {inArrears && (
              <div style={{ background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#c0392b', marginBottom: '4px' }}>
                  {t('points.card.arrearsTitle', { n: (wallet?.arrears || 0).toLocaleString() })}
                </div>
                <div style={{ fontSize: '12px', color: '#56647d', lineHeight: 1.5, marginBottom: '10px' }}>
                  {t('voucher.arrearsBody')}
                </div>
                <SettleArrearsButton owed={wallet?.arrears || 0}
                  style={{ background: AMBER, color: NAVY, border: 'none', borderRadius: '8px', padding: '9px 16px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', minHeight: '40px' }} />
              </div>
            )}
            {shown.length === 0 && <p style={{ fontSize: '14px', color: '#56647d' }}>{t('voucher.none')}</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {shown.map(v => (
                <div key={v.id} style={{ border: '1px solid #e3ebf6', borderRadius: '12px', padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#16294a' }}>{v.studentNames.join(' & ')} · {voucherKind(v.courseSlug, v.minutes)}</div>
                    <div style={{ fontSize: '12px', color: '#56647d', marginTop: '2px' }}>{v.usableFrom && v.usableFrom > getTodayLA() ? t('voucher.window', { from: shortDate(v.usableFrom), to: shortDate(v.expiresOn) }) : t('voucher.useBy', { date: shortDate(v.expiresOn) })}</div>
                    {/* Where it came from (owner, 2026-10-03): the reason, and the lesson it replaced.
                        #68768b: the grey it had read 3.6:1 (found 2026-10-15). */}
                    {VOUCHER_REASONS.has(v.reason) && (
                      <div style={{ fontSize: '11.5px', color: '#68768b', marginTop: '2px' }}>
                        {v.fromDate
                          ? t('voucher.source', { reason: t('voucher.reason.' + v.reason), when: shortDate(v.fromDate) + (v.fromTime ? ' ' + formatTime(v.fromTime) : '') })
                          : t('voucher.reason.' + v.reason)}
                      </div>
                    )}
                  </div>
                  {inArrears ? (
                    <span aria-disabled="true" style={{ flexShrink: 0, padding: '8px 12px', borderRadius: '9px', background: '#e3ebf6', color: '#7a879b', fontSize: '12.5px', fontWeight: 700 }}>
                      {t('voucher.book')}
                    </span>
                  ) : (
                    <Link href={`/booking?voucher=${v.id}`} style={{ flexShrink: 0, padding: '8px 12px', borderRadius: '9px', background: AMBER, color: NAVY, fontSize: '12.5px', fontWeight: 700, textDecoration: 'none' }}>
                      {t('voucher.book')}
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
        )
      })()}

      {/* Cancel Confirm Modal */}
      {cancelTarget && (
        <div className="msa-dlg-back" onClick={() => setCancelTarget(null)}>
          <div ref={cancelBox} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dash-cancel-title" className="msa-dlg">
            {/* Inside 24 hours it says so in its title and button, not only in
                the body (owner, 2026-11-05, 決定 1 選項 A). */}
            <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '2px', textTransform: 'uppercase', color: '#c0392b', marginBottom: '8px' }}>{t(cancelTarget.type === 'reject' ? 'dash.cancelModal.eyebrowReject' : cancelTarget.kind === 'grace' ? 'dash.cancelModal.eyebrowGrace' : (cancelTarget.kind === 'leave' || cancelTarget.fixed) ? 'dash.cancelModal.eyebrowLeave' : 'dash.cancelModal.eyebrowCancel')}</div>
            <div id="dash-cancel-title" style={{ fontFamily: FONT_DISPLAY, fontSize: '20px', fontWeight: 900, color: '#16294a', marginBottom: '16px' }}>{t(cancelTarget.type === 'reject' ? 'dash.cancelModal.titleReject' : cancelTarget.kind === 'grace' ? 'dash.cancelModal.titleGrace' : (cancelTarget.kind === 'leave' || cancelTarget.fixed) ? 'dash.cancelModal.titleLeave' : 'dash.cancelModal.titleCancel')}</div>
            <div style={{ background: '#f6f9fd', borderRadius: '10px', padding: '14px 16px', marginBottom: '20px' }}>
              {/* Whose lesson, first (50-role test, 2026-11-05). */}
              {cancelTarget.studentName && <div style={{ fontSize: '14px', fontWeight: 800, color: '#16294a', marginBottom: '2px' }}>{cancelTarget.studentName}</div>}
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#16294a', marginBottom: '4px' }}>{cancelTarget.courseTypeId ? tDb(locale, 'course_types', cancelTarget.courseTypeId, cancelTarget.courseName) : cancelTarget.courseName}</div>
              <div style={{ fontSize: '12px', color: '#56647d' }}>{cancelTarget.date} · {cancelTarget.time}</div>
            </div>
            {/* Shown again because the outcome changed after it was first opened. */}
            {cancelTarget.changed && (
              <p role="alert" style={{ fontSize: '13px', fontWeight: 600, color: '#c2621a', background: '#fdf3ea', border: '1px solid #f3cfae', borderRadius: '8px', padding: '10px 12px', lineHeight: 1.5, marginBottom: '14px' }}>
                {t('err.cancelOutcomeChanged')}
              </p>
            )}
            <p style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.6, marginBottom: '24px' }}>
              {cancelTarget.type === 'reject'
                ? t('dash.cancelModal.bodyReject')
                : cancelTarget.kind === 'leave'
                ? t('dash.cancelModal.bodyLeaveWindow', { kind: cancelTarget.voucher || '', from: cancelTarget.voucherFrom || '', date: cancelTarget.voucherBy || '' })
                : cancelTarget.kind === 'grace'
                ? t('dash.cancelModal.bodyGrace', { name: cancelTarget.studentName || '', kind: cancelTarget.voucher || '', date: cancelTarget.voucherBy || '' })
                : cancelTarget.kind === 'makeupBack'
                ? t('dash.cancelModal.bodyMakeupBack')
                : cancelTarget.kind === 'makeupLose'
                ? t('dash.cancelModal.bodyMakeupLose')
                : t('dash.cancelModal.bodyNormalPoints', { n: cancelTarget.points ?? 0 })}
              {/* A shared 1-on-2 cancelled in time takes the other family's seat
                  with it (owner, 2026-10-07); the dialog said nothing of that. */}
              {cancelTarget.type !== 'reject' && cancelTarget.kind === 'refund' && cancelTarget.src?.partner_booking_id && cancelTarget.src?.status === 'confirmed' && (
                <> {t('dash.cancelModal.pairBoth')}</>
              )}
            </p>
            {/* Ill with a doctor's note: the desk returns the points and the
                pass is kept -- say it before the pass is spent (決定 1). */}
            {/* A make-up inside 24 hours too: ill with a doctor's note, the
                desk issues it again (20-role test; docs/fixed-class-spec.md). */}
            {cancelTarget.type !== 'reject' && (cancelTarget.kind === 'grace' || cancelTarget.kind === 'makeupLose') && (
              <p style={{ fontSize: '13px', color: '#1f6b45', background: '#e7f6ec', borderRadius: '10px', padding: '10px 12px', lineHeight: 1.6, margin: '-12px 0 20px' }}>
                {t(cancelTarget.kind === 'makeupLose' ? 'dash.cancelModal.sickMakeup' : 'dash.cancelModal.sick')}{' '}
                <button type="button" className="tap-auto" style={{ border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 800, color: '#2050a0', cursor: 'pointer', textDecoration: 'underline' }}
                  onClick={() => { const tg = cancelTarget; setCancelTarget(null); if (tg.src) { chatAbout(tg.src); return } openChat('', { about: [tg.studentName, tg.date + ' ' + tg.time, tg.courseTypeId ? tDb(locale, 'course_types', tg.courseTypeId, tg.courseName) : tg.courseName].filter(Boolean).join(' · ') }) }}>
                  {t('dash.up.messageUs')} ›
                </button>
              </p>
            )}
            <div className="msa-dlg-acts">
              <button onClick={() => setCancelTarget(null)} className="msa-dlg-no">
                {t(cancelTarget.type === 'reject' ? 'dash.cancelModal.keepInvitation' : 'dash.cancelModal.keepLesson')}
              </button>
              {/* The modal closes at once and the row shows "..." while the
                  cancel runs. It used to stay open, live, for the several
                  seconds a 60-minute or sibling cancel takes -- a second tap
                  sent a second cancel, which answered "Already cancelled" over
                  the top of the one that had worked, and closing it at the end
                  also closed whatever modal the parent had opened meanwhile.
                  #d93825, not #e05a4a: white on that red was 3.7:1 (found
                  2026-10-15); this is the same red just dark enough for 4.5:1,
                  as are the reschedule-decline and unpaid-cancel buttons. */}
              <button onClick={async () => { const tg = cancelTarget; setCancelTarget(null); if (tg.type === 'reject') { await rejectPartnerBooking(tg.id) } else { await cancelBooking(tg.id, { kind: tg.kind, src: tg.src, points: tg.points }) } }} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: 'none', background: cancelTarget.kind === 'grace' ? AMBER : '#d93825', color: cancelTarget.kind === 'grace' ? '#12254a' : '#fff', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>
                {t(cancelTarget.type === 'reject' ? 'dash.cancelModal.yesDecline' : cancelTarget.kind === 'grace' ? 'dash.cancelModal.yesGrace' : (cancelTarget.kind === 'leave' || cancelTarget.fixed) ? 'dash.cancelModal.yesLeave' : 'dash.cancelModal.yesCancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GREETING -- the site's dark top, kept short: this is a working page. */}
      <header className="msa-hello msa-home">
        <div className="msa-hello-in">
          <div className="msa-hello-date" style={{ color: BRAND.blue }}>
            {/* Today in LA, not the device clock (found 2026-10-05): the school's
                day, whatever time zone the phone is set to. */}
            {(() => { const [y, m, d] = getTodayLA().split('-').map(Number); return fmtDate(new Date(Date.UTC(y, m - 1, d)), dateTag(locale), { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) })()}
          </div>
          <h1>
            {t('dash.greeting.' + greeting)}<em style={{ fontStyle: locale.startsWith('zh') ? 'normal' : 'italic' }}>{parent?.first_name}{t('dash.greeting.bang')}</em>
          </h1>
        </div>
      </header>

<div className="msa-main">

        {viewer && (
          /* One line, opened for the whole note (2026-11-04: three lines on
             首頁, which must not grow). */
          <details className="msa-viewnote msa-viewnote-d" role="note">
            <summary><span aria-hidden="true"><Icon name="eye" /></span><span>{t('dash.viewer.short', { name: mainName })}</span><i aria-hidden="true">ⓘ</i></summary>
            <p>{t('dash.viewer.note', { name: mainName })}</p>
          </details>
        )}
        {/* On the app's home, which does not scroll, the same ask as one line. */}
        {safetyMissing && !viewer && appHome && (
          <button type="button" className="tap-auto msa-newrep msa-safebar msa-home" onClick={() => setSafetyOpen(true)}>
            <span aria-hidden="true"><Icon name="lifebuoy" /></span>
            <span style={{ flex: 1, minWidth: 0 }}>{t('safety.banner.title')}</span>
            <b>{t('safety.banner.cta')} ›</b>
          </button>
        )}
        {safetyMissing && !viewer && !appHome && (
          <section role="region" aria-labelledby="safety-banner-h" className="msa-home" style={{ marginBottom: '24px', background: '#fff7e6', border: '1px solid #f3dfb4', borderRadius: '14px', padding: '16px 18px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 18px' }}>
            <div style={{ flex: '1 1 280px', minWidth: 0 }}>
              <h2 id="safety-banner-h" style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: NAVY }}>{t('safety.banner.title')}</h2>
              <p style={{ margin: '4px 0 0', fontSize: '14px', color: '#56647d', lineHeight: 1.6 }}>{t('safety.banner.body')}</p>
            </div>
            <button type="button" onClick={() => setSafetyOpen(true)}
              style={{ padding: '10px 18px', borderRadius: '10px', border: 'none', background: AMBER, color: NAVY, fontWeight: 800, fontSize: '14px', cursor: 'pointer' }}>
              {t('safety.banner.cta')}
            </button>
          </section>
        )}
        {safetyOpen && <SafetyEditor parentPhone={parent?.phone} onClose={() => setSafetyOpen(false)} onSaved={m => setSafetyMissing(m)} />}
        {!viewer && <div className="msa-home"><WaitlistCard line={appHome} /></div>}
        {/* The app's home does not scroll (owner, 2026-10-31), so invitations
            to answer are one line here and open on the 課表 tab, where the
            invitations themselves are. */}
        {/* Invitations and the other family's change of time, one line
            (20-role test: a change of time showed nowhere on 首頁). */}
        {appHome && !viewer && (() => {
          const n = pendingPartnerBookings.length > 0 ? mergePendingInvites(pendingPartnerBookings).length : 0
          const moves = upcomingBookings.filter(b => b.pending_action === 'reschedule' && (!b.pending_expires_at || Date.parse(b.pending_expires_at) > Date.now()))
          if (n === 0 && moves.length === 0) return null
          const label = n > 0 && moves.length === 0 ? t(n === 1 ? 'dash.invite.bannerOne' : 'dash.invite.banner', { n })
            : n === 0 && moves.length === 1 ? t('dash.move.bannerOne', { date: shortDate(moves[0].session_date) })
            : t('dash.invite.bannerAll', { n: n + moves.length })
          return (
            <button type="button" className="tap-auto msa-newrep msa-invbar msa-home" onClick={() => router.push('/dashboard/schedule' + (n > 0 ? '#invites' : ''))}>
              <span aria-hidden="true"><Icon name="bell" /></span>
              <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
              <b>{t('dash.newReportsView')} ›</b>
            </button>
          )
        })()}

        {/* Turning on push (owner, 2026-12-21): the child's swimmer and what the
            notices are for, then the phone's question; one line while it is off. */}
        {appHome && (() => {
          const today = getTodayLA(), now = getNowMinutesLA()
          const next = upcomingBookings.find(b => b.status === 'confirmed' && (b.session_date > today
            || (b.session_date === today && Number(b.start_time.slice(0, 2)) * 60 + Number(b.start_time.slice(3, 5)) > now)))
          const kid = students.find(s => s.id === next?.student_id) || students[0]
          const day = !next ? '' : next.session_date === today ? t('dash.week.today') : next.session_date === plusDays(today, 1) ? t('dash.next.tomorrow')
            : fmtDate(new Date(next.session_date + 'T12:00:00'), intlOf(locale), getDaysUntil(next.session_date) < 7 ? { weekday: 'short' } : { month: 'numeric', day: 'numeric', weekday: 'short' })
          return (
            <PushAsk name={students.length === 1 ? students[0].full_name : null} look={swimmerItems.find(i => i.id === kid?.id)?.look ?? null}
              lesson={next ? { when: day + ' ' + formatTime(next.start_time), trial: !!next.is_trial } : null}
              active={panel?.active !== false && celebrate.length === 0} showLine={!safetyMissing || viewer} />
          )
        })()}

        {/* STUDENTS */}
        {/* No heading (owner, 2026-10-31): the cards say what they are. */}
        <section className="msa-home msa-kids" aria-label={t('dash.mySwimmers')}>
          {students.filter(s => newReportCount(s) > 0).map(s => (
            /* Website only: in the app the swimmer's card says it itself
               (msa-mcard-news, owner 2026-11-19), so it is not said twice. */
            <button key={s.id} type="button" className="tap-auto msa-newrep msa-web-only" onClick={() => openRecords(s)}>
              <span aria-hidden="true"><Icon name="clipboard" /></span>
              <span style={{ flex: 1, minWidth: 0 }}>{t(newReportCount(s) === 1 ? 'dash.newReportsOne' : 'dash.newReports', { name: s.full_name, n: newReportCount(s) })}</span>
              <b>{t('dash.newReportsView')} ›</b>
            </button>
          ))}
          {(() => {
            /* One swimmer's card, on the website (and in the app without 3D).
               The app's home has its own, deckCard below. */
            const studentCard = (student: Student) => {
              const hasLevel = student.current_level && Number(student.current_level) >= 1
              const levelColor = hasLevel ? (LEVEL_COLORS[String(student.current_level)] || GOLD) : '#c9d3e3'
              const levelName = hasLevel ? t(`level.${Number(student.current_level)}.name`) : null
              /* The newest monthly report is one of the card's buttons
                 (owner, 2026-10-26: the card had too much on it); the sheet
                 it opens has the earlier months. A 1 until it is opened on
                 this device. */
              const monthly = monthlyReports.filter(m => m.studentId === student.id)
              const monthlyBtn = monthly.length > 0 && (
                <button className="tap-auto" onClick={() => openMonthly(student, monthly[0].id)}>
                  {t('monthly.cardLine', { month: fmtDate(new Date(monthly[0].month + 'T12:00:00Z'), intlOf(locale), { month: 'short', timeZone: 'UTC' }) })}
                  <NewDot n={monthlySeen.includes(monthly[0].id) ? 0 : 1} />
                </button>
              )
              const nextLine = () => {
                          /* The child's next lesson, on the card (owner, 2026-10-26).
                             The "practise at home" line beside it was taken out
                             again the same day (owner: not wanted). */
                          const mine = (b: Booking) => b.student_id === student.id || !!b._group?.some(x => x.student_id === student.id)
                          const next = upcomingBookings.filter(b => mine(b) && b.status !== 'cancelled')
                            .sort((a, b) => (a.session_date + a.start_time).localeCompare(b.session_date + b.start_time))[0]
                          if (!next) return null
                          const today = getTodayLA()
                          const tomorrow = (() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10) })()
                          const when = next ? (next.session_date === today ? t('dash.week.today') : next.session_date === tomorrow ? t('dash.next.tomorrow')
                            : fmtDate(new Date(next.session_date + 'T12:00:00'), intlOf(locale), { weekday: 'short', month: 'numeric', day: 'numeric' })) : ''
                          return (
                            <div className="msa-mcard-next">
                              <button type="button" className="tap-auto" onClick={() => openLesson(next)}>
                                <span className="ic" aria-hidden="true"><Icon name="calendar" /></span>
                                <span className="tx"><span className="k">{t('dash.next.lesson')}</span>
                                  <span className="v">{when} · {formatTime(next.start_time)}{next.coach_name ? ` · ${t('dash.up.coach', { name: next.coach_name })}` : ''}</span></span>
                                <span className="go" aria-hidden="true">›</span>
                              </button>
                            </div>
                          )
                        }
              return (
                <div key={student.id} className="msa-mcard" style={{ ['--lv' as string]: levelColor } as React.CSSProperties}>
                  {/* Name and check-in on one line (owner, 2026-10-26: the
                      "MANTA SHARK · SWIMMER" line and the age came off). */}
                  <div className="msa-mcard-top">
                    <div className="msa-mcard-name">{student.full_name}</div>
                    {/* Check-in sits on the card it belongs to: a family with two
                        swimmers is on the pool deck, holding a towel. */}
                    {upcomingBookings.some(b => (b.student_id === student.id || !!b._group?.some(x => x.student_id === student.id)) && b.status !== 'cancelled' && b.session_date === getTodayLA()) &&
                    <button className="tap-auto msa-mcard-qr" onClick={() => setQrStudent(student)} aria-label={t('dash.viewQr')}>
                      <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3z" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 12h2v2h-2zM15 15h2v2h-2zM15 12h2v2h-2zM12 15h2v2h-2z" fill="currentColor" /></svg>
                      {t('dash.checkIn')}
                    </button>}
                  </div>

                  {!hasLevel && (() => {
                    // Taken, level not confirmed yet (20-role test, 2026-12-01).
                    const taken = pastBookings.some(b => b.student_id === student.id)
                    return (
                    <>
                      <span className="msa-mcard-lv"><i />{t(taken ? 'dash.assessConfirming' : 'dash.pendingAssessment')}</span>
                      {/* Waiting for the assessment, laid out like the other
                          cards (owner, 2026-11-04, 問題 4 選項 A: the card was
                          half empty beside its brothers and sisters): what the
                          assessment is, the next lesson or "none booked yet",
                          and the book button at the bottom with theirs. */}
                      <p className="msa-mcard-hint">{t(taken ? 'dash.assessConfirmingHint' : nextLine() ? 'dash.assess.hintBooked' : 'dash.assess.hint', { name: student.full_name })}</p>
                      {nextLine() || (
                        <div className="msa-mcard-next msa-mcard-none">
                          <span className="ic" aria-hidden="true"><Icon name="calendar" /></span>
                          <span className="tx"><span className="k">{t('dash.next.lesson')}</span><span className="v">{t('dash.next.none')}</span></span>
                        </div>
                      )}
                      {!nextLine() && !viewer && !taken && (
                        <div className="msa-mcard-btns msa-mcard-end">
                          <button className="tap-auto msa-mcard-book" onClick={() => router.push('/booking?student=' + student.id)}><Icon name="calendar" /> {t('assess.cta.button')}</button>
                        </div>
                      )}
                      {(pastBookings.some(b => b.student_id === student.id) || monthlyBtn) && (
                        <div className="msa-mcard-btns msa-mcard-end">
                          {pastBookings.some(b => b.student_id === student.id) && (
                            <button className="tap-auto" onClick={() => openRecords(student)}>{t('dash.records')}<NewDot n={newReportCount(student)} /></button>
                          )}
                          {monthlyBtn}
                        </div>
                      )}
                    </>
                    )
                  })()}

                  {hasLevel && (() => {
                    const prog: StudentProgress = studentProgressMap[student.id] || { student_id: student.id, records: [], stages: [], stageSkills: [], allPercents: {} }
                    const lvl = Number(student.current_level)
                    const stages: StageProgress[] = prog.stages.length === 3
                      ? prog.stages
                      : [1, 2, 3].map(n => ({ stage: n as 1 | 2 | 3, percent: 0, complete: false, skillCount: 0 }))
                    const curStage = resolveStage(student.current_stage, stages)
                    const curPct = stages[curStage - 1]?.percent ?? 0
                    const report = assessReports[student.id]
                    /* One pill, one bar, two buttons (a third, the assessment report, once one is published). The learning map is one tap
                       away and says the rest properly. */
                    return (
                      <>
                        <span className="msa-mcard-lv"><i />{t('level.badge', { n: student.current_level ?? '', name: levelName || '' })} · {t('dash.stageN', { n: curStage })}</span>
                        <div className="msa-mcard-bar"><i style={{ width: curPct + '%' }} /></div>
                        <div className="msa-mcard-meta">
                          <span>{t(stageNameKey(lvl, curStage))}</span>
                          <b>{curPct}%</b>
                        </div>
                        {nextLine()}
                        {!viewer && report && creditLive(report) && (
                          <div className="msa-mcard-credit">
                            <Icon name="gift" /> {t(report.credit.daysLeft === 1 ? 'assess.credit.cardLineOne' : 'assess.credit.cardLine', { done: report.credit.lessons, n: report.credit.needed, days: report.credit.daysLeft })}
                          </div>
                        )}
                        <div className="msa-mcard-btns msa-mcard-end">
                          <button className="tap-auto"
                            onClick={() => setTreeFor({ name: student.full_name, look: lookOf(student), level: lvl, percents: prog.allPercents })}>
                            {t('dash.skillTree')}
                          </button>
                          <button className="tap-auto" onClick={() => openRecords(student)}>
                            {t('dash.records')}<NewDot n={newReportCount(student)} />
                          </button>
                          {monthlyBtn}
                          {report && (
                            <button className="tap-auto" onClick={() => setReportFor(student)}>
                              {t('assess.report.button')}
                            </button>
                          )}
                        </div>
                      </>
                    )
                  })()}

                  {here[student.id]?.checkedInTime ? (
                    <div className="msa-mcard-here done" role="status">✓ {t('dash.here.done', { time: here[student.id].checkedInTime || '' })}</div>
                  ) : here[student.id]?.open ? (
                    <button className="tap-auto msa-mcard-here" disabled={hereBusy === student.id} onClick={() => checkInHere(student)}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
                      {hereBusy === student.id ? t('dash.here.locating') : t('dash.here.button', { name: student.full_name })}
                    </button>
                  ) : null}
                  {hereMsg?.id === student.id && <div className="msa-mcard-heremsg" role="alert">{hereMsg.text}</div>}
                </div>
              )
            }
            /* The app's home card (owner, 2026-10-31, version C): the swimmer's
               picture as big as the screen allows, the name, level and
               check-in laid over it (deckOverlay), and under it at most one
               line for what is new and the one door, 「<name> 的學習」
               (owner, 2026-11-19, proposal A; learnItems). The website keeps
               studentCard above. */
            const levelOf = (student: Student) => {
              const hasLevel = !!student.current_level && Number(student.current_level) >= 1
              const prog: StudentProgress = studentProgressMap[student.id] || { student_id: student.id, records: [], stages: [], stageSkills: [], allPercents: {} }
              const stages: StageProgress[] = prog.stages.length === 3
                ? prog.stages
                : [1, 2, 3].map(n => ({ stage: n as 1 | 2 | 3, percent: 0, complete: false, skillCount: 0 }))
              const curStage = resolveStage(student.current_stage, stages)
              return { hasLevel, lvl: Number(student.current_level), prog, curStage, curPct: stages[curStage - 1]?.percent ?? 0 }
            }
            /* The card says who the child is and how they are doing; the
               lesson things -- the next lesson and checking in -- are the
               line under the cards (owner, 2026-11-01, version 2: "check-in
               is for a lesson, not a child"). No progress bar or stage name
               and percentage here: the learning map says that properly. */
            const deckOverlay = (student: Student) => {
              const { hasLevel, lvl, curStage } = levelOf(student)
              return (
                <div className="msa-deck-name">
                  <div className="msa-mcard-name">{student.full_name}</div>
                  <span className="msa-mcard-lv"><i />{hasLevel
                    ? <>{t('level.badge', { n: lvl, name: t(`level.${lvl}.name`) })} · {t('dash.stageN', { n: curStage })}</>
                    : t(pastBookings.some(b => b.student_id === student.id) ? 'dash.assessConfirming' : 'dash.pendingAssessment')}</span>
                </div>
              )
            }
            const deckCard = (student: Student, stage: React.ReactNode) => {
              const { hasLevel } = levelOf(student)
              const levelColor = hasLevel ? (LEVEL_COLORS[String(student.current_level)] || GOLD) : '#c9d3e3'
              const report = assessReports[student.id]
              const hasPast = pastBookings.some(b => b.student_id === student.id)
              // One door, one reminder (owner, 2026-11-19): see learnItems.
              const items = learnItems(student)
              const news = items.find(i => i.news)
              const freshN = items.filter(i => i.fresh).length
              const mine = (b: Booking) => b.student_id === student.id || !!b._group?.some(x => x.student_id === student.id)
              const booked = upcomingBookings.some(b => mine(b) && b.status !== 'cancelled')
              // A new swimmer whose assessment is booked: say when, instead of
              // an empty row (50-role test, 2026-11-05).
              const trialB = !hasLevel && !hasPast ? upcomingBookings.find(b => mine(b) && b.status !== 'cancelled') : undefined
              return (
                <div key={student.id} className="msa-mcard" style={{ ['--lv' as string]: levelColor } as React.CSSProperties}>
                  {stage}
                  {news && (
                    <button type="button" className="tap-auto msa-mcard-news" onClick={news.open}>
                      <span className="dot" aria-hidden="true" /><span className="tx">{news.news}</span><b>{t('hub.open')} ›</b>
                    </button>
                  )}
                  {items.length > 0 && (
                    <button type="button" className={'tap-auto msa-mcard-door' + (news ? ' strong' : '')} aria-haspopup="dialog" onClick={() => setHubFor(student)}>
                      <span className="tx">{t('hub.door', { name: student.full_name })}</span>
                      {freshN > 0 && <em>{t('hub.newN', { n: freshN })}</em>}
                      <i aria-hidden="true">›</i>
                    </button>
                  )}
                  {trialB && (
                    <div className="msa-mcard-tiles">
                      {/* Booked: opens the lesson right here (J42). Held for
                          payment: says so, with the time left, and pays (J04). */}
                      {trialB && trialB.status === 'pending_payment' ? (
                        !trialSynced.has(trialB.id) ? (
                          <button type="button" className="tap-auto wide" disabled><i aria-hidden="true"><Icon name="clock" /></i><span>{t('dash.pend.checking')}</span></button>
                        ) : (
                          <button type="button" className="tap-auto wide pending" disabled={pendingPayBusy === trialB.id}
                            onClick={async () => {
                              if (viewer) { router.push('/dashboard/schedule'); return }
                              setPendingPayBusy(trialB.id); const e = await payPending(trialB.id); setPendingPayBusy(null); if (e) setNotice(e)
                            }}>
                            <i aria-hidden="true"><Icon name="clock" /></i>
                            <span>{t('dash.pend.awaiting')}{trialB.pending_expires_at && (
                              <Countdown until={trialB.pending_expires_at}>{ms => ms <= 0 ? null : <> · {t('dash.pend.left', { time: mmss(ms) })}</>}</Countdown>
                            )}{!viewer && <> · {t('dash.trial.payNow')} ›</>}</span>
                          </button>
                        )
                      ) : trialB && (
                        <button type="button" className="tap-auto wide" onClick={() => openLesson(trialB)}>
                          <i aria-hidden="true"><Icon name="calendar" /></i>
                          <span>{t('dash.trial.bookedLine', { when: fmtDate(new Date(trialB.session_date + 'T12:00:00Z'), intlOf(locale), { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC' }) + ' ' + formatTime(trialB.start_time) })}</span>
                        </button>
                      )}
                    </div>
                  )}
                  {/* A new swimmer with nothing booked yet: the one thing to do
                      next, said and in amber (owner, 2026-11-05, 決定 3 選項 A).
                      The deck counts this line, so the picture gives way. */}
                  {!hasLevel && !hasPast && !booked && (
                    <div className="msa-mcard-first">
                      {/* A view-only member reads the step and who books it (J97). */}
                      <p>{viewer ? t('dash.firstStepViewer', { name: mainName }) : t('dash.firstStep')}</p>
                      {!viewer && <button type="button" className="tap-auto" onClick={() => router.push('/booking?student=' + student.id)}>{t('assess.cta.button')} →</button>}
                    </div>
                  )}
                  {/* Assessment taken, level not confirmed yet: said, so it does
                      not read as "book the assessment again" (20-role test). */}
                  {!hasLevel && hasPast && (
                    <div className="msa-mcard-first"><p>{t('dash.assessConfirmingHint')}</p></div>
                  )}
                  {!viewer && hasLevel && report && creditLive(report) && (
                    <div className="msa-mcard-credit">
                      <Icon name="gift" /> {t(report.credit.daysLeft === 1 ? 'assess.credit.cardLineOne' : 'assess.credit.cardLine', { done: report.credit.lessons, n: report.credit.needed, days: report.credit.daysLeft })}
                    </div>
                  )}
                </div>
              )
            }
            /* Adding a child used to live only on the account page, behind a
               footer link. A parent looking to add one looks next to the
               children they already have. Gone at the limit the account page
               enforces. */
            const addKid = (extra = '') => students.length < MAX_SWIMMERS && !viewer && (
              <Link href="/dashboard/account?add=1" className={'msa-addkid' + extra}>
                <span className="msa-addkid-plus">+</span>
                <span>{t('account.addSwimmer')}</span>
              </Link>
            )
            const rail = (
              <Rail variant="students" count={students.length + (students.length < MAX_SWIMMERS ? 1 : 0)}>
                {students.map(s => studentCard(s))}
                {addKid()}
              </Rail>
            )
            if (inApp && view === 'home' && students.length > 0) return (
              <SwimmerDeck
                items={swimmerItems}
                renderCard={(it, stage) => {
                  const s = students.find(x => x.id === it.id)
                  return s ? deckCard(s, stage) : null
                }}
                renderOverlay={it => {
                  const s = students.find(x => x.id === it.id)
                  return s ? deckOverlay(s) : null
                }}
                onLook={(id: string, look: SwimmerLook | null) => setStudents(prev => prev.map(s => (s.id === id ? { ...s, avatar_look: look } : s)))}
                fallback={rail}
                after={addKid(' msa-deck-add')}
              />
            )
            return rail
          })()}

          {/* The two things a family comes here to do most, under the
              children they are doing them for. Points open a sheet with the
              whole card -- balance, history, swim team -- so none of it
              is lost, it just stops taking a screen of its own. */}
          {!appHome && !viewer && <div className={'msa-act' + (wallet ? '' : ' solo')}>
            <button className="tap-auto msa-act-book" onClick={() => { window.location.href = '/booking' }}>
              + {t('quick.book')}
            </button>
            {wallet && (
              <button className={'tap-auto msa-act-pts' + ((wallet.arrears > 0 || wallet.balance < 0) ? ' owe' : wallet.runway ? ' low' : '')}
                onClick={() => setPointsOpen(true)}>
                <span><b>{wallet.balancePurchased.toLocaleString()}</b> {t('dash.pointsUnit')}</span>
                {/* Bonus points apart from purchased ones, in their own colour. */}
                {wallet.balanceGranted > 0 && (
                  <span className="msa-gift">{t('dash.pointsGift', { n: wallet.balanceGranted.toLocaleString() })}</span>
                )}
                <em>{t('dash.topUp')} ›</em>
              </button>
            )}
            {/* Points running low (owner, 2026-10-14): one quiet line, only
                when they will not last two more weeks of lessons. */}
            {wallet?.runway && !(wallet.arrears > 0) && (
              <button className="tap-auto msa-low" onClick={() => { window.location.href = '/plans#buy' }}>
                <i aria-hidden="true" />
                {t(wallet.runway.weeksLeft < 1 ? 'dash.lowBal.under1' : 'dash.lowBal.about1')}
                <b>· {t('dash.topUp')} ›</b>
              </button>
            )}
          </div>}
          {/* The app's home (owner, 2026-11-01, version 2): under the cards one
              line -- the family's next lesson. On the day of the lesson it turns
              amber and carries 報到, the one moment check-in is needed; a tap
              anywhere else on it opens the lesson. Booking is its own tab, and
              points and plans live under 我的, so nothing else sits here. */}
          {appHome && students.length > 0 && (() => {
            const today = getTodayLA(), nowMin = getNowMinutesLA()
            const mins = (s: string) => { const [h, m] = String(s).slice(0, 5).split(':').map(Number); return h * 60 + m }
            const over = (b: Booking) => b.session_date < today || (b.session_date === today && mins(b.end_time) <= nowMin)
            // Not read is not "no lessons" (J12): say so, with a retry.
            if (bookingsErr) return <div className="msa-nextline"><LoadFailed compact onRetry={() => fetchAll({ progress: false })} /></div>
            // Checked in today: the line says so until the lesson ends, then
            // moves on to the next one (14-role test 2, J112).
            // Several children today (owner, 2026-12-01, 決定 3 選項 A): the line
            // stays on whoever is not checked in yet, with "CC 已報到" beside;
            // green only once everyone today is in.
            const seatsOf = (b: Booking) => (b._group ? b._group.filter(m => m.status !== 'cancelled') : [b])
            const todays = upcomingBookings.filter(b => b.status === 'confirmed' && b.session_date === today && !over(b))
            const inToday = [...new Set(todays.flatMap(seatsOf).filter(m => m.checked_in).map(m => m.student_name).filter(Boolean))]
            const allIn = todays.length > 0 && todays.every(b => seatsOf(b).every(m => m.checked_in))
            const done = allIn ? todays[0] : undefined
            if (done) {
              const dNames = inToday.join(' & ')
              return (
                <div className="msa-nextline done">
                  <div className="msa-nextline-row">
                    <button type="button" className="tap-auto msa-nextline-main" onClick={() => openLesson(done)}>
                      <span className="ic" aria-hidden="true"><Icon name="check" /></span>
                      <span className="tx"><b><span>{dNames} ·</span> <span className="nw">{t('dash.week.today')} {formatTime(done.start_time)}</span></b><small>{t('dash.here.done', { time: formatTime(done.start_time) })}</small></span>
                      <span className="go" aria-hidden="true">›</span>
                    </button>
                  </div>
                </div>
              )
            }
            const next = upcomingBookings.find(b => b.status !== 'cancelled' && !over(b) && seatsOf(b).some(m => !m.checked_in))
            if (!next) return null
            const seats = seatsOf(next)
            // Who still has to check in: the ones already in are said apart.
            const names = [...new Set(seats.filter(m => !m.checked_in).map(m => m.student_name).filter(Boolean))].join(' & ')
            const alsoIn = next.session_date === today ? inToday.filter(n => !seats.some(m => !m.checked_in && m.student_name === n)) : []
            const firstIn = seats.find(m => !m.checked_in) || seats[0]
            const who = students.find(s => s.id === firstIn?.student_id)
            const isToday = next.session_date === today
            const when = isToday ? t('dash.week.today') : next.session_date === plusDays(today, 1) ? t('dash.next.tomorrow')
              : fmtDate(new Date(next.session_date + 'T12:00:00'), intlOf(locale), { weekday: 'short', month: 'numeric', day: 'numeric' })
            const hot = isToday && next.status === 'confirmed' && !!who
            const left = mins(next.start_time) - nowMin
            // Whose lesson and how soon come first, so large text cuts the coach,
            // not those (50-role test, 2026-11-05).
            // With large text the coach goes (.co), never the rest (20-role
            // test: the whole line was hidden, 已報到 with it).
            const sub0 = [alsoIn.length ? t('dash.nextLine.alsoIn', { names: alsoIn.join(' & ') }) : null,
              hot ? (left > 0 ? (left <= 120 ? t('dash.nextLine.inMin', { n: left }) : null) : t('dash.nextLine.now')) : null,
              hot ? null : next.is_trial ? t('common.assessment') : t('dash.next.lesson')].filter(Boolean).join(' · ')
            // Another child's lesson later the same day (100-role review,
            // 2026-12-19: Chloe's 10:35 was nowhere on 首頁). Before the coach,
            // so large text drops the coach first.
            const later = upcomingBookings.find(b => b !== next && b.status === 'confirmed' && b.session_date === next.session_date
              && mins(b.start_time) > mins(next.start_time) && seatsOf(b).some(m => !m.checked_in && !seats.some(x => x.student_id === m.student_id)))
            const laterWho = later ? seatsOf(later).find(m => !m.checked_in && !seats.some(x => x.student_id === m.student_id)) : undefined
            const thenTxt = later && laterWho?.student_name
              ? t('dash.nextLine.then', { name: laterWho.student_name.split(' ')[0], time: (() => {
                // Same morning or afternoon as the line above: no AM/PM, so it fits.
                const lt = formatTime(later.start_time), nt = formatTime(next.start_time)
                const suf = (x: string) => (x.match(/\s*[AP]M$/i) || [''])[0]
                return suf(lt) && suf(lt).trim() === suf(nt).trim() ? lt.slice(0, lt.length - suf(lt).length) : lt
              })() }) : ''
            const sub = [sub0, thenTxt].filter(Boolean).join(' · ')
            const coachPart = next.coach_name ? t('dash.up.coach', { name: next.coach_name }) : ''
            return (
              <div className={'msa-nextline' + (hot ? ' hot' : '')}>
                <div className="msa-nextline-row">
                  <button type="button" className="tap-auto msa-nextline-main" onClick={() => openLesson(next)}>
                    {/* Not today: a date tile, the weekday, and how many days
                        away (owner, 2026-12-18, Rocket-style item 1). */}
                    {hot || isToday ? <span className="ic" aria-hidden="true"><Icon name={hot ? 'pin' : 'calendar'} /></span>
                      : <span className="msa-dtile" aria-hidden="true"><small>{fmtDate(new Date(next.session_date + 'T12:00:00'), intlOf(locale), { month: 'short' })}</small><b>{Number(next.session_date.slice(8, 10))}</b></span>}
                    <span className="tx"><b><span>{names} ·</span> <span className="nw">{isToday || next.session_date === plusDays(today, 1) ? when : fmtDate(new Date(next.session_date + 'T12:00:00'), intlOf(locale), { weekday: 'short' })} {formatTime(next.start_time)}</span></b><small>{sub}{coachPart && <span className="co">{sub ? ' · ' : ''}{coachPart}</span>}</small></span>
                    {!isToday && getDaysUntil(next.session_date) >= 2 && <span className="msa-rpill g">{t('dash.daysAway', { n: getDaysUntil(next.session_date) })}</span>}
                    {!hot && <span className="go" aria-hidden="true">›</span>}
                  </button>
                  {hot && who && (
                    <button type="button" className="tap-auto msa-nextline-in" disabled={hereBusy === who.id}
                      onClick={() => (here[who.id]?.open ? checkInHere(who) : setQrStudent(who))}>
                      {/* Several children: whose (20-role test: "我到了" said for whom?). */}
                      {hereBusy === who.id ? t('dash.here.locating') : here[who.id]?.open ? (seats.length > 1 || alsoIn.length ? t('dash.here.for', { name: who.full_name }) : t('dash.here.short')) : t('dash.checkIn')}
                    </button>
                  )}
                </div>
                {/* Location refused or not at the pool: the QR is one tap away (決定 5). */}
                {who && hereMsg?.id === who.id && <div className="msa-nextline-msg" role="alert">{hereMsg.text}
                  <button type="button" className="tap-auto msa-nextline-qr" onClick={() => { setHereMsg(null); setQrStudent(who) }}>{t('dash.here.useQr')}</button></div>}
                {/* Just checked in by 我到了: said, for a few seconds (20-role test). */}
                {hereOk && <div className="msa-nextline-msg ok" role="status">✓ {t('dash.here.doneFor', { name: hereOk })}</div>}
              </div>
            )
          })()}
          {!appHome && hasPlans && (() => {
            /* One line that says what is there (owner, 2026-10-26: version 1,
               "fold it"); the cards open under it. Something the family has
               to act on -- a fixed class to renew, a failed or lapsed swim
               team -- is counted in red and opens it to start with. */
            const attention = plansAttention
            const open = plansOpen ?? attention > 0
            const parts = planParts
            return (
            <>
              <button type="button" className="tap-auto msa-plansum" aria-expanded={open} aria-controls="msa-plans-list"
                onClick={() => setPlansOpen(!open)}>
                <span className="msa-plan-ic" aria-hidden="true"><Icon name="bookmark" /></span>
                <span className="msa-plan-tx">
                  <b>{t('dash.plans.title')}</b>
                  {parts.join(' · ')}
                  {firstVoucher && <span className={firstVoucher <= plusDays(getTodayLA(), 7) ? 'msa-plan-soon' : undefined}>
                    {' · '}{t(vouchers.length === 1 ? 'dash.plan.expires' : 'dash.plan.firstExpires', { date: shortDate(firstVoucher) })}</span>}
                  {attention > 0 && <span className="msa-plan-bad">{' · '}{t('dash.plans.attention', { n: attention })}</span>}
                </span>
                <span className={'msa-plansum-chev' + (open ? ' on' : '')} aria-hidden="true">›</span>
              </button>
              {open && <div className="msa-plans" id="msa-plans-list">
                {plansList}
              </div>}
            </>
            )
          })()}
        </section>

        {/* Pending partner bookings notice */}
        {pendingPartnerBookings.length > 0 && !viewer && (
          <section ref={invitesRef} className="msa-sched" style={{ marginBottom: '28px', scrollMarginTop: '100px' }}>
            <h2 className="msa-sec-h">⏳ {t('dash.invite.section')}</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {mergePendingInvites(pendingPartnerBookings).map((b: any) => {
                const cs = Array.isArray(b.class_sessions) ? b.class_sessions[0] : b.class_sessions
                const student = Array.isArray(b.students) ? b.students[0] : b.students
                const coach = cs ? (Array.isArray(cs.coaches) ? cs.coaches[0] : cs.coaches) : null
                const ct = cs ? (Array.isArray(cs.course_types) ? cs.course_types[0] : cs.course_types) : null
                // What accepting costs THIS family: their own seat, priced from
                // the live price list.
                let inviteCost: number | null = null
                if (wallet && ct?.slug && cs?.session_date && cs?.start_time) {
                  try {
                    inviteCost = priceLesson({
                      courseSlug: ct.slug, minutes: 30,
                      sessionDate: cs.session_date,
                      startTime: String(cs.start_time).slice(0, 5),
                      seats: 1,
                    }).perSeat * (b._seats || 1)
                  } catch { inviteCost = null }
                }
                return (
                  <div key={b.id} style={{ background: '#f3effc', border: '1px solid #d6cbf2', borderRadius: '14px', padding: '16px 20px' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontSize: '11px', color: '#6d4fc2', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '4px' }}><Icon name="bell" /> {t('dash.invite.badge')}</div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: '#16294a', marginBottom: '2px' }}>
                          {b._partner_student_name
                            ? t('dash.invite.lineWith', { name: student?.full_name || '', partner: b._partner_student_name })
                            : t('dash.invite.line', { name: student?.full_name || '' })}
                        </div>
                        <div style={{ fontSize: '12px', color: '#56647d', marginBottom: '2px' }}>
                          {ct?.id ? tDb(locale, 'course_types', ct.id, ct.name) : ct?.name} · {coach?.first_name} · {cs?.session_date ? formatDate(cs.session_date, intlOf(locale)) : ''} {cs?.start_time ? formatTime(cs.start_time) : ''}{b._endTime ? ` – ${formatTime(b._endTime)}` : ''}<PoolLink id={cs?.location_id} prefix=" · " />
                        </div>
                        <Countdown until={b.pending_expires_at}>{ms => (
                          <div style={{ fontSize: '11px', color: ms < 4 * 60000 ? '#c0392b' : '#56647d' }}>
                            <Icon name="clock" style={{ verticalAlign: '-2px', marginRight: 4 }} />{t('dash.invite.countdown', { time: ms <= 0 ? t('dash.invite.expired') : mmss(ms) })}
                          </div>
                        )}</Countdown>
                        {/* What accepting means if either family cancels (owner, 2026-10-07). */}
                        <div style={{ fontSize: '11.5px', color: '#56647d', marginTop: '6px', maxWidth: '520px', lineHeight: 1.5 }}>
                          {t('booking.crossAccountRule')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                        <button
                          onClick={() => setCancelTarget({ id: b.id, courseName: ct?.name || t('dash.sheet.lesson'), courseTypeId: ct?.id, date: formatDate(cs?.session_date || '', intlOf(locale)), time: formatTime(cs?.start_time || ''), type: 'reject' })}
                          disabled={rejectingId === b.id || confirmingId === b.id}
                          style={{ padding: '8px 16px', background: '#fdecea', border: '1px solid #f5c2bd', borderRadius: '8px', color: '#c0392b', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>
                          {rejectingId === b.id ? '...' : t('dash.invite.decline')}
                        </button>
                        <button
                          onClick={() => confirmPartnerBooking(b.id, inviteCost)}
                          disabled={confirmingId === b.id || rejectingId === b.id}
                          style={{ padding: '8px 16px', background: '#7b61c4', border: 'none', borderRadius: '8px', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
                          {confirmingId === b.id
                            ? t('dash.invite.confirming')
                            : inviteCost != null
                            ? t('dash.invite.confirmPoints', { n: inviteCost })
                            : t('dash.invite.confirmPlain')}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Reschedule Action Modal */}
      <NoticeModal title={t('common.noticeTitle')} message={notice} closeLabel={t('common.close')} onClose={() => setNotice(null)} />

      <NoticeModal title={t('dash.trial.title')} message={trialMsg} onClose={() => setTrialMsg(null)}
        action={view === 'home' || appHome ? { label: t('dash.trial.toSchedule'), onClick: () => router.push('/dashboard/schedule') } : undefined} />
      {trialUnpaid && (
        <ConfirmDialog id="dash-trial-unpaid" eyebrow={t('dash.trial.title')} title={t('dash.trial.unpaidTitle')}
          noLabel={t('dash.trial.notNow')} yesLabel={t('dash.trial.payNow')} busy={pendingPayBusy === trialUnpaid.id}
          onNo={() => { setTrialUnpaid(null); setTrialPayErr('') }}
          onYes={async () => { setPendingPayBusy(trialUnpaid.id); const e = await payPending(trialUnpaid.id); setPendingPayBusy(null); setTrialPayErr(e) }}>
          {t('dash.trial.unpaidBody', { name: trialUnpaid.student_name || '' })}
          {trialUnpaid.pending_expires_at && (
            <Countdown until={trialUnpaid.pending_expires_at}>{ms => <b style={{ display: 'block', marginTop: 6, color: ms < 5 * 60000 ? '#c0392b' : '#16294a' }}>{t('dash.pend.left', { time: mmss(ms) })}</b>}</Countdown>
          )}
          {trialPayErr && <span role="alert" style={{ display: 'block', marginTop: 6, color: '#c0392b' }}>{trialPayErr}</span>}
        </ConfirmDialog>
      )}
      {rescheduleActionModal && (
        <div className="msa-dlg-back" onClick={() => setRescheduleActionModal(null)}>
          <div ref={resActionBox} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dash-resaction-title" className="msa-dlg">
            <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '2px', textTransform: 'uppercase', color: GOLD, marginBottom: '8px' }}>{t('dash.resAction.eyebrow')}</div>
            <div id="dash-resaction-title" style={{ fontFamily: FONT_DISPLAY, fontSize: '20px', fontWeight: 900, color: '#16294a', marginBottom: '16px' }}>{rescheduleActionModal.title}</div>
            <p style={{ fontSize: '13px', color: '#56647d', lineHeight: 1.6, marginBottom: '24px' }}>{rescheduleActionModal.message}</p>
            {resActionErr && <p role="alert" style={{ color: '#c0392b', fontSize: '13px', margin: '-12px 0 16px' }}>{resActionErr}</p>}
            {/* 不要 on the left as every decision (決定 9); the right says what
                it does; the box stays, busy, until the answer (20-role test). */}
            <div className="msa-dlg-acts">
              <button onClick={() => { setRescheduleActionModal(null); setResActionErr(null) }} disabled={resActionBusy} className="msa-dlg-no">{t('common.no')}</button>
              <button disabled={resActionBusy} onClick={async () => {
                const m = rescheduleActionModal
                setResActionBusy(true); setResActionErr(null)
                try {
                  const res = await fetch('/api/bookings/reject-reschedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ booking_id: m.bookingId }), signal: AbortSignal.timeout(25000) })
                  if (res.ok) {
                    setRescheduleActionModal(null)
                    setDoneMsg(t(m.type === 'cancel' ? 'dash.resAction.withdrawn' : 'dash.resAction.declined'))
                    await fetchAll({ progress: false })
                  } else { const j = await res.json().catch(() => ({})); setResActionErr(errText(j.error, 'err.generic')) }
                } catch { setResActionErr(t('dash.pend.network')) }
                setResActionBusy(false)
              }} className="msa-dlg-yes danger">{resActionBusy ? '…' : t(rescheduleActionModal.type === 'cancel' ? 'dash.resAction.withdraw' : 'dash.resAction.decline')}</button>
            </div>
          </div>
        </div>
      )}

      {/* UPCOMING LESSONS */}
        <section ref={upcomingRef} className="msa-sched msa-sched-last" style={{ marginBottom: '36px', scrollMarginTop: '100px' }}>
          {/* The 課表 tab's own heading, for screen readers (50-role test, 2026-11-05). */}
          {view === 'schedule' && <h1 className="sr-only">{t('app.tab.schedule')}</h1>}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
            <h2 className="msa-sec-h" style={{ margin: 0 }}>{t('dash.upcomingLessons')}</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div role="group" aria-label={t('dash.upcomingLessons')} style={{ display: 'inline-flex', border: '1px solid #e3ebf6', borderRadius: '8px', overflow: 'hidden' }}>
                {(['list', 'week', 'month'] as const).map(v => (
                  <button key={v} onClick={() => setLessonView(v)} aria-pressed={lessonView === v}
                    style={{ padding: '6px 14px', fontSize: '12px', fontWeight: 700, border: 'none', cursor: 'pointer',
                      background: lessonView === v ? NAVY : '#fff',
                      color: lessonView === v ? '#fff' : '#56647d' }}>
                    {v === 'list' ? t('dash.viewList') : v === 'week' ? t('dash.viewWeek') : t('dash.viewMonth')}</button>
                ))}
              </div>
            </div>
          </div>
          {/* All the family's lessons into its calendar, kept up to date
              (owner, 2026-11-02; components/AddToCalendar). */}
          <AddToCalendar hasLessons={upcomingBookings.length > 0} />
          {/* 接下來 7 天 (owner, 2026-12-18, Rocket-style item 2): how many
              lessons this coming week, the nearest one, and two weeks as a
              small calendar -- the days with a lesson blue with an amber dot. */}
          {lessonView === 'list' && upcomingBookings.length > 0 && (() => {
            const today = getTodayLA()
            const live = upcomingBookings.filter(b => b.status !== 'cancelled')
            const week = live.filter(b => getDaysUntil(b.session_date) >= 0 && getDaysUntil(b.session_date) <= 6)
            const first = week[0]
            const day0 = new Date(today + 'T12:00:00Z')
            day0.setUTCDate(day0.getUTCDate() - day0.getUTCDay())
            const has = new Set(live.map(b => b.session_date))
            const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(day0); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10) })
            const first1 = first ? String(first.student_name || '').trim().split(/\s+/)[0] : ''
            return (
              <section className="msa-up7" aria-label={t('dash.up7.title')}>
                <h3>{t('dash.up7.title')}</h3>
                <p>{first
                  ? t(week.length === 1 ? 'dash.up7.oneLesson' : 'dash.up7.nLessons', {
                      n: week.length,
                      when: (getDaysUntil(first.session_date) === 0 ? t('dash.up.today') : getDaysUntil(first.session_date) === 1 ? t('dash.up.tomorrow')
                        : fmtDate(new Date(first.session_date + 'T12:00:00'), intlOf(locale), { weekday: 'short' })) + ' ' + formatTime(first.start_time),
                      who: first1,
                    })
                  : t('dash.up7.none')}</p>
                <div className="msa-up7-cal" aria-hidden="true">
                  {days.slice(0, 7).map(d => <span key={'w' + d} className="w">{fmtDate(new Date(d + 'T12:00:00Z'), intlOf(locale), { weekday: 'narrow', timeZone: 'UTC' })}</span>)}
                  {days.map(d => <span key={d}><span className={'d' + (d < today ? ' past' : d === today ? ' today' + (has.has(d) ? ' dot' : '') : has.has(d) ? ' has' : '')}>{Number(d.slice(8, 10))}</span></span>)}
                </div>
              </section>
            )
          })()}
          {/* Swim Team practice is not a booking, so it is not in the lists:
              one line per swimmer says when it is, and opens the team card
              (20-role test: a team-only family read "no lessons"). */}
          {(() => {
            const withSlots = teamMemberships.filter((m: any) => (m.weekly_slots || []).length > 0)
            if (withSlots.length === 0) return null
            const wdName = (wd: number) => fmtDate(new Date(2026, 0, 4 + wd), intlOf(locale), { weekday: 'short' })
            // 週一至週五 rather than five names: three days or more in a row are one range.
            const when = (m: any) => {
              const slots = m.weekly_slots as { weekday: number; start_time: string; end_time: string }[]
              const wds = [...new Set(slots.map(x => x.weekday))].sort((a, b) => a - b)
              const days: string[] = []
              for (let i = 0; i < wds.length;) {
                let j = i
                while (j + 1 < wds.length && wds[j + 1] === wds[j] + 1) j++
                if (j - i >= 2) days.push(t('dash.team.dayRange', { a: wdName(wds[i]), b: wdName(wds[j]) }))
                else for (let k = i; k <= j; k++) days.push(wdName(wds[k]))
                i = j + 1
              }
              const first = slots[0]
              return `${days.join(locale === 'en' ? ', ' : '、')} · ${formatTime(first.start_time)} – ${formatTime(first.end_time)}${slots.some(x => x.start_time !== first.start_time) ? ' …' : ''}`
            }
            const lines = [...new Set(withSlots.map(when))]
            const names = [...new Set(withSlots.map((m: any) => m.student_name || ''))].filter(Boolean)
            return (
              /* One quiet line for the whole family, like 課表已同步 above it
                 (owner, 2026-12-01: the red-edged card was louder than the
                 lessons; one line however many swimmers, the cards a swipe
                 apart inside). The coach is on the team card. */
              <button type="button" className="tap-auto msa-practice" onClick={() => setTeamSheet(withSlots[0].student_id)}>
                <span className="ic" aria-hidden="true"><Icon name="clock" /></span>
                <span className="tx"><b>{t('dash.team.practiceLine', { name: names.join(locale === 'en' ? ', ' : '、') })}</b>
                  <small>{lines.length === 1 ? lines[0] : t('dash.team.practiceMixed')}</small></span>
                <span className="go" aria-hidden="true">›</span>
              </button>
            )
          })()}
          {bookingsErr ? <LoadFailed onRetry={() => fetchAll({ progress: false })} /> : lessonView === 'month' ? (() => {
            const todayDs = getTodayLA()
            const mm2 = String(lvMonth + 1).padStart(2, '0')
            const monthPrefix = `${lvYear}-${mm2}`
            const all = [...upcomingBookings, ...pastBookings].filter(b => b.session_date && b.session_date.startsWith(monthPrefix))
            const byDate: Record<string, Booking[]> = {}
            for (const b of all) (byDate[b.session_date] ||= []).push(b)
            for (const k of Object.keys(byDate)) byDate[k].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
            const daysIn = new Date(lvYear, lvMonth + 1, 0).getDate()
            const firstDow = new Date(lvYear, lvMonth, 1).getDay()
            const t12 = (t?: string) => { if (!t) return ''; const [h, m] = String(t).slice(0, 5).split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12; return `${h12}:${String(m).padStart(2, '0')} ${ap}` }
            /* "10:55a" rather than "10:55 AM". The pool runs 6am to 9pm, so 6
               through 9 happen twice a day and the meridiem cannot just be
               dropped -- but one letter of it is enough, and three did not fit. */
            // A month cell's time: 上9:40 / 下3:35 in Chinese, 9:40a / 3:35p in
            // English (owner, 2026-11-06, run-2 J48 選項 A).
            const t12c = (t?: string) => { if (!t) return ''; const [h, m] = String(t).slice(0, 5).split(':').map(Number); const h12 = h % 12 === 0 ? 12 : h % 12; const hm = `${h12}:${String(m).padStart(2, '0')}`; return locale === 'en' ? hm + (h >= 12 ? 'p' : 'a') : (h >= 12 ? '下' : '上') + hm }
            const MAX_PER_DAY = 3
            // Month and weekday names from Intl in the reader's language; they
            // were hard-coded English (found 2026-10-05).
            const monthTitle = fmtDate(new Date(lvYear, lvMonth, 1), dateTag(locale), { year: 'numeric', month: 'long' })
            const weekdayHeads = Array.from({ length: 7 }, (_, i) => fmtDate(new Date(2026, 0, 4 + i), dateTag(locale), { weekday: 'short' }).toUpperCase())
            return (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <button onClick={() => { if (lvMonth === 0) { setLvMonth(11); setLvYear(lvYear - 1) } else setLvMonth(lvMonth - 1) }}
                    style={{ background: 'transparent', border: '1px solid #e3ebf6', borderRadius: '8px', padding: '6px 14px', fontSize: '13px', fontWeight: 600, color: '#56647d', cursor: 'pointer' }}>‹ {t('dash.month.prev')}</button>
                  <span style={{ fontSize: '14px', fontWeight: 700, color: '#16294a' }}>{monthTitle}</span>
                  <button onClick={() => { if (lvMonth === 11) { setLvMonth(0); setLvYear(lvYear + 1) } else setLvMonth(lvMonth + 1) }}
                    style={{ background: 'transparent', border: '1px solid #e3ebf6', borderRadius: '8px', padding: '6px 14px', fontSize: '13px', fontWeight: 600, color: '#56647d', cursor: 'pointer' }}>{t('dash.month.next')} ›</button>
                </div>
                {students.length > 1 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginBottom: '10px' }}>
                    {students.map((st, i) => (
                      <span key={st.id} style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11px', fontWeight: 700, color: SWIMMER_COLORS[i % SWIMMER_COLORS.length] }}>
                        <i style={{ width: '7px', height: '7px', borderRadius: '50%', display: 'block', background: SWIMMER_COLORS[i % SWIMMER_COLORS.length] }} />
                        {firstName(st.full_name)}
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px', marginBottom: '4px' }}>
                  {weekdayHeads.map(d => (
                    <div key={d} style={{ textAlign: 'center', fontSize: '10px', fontWeight: 700, letterSpacing: '1px', color: '#56647d', padding: '4px 0' }}>{d}</div>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '4px' }}>
                  {Array.from({ length: firstDow }).map((_, i) => <div key={`e-${i}`} />)}
                  {Array.from({ length: daysIn }).map((_, i) => {
                    const ds = `${monthPrefix}-${String(i + 1).padStart(2, '0')}`
                    const dayBookings = byDate[ds] || []
                    const isPast = ds < todayDs
                    const isTodayCell = ds === todayDs
                    const dayNumStyle: React.CSSProperties = { textAlign: 'center', fontSize: '12px', fontWeight: 700, marginBottom: '4px', color: isTodayCell ? GOLD : isPast ? '#9aa6ba' : dayBookings.length > 0 ? '#16294a' : '#56647d' }
                    const dayNum = isTodayCell ? <span className="msa-today-n">{i + 1}</span> : i + 1
                    const dayLong = dayBookings.length > 0 ? fmtDate(new Date(ds + 'T00:00:00'), intlOf(locale), { weekday: 'long', month: 'long', day: 'numeric' }) : ''
                    /* The cell was role="button" with the lesson buttons inside it,
                       which makes them part of one button to a screen reader -- read
                       as "15 10:55a Kayden 3:35p Kylie" with no month, and the
                       lessons not reachable on their own (found 2026-10-15). A tap
                       anywhere on the cell still opens the day; for the keyboard and
                       screen readers the day number is the button, named in full. */
                    return (
                      <div key={ds} aria-current={isTodayCell ? 'date' : undefined}
                        onClick={() => { if (dayBookings.length > 0) setDaySheet(ds) }}
                        style={{ cursor: dayBookings.length > 0 ? 'pointer' : 'default', backgroundColor: '#fff', backgroundImage: isPast ? 'repeating-linear-gradient(135deg, rgba(18,37,74,0.05) 0px, rgba(18,37,74,0.05) 2px, transparent 2px, transparent 10px)' : 'none', border: isTodayCell ? `2px solid ${GOLD}` : '1px solid #e3ebf6', borderRadius: '8px', padding: isTodayCell ? '4px 2px' : '5px 3px', minHeight: '76px', minWidth: 0 }}>
                        {dayBookings.length > 0 ? (
                          <button type="button" className="tap-auto" onClick={e => { e.stopPropagation(); setDaySheet(ds) }}
                            aria-label={t('dash.month.dayAria', { date: dayLong, lessons: t(dayBookings.length === 1 ? 'dash.day.oneLesson' : 'dash.day.nLessons', { n: dayBookings.length }) })}
                            style={{ ...dayNumStyle, display: 'block', width: '100%', padding: 0, background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>{dayNum}</button>
                        ) : (
                          <div style={dayNumStyle}>{dayNum}</div>
                        )}
                        {/* Three at most. A busy Tuesday had six, which made one cell
                            three times the height of its neighbours and pushed the rest of
                            the month off the screen. The rest are one tap away.
                            tap-auto: the phone 44px button floor stretched each chip to
                            44px, so a three-lesson day was ~210px tall again (found
                            2026-10-15). The whole 76px cell already opens the day. */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          {dayBookings.slice(0, MAX_PER_DAY).map((b, j) => (
                            <button key={b.id + j} className="tap-auto" onClick={e => { e.stopPropagation(); openLesson(b) }}
                              aria-label={t(b.checked_in ? 'dash.month.lessonAriaIn' : 'dash.month.lessonAria', { time: t12(b.start_time), date: dayLong, name: b.student_name || '' })}
                              style={{ padding: '3px 2px', borderRadius: '5px', cursor: 'pointer', width: '100%', minWidth: 0, textAlign: 'center', overflow: 'hidden',
                              border: `1px solid ${isPast ? '#e3ebf6' : GOLD + '55'}`,
                              background: isPast ? '#f6f9fd' : `${GOLD}14` }}>
                              <span style={{ display: 'block', fontSize: '9.5px', fontWeight: 800, letterSpacing: '-0.3px', whiteSpace: 'nowrap', lineHeight: 1.2, color: isPast ? '#56647d' : '#16294a' }}>
                                {t12c(b.start_time)}{b.checked_in ? ' ✓' : ''}
                              </span>
                              {students.length > 1 && (
                                /* An initial is ambiguous the moment two swimmers share one --
                                   Kayden and Kylie are both K. The name goes on its own line and
                                   the browser trims it to whatever the column holds, which is
                                   four or five letters rather than a hard three. */
                                <span style={{ display: 'block', fontSize: '9px', fontWeight: 700, letterSpacing: '-0.2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: isPast ? 0.55 : 1, color: swimmerColor(b.student_name) }}>
                                  {firstName(b.student_name)}
                                </span>
                              )}
                            </button>
                          ))}
                          {dayBookings.length > MAX_PER_DAY && (
                            <button className="tap-auto" onClick={e => { e.stopPropagation(); setDaySheet(ds) }}
                              style={{ padding: '3px 2px', borderRadius: '5px', width: '100%', cursor: 'pointer', textAlign: 'center',
                                fontSize: '9.5px', fontWeight: 800, color: '#56647d',
                                background: '#f6f9fd', border: '1px solid #e3ebf6' }}>
                              +{dayBookings.length - MAX_PER_DAY}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
                {/* One day, in full. A bottom sheet on a phone and a centred card on
                    a desktop -- same markup, the width decides. Tapping a line hands
                    over to the lesson detail that already exists. */}
                {/* zIndex 1000 on this sheet and the lesson detail below, like
                    every other dashboard sheet: at 200 the chat button (999)
                    sat over the right end of the sheet's Close button on a
                    phone, and a tap there opened the chat (found 2026-10-15). */}
                {daySheet && (() => {
                  const rows = byDate[daySheet] || []
                  const dateStr = fmtDate(new Date(daySheet + 'T00:00:00'), intlOf(locale), { weekday: 'long', month: 'long', day: 'numeric' })
                  return (
                    <div className="msa-sheet-back" onClick={() => setDaySheet(null)}>
                      <div ref={dayBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dash-day-title"
                        style={{ background: '#fff', maxWidth: '440px' }}>
                        <div className="msa-sheet-head" style={{ background: '#fff', marginBottom: '2px' }}>
                          <h2 id="dash-day-title">{dateStr}</h2>
                          <button type="button" className="msa-sheet-x tap-auto" onClick={() => setDaySheet(null)} aria-label={t('common.close')}><span aria-hidden="true">✕</span></button>
                        </div>
                        <div style={{ fontSize: '12px', color: '#56647d', marginBottom: '14px' }}>
                          {t(rows.length === 1 ? 'dash.day.oneLesson' : 'dash.day.nLessons', { n: rows.length })}
                        </div>
                        {rows.map((b, j) => (
                          <button key={b.id + j} onClick={() => { setDaySheet(null); openLesson(b) }}
                            style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '100%', textAlign: 'left', cursor: 'pointer',
                              padding: '11px 12px', borderRadius: '12px', marginBottom: '8px',
                              background: '#f6f9fd', border: '1px solid #e3ebf6' }}>
                            <span style={{ fontSize: '13px', fontWeight: 800, whiteSpace: 'nowrap', minWidth: '66px', color: '#16294a' }}>{t12(b.start_time)}</span>
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <span style={{ display: 'block', fontSize: '12px', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: swimmerColor(b.student_name) }}>{b.student_name || '—'}</span>
                              <span style={{ display: 'block', fontSize: '11px', color: '#56647d', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {b.coach_name ? t('dash.up.coach', { name: b.coach_name }) : ''}{b.coach_name && b.course_name ? ' · ' : ''}{b.course_type_id ? tDb(locale, 'course_types', b.course_type_id, b.course_name) : b.course_name}<PoolLink id={b.location_id} prefix=" · " plain />
                              </span>
                            </span>
                            <span style={{ color: '#9aa6ba', fontSize: '15px', flexShrink: 0 }}>›</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </div>
            )
          })() : lessonView === 'week' ? (() => {
            /* The week view (owner, 2026-10-26): one card per day, big times,
               swipe sideways; this week and next, opening on today. Tapping a
               lesson opens the same detail as the month view; leave and moves
               stay on the list's cards. */
            const todayDs = getTodayLA()
            const d0 = new Date(todayDs + 'T12:00:00')
            const monday = new Date(d0); monday.setDate(d0.getDate() - ((d0.getDay() + 6) % 7))
            const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d.toISOString().slice(0, 10) })
            const all = [...pastBookings, ...upcomingBookings]
            const tH = (v?: string) => { if (!v) return ['', '']; const [h, m] = String(v).slice(0, 5).split(':').map(Number); return [`${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')}`, h >= 12 ? 'PM' : 'AM'] }
            return (
              <div className="msa-week" ref={el => { if (el && !el.dataset.placed) { el.dataset.placed = '1'; const k = days.indexOf(todayDs); const c = el.children[k] as HTMLElement | undefined; if (c) el.scrollLeft = c.offsetLeft - el.offsetLeft - 2 } }}>
                {days.map(ds => {
                  const dt = new Date(ds + 'T12:00:00')
                  const rows = all.filter(b => b.session_date === ds && b.status !== 'cancelled').sort((a, b) => a.start_time.localeCompare(b.start_time))
                  const isToday = ds === todayDs, isPast = ds < todayDs
                  return (
                    <div key={ds} className={'msa-wday' + (isToday ? ' today' : '') + (isPast ? ' past' : '')}>
                      <div className="msa-wday-h">
                        <b>{fmtDate(dt, intlOf(locale), { weekday: 'short' })}</b>
                        <span>{fmtDate(dt, intlOf(locale), { month: 'numeric', day: 'numeric' })}</span>
                        {isToday && <em>{t('dash.week.today')}</em>}
                      </div>
                      {rows.length === 0
                        ? <p className="msa-wnone">{t('dash.week.none')}</p>
                        : rows.map((b, j) => {
                          const [hm, ap] = tH(b.start_time)
                          const names = b._group ? b._group.map(x => x.student_name).filter(Boolean).join(', ') : b.student_name
                          return (
                            <button key={b.id + j} type="button" className="tap-auto msa-wles" onClick={() => openLesson(b)}>
                              <span className="tm">{hm}<small>{ap}</small></span>
                              <span className="who" style={{ color: swimmerColor(b.student_name) }}>{names || '—'}</span>
                              <span className="what">{(b.course_type_id ? tDb(locale, 'course_types', b.course_type_id, b.course_name) : b.course_name)}{b.coach_name ? ` · ${t('dash.up.coach', { name: b.coach_name })}` : ''}<PoolLink id={b.location_id} prefix=" · " plain /></span>
                            </button>
                          )
                        })}
                    </div>
                  )
                })}
              </div>
            )
          })() : upcomingBookings.length === 0 ? (
            <div style={{ background: '#fff', borderRadius: '14px', border: '1px dashed #e3ebf6', padding: '14px' }}>
              <MascotEmpty text={t('dash.noUpcoming')}>
                {!viewer && (
                  (() => {
                    // Nobody has a level yet: the next step is the assessment, for them.
                    const waiting = students.length > 0 && students.every(s => s.current_level == null)
                    return (
                      <button type="button" className="tap-auto" onClick={() => router.push(waiting && students.length === 1 ? '/booking?student=' + students[0].id : '/booking')}
                        style={{ marginTop: '4px', padding: '12px 22px', borderRadius: '12px', border: 'none', background: NAVY, color: '#fff', fontSize: '15px', fontWeight: 800, cursor: 'pointer' }}>
                        {t(waiting ? 'assess.cta.button' : 'quick.book')}
                      </button>
                    )
                  })()
                )}
              </MascotEmpty>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {/* Four lessons on one day meant four date chips saying the same
                  thing. The date is stated once above the day's lessons; each card
                  then only says what is different about it. The chip still exists
                  for the desktop card -- which of the two you see is a media
                  query, so the markup stays single. */}
              {(() => {
                const allDays: { date: string; items: Booking[] }[] = []
                for (const b of upcomingBookings) {
                  const last = allDays[allDays.length - 1]
                  if (last && last.date === b.session_date) last.items.push(b)
                  else allDays.push({ date: b.session_date, items: [b] })
                }
                // A day holding a move the other family is waiting on this
                // parent to accept is always shown: the request lapses in 15
                // minutes, and it used to sit folded under "show 2 more days"
                // (found 2026-10-07).
                const days = allDays.filter((d, i) => i < dayWindow || d.items.some(b => b.pending_action === 'reschedule'))
                return <>{days.map(day => {
                  const du = getDaysUntil(day.date)
                  const dd = new Date(day.date + 'T00:00:00')
                  return (
                    <div key={day.date} style={{ display: 'contents' }}>
                      <div className="msa-day-head">
                        <span style={{ fontSize: '13px', fontWeight: 800, color: du === 0 ? GOLD : '#16294a' }}>
                          {fmtDate(dd, intlOf(locale), { weekday: 'long', month: 'short', day: 'numeric' })}
                        </span>
                        {du === 0 && <span style={{ fontSize: '10px', fontWeight: 700, background: AMBER, color: NAVY, borderRadius: '10px', padding: '2px 8px' }}>{t('dash.up.today')}</span>}
                        {du === 1 && <span style={{ fontSize: '10px', fontWeight: 700, background: '#eef2f8', color: '#56647d', borderRadius: '10px', padding: '2px 8px' }}>{t('dash.up.tomorrow')}</span>}
                        {du >= 2 && <span className="msa-rpill b msa-rpill-sm">{t('dash.daysAway', { n: du })}</span>}
                        <span style={{ flex: 1, height: '1px', background: '#eef2f8' }} />
                        <span style={{ fontSize: '11px', color: '#56647d', whiteSpace: 'nowrap' }}>
                          {t(day.items.length === 1 ? 'dash.day.oneLesson' : 'dash.day.nLessons', { n: day.items.length })}
                        </span>
                      </div>
                      {day.items.map(booking => renderLesson(booking))}
                    </div>
                  )
                })}</>
              })()}
            </div>
          )}
          {lessonView === 'list' && (() => {
            const dates = [...new Set(upcomingBookings.map(b => b.session_date))]
            const totalDays = dates.length
            // Days already shown out of turn (an awaited move) are not "more".
            const forced = dates.slice(dayWindow).filter(d => upcomingBookings.some(b => b.session_date === d && b.pending_action === 'reschedule')).length
            const more = totalDays - dayWindow - forced
            if (more <= 0 && dayWindow <= UPCOMING_DAYS) return null
            return (
              <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                {more > 0 && (
                  <button onClick={() => setDayWindow(w => w + UPCOMING_STEP)}
                    style={{ flex: 1, padding: '10px', background: 'transparent', border: '1px solid #e3ebf6', borderRadius: '10px', color: '#56647d', fontSize: '12px', fontWeight: 600, cursor: 'pointer', letterSpacing: '0.5px' }}>
                    ▼ {t('dash.showMoreDays', { n: Math.min(UPCOMING_STEP, more) })}
                  </button>
                )}
                {dayWindow > UPCOMING_DAYS && (
                  <button onClick={collapseUpcoming}
                    style={{ flex: more > 0 ? '0 0 auto' : 1, padding: '10px 18px', background: 'transparent', border: '1px solid #e3ebf6', borderRadius: '10px', color: '#56647d', fontSize: '12px', fontWeight: 600, cursor: 'pointer', letterSpacing: '0.5px' }}>
                    ▲ {t('dash.collapse')}
                  </button>
                )}
              </div>
            )
          })()}
        </section>
          {/* The lesson detail: opened from the month and the week views, and
              from a card's next lesson -- outside the lesson list, which the
              app's 首頁 hides (owner, 2026-10-27). */}
          {lessonSheetEl}
          {lessonDetail && (() => {
            const b = lessonDetail
            const past = !!(b.session_date && b.session_date < getTodayLA())
            const dateStr = b.session_date ? fmtDate(new Date(b.session_date + 'T00:00:00'), intlOf(locale), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : ''
            const statusLabel = past ? (b.checked_in ? t('status.attended') : t('status.absent')) : b.checked_in ? t('status.checkedIn')
              : b.status === 'pending_partner' ? (isInviteToMe(b) ? (viewer ? t('dash.up.awaitingMain', { name: mainName }) : t('dash.up.awaitingYou')) : t('dash.status.pending_partner')) : t('status.confirmed')
            const statusColor = past ? (b.checked_in ? '#1f7a57' : '#c0392b') : b.checked_in ? '#1f7a57' : GOLD
            // A merged 60-minute card carries the first half's row only; both halves
            // are charged alike, so the lesson cost is twice that (found
            // 2026-10-05: the sheet said 65 points for a 130-point hour).
            // A make-up is paid with a voucher; its row stores 0 points, so
            // it read "0 points" (found 2026-10-07).
            // A card that holds two children (a sibling 1-on-2, or both in one
            // 1-on-4) is every seat on it, as the cancel dialog and the ledger
            // line count it -- it showed one seat (found 2026-10-15).
            const seats = b._group ? b._group.filter(x => x.status !== 'cancelled' && x.points_charged != null) : null
            const seatPts = seats ? (seats.length > 0 ? seats.reduce((a, x) => a + (x.points_charged ?? 0), 0) : null) : b.points_charged
            const funding = b.is_trial ? t('common.assessment') : b.voucher_id ? t('dash.funding.voucher') : seatPts != null ? t('points.unit', { n: seatPts * (b._hour ? 2 : 1) }) : '—'
            return (
              // Pop-up kind ①, a sheet (決定 9): title and ✕ on top, no 關閉 at the foot.
              <div className="msa-sheet-back" onClick={() => setLessonDetail(null)}>
                <div ref={detailBox} className="msa-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dash-detail-title" style={{ background: '#fff', maxWidth: '420px' }}>
                  <div className="msa-sheet-head" style={{ background: '#fff', alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0 }}>
                      <h2 id="dash-detail-title">{(b.course_type_id ? tDb(locale, 'course_types', b.course_type_id, b.course_name) : b.course_name) || t('dash.sheet.lesson')}</h2>
                      {b.level_min != null && b.level_max != null && (
                        <div style={{ fontSize: '12px', color: '#56647d', marginTop: '2px' }}>{t('dash.lesson.band', { r: bandRange(b.level_min, b.level_max) })}</div>
                      )}
                    </div>
                    <span style={{ marginLeft: 'auto', fontSize: '11px', fontWeight: 700, padding: '4px 10px', borderRadius: '12px', color: statusColor, background: statusColor + '22', whiteSpace: 'nowrap' }}>{statusLabel}</span>
                    <button type="button" className="msa-sheet-x tap-auto" onClick={() => setLessonDetail(null)} aria-label={t('common.close')}><span aria-hidden="true">✕</span></button>
                  </div>
                  {[
                    // Row labels were hard-coded English (found 2026-10-05).
                    { label: t('booking.sum.swimmer'), value: b.student_name || '—' },
                    { label: t('booking.sum.date'), value: dateStr },
                    { label: t('booking.sum.time'), value: `${(() => { const f = (t?: string) => { if (!t) return ''; const [h, m] = String(t).slice(0, 5).split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 === 0 ? 12 : h % 12; return `${h12}:${String(m).padStart(2, '0')} ${ap}` }; return `${f(b.start_time)} – ${f(b.end_time)}` })()}` },
                    { label: t('booking.sum.coach'), value: b.coach_name ? t('dash.up.coach', { name: b.coach_name }) : '—' },
                    ...(poolShown(pools, b.location_id) ? [{ label: t('dash.pool.label'), value: <PoolLink id={b.location_id} /> as React.ReactNode }] : []),
                    // Not for a view-only family member: no points (2026-10-23).
                    ...(viewer ? [] : [{ label: t('dash.sheet.payment'), value: funding }]),
                  ].map(row => (
                    <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid #e3ebf6' }}>
                      <span style={{ fontSize: '13px', color: '#56647d' }}>{row.label}</span>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#16294a', textAlign: 'right' }}>{row.value}</span>
                    </div>
                  ))}
                  <PoolDetails id={b.location_id} />
                  {/* Late, ill, a question about this one: straight to the desk,
                      with the lesson (50-role test, 2026-11-05). */}
                  {b.status !== 'cancelled' && (
                    <div className="msa-lsheet-more">
                      <button type="button" className="tap-auto" onClick={() => { setLessonDetail(null); chatAbout(b) }}>{t('dash.up.messageUs')}</button>
                    </div>
                  )}
                </div>
              </div>
            )
          })()}

        {/* The optional things, at the foot (owner, 2026-10-02). Booking with
            another family; refer a friend (opens the points sheet at the
            referral card -- without a visible way in almost nobody finds the
            offer); the suggestion box (owner, 2026-09-30: any time, managers only). */}
        {/* In the app these live under 我的 (/dashboard/me). */}
        <nav className="msa-more msa-home msa-web-only" aria-label={t('dash.more.label')}>
          {/* A row of three small buttons (owner, 2026-10-26), not three
              full-width rows. */}
          {!viewer && <Link href="/dashboard/partnerships" className="msa-more-row">
            <span className="msa-more-ico" aria-hidden="true"><Icon name="people" /></span>
            <span className="msa-more-link">{t('quick.partnerships')}</span>
          </Link>}
          {wallet && (
            <button className="tap-auto msa-more-row" onClick={() => { setReferralFocus(true); setPointsOpen(true) }}>
              <span className="msa-more-ico" aria-hidden="true"><Icon name="gift" /></span>
              <span className="msa-more-link">{t('dash.more.refer')}</span>
              <span className="msa-more-text">{t('dash.more.referBonus', { n: REFERRAL_POINTS })}</span>
            </button>
          )}
          <button className="tap-auto msa-more-row" onClick={() => setSuggestOpen(true)}>
            <span className="msa-more-ico" aria-hidden="true"><Icon name="chat" /></span>
            <span className="msa-more-link">{t('suggest.link')}</span>
          </button>
        </nav>

        {/* PARTNER ACCOUNTS */}


      </div>
      <style>{MOBILE_CSS}</style>
      {suggestOpen && <SuggestionSheet onClose={() => setSuggestOpen(false)} />}
      {celebrate.length > 0 && (
        <Celebration key={celebrate[0].name + celebrate[0].level + celebrate[0].stage} {...celebrate[0]}
          onClose={() => setCelebrate(q => q.slice(1))} />
      )}
      {monthlyFor && (
        <MonthlyReportSheet studentName={monthlyFor.student.full_name} initialId={monthlyFor.id}
          reports={monthlyReports.filter(m => m.studentId === monthlyFor.student.id)}
          onClose={() => setMonthlyFor(null)}
          onFeedback={(id, feedback, comment) => setMonthlyReports(list => list.map(m => m.id === id ? { ...m, feedback, feedbackComment: comment || null } : m))} />
      )}
      {reportFor && assessReports[reportFor.id] && (
        <AssessmentSheet student={reportFor} report={assessReports[reportFor.id]} onClose={() => setReportFor(null)} />
      )}
      {treeFor && (
        <StrokeMap
          studentName={treeFor.name}
          look={treeFor.look}
          currentLevel={treeFor.level}
          percentBySkillId={treeFor.percents}
          onClose={() => setTreeFor(null)}
        />
      )}
    </div>
    </PoolsCtx.Provider>
  )
}
