import { NextResponse } from 'next/server'
import { requireParent } from '@/lib/api-auth'
import { getTodayLA } from '@/lib/date'
import { graceUsedThisMonth, graceUsedOn, monthOfDate } from '@/lib/vouchers'

export const runtime = 'nodejs'

// The family's make-up vouchers that can still be used, and which children
// have already used this month's grace -- everything the dashboard needs to
// label each lesson's leave/cancel button and to list the vouchers.
export async function GET() {
  // A view-only member sees the vouchers too (owner, 2026-11-04; 20-role test: it read 'could not load' for ever).
  const ctx = await requireParent({ viewer: true })
  if (!ctx) return NextResponse.json({ error: 'Not authorized' }, { status: 401 })
  const { svc, parent } = ctx
  try {
    const today = getTodayLA()
    const [{ data: vs }, { data: kids }] = await Promise.all([
      svc.from('make_up_vouchers')
        .select('id, student_id, student2_id, course_slug, minutes, reason, expires_on, usable_from, created_at, source_booking_id')
        .eq('parent_id', parent.id).eq('status', 'active').gte('expires_on', today)
        .order('expires_on', { ascending: true }),
      svc.from('students').select('id, full_name').eq('parent_id', parent.id),
    ])
    const nameOf = new Map<string, string>((kids || []).map((k: any) => [k.id, k.full_name]))
    // Where each voucher came from: the lesson it replaced, when there was one
    // (owner, 2026-10-03). Two steps, not a nested join (see engineering rules).
    const srcIds = [...new Set((vs || []).map((v: any) => v.source_booking_id).filter(Boolean))] as string[]
    const { data: srcBookings } = srcIds.length
      ? await svc.from('bookings').select('id, class_session_id').in('id', srcIds)
      : { data: [] as any[] }
    const sessIds = [...new Set((srcBookings || []).map((b: any) => b.class_session_id).filter(Boolean))] as string[]
    const { data: srcSessions } = sessIds.length
      ? await svc.from('class_sessions').select('id, session_date, start_time').in('id', sessIds)
      : { data: [] as any[] }
    const sessOf = new Map((srcSessions || []).map((s: any) => [s.id, s]))
    const lessonOf = new Map((srcBookings || []).map((b: any) => [b.id, sessOf.get(b.class_session_id) as any]))
    const kidIds = ((kids || []) as { id: string }[]).map(k => k.id)
    const [used, usedOn] = await Promise.all([graceUsedThisMonth(svc, kidIds, today), graceUsedOn(svc, kidIds, today).catch(() => ({}))])
    // The pass counts in the LESSON's month (owner, 2026-12-01, 決定 14): a
    // lesson inside 24 hours may be next month's, so that month is sent too.
    const d = new Date(today + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1, 1)
    const nextDay = d.toISOString().slice(0, 10)
    const [usedNext, usedOnNext] = await Promise.all([graceUsedThisMonth(svc, kidIds, nextDay), graceUsedOn(svc, kidIds, nextDay).catch(() => ({}))])
    return NextResponse.json({
      vouchers: (vs || []).map((v: any) => ({
        id: v.id, studentId: v.student_id, student2Id: v.student2_id,
        studentNames: [nameOf.get(v.student_id), v.student2_id ? nameOf.get(v.student2_id) : null].filter(Boolean),
        courseSlug: v.course_slug, minutes: v.minutes, reason: v.reason, expiresOn: v.expires_on, usableFrom: v.usable_from ?? null,
        fromDate: lessonOf.get(v.source_booking_id)?.session_date ?? null,
        fromTime: lessonOf.get(v.source_booking_id)?.start_time ? String(lessonOf.get(v.source_booking_id).start_time).slice(0, 5) : null,
      })),
      graceMonth: monthOfDate(today),
      graceUsed: [...used],
      graceUsedOn: usedOn,
      graceByMonth: {
        [monthOfDate(today)]: { used: [...used], on: usedOn },
        [monthOfDate(nextDay)]: { used: [...usedNext], on: usedOnNext },
      },
    })
  } catch (e) {
    console.error('parent/vouchers failed:', e)
    return NextResponse.json({ error: 'Could not load the make-up vouchers' }, { status: 500 })
  }
}
