import { NextRequest, NextResponse } from 'next/server'
import { requireParent } from '@/lib/api-auth'
import { receiptLinkQuery } from '@/lib/receipt-link'

export const dynamic = 'force-dynamic'

/* One receipt for the app's receipt sheet (owner, 2026-12-19, version A):
   what was paid, for which period, when and how, and a short-lived signed
   link to the full receipt page (lib/receipt-link.ts) for 存成 PDF. Main and
   full guardians only -- money is closed to view-only members. */
export async function GET(req: NextRequest) {
  const ctx = await requireParent()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id') || ''
  // No id: every receipt of the family, newest first, for the 收據 list on
  // 點數明細 (owner, 2026-12-19: the receipts sat on the statement's pages
  // and were hard to find).
  if (!id) {
    const { data: rows, error } = await ctx.svc.from('invoices')
      .select('id, invoice_number, issued_at, amount, items, students(full_name)')
      .eq('parent_id', ctx.parent.id).eq('status', 'paid')
      .order('issued_at', { ascending: false }).limit(200)
    if (error) {
      console.error('[parent/receipt] list', error.message)
      return NextResponse.json({ error: 'unavailable' }, { status: 503 })
    }
    return NextResponse.json({
      receipts: (rows || []).map(r => {
        const stu = Array.isArray(r.students) ? r.students[0] : r.students
        const first = ((r.items || []) as { name?: string }[])[0]
        return { id: r.id, number: r.invoice_number, issued_at: r.issued_at, amount: Number(r.amount) || 0,
          what: first?.name || '', student_name: (stu as { full_name?: string } | null)?.full_name || '' }
      }),
    }, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (!/^[\w-]{1,64}$/.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: inv, error } = await ctx.svc.from('invoices')
    .select('id, parent_id, invoice_number, issued_at, amount, items, payment_method, status, students(full_name)')
    .eq('id', id).maybeSingle()
  if (error) {
    console.error('[parent/receipt]', error.message)
    return NextResponse.json({ error: 'unavailable' }, { status: 503 })
  }
  if (!inv || inv.parent_id !== ctx.parent.id) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const items = ((inv.items || []) as { name?: string; quantity?: number; unit_price?: number; period_end?: string | null }[])
  const stu = Array.isArray(inv.students) ? inv.students[0] : inv.students
  const q = receiptLinkQuery(inv.id)
  return NextResponse.json({
    number: inv.invoice_number,
    issued_at: inv.issued_at,
    amount: Number(inv.amount) || 0,
    status: inv.status,
    method: String(inv.payment_method || '').trim().toLowerCase(),
    student_name: (stu as { full_name?: string } | null)?.full_name || '',
    items: items.map(i => ({ name: i.name || '', quantity: i.quantity || 1, unit_price: Number(i.unit_price) || 0 })),
    period_end: items.find(i => i.period_end)?.period_end || null,
    link: q ? `/api/invoices/${inv.id}/pdf?${q}` : null,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
