import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { meantFor, recordOne, verifySeenLink } from '@/lib/announcements'
import { getT, toLocale } from '@/lib/i18n/all'
import { SITE_URL } from '@/lib/site-config'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/* The button in an announcement email (owner, 2026-12-20; lib/announcements.ts).
   The link is signed for one family and one announcement, and needs no login.

   GET  -> a small page with the announcement and, when it asks for one, a
           收到 button. The page itself tells us it was seen (a POST from the
           page's script), so a mail scanner that only fetches links marks
           nothing -- the same reason the unsubscribe link asks first.
   POST ?…&do=seen -> seen by email
   POST ?…&do=ack  -> 收到 pressed (a form, so it works without script) */

function svc() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

type Row = { id: string; title: string; body: string; needs_ack: boolean | null; audience: 'all' | 'some' | null; recipients: string[] | null; excluded: string[] | null; deleted_at: string | null; expires_at: string | null }

async function load(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const id = q.get('a') || '', parent = q.get('p') || '', sig = q.get('s') || ''
  const L = toLocale(q.get('l'))
  if (!verifySeenLink(id, parent, sig)) return { L, bad: true as const }
  const db = svc()
  const { data } = await db.from('announcements')
    .select('id, title, body, needs_ack, audience, recipients, excluded, deleted_at, expires_at').eq('id', id).maybeSingle()
  const a = data as Row | null
  const live = !!a && !a.deleted_at && (!a.expires_at || Date.parse(a.expires_at) > Date.now()) && meantFor(a, parent)
  return { L, bad: false as const, db, a: live ? a : null, parent }
}

function page(L: string, inner: string, status = 200) {
  const html = `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Manta Shark Aquatics</title></head><body style="margin:0;background:#f6f9fd;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;"><div style="max-width:560px;margin:0 auto;padding:32px 16px;"><div style="text-align:center;margin-bottom:24px;color:#12254a;font-size:18px;font-weight:800;letter-spacing:0.3em;">MANTA SHARK</div><div style="background:#fff;border-radius:12px;padding:24px;color:#16294a;">${inner}</div></div></body></html>`
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}

const BUTTON = 'display:inline-block;background:#f09800;color:#12254a;font-weight:800;padding:14px 28px;border-radius:10px;text-decoration:none;border:0;font-size:16px;cursor:pointer;'

export async function GET(req: NextRequest) {
  const r = await load(req)
  const t = getT(r.L)
  if (r.bad) return page(r.L, `<p>${esc(t('ann.page.bad'))}</p>`, 400)
  if (!r.a) return page(r.L, `<p>${esc(t('ann.page.gone'))}</p><p><a href="${SITE_URL}/dashboard/chat?tab=notices">${esc(t('ann.page.open'))}</a></p>`, 404)
  const a = r.a
  const url = req.nextUrl.pathname + req.nextUrl.search
  const body = a.body ? `<p style="line-height:1.7;white-space:pre-wrap;">${esc(a.body)}</p>` : ''
  const ack = a.needs_ack
    ? `<form method="post" action="${esc(url)}&amp;do=ack" style="text-align:center;margin:24px 0 8px;"><button type="submit" style="${BUTTON}">${esc(t('ann.email.ack'))}</button></form>`
    : ''
  const seen = `<script>fetch(${JSON.stringify(url + '&do=seen')},{method:'POST'}).catch(function(){})</script>`
  return page(r.L, `<p style="color:#8a6400;font-size:12px;font-weight:700;letter-spacing:0.08em;margin:0 0 8px;">${esc(t('ann.email.eyebrow'))}</p><h2 style="margin-top:0;color:#12254a;">${esc(a.title)}</h2>${body}${ack}<p style="text-align:center;margin-top:20px;"><a href="${SITE_URL}/dashboard/chat?tab=notices" style="color:#2050a0;">${esc(t('ann.page.open'))}</a></p>${seen}`)
}

export async function POST(req: NextRequest) {
  const r = await load(req)
  const t = getT(r.L)
  const what = req.nextUrl.searchParams.get('do')
  if (r.bad) return page(r.L, `<p>${esc(t('ann.page.bad'))}</p>`, 400)
  if (!r.a) return page(r.L, `<p>${esc(t('ann.page.gone'))}</p>`, 404)
  const ack = what === 'ack' && !!r.a.needs_ack
  const ok = await recordOne(r.db, r.a.id, r.parent, 'email', 'email', ack)
  if (what !== 'ack') return NextResponse.json({ ok })
  if (!ok) return page(r.L, `<p>${esc(t('ann.page.failed'))}</p>`, 500)
  return page(r.L, `<h2 style="margin-top:0;color:#12254a;">${esc(t('ann.page.thanks'))}</h2><p style="line-height:1.6;">${esc(r.a.title)}</p><p style="text-align:center;margin-top:20px;"><a href="${SITE_URL}/dashboard/chat?tab=notices" style="color:#2050a0;">${esc(t('ann.page.open'))}</a></p>`)
}
