// The points pricing engine. Every number a parent is ever charged comes from
// here, and nothing else computes a price.
//
// One currency (1 point = US$1, never expires) and one price list. There is no
// discount anywhere: no bulk rate on purchase (which could be refunded back
// out -- "buy the big bundle, take ten lessons, refund the rest"), and since
// 2026-09 no VIP level and no off-peak rate either. The owner removed both to
// keep pricing one number a parent can check, and so a future price change is
// a single edit to BASE_POINTS. Off-peak is parked behind a switch below; VIP
// was taken out entirely and lives in git history if it is ever wanted back.
//
// Design book: the artifact published 2026-09-01. If you change a number here,
// change the User Agreement too -- parents are told these rules.


// --- Base prices, per swimmer, per 30 minutes -------------------------------
// This is the price. There is no surcharge anywhere in the system, deliberately. "Off-peak saves 3 points"
// and "peak costs 3 points more" are the same arithmetic and land completely
// differently on a parent.
export const BASE_POINTS: Record<string, number> = {
  '1on1': 65,
  '1on2': 40, // was 50 until 2026-12-23 (owner, after comparing local schools)
  '1on4': 40,
}

/** The Swim Assessment: one per swimmer, 30 minutes, 1-on-1. */
export const ASSESSMENT_POINTS = 85

/** The assessment credit (lib/assessments): take this many lessons within this
 *  many days of the assessment and the fee comes back as granted points. */
export const ASSESSMENT_CREDIT_LESSONS = 8
export const ASSESSMENT_CREDIT_DAYS = 60

/** Swim Team is a monthly subscription and never touches points. */
export const TEAM_SLUG = 'team'

// --- Buying points ------------------------------------------------------------
// No volume discount, on purpose. A discount given at purchase can be refunded
// back out -- buy the biggest bundle, take ten lessons, refund the rest, and you
// have bought lessons at the bulk rate with no commitment.
export const MIN_TOPUP_DOLLARS = 50
export const MAX_TOPUP_DOLLARS = 10_000

/**
 * How much a family we have never been paid by may put through a bank debit.
 *
 * Bank debits are not guaranteed: Stripe confirms in seconds but the money can
 * be pulled back for up to 60 days, and we credit the points immediately
 * because a parent who has just paid expects to book tonight. That trade is
 * fine at the volumes here -- the fee saving over cards dwarfs the losses -- as
 * long as one unknown family cannot walk off with a 30-lesson package on the
 * first try. Above this, the checkout offers cards only. Once a family has one
 * payment behind them that was never reversed, the cap lifts.
 */
export const FIRST_TOPUP_BANK_CAP_DOLLARS = 500

/**
 * Whether the cash-refund route will act.
 *
 * On (owner, 2026-12-08): the owner decided against a lawyer's review and had
 * the terms checked instead; Section 7 of the User Agreement already promises
 * that paid points are refundable, so the button, the FAQ answer and the /plans
 * line now match it. Only the owner can refund (the route checks).
 */
export const CASH_REFUND_ENABLED = true

/* WHAT THE STOREFRONT SELLS.

   Three class formats x three sizes. The parent picks the format first and the
   size second, which is two easy questions instead of one nine-way comparison
   -- and it keeps nine cards off a screen where hesitating costs a sale.

   The amounts are DERIVED from BASE_POINTS, never typed. Change a base price
   and every card follows; there is no second list to forget. points-check
   asserts the nine come out distinct, because two cards at the same price
   would be indistinguishable once bought. */
export const TOPUP_COURSES = ['1on1', '1on2', '1on4'] as const
// 50 came out at exactly five times the 10 -- same price per lesson, so it
// offered nothing but a bigger cheque. Two sizes is the honest
// number when there is no volume discount to justify a third.
export const TOPUP_LESSON_COUNTS = [10, 30] as const
export type TopUpCourse = (typeof TOPUP_COURSES)[number]

/* 1-on-4 group classes are CLOSED to families (owner, 2026-12-07): the first
   launch is for existing students, who take 1-on-1, 1-on-2 and Swim Team only.
   While false, no family-facing page, the chat assistant or the parent booking
   routes offer a 1-on-4 -- not on the booking page, the Points page, the
   programs pages, the FAQ or a sibling booking. Admin pages ignore this switch
   (the desk can still see and manage old group lessons). Set it back to true
   to reopen; every place reads it. */
export const GROUP_CLASSES_OPEN = false
// Before reopening: a 1-on-4 costs the same as a 1-on-2 now (40), so give it its
// own price first, or two top-up cards sell for the same amount.

