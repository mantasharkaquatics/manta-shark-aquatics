'use client'

import { useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { CHAT_OPEN_EVENT } from '@/lib/chat-open'
import { appLook } from '@/lib/native-app'
import { createClient } from '@/lib/supabase/client'
import { useIsMobile } from '@/lib/use-is-mobile'
import ChatWidget, { claimGuestChat } from '@/components/ChatWidget'
import { myParentId } from '@/lib/my-parent'

/* The chat button on every public, account and sign-in page (owner,
   2026-09-28). It used to be mounted page by page for signed-in parents only,
   so it was missing from most of the site, and a visitor could not ask
   anything before signing up. Mounted once per layout, it follows the visitor
   from page to page; signed out it runs as a guest chat (see ChatWidget).

   The admin and coach areas have their own layouts and do not include it. */
export default function GlobalChat() {
  const pathname = usePathname()
  const isPhone = useIsMobile(641)
  // undefined = not known yet; null = signed out (or not a parent account).
  const [parentId, setParentId] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    const supabase = createClient()
    let alive = true
    const apply = async (uid?: string) => {
      if (!uid) { if (alive) setParentId(null); return }
      const familyId = await myParentId(supabase, uid)
      const data = familyId ? { id: familyId } : null
      // Chatted as a visitor in this browser before signing in: the
      // conversation becomes the family's as soon as they are signed in,
      // whether or not they open the chat, so the team sees who it was
      // (owner, 2026-09-28). Done before the widget mounts, so it opens on
      // the account thread with those messages already in it.
      if (data?.id) await claimGuestChat()
      if (alive) setParentId(data?.id ?? null)
    }
    /* The subscription alone, as in Navbar (found 2026-10-08): subscribing
       replays INITIAL_SESSION, so an extra getUser() ran the parents lookup and
       claimGuestChat twice for every page load. TOKEN_REFRESHED, or a repeat
       event for the same account, changes nothing here. setTimeout: Supabase
       warns that calling the client inside this callback can deadlock. */
    let lastUid: string | null | undefined
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') return
      const uid = session?.user?.id ?? null
      if (uid === lastUid) return
      lastUid = uid
      setTimeout(() => { apply(uid ?? undefined) }, 0)
    })
    return () => { alive = false; subscription.unsubscribe() }
  }, [])

  if (parentId === undefined) return null
  // The app's message screen has the conversation itself (variant 'page').
  if (pathname === '/dashboard/chat') return null
  /* Not over the sign-in forms, nor over booking on a phone (2026-11-04):
     the bubble sat on the password eye, the consent text, the calendar's
     Saturday column and the 繼續 button. Both pages have their own help. */
  const bare = pathname.replace(/^\/(zh-Hant|zh-Hans)(?=\/|$)/, '') || '/'
  if (/^\/(login|register|forgot-password|reset-password)(\/|$)/.test(bare)) return null
  if (isPhone && bare.startsWith('/booking')) return <BookingChatDoor signedIn={!!parentId} />
  const lift = 0
  // Keyed on the account, so signing in or out starts the right kind of chat.
  return <ChatWidget key={parentId ?? 'guest'} parentId={parentId} lift={lift} />
}

/* On a phone the booking page has no chat bubble (2026-11-04), so its
   傳訊息給我們 buttons had nobody to answer them (20-role test): the chat's
   own page opens, and takes the request (lib/chat-open). In the app the
   訊息 tab's widget does this itself. */
function BookingChatDoor({ signedIn }: { signedIn: boolean }) {
  const router = useRouter()
  useEffect(() => {
    if (!signedIn || appLook()) return
    const go = () => router.push('/dashboard/chat')
    window.addEventListener(CHAT_OPEN_EVENT, go)
    return () => window.removeEventListener(CHAT_OPEN_EVENT, go)
  }, [signedIn, router])
  return null
}
