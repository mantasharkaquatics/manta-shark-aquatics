import { TRIAL_PRICE_CENTS } from '@/lib/plans'
import {
  ASSESSMENT_POINTS, ASSESSMENT_CREDIT_LESSONS, ASSESSMENT_CREDIT_DAYS, BASE_POINTS,
  OFF_PEAK_DISCOUNT, OFF_PEAK_ENABLED, REFERRAL_POINTS, TOPUP_PRESETS, presetLessons, courseOpen, BIRTHDAY_GIFT_ON,
} from '@/lib/points'
import { FAQ_IDS } from '@/lib/faq'
import { translate } from '@/lib/i18n/all'

// Retrieves live data for the AI assistant.
// Two-step queries only (no nested joins) per project convention.
export async function buildKnowledgeBlock(svc: any): Promise<string> {
  const [levelsRes, skillsRes, courseRes] = await Promise.all([
    svc.from('levels').select('id, level_number, name').order('sort_order'),
    svc.from('skills').select('id, name, sort_order, level_id, stage').order('stage').order('sort_order'),
    svc.from('course_types').select('name, slug, duration_minutes, max_students').eq('is_active', true).order('sort_order'),
  ])
  const levels = levelsRes.data || []
  const skills = skillsRes.data || []
  const courseTypes = (courseRes.data || []).filter((c: { slug: string }) => courseOpen(c.slug))

  // Grouped by stage, because "which stage is my child on" is the question
  // families actually ask -- a flat list of names cannot answer it.
  const skillsByLevel = new Map<string, Map<number, string[]>>()
  for (const s of skills) {
    const byStage = skillsByLevel.get(s.level_id) || new Map<number, string[]>()
    const stage = Number(s.stage) || 1
    const arr = byStage.get(stage) || []
    arr.push(s.name)
    byStage.set(stage, arr)
    skillsByLevel.set(s.level_id, byStage)
  }

  const levelLines = levels.map((l: any) => {
    const byStage = skillsByLevel.get(l.id)
    if (!byStage) return `Level ${l.level_number} - ${l.name}`
    const stages = [...byStage.entries()].sort((a, b) => a[0] - b[0])
      .map(([stage, names]) => `Stage ${stage}: ${names.join(', ')}`)
    return `Level ${l.level_number} - ${l.name} (taught in 3 stages; a swimmer starts every level at Stage 1) | ${stages.join(' | ')}`
  })
  const courseLines = courseTypes.map((c: any) =>
    `${c.name}: ${c.duration_minutes} minutes per lesson, up to ${c.max_students} student(s) per coach`
  )
  // Pricing comes from lib/points.ts, the same module that charges the wallet,
  // so the assistant cannot quote a price the booking page will not honour.
  const priceLines = [
    'Lessons are paid for out of a points wallet. 1 point = US$1, fixed. Purchased points never expire and unused purchased points can be refunded at any time for what was paid. Bonus points the school adds without payment expire one year after they are added' + (BIRTHDAY_GIFT_ON ? ' (the birthday gift, given once a year on the birthday of each swimmer who had a lesson in the last twelve months or is on the Swim Team, expires three months after it is added)' : '') + ', are used first, and cannot be refunded for cash.',
    `The website sells exactly these amounts and nothing else: ${TOPUP_PRESETS.map(p => {
      const shape = presetLessons(p)
      return shape ? `$${p.toLocaleString('en-US')} (${shape.lessons} × ${shape.slug})` : '$' + p.toLocaleString('en-US')
    }).join(', ')}. A parent wanting a different amount must be sent to the front desk. There is no volume discount on the purchase itself.`,
    `Swim Assessment (one per swimmer, 30 min, 1-on-1): $${(TRIAL_PRICE_CENTS / 100).toFixed(0)} paid by card, not from the wallet. It is required before any lesson can be booked, because the booking calendar needs the swimmer's level. When the swimmer then takes ${ASSESSMENT_CREDIT_LESSONS} lessons within ${ASSESSMENT_CREDIT_DAYS} days of it (paid with purchased points or a make-up voucher; Swim Team does not count; a 60-minute lesson counts as 2), the family gets the fee back as ${ASSESSMENT_POINTS} bonus points (see ASSESSMENT CREDIT).`,
    'Price per swimmer per 30 minutes:',
    ...Object.entries(BASE_POINTS).filter(([slug]) => courseOpen(slug)).map(([slug, pts]) => `  ${slug}: ${pts} points ($${pts})`),
    'A 60-minute lesson costs exactly twice a 30-minute one. A 1-on-2 with two children from the same family pays for two swimmers.',
    'Swim Team is a monthly membership paid by card only (no bank transfer, no Link, no Zelle for the online subscription). It is never paid for with points.',
    'There is no VIP, loyalty or member discount: every family pays the same price.',
    `Referral: when a new family registers with an existing family's referral code and takes its first lesson paid with purchased points, both families receive ${REFERRAL_POINTS} bonus points (not refundable, valid one year). The code must be entered at registration.`,
    OFF_PEAK_ENABLED
      ? `Off-peak discount: ${Math.round(OFF_PEAK_DISCOUNT * 100)}% off, judged on the time the lesson starts. Mon-Fri 6:00-12:00 and 19:30-21:00; Sat-Sun 6:00-10:00 and 19:30-21:00. The booking calendar marks these slots.`
      : 'There is no off-peak or time-of-day discount; every time of day costs the same.',
    ...(OFF_PEAK_ENABLED ? ['The discounted price is rounded down, so the remainder always favours the family.'] : []),
    'Single lessons: bookable up to 14 days ahead; cancelling more than 24 hours ahead returns the points in full. Fixed classes (same slot and coach weekly, 10+ lessons): leave taken 24 hours ahead becomes a make-up voucher. Within 24 hours the points are not returned; each child has one grace a month that turns the lesson into a make-up voucher.',
  ]

  return [
    '=== SWIM LEVELS & SKILLS ===',
    ...levelLines,
    '',
    '=== LESSON TYPES ===',
    ...courseLines,
    '',
    '=== PRICING (points) ===',
    ...priceLines,
    '',
    // The same answers the /faq page shows, from the same dictionary keys. If a
    // parent reads an answer on the site and then asks the assistant the same
    // thing, they get one answer, not two. English only: the rest of this block
    // and the system prompt are English, and the assistant replies in the
    // family's language from there.
    '=== COMMON QUESTIONS (answer in the family\'s language; these are the wordings we publish) ===',
    ...FAQ_IDS.map(id => `Q: ${translate('en', 'faq.q.' + id)}\nA: ${translate('en', 'faq.a.' + id)}`),
  ].join('\n')
}