/* The birthday gift: one 30-minute 1-on-1's worth of points (owner,
   2026-12-21; off from 2026-12-07 until then, before that one 1-on-4). Who
   gets it and when: lib/birthday.ts. The AI, the terms and the pages read
   these too. false = the card still goes, with no gift and no points. */
export const BIRTHDAY_GIFT_ON = true
export const BIRTHDAY_GIFT_POINTS = BIRTHDAY_GIFT_ON ? BASE_POINTS['1on1'] : 0

/** The courses a family can book or buy points for right now. */
export function courseOpen(slug: string | null | undefined): boolean {
  return GROUP_CLASSES_OPEN || slug !== '1on4'
}

/** What a parent booking route answers for a closed course (lib/i18n/errors
 *  maps it to err.courseClosed). */
export const COURSE_CLOSED_ERROR = 'This class is not offered right now. Please choose a 1-on-1 or 1-on-2 lesson.'

/** The top-up cards the Points page shows (1-on-4 only while it is open). */
export const TOPUP_COURSES_SHOWN: readonly TopUpCourse[] = TOPUP_COURSES.filter(c => courseOpen(c))

export function topUpAmount(slug: TopUpCourse, lessons: number): number {
  return BASE_POINTS[slug] * lessons
}

/** Every amount the website will sell, ascending. The chat assistant and the
 *  server validate against this; the POS deliberately does not, because the
 *  front desk still takes odd amounts in person. */
export const TOPUP_PRESETS: readonly number[] = [
  ...new Set(TOPUP_COURSES_SHOWN.flatMap(s => TOPUP_LESSON_COUNTS.map(n => topUpAmount(s, n)))),
].sort((a, b) => a - b)

/* What a given amount buys, for labelling it in prose (the chat assistant, the
   knowledge sheet). 650 points buys exactly ten private lessons. */
export function presetLessons(dollars: number): { slug: TopUpCourse; lessons: number } | null {
  for (const slug of TOPUP_COURSES_SHOWN) {
    for (const lessons of TOPUP_LESSON_COUNTS) {
      if (topUpAmount(slug, lessons) === dollars) return { slug, lessons }
    }
  }
  return null
}

// --- Off-peak ----------------------------------------------------------------
export const OFF_PEAK_DISCOUNT = 0.05
/**
 * Off-peak pricing is switched OFF (owner, 2026-09): no lesson is discounted
 * for its time of day, and no page mentions it. The hours and the rate are
 * kept below so it can come back by setting this to true -- the booking page,
 * the Points page and the terms all read this switch.
 */
export const OFF_PEAK_ENABLED = false

// Minutes from midnight, in the school's local time. Weekday 0 = Sunday.
// The pool opens 6:00 and closes 21:00 daily; on weekdays half of that is
// off-peak, which is fine at 5% but worth re-checking before widening it.
const OFF_PEAK_WINDOWS: Record<number, [number, number][]> = {
  0: [[6 * 60, 10 * 60], [19 * 60 + 30, 21 * 60]], // Sun
  1: [[6 * 60, 12 * 60], [19 * 60 + 30, 21 * 60]], // Mon
  2: [[6 * 60, 12 * 60], [19 * 60 + 30, 21 * 60]],
  3: [[6 * 60, 12 * 60], [19 * 60 + 30, 21 * 60]],
  4: [[6 * 60, 12 * 60], [19 * 60 + 30, 21 * 60]],
  5: [[6 * 60, 12 * 60], [19 * 60 + 30, 21 * 60]], // Fri
  6: [[6 * 60, 10 * 60], [19 * 60 + 30, 21 * 60]], // Sat
}

/** 'HH:MM' or 'HH:MM:SS' -> minutes from midnight. */
function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + (m || 0)
}

/**
 * Judged on the START time only. A 30-minute lesson beginning 11:45 on a
 * Tuesday is off-peak even though it ends after noon -- the parent picked an
 * off-peak slot, and a rule they can check against the clock beats one that is
 * technically neater.
 *
 * dateStr is 'YYYY-MM-DD' in the school's local date; parsed as a plain date so
 * a UTC server cannot shift it a day.
 */
export function isOffPeak(dateStr: string, startTime: string): boolean {
  return OFF_PEAK_ENABLED && isInOffPeakWindow(dateStr, startTime)
}

/** Whether a start time falls inside the off-peak hours, switch or no switch. */
export function isInOffPeakWindow(dateStr: string, startTime: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const mins = toMinutes(startTime)
  return (OFF_PEAK_WINDOWS[weekday] || []).some(([from, to]) => mins >= from && mins < to)
}

