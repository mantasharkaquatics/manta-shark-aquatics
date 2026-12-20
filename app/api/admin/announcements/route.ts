import { NextRequest, NextResponse, after } from 'next/server'
import { requireAdmin } from '@/lib/api-auth'
import { allAnnouncements, announcementFamilies, emailAnnouncement, pushAnnouncement, resolveAudience, type Audience, type AnnouncementKind } from '@/lib/announcements'

export const runtime = 'nodejs'
// Emails to every family go out after the answer, paced for the mail service.
export const maxDuration = 300

/* Admin > 公告 (owner, 2026-10-28; who gets it 2026-12-20; lib/announcements.ts).
   GET -> { announcements }
   GET ?families=1 -> { families } -- every family, with 封閉 (blocked)
   POST { title, body, pinned?, expires_at?, audience: 'all' | 'some',
          picked: family ids (unticked for 'all', chosen for 'some'),
          kind: 'notice' | 'promo', push?, email? }
     -> { announcement, reach, pushed, emailing }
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
    return NextResponse.json({ announcements: await allAnnouncements(auth.svc) })
  } catch (e) {
    console.error('[admin/announcements] read', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const title = typeof b?.title === 'string' ? b.title.trim() : ''
  const body = typeof b?.body === 'string' ? b.body.trim() : ''
  if (!title || title.length > 120 || body.length > 4000) return NextResponse.json({ error: 'Bad request', code: 'invalid' }, { status: 400 })
  const audience: Audience = b?.audience === 'some' ? 'some' : 'all'
  const kind: AnnouncementKind = b?.kind === 'promo' ? 'promo' : 'notice'
  const picked: string[] = Array.isArray(b?.picked) ? b.picked.filter((x: unknown) => typeof x === 'string' && UUID.test(x)).slice(0, 5000) : []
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
    .insert({ title, body, pinned: !!b?.pinned, expires_at: expires, created_by: auth.user.id, audience, recipients, excluded, kind })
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
      const n = await emailAnnouncement(svc, { title, body }, reach, kind).catch(e => {
        console.error('[admin/announcements] email', e instanceof Error ? e.message : e)
        return 0
      })
      await svc.from('announcements').update({ emailed_at: new Date().toISOString(), email_count: n }).eq('id', row.id)
    })
  }
  return NextResponse.json({ announcement: { ...row, push_count: pushed }, reach: reach.length, pushed, emailing })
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
