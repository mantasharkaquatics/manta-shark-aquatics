'use client'

import { useT } from '@/lib/i18n/provider'
import { ACCT_CSS } from '@/components/brand/AcctStyles'
import AppInfoPage from '@/components/brand/AppInfoPage'
import PushSettings from '@/components/PushSettings'
import Link from 'next/link'
import Icon from '@/components/ui/Icon'

/* 我的 › 通知設定 (owner, 2026-11-03): the push switches, which used to sit
   on 我的 itself, on a page of their own now that 我的 is one screen.
   They exist only inside the app (PushSettings draws nothing elsewhere). */
export default function NotificationsPage() {
  const t = useT()
  return (
    <AppInfoPage title={t('push.settings.title')}>
      <style>{ACCT_CSS + '.ai .ac-card > .ac-label:first-child { display: none; }'}</style>
      {/* Every notice the school sent, in one list (audit 2026-12-19 #13): the
          bell lives on 訊息 only, and this is where a family looking for
          "notifications" comes. Opens that same list. */}
      <nav className="ai-list" style={{ marginBottom: 12 }}>
        <Link href="/dashboard/chat?tab=notices" className="ai-row">
          <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: '50%', background: '#e8f0fb', color: '#2050a0', fontSize: 16, flexShrink: 0 }}><Icon name="bell" /></span>
          <div><b>{t('inbox.all')}</b></div>
          <i aria-hidden="true">›</i>
        </Link>
      </nav>
      <PushSettings />
    </AppInfoPage>
  )
}
