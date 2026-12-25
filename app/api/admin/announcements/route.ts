import { NextRequest, NextResponse, after } from 'next/server'
import { requireAdmin } from '@/lib/api-auth'
import { allAnnouncements, announcementFamilies, dispatchAnnouncement, emailTest, familyTags, reachOf, readsFor, releaseAnnouncement, remindUnread, resolveAudience, testPhoneHint, textTest, type Audience, type AnnouncementKind } from '@/lib/announcements'
import { smsHourOk, smsScheduleOk } from '@/lib/announcement-sms'
import { getAdminLocale } from '@/lib/i18n/admin-locale'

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
   POST { ..., send_at } -> kept waiting (pending) until then -> { scheduled }
   POST { send_now: <id> } -> a waiting one goes now
   POST { test: true, title, body, kind, needs_ack, sms? } -> a [TEST] copy to
          the desk's own email address, and with sms a [TEST] text to the
          school's phone (ADMIN_ALERT_PHONE)
   POST and PUT take sms: a school notice also texted (lib/announcement-
          sms.ts): refused for an offer and outside the hours (sms_quiet).
   PUT  { id, title, body, pinned, expires_at, needs_ack, send_at?, push?,
          email? } -> the words changed (edited_at); a waiting one may also
          change its time and how it goes. Who it is for does not change.
   PATCH { family, blocked } -> 封閉 / 解除封閉 a family
   DELETE ?id= -> taken down (kept, with deleted_at). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    if (req.nextUrl.searchParams.get('families')) {
      const [families, extra] = await Promise.all([announcementFamilies(auth.svc), familyTags(auth.svc).catch(e => {
        console.error('[admin/announcements] tags', e instanceof Error ? e.message : e)
        return null
      })])
      const none = { levels: [], coaches: [], team: false, fixed: false, soon: false }
      return NextResponse.json({
        families: families.map(f => ({ ...f, ...(extra?.tags.get(f.id) || none) })),
        coaches: extra?.coaches || [],
        testPhone: testPhoneHint(),
      })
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
        if (a.pending) return { ...a, stats: null }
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
  if (typeof b?.send_now === 'string') return sendNow(auth.svc, b.send_now)
  const words = readWords(b)
  if ('error' in words) return words.error
  const { title, body, expires } = words
  const kind: AnnouncementKind = b?.kind === 'promo' ? 'promo' : 'notice'
  const sms = !!b?.sms
  if (sms && kind === 'promo') return NextResponse.json({ error: 'Bad request', code: 'sms_promo' }, { status: 400 })
  if (b?.test) {
    const to = auth.user.email
    if (!to) return NextResponse.json({ error: 'Bad request', code: 'no_email' }, { status: 400 })
    const [ok, text] = await Promise.all([
      emailTest(to, { title, body }, await getAdminLocale(), kind, !!b?.needs_ack),
      sms ? textTest({ title, body }) : Promise.resolve(null),
    ])
    return NextResponse.json({ ok, to, phone: text ? (text.ok ? testPhoneHint() : null) : undefined, smsFailed: !!text && !text.ok }, { status: ok ? 200 : 500 })
  }
  const audience: Audience = b?.audience === 'some' ? 'some' : 'all'
  const picked: string[] = Array.isArray(b?.picked) ? b.picked.filter((x: unknown) => typeof x === 'string' && UUID.test(x)).slice(0, 5000) : []
  const remindAfter = Number.isInteger(b?.remind_after_hours) && b.remind_after_hours >= 1 && b.remind_after_hours <= 336 ? b.remind_after_hours as number : null
  const sendAt = readSendAt(b?.send_at)
  if (sendAt === false) return NextResponse.json({ error: 'Bad request', code: 'bad_send_at' }, { status: 400 })
  if (sms && !(sendAt ? smsScheduleOk(new Date(sendAt)) : smsHourOk())) return NextResponse.json({ error: 'Bad request', code: 'sms_quiet' }, { status: 400 })

  let families
  try { families = await announcementFamilies(auth.svc) } catch (e) {
    console.error('[admin/announcements] families', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  const { recipients, excluded, reach } = resolveAudience(families, audience, picked)
  if (reach.length === 0) return NextResponse.json({ error: 'Bad request', code: 'nobody' }, { status: 400 })

  const { data: row, error } = await auth.svc.from('announcements')
    .insert({
      title, body, pinned: !!b?.pinned, expires_at: expires, created_by: auth.user.id, audience, recipients, excluded, kind,
      needs_ack: !!b?.needs_ack, remind_after_hours: remindAfter,
      pending: !!sendAt, send_at: sendAt, want_push: !!b?.push, want_email: !!b?.email,
      // Only when chosen: before docs/migration-announcement-sms.sql the column is not there.
      ...(sms ? { want_sms: true } : {}),
    })
    .select('id').single()
  if (error || !row) {
    console.error('[admin/announcements] insert', error?.message)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  if (sendAt) return NextResponse.json({ scheduled: sendAt, reach: reach.length })

  const r = await dispatchAnnouncement(auth.svc, row.id, { push: !!b?.push, email: !!b?.email, sms })
  if (!r) return NextResponse.json({ error: 'failed' }, { status: 500 })
  if (r.emailing || r.texting) after(r.sendLater)
  return NextResponse.json({ reach: r.reach, pushed: r.pushed, emailing: r.emailing, texting: r.texting })
}

/** Title, body and end date as typed, or the answer refusing them. */
function readWords(b: Record<string, unknown>): { title: string; body: string; expires: string | null } | { error: NextResponse } {
  const title = typeof b?.title === 'string' ? b.title.trim() : ''
  const body = typeof b?.body === 'string' ? b.body.trim() : ''
  if (!title || title.length > 120 || body.length > 4000) return { error: NextResponse.json({ error: 'Bad request', code: 'invalid' }, { status: 400 }) }
  let expires: string | null = null
  if (typeof b?.expires_at === 'string' && b.expires_at) {
    const d = new Date(b.expires_at)
    if (isNaN(d.getTime()) || d.getTime() < Date.now()) return { error: NextResponse.json({ error: 'Bad request', code: 'bad_expiry' }, { status: 400 }) }
    expires = d.toISOString()
  }
  return { title, body, expires }
}

/** null = now; an ISO time a few minutes to 60 days ahead; false = refused. */
function readSendAt(v: unknown): string | null | false {
  if (v == null || v === '') return null
  if (typeof v !== 'string') return false
  const t = Date.parse(v)
  if (isNaN(t) || t < Date.now() + 60000 || t > Date.now() + 60 * 86400000) return false
  return new Date(t).toISOString()
}

type Svc = NonNullable<Awaited<ReturnType<typeof requireAdmin>>>['svc']

async function sendNow(svc: Svc, id: string) {
  if (!UUID.test(id)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const { data: w } = await svc.from('announcements').select('want_sms').eq('id', id).maybeSingle()
  if ((w as { want_sms?: boolean } | null)?.want_sms && !smsHourOk()) return NextResponse.json({ error: 'Bad request', code: 'sms_quiet' }, { status: 400 })
  const r = await releaseAnnouncement(svc, id)
  if (!r) return NextResponse.json({ error: 'Not found', code: 'not_waiting' }, { status: 404 })
  if (r.emailing || r.texting) after(r.sendLater)
  return NextResponse.json({ reach: r.reach, pushed: r.pushed, emailing: r.emailing, texting: r.texting })
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const id = typeof b?.id === 'string' && UUID.test(b.id) ? b.id : ''
  if (!id) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const words = readWords(b)
  if ('error' in words) return words.error
  const { data: cur } = await auth.svc.from('announcements').select('id, pending, kind').eq('id', id).is('deleted_at', null).maybeSingle()
  if (!cur) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const patch: Record<string, unknown> = {
    title: words.title, body: words.body, expires_at: words.expires, pinned: !!b?.pinned, needs_ack: !!b?.needs_ack,
  }
  if ((cur as { pending: boolean }).pending) {
    const sendAt = readSendAt(b?.send_at)
    if (!sendAt) return NextResponse.json({ error: 'Bad request', code: 'bad_send_at' }, { status: 400 })
    Object.assign(patch, { send_at: sendAt, want_push: !!b?.push, want_email: !!b?.email })
    if (typeof b?.sms === 'boolean') {
      if (b.sms && (cur as { kind?: string }).kind === 'promo') return NextResponse.json({ error: 'Bad request', code: 'sms_promo' }, { status: 400 })
      if (b.sms && !smsScheduleOk(new Date(sendAt))) return NextResponse.json({ error: 'Bad request', code: 'sms_quiet' }, { status: 400 })
      patch.want_sms = b.sms
    }
  } else {
    patch.edited_at = new Date().toISOString()
  }
  const { error } = await auth.svc.from('announcements').update(patch).eq('id', id)
  if (error) {
    console.error('[admin/announcements] edit', error.message)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

async function remind(svc: Svc, b: { remind: string; push?: unknown; email?: unknown }) {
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
