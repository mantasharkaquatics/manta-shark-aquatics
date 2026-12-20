import { NextRequest, NextResponse, after } from 'next/server'
import { requireAdmin } from '@/lib/api-auth'
import { allAnnouncements, announcementFamilies, emailAnnouncement, pushAnnouncement, reachOf, readsFor, remindUnread, resolveAudience, type Audience, type AnnouncementKind } from '@/lib/announcements'

export const runtime = 'nodejs'
// Emails to every family go out after the answer, paced for the mail service.
export const maxDuration = 300

/* Admin > 公告 (owner, 2026-10-28; who gets it 2026-12-20; lib/announcements.ts).
   GET -> { announcements } -- each with stats { reach, seen, acked }
   GET ?families=1 -> { families } -- every family, with 封閉 (blocked)
   GET ?reads=<id> -> { families: [{ id, name, swimmers, phone, email, hasApp,
          seen_at, via, acked_at }] } -- everyone it is for, seen or not
   POST { title, body, pinned?, expires_at?, audience: 'all' | 'some',
          picked: family ids (unticked for 'all', chosen for 'some'),
          kind: 'notice' | 'promo', push?, email?, needs_ack?,
          remind_after_hours? }
     -> { announcement, reach, pushed, emailing }
   POST { remind: <id>, push, email } -> remind the families who have not
          seen it (or not pressed 收到) -> { families, pushed, emailing }
   PATCH { family, blocked } -> 封閉 / 解除封閉 a family
   DELETE ?id= -> taken down (kept, with deleted_at). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    if (req.nextUrl.searchParams.get('families')) {
      return NextResponse.json({ families: await announcementFamilies(auth.svc) })
    }
    const readsOf = req.nextUrl.searchParams.get('reads')
    if (readsOf) {
      if (!UUID.test(readsOf)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
      const { data: a } = await auth.svc.from('announcements').select('id, audience, recipients, excluded').eq('id', readsOf).maybeSingle()
      if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      const [families, reads] = await Promise.all([announcementFamilies(auth.svc), readsFor(auth.svc, [readsOf])])
      const seen = reads.get(readsOf) || new Map()
      const { data: phones } = await auth.svc.from('parents').select('id, phone').in('id', reachOf(a, families).map(f => f.id))
      const phone = new Map(((phones || []) as { id: string; phone: string | null }[]).map(p => [p.id, p.phone]))
      return NextResponse.json({
        families: reachOf(a, families).map(f => ({ ...f, phone: phone.get(f.id) || null, ...(seen.get(f.id) || { seen_at: null, via: [], acked_at: null }) })),
      })
    }
    const [list, families] = await Promise.all([allAnnouncements(auth.svc), announcementFamilies(auth.svc)])
    const reads = await readsFor(auth.svc, list.map(a => a.id))
    return NextResponse.json({
      announcements: list.map(a => {
        const forThem = reachOf(a, families).map(f => f.id)
        const r = reads.get(a.id) || new Map()
        return { ...a, stats: { reach: forThem.length, seen: forThem.filter(id => r.has(id)).length, acked: forThem.filter(id => r.get(id)?.acked_at).length } }
      }),
    })
  } catch (e) {
    console.error('[admin/announcements] read', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  if (typeof b?.remind === 'string') return remind(auth.svc, b)
  const title = typeof b?.title === 'string' ? b.title.trim() : ''
  const body = typeof b?.body === 'string' ? b.body.trim() : ''
  if (!title || title.length > 120 || body.length > 4000) return NextResponse.json({ error: 'Bad request', code: 'invalid' }, { status: 400 })
  const audience: Audience = b?.audience === 'some' ? 'some' : 'all'
  const kind: AnnouncementKind = b?.kind === 'promo' ? 'promo' : 'notice'
  const picked: string[] = Array.isArray(b?.picked) ? b.picked.filter((x: unknown) => typeof x === 'string' && UUID.test(x)).slice(0, 5000) : []
  const remindAfter = Number.isInteger(b?.remind_after_hours) && b.remind_after_hours >= 1 && b.remind_after_hours <= 336 ? b.remind_after_hours as number : null
  let expires: string | null = null
  if (typeof b?.expires_at === 'string' && b.expires_at) {
    const d = new Date(b.expires_at)
    if (isNaN(d.getTime()) || d.getTime() < Date.now()) return NextResponse.json({ error: 'Bad request', code: 'bad_expiry' }, { status: 400 })
    expires = d.toISOString()
  }

  let families
  try { families = await announcementFamilies(auth.svc) } catch (e) {
    console.error('[admin/announcements] families', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  const { recipients, excluded, reach } = resolveAudience(families, audience, picked)
  if (reach.length === 0) return NextResponse.json({ error: 'Bad request', code: 'nobody' }, { status: 400 })

  const { data: row, error } = await auth.svc.from('announcements')
    .insert({ title, body, pinned: !!b?.pinned, expires_at: expires, created_by: auth.user.id, audience, recipients, excluded, kind, needs_ack: !!b?.needs_ack, remind_after_hours: remindAfter })
    .select('*').single()
  if (error || !row) {
    console.error('[admin/announcements] insert', error?.message)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }

  let pushed: number | null = null
  if (b?.push) {
    pushed = await pushAnnouncement(auth.svc, { title, body }, reach, kind)
    await auth.svc.from('announcements').update({ pushed_at: new Date().toISOString(), push_count: pushed }).eq('id', row.id)
  }
  const emailing = !!b?.email
  if (emailing) {
    const svc = auth.svc
    after(async () => {
      const n = await emailAnnouncement(svc, { title, body }, reach, kind, { id: row.id, needsAck: !!b?.needs_ack, reminder: false }).catch(e => {
        console.error('[admin/announcements] email', e instanceof Error ? e.message : e)
        return 0
      })
      await svc.from('announcements').update({ emailed_at: new Date().toISOString(), email_count: n }).eq('id', row.id)
    })
  }
  return NextResponse.json({ announcement: { ...row, push_count: pushed }, reach: reach.length, pushed, emailing })
}

async function remind(svc: NonNullable<Awaited<ReturnType<typeof requireAdmin>>>['svc'], b: { remind: string; push?: unknown; email?: unknown }) {
  if (!UUID.test(b.remind) || (!b.push && !b.email)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const r = await remindUnread(svc, b.remind, { push: !!b.push, email: !!b.email, auto: false }).catch(e => {
    console.error('[admin/announcements] remind', e instanceof Error ? e.message : e)
    return undefined
  })
  if (r === null) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!r) return NextResponse.json({ error: 'failed' }, { status: 500 })
  if (r.emailing) after(() => r.sendEmails().then(() => undefined).catch(e => console.error('[admin/announcements] remind email', e instanceof Error ? e.message : e)))
  return NextResponse.json({ families: r.families, pushed: r.pushed, emailing: r.emailing })
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const family = typeof b?.family === 'string' && UUID.test(b.family) ? b.family : ''
  if (!family || typeof b?.blocked !== 'boolean') return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const { error } = await auth.svc.from('parents').update({ announcements_blocked: b.blocked }).eq('id', family)
  if (error) {
    console.error('[admin/announcements] block', error.message)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const { error } = await auth.svc.from('announcements').update({ deleted_at: new Date().toISOString() }).eq('id', id).is('deleted_at', null)
  if (error) {
    console.error('[admin/announcements] delete', error.message)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
