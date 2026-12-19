'use client'

import Link from 'next/link'
import { useT } from '@/lib/i18n/provider'
import AppInfoPage from '@/components/brand/AppInfoPage'
import Icon from '@/components/ui/Icon'
import { CONTACT_EMAIL } from '@/lib/site-config'

/* 我的 › 關於學校 (owner, 2026-11-03): the school's own pages, which used to
   be a list on 我的 itself, on a page of their own now that 我的 is one
   screen. Each opens the app's short version of that page. */
const ROWS = [
  { href: '/programs', ico: 'pool', key: 'page.programs' },
  { href: '/levels', ico: 'ladder', key: 'page.levels' },
  { href: '/plans', ico: 'tag', key: 'page.plans' },
  { href: '/faq', ico: 'question', key: 'page.faq' },
  { href: '/about', ico: 'fin', key: 'page.about' },
  { href: '/policies', ico: 'doc', key: 'page.policies' },
]

const ICO: React.CSSProperties = { display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: '50%', background: '#e8f0fb', color: '#2050a0', fontSize: 16, flexShrink: 0 }

export default function SchoolPage() {
  const t = useT()
  return (
    <AppInfoPage title={t('app.me.school')}>
      <nav className="ai-list">
        {ROWS.map(r => (
          <Link key={r.href} href={r.href} className="ai-row">
            <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: '50%', background: '#e8f0fb', color: '#2050a0', fontSize: 16, flexShrink: 0 }}><Icon name={r.ico} /></span>
            <div><b>{t(r.key)}</b></div>
            <i aria-hidden="true">›</i>
          </Link>
        ))}
      </nav>
      {/* How to reach the school (audit 2026-12-19 #4): the website's footer
          says it, but the app has no footer. */}
      <nav className="ai-list" style={{ marginTop: 16 }} aria-label={t('footer.contact')}>
        <a href={`mailto:${CONTACT_EMAIL}`} className="ai-row">
          <span aria-hidden="true" style={ICO}><Icon name="mail" /></span>
          <div><b>{t('footer.contact')}</b><span>{CONTACT_EMAIL}<br />{t('footer.hours')}</span></div>
          <i aria-hidden="true">›</i>
        </a>
        <Link href="/dashboard/chat" className="ai-row">
          <span aria-hidden="true" style={ICO}><Icon name="chat" /></span>
          <div><b>{t('dash.up.messageUs')}</b></div>
          <i aria-hidden="true">›</i>
        </Link>
      </nav>
    </AppInfoPage>
  )
}
