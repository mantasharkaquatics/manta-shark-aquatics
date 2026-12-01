import { NextRequest, NextResponse } from 'next/server'
import { getT, toLocale } from '@/lib/i18n/all'
import { appNext } from '@/lib/app-return'

export const dynamic = 'force-dynamic'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/* Where Stripe sends a family who paid, left, or managed the Swim Team from
   inside the app (lib/app-return.ts). This page is in the app's browser sheet
   or in Safari, signed out, so it says only what happened and opens the app
   (mantashark://open, with the page to show there). Nothing here is read
   from the database: the app checks the payment itself once it is open. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const L = toLocale(q.get('lang') || 'en')
  const t = getT(L)
  const kind = q.get('k') || ''
  const state = q.get('s') === 'paid' ? 'paid' : kind === 'portal' ? 'portal' : 'cancel'
  const next = appNext(kind, state, q.get('session_id'))
  const href = 'mantashark://open' + (next ? `?next=${encodeURIComponent(next)}` : '')
  const title = t(`appReturn.${state}.title`)
  const body = t(`appReturn.${state}.body`)
  const btn = 'display:inline-block;margin-top:22px;background:#f09800;color:#12254a;font-weight:800;font-size:16px;padding:14px 28px;border-radius:12px;text-decoration:none;min-height:44px;box-sizing:border-box'
  const mark = state === 'paid'
    ? '<svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#1f8a4c" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>'
    : '<svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#2050a0" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M14 8l-4 4 4 4"/></svg>'
  // Opens the app at once; the button stays for when the phone asks first
  // or the app is an old build that ignores the automatic try.
  const html = `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Manta Shark</title></head>`
    + `<body style="margin:0;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;background:#e9eff7;color:#16294a;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px;box-sizing:border-box">`
    + `<main style="background:#fff;border-radius:18px;padding:30px 24px;max-width:380px;width:100%;text-align:center">`
    + `${mark}<h1 style="font-size:21px;margin:12px 0 8px">${esc(title)}</h1>`
    + `<p style="font-size:16px;line-height:1.6;color:#46546d;margin:0">${esc(body)}</p>`
    + `<a href="${esc(href)}" style="${btn}">${esc(t('gcal.backApp'))}</a>`
    + `<p style="font-size:14px;line-height:1.5;color:#5d6a80;margin:14px 0 0">${esc(t('appReturn.hint'))}</p></main>`
    + `<script>setTimeout(function(){location.href=${JSON.stringify(href)}},500)</script></body></html>`
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}
