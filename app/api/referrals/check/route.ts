import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { lookupReferrer } from '@/lib/referrals'
import { readJson } from '@/lib/http'
import { takeIpSlot } from '@/lib/ip-rate-limit'

export const runtime = 'nodejs'

// Register page: is this code real, and whose is it? Answers with the owner's
// first name and last initial only ("Shane C."), which is all a friend needs to
// see that they typed the right code.
export async function POST(req: NextRequest) {
  const body = await readJson(req)
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  // Open to anyone and it answers with a family's name, so a script trying
  // codes in a loop is fenced per network (review 2026-12-09). A family
  // typing a code asks a few times; 30 an hour is far beyond that.
  const slot = await takeIpSlot(svc, req, 'referral-check', 30, 60 * 60 * 1000)
  if (slot === 'limited') return NextResponse.json({ error: 'rate_limited' }, { status: 429 })
  if (slot !== 'ok') return NextResponse.json({ error: 'lookup_failed' }, { status: 500 })
  let owner
  try { owner = await lookupReferrer(svc, (body as any).code) } catch (e) {
    console.error('referrals/check:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'lookup_failed' }, { status: 500 })
  }
  if (!owner) return NextResponse.json({ valid: false })
  return NextResponse.json({ valid: true, referrer: owner.display })
}
