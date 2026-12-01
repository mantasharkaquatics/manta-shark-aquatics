import { NextRequest, NextResponse, after } from 'next/server'
import { pushChatReply } from '@/lib/push-text'
import { requireAdmin } from '@/lib/api-auth'
import { readJson, badRequest } from '@/lib/http'
import { sendEmailWithId } from '@/lib/email'

// A desk reply from Admin > Messages, written with the service role
// (2026-10-15, audit F39). Admin Messages used to insert it from the browser,
// which needed the browser role to hold INSERT on chat_messages -- the same
// privilege that let a family write a row as 'admin'. With every chat write
// on the server, the SQL in the audit report can take that privilege away
// from the browser without breaking the desk. sender_admin_id is the signed-in
// admin, never a value from the request.
//
// POST { thread_id, body } -> { ok, message }

const MAX_LEN = 4000
const GUEST_EMAIL_DELAY_MS = 2 * 60 * 1000

export async function POST(req: NextRequest) {
  const auth = await requireAdmin()
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { admin, svc } = auth
  const input = await readJson(req)
  if (!input || typeof input.thread_id !== 'string' || typeof input.body !== 'string') return badRequest()
  const body = input.body.trim()
  if (!body || body.length > MAX_LEN) return badRequest('Message is empty or too long')

  const { data: thread } = await svc.from('chat_threads').select('*').eq('id', input.thread_id).maybeSingle()
  if (!thread) return NextResponse.json({ error: 'Thread not found' }, { status: 404 })

  const { data: message, error } = await svc.from('chat_messages')
    // Who wrote it stays with the desk (sender_admin_id, shown on Admin >
    // Messages); families see 櫃台 only (owner, 2026-10-28).
    .insert({ thread_id: thread.id, sender_type: 'admin', body, sender_admin_id: admin.id })
    .select('*').single()
  if (error || !message) {
    console.error('[admin/chat-message]', error)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
  await svc.from('chat_threads')
    .update({ last_message_at: message.created_at || new Date().toISOString(), last_message_preview: body.slice(0, 120), unread_by_admin: false })
    .eq('id', thread.id)
  // A visitor who left an email when asking for a person (tier 3, owner
  // 2026-10-22; /api/chat/guest/contact): every reply goes to them by email
  // too, since they may never open the chat again. Families get the
  // unread-reply email instead (app/api/cron/chat-reply-email).
  // Owner, 2026-10-23: the visitor's email waits 2 minutes (Resend holds it),
  // so a reply recalled in that time is never delivered
  // (/api/admin/chat-recall cancels it by the id kept on the message).
  let emailed: boolean | undefined
  if (!thread.parent_id && thread.guest_email) {
    const id = await sendEmailWithId({
      type: 'guest_chat_reply', to: thread.guest_email, parentName: thread.guest_name || '',
      lang: thread.guest_lang || 'en', replyText: body,
    }, { scheduledAt: new Date(Date.now() + GUEST_EMAIL_DELAY_MS).toISOString() }).catch(() => null)
    emailed = id !== null
    if (id) await svc.from('chat_messages').update({ email_id: id }).eq('id', message.id)
  }
  // A family with the app hears of the reply at once (owner, 2026-12-01,
  // 決定 4): a push that says only that the desk replied -- never the
  // words -- opening 訊息. The unread-reply email still follows as before.
  if (thread.parent_id) after(() => pushChatReply(svc, thread.parent_id))
  return NextResponse.json({ ok: true, message, emailed })
}
