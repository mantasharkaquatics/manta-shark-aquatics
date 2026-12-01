import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api-auth'
import { readJson, badRequest } from '@/lib/http'
import { getTodayLA } from '@/lib/date'
import { addDaysStr, issueVoucher, VOUCHER_DAYS } from '@/lib/vouchers'
import { allRows, allRowsIn } from '@/lib/db-paging'

export const runtime = 'nodejs'

// The front desk's view of make-up vouchers (docs/fixed-class-spec.md):
// every voucher, newest first, with the family and the lesson it came from;
// issue one by hand; void one with a reason.
export async function GET() {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { svc } = auth
  /* Every active voucher, plus the newest 500 of the rest (found 2026-10-15).
     One read of the newest 500 by created_at decided which vouchers the desk
     could see, so an old voucher still in force -- a leave voucher for a
     far-off lesson, a desk one with a late expiry -- dropped out of Active
     and could not be voided while the family could still use it. */
  const COLS = 'id, parent_id, student_id, student2_id, course_slug, minutes, reason, status, expires_on, usable_from, extended_at, source_booking_id, used_booking_id, used_at, void_reason, note, created_at'
  const [activeRes, pastRes] = await Promise.all([
    allRows(() => svc.from('make_up_vouchers').select(COLS).eq('status', 'active')
      .order('created_at', { ascending: false }).order('id')),
    svc.from('make_up_vouchers').select(COLS).neq('status', 'active')
      .order('created_at', { ascending: false }).limit(500),
  ])
  const error = activeRes.error || pastRes.error
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const rows = [...activeRes.data, ...(pastRes.data || [])]
    .sort((x: any, y: any) => String(y.created_at).localeCompare(String(x.created_at)))
  const parentIds = [...new Set(rows.map((v: any) => v.parent_id))] as string[]
  const studentIds = [...new Set(rows.flatMap((v: any) => [v.student_id, v.student2_id]).filter(Boolean))] as string[]
  const bookingIds = [...new Set(rows.flatMap((v: any) => [v.source_booking_id, v.used_booking_id]).filter(Boolean))] as string[]
  // In chunks: with every active voucher the id lists have no fixed size.
  const [{ data: ps }, { data: ss }, { data: bs }, { data: families }] = await Promise.all([
    allRowsIn(parentIds, ids => svc.from('parents').select('id, first_name, last_name').in('id', ids).order('id')),
    allRowsIn(studentIds, ids => svc.from('students').select('id, full_name').in('id', ids).order('id')),
    allRowsIn(bookingIds, ids => svc.from('bookings').select('id, class_session_id').in('id', ids).order('id')),
    // For the issue form: every family and their swimmers. Paged: one read
    // stopped at the API's 1,000-row cap, and families late in name order
    // could not be given a voucher (found 2026-10-08). id breaks name ties so
    // pages cannot overlap.
    allRows(() => svc.from('parents').select('id, first_name, last_name, students(id, full_name, current_level, is_active)').order('last_name').order('id'))
      .then(r => { if (r.error) console.error('vouchers families: read failed:', r.error.message || r.error); return r }),
  ])
  const sessIds = [...new Set((bs || []).map((b: any) => b.class_session_id))] as string[]
  const { data: sess } = await allRowsIn(sessIds, ids => svc.from('class_sessions').select('id, session_date, start_time').in('id', ids).order('id'))
  const pName = new Map((ps || []).map((p: any) => [p.id, `${p.first_name || ''} ${p.last_name || ''}`.trim()]))
  const sName = new Map((ss || []).map((s: any) => [s.id, s.full_name]))
  const sessOf = new Map((sess || []).map((s: any) => [s.id, s]))
  const lessonOf = new Map((bs || []).map((b: any) => [b.id, sessOf.get(b.class_session_id)]))
  const when = (id: string | null) => {
    const s: any = id ? lessonOf.get(id) : null
    return s ? `${s.session_date} ${String(s.start_time).slice(0, 5)}` : null
  }
  return NextResponse.json({
    today: getTodayLA(),
    vouchers: rows.map((v: any) => ({
      ...v,
      family: pName.get(v.parent_id) || '',
      swimmers: [sName.get(v.student_id), v.student2_id ? sName.get(v.student2_id) : null].filter(Boolean),
      fromLesson: when(v.source_booking_id),
      usedFor: when(v.used_booking_id),
    })),
    families: (families || []).map((f: any) => ({
      id: f.id, name: `${f.first_name || ''} ${f.last_name || ''}`.trim(),
      // Active swimmers only (found 2026-10-15): a deactivated one was listed
      // unmarked, and a voucher for them could not be used. A family left
      // with none drops out of the list below.
      students: (f.students || []).filter((s: any) => s.is_active !== false).map((s: any) => ({ id: s.id, name: s.full_name })),
    })).filter((f: any) => f.students.length > 0),
  })
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { svc, admin } = auth
  const body = await readJson(req)
  if (!body) return badRequest()

  if (body.action === 'issue') {
    const parentId = String(body.parent_id || '')
    const studentId = String(body.student_id || '')
    const student2Id = body.student2_id ? String(body.student2_id) : null
    const courseSlug = String(body.course_slug || '')
    const minutes = Number(body.minutes) === 60 ? 60 : 30
    if (!parentId || !studentId || !['1on1', '1on2', '1on4'].includes(courseSlug))
      return NextResponse.json({ error: 'Choose the family, the swimmer and the kind of lesson.', code: 'missing_fields' }, { status: 400 })
    if (courseSlug === '1on2' && (!student2Id || student2Id === studentId))
      return NextResponse.json({ error: 'A 1-on-2 voucher is for two swimmers of the same family.', code: 'pair_needed' }, { status: 400 })
    if (courseSlug !== '1on1' && minutes !== 30)
      return NextResponse.json({ error: 'Only a 1-on-1 voucher can be for 60 minutes.', code: 'sixty_private_only' }, { status: 400 })
    const { data: kids } = await svc.from('students').select('id, is_active').eq('parent_id', parentId)
      .in('id', [studentId, student2Id].filter(Boolean) as string[])
    if ((kids || []).length !== (student2Id ? 2 : 1))
      return NextResponse.json({ error: 'That swimmer is not in this family.', code: 'not_in_family' }, { status: 400 })
    if ((kids || []).some((k: any) => k.is_active === false))
      return NextResponse.json({ error: 'That swimmer is deactivated. Reactivate them on Members first.', code: 'swimmer_inactive' }, { status: 400 })
    const today = getTodayLA()
    const expiresOn = typeof body.expires_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expires_on) && body.expires_on >= today
      ? body.expires_on : addDaysStr(today, VOUCHER_DAYS)
    const note = String(body.note || '').trim().slice(0, 300)
    if (!note) return NextResponse.json({ error: 'Write why this voucher is being issued.', code: 'reason_required' }, { status: 400 })
    const r = await issueVoucher(svc, {
      parentId, studentId, student2Id: courseSlug === '1on2' ? student2Id : null, courseSlug, minutes,
      reason: 'admin', expiresOn, createdBy: admin.id, note,
    })
    if (!r.voucher) return NextResponse.json({ error: r.error || 'Could not issue the voucher.', code: 'server' }, { status: 500 })
    return NextResponse.json({ ok: true, voucher: r.voucher })
  }

  if (body.action === 'void') {
    const id = String(body.id || '')
    const reason = String(body.reason || '').trim().slice(0, 300)
    if (!id || !reason) return NextResponse.json({ error: 'Write why this voucher is being voided.', code: 'reason_required' }, { status: 400 })
    const { data } = await svc.from('make_up_vouchers')
      .update({ status: 'void', voided_by: admin.id, voided_at: new Date().toISOString(), void_reason: reason })
      .eq('id', id).eq('status', 'active').select('id, reason')
    if (!data || data.length === 0)
      return NextResponse.json({ error: 'Only an unused voucher can be voided. Refresh and try again.', code: 'not_unused' }, { status: 409 })
    // Ill, with a doctor's note: the month's late-cancel pass is given back
    // (owner, 2026-12-01, 決定 13; docs/migration-grace-returned.sql).
    if (body.return_grace === true && (data[0] as { reason?: string }).reason === 'grace') {
      const { error: gErr } = await svc.from('make_up_vouchers').update({ grace_returned: true }).eq('id', id)
      if (gErr) {
        console.error('admin vouchers: grace not given back', gErr.message)
        return NextResponse.json({ ok: true, graceReturned: false, code: 'grace_not_returned' })
      }
      return NextResponse.json({ ok: true, graceReturned: true })
    }
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
