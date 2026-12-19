import { NextRequest, NextResponse } from 'next/server'
import { appReturnUrl, fromApp } from '@/lib/app-return'
import Stripe from 'stripe'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { readJson, badRequest } from '@/lib/http'
import { familyOf } from '@/lib/api-auth'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2026-05-27.dahlia' as any })

// POST { membership_id } → Stripe Customer Portal session URL for that
// membership's subscription. Parent can cancel (at period end), update the
// card, and view invoices there. Ownership is verified: the membership's
// student must belong to the logged-in parent.
export async function POST(req: NextRequest) {
  const cookieStore = await cookies()
  const supabaseAuth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll() { return cookieStore.getAll() }, setAll() {} } }
  )
  const { data: { user } } = await supabaseAuth.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const svc = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data: parent } = await familyOf(svc, user.id, 'id')
  if (!parent) return NextResponse.json({ error: 'Parent not found' }, { status: 403 })

  const body = await readJson(req)
  if (!body) return badRequest()
  const { membership_id } = body
  if (!membership_id) return NextResponse.json({ error: 'membership_id required' }, { status: 400 })

  const { data: tm } = await svc
    .from('team_memberships')
    .select('id, student_id, stripe_subscription_id, status')
    .eq('id', membership_id).single()
  if (!tm || !tm.stripe_subscription_id)
    return NextResponse.json({ error: 'Membership not found' }, { status: 404 })

  const { data: student } = await svc
    .from('students').select('id, parent_id').eq('id', tm.student_id).single()
  if (!student || student.parent_id !== parent.id)
    return NextResponse.json({ error: 'Membership not found' }, { status: 403 })

  try {
    const sub = await stripe.subscriptions.retrieve(tm.stripe_subscription_id)
    const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id
    if (!customerId) return NextResponse.json({ error: 'Subscription has no customer' }, { status: 500 })
    // Owner 2026-07-23: Manage opens the portal HOME (cards, invoices, cancel button);
    // the parent chooses to cancel themselves - no direct deep-link into the cancel flow.
    // From the app: a page that opens the app again (lib/app-return.ts).
    const return_url = fromApp(req) ? appReturnUrl(req, 'portal', 'cancel') : `${req.nextUrl.origin}/dashboard`
    // A failed charge: straight to changing the card (100-role review,
    // 2026-12-19: the button said 管理 and opened the portal's home). If the
    // portal refuses that flow, its home as before.
    if (body.card === true && tm.status === 'past_due') {
      try {
        const s2 = await stripe.billingPortal.sessions.create({ customer: customerId, return_url, flow_data: { type: 'payment_method_update' } } as Stripe.BillingPortal.SessionCreateParams)
        return NextResponse.json({ url: s2.url })
      } catch (e: any) {
        console.warn('portal: card update flow refused, opening the portal home:', e?.message)
      }
    }
    const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url })
    return NextResponse.json({ url: session.url })
  } catch (e: any) {
    console.error('portal session failed:', e?.message)
    return NextResponse.json({ error: 'Could not open the subscription portal. Please contact us.' }, { status: 500 })
  }
}