// --- The price ----------------------------------------------------------------
export type PriceInput = {
  /** course_types.slug, or omit and set isAssessment. */
  courseSlug?: string | null
  isAssessment?: boolean
  /** 30 or 60. An hour lesson is two consecutive slots and costs twice. */
  minutes?: number
  sessionDate: string
  startTime: string
  /** Swimmers this family is paying for in this lesson. 1-on-2 with two of
   *  your own children is 2; sharing with another family is 1 each. */
  seats?: number
}

export type PriceBreakdown = {
  /** Per seat, per lesson, before any discount. */
  base: number
  seats: number
  /** 1 for a 30-minute lesson, 2 for an hour. */
  halfHours: number
  offPeak: boolean
  offPeakPct: number
  /** Per seat, per half-hour, after discounts. What a booking row records. */
  perHalfHour: number
  /** Per seat, after discounts, for the whole lesson. */
  perSeat: number
  /** What the wallet is actually debited. */
  charged: number
}

/**
 * A discount (off-peak, when switched on) is floored, so any remainder goes to
 * the parent. With it off, the price is simply the base.
 */
export function priceLesson(input: PriceInput): PriceBreakdown {
  const seats = Math.max(1, input.seats ?? 1)
  const halfHours = (input.minutes ?? 30) === 60 ? 2 : 1

  if (input.courseSlug === TEAM_SLUG) {
    throw new Error('Swim Team is a monthly membership and is not paid with points')
  }

  const unit = input.isAssessment
    ? ASSESSMENT_POINTS
    : BASE_POINTS[input.courseSlug ?? '']
  if (unit === undefined) {
    throw new Error(`No points price for course "${input.courseSlug}"`)
  }

  const base = unit * halfHours
  const offPeak = isOffPeak(input.sessionDate, input.startTime)
  const offPeakPct = offPeak ? OFF_PEAK_DISCOUNT : 0

  // Floored per half-hour, then multiplied up. An hour lesson is stored as two
  // half-hour bookings, so pricing the hour as one flooring would leave the two
  // rows unable to add up to the total -- off by the rounding remainder, in
  // whichever direction the arithmetic happened to fall. This way an hour costs
  // exactly twice a half hour, and every row carries a whole number.
  const perHalfHour = Math.floor(unit * (1 - offPeakPct))
  const perSeat = perHalfHour * halfHours

  return {
    base,
    seats,
    halfHours,
    offPeak,
    offPeakPct,
    perHalfHour,
    perSeat,
    charged: perSeat * seats,
  }
}

// --- Late-cancellation forgiveness -------------------------------------------
// One allowance per ten lessons completed on the family account.
export const LESSONS_PER_FORGIVENESS = 10

export function forgivenessAvailable(lessonsCompleted: number, forgivenessUsed: number): number {
  return Math.max(0, Math.floor(lessonsCompleted / LESSONS_PER_FORGIVENESS) - forgivenessUsed)
}

// --- Granted points expire ---------------------------------------------------
// Points we GIVE -- a referral reward, a bonus at the front desk, a goodwill
// adjustment -- last one year from the day they are added (owner, 2026-09).
// Points a family PAID for never expire; nothing here touches them.
export const GRANTED_POINTS_VALID_MONTHS = 12

/** When points granted at `from` stop being spendable. */
export function grantedExpiry(from: Date = new Date()): string {
  const d = new Date(from.getTime())
  d.setUTCMonth(d.getUTCMonth() + GRANTED_POINTS_VALID_MONTHS)
  return d.toISOString()
}

// --- Referrals -----------------------------------------------------------------
// Both families receive this, as granted points, once the new family has taken
// its first lesson paid with purchased points (lib/referrals.ts). 40 is one
// 1-on-4 lesson.
export const REFERRAL_POINTS = 40

// --- Money --------------------------------------------------------------------
/** 1 point = US$1, fixed forever. Both directions, so nothing can drift. */
export const CENTS_PER_POINT = 100
export const pointsToCents = (points: number) => points * CENTS_PER_POINT
export const centsToPoints = (cents: number) => Math.floor(cents / CENTS_PER_POINT)

/**
 * Cash refund for an unused balance. Only purchased points are refundable --
 * points an admin granted were never paid for, and refunding them would turn a
 * courtesy into a withdrawal.
 */
export const refundableCents = (balancePurchased: number) => pointsToCents(balancePurchased)
