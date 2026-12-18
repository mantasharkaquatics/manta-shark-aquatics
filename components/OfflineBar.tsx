'use client'

import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n/provider'
import { askRefresh } from '@/lib/refresh'
import Icon from '@/components/ui/Icon'

/* No connection, said at once (owner, 2026-12-18, next-batch item 3): at the
   pool the signal comes and goes, and a family used to learn of it only when
   a button gave up. A slim bar under the top bar while the phone or browser
   says it is offline; when it is back the bar goes and the page on screen
   reads again (lib/refresh). `navigator.onLine` can say "online" on a
   network that reaches nothing -- the pages' own failure messages
   (LoadFailed) still cover that. */
export default function OfflineBar() {
  const t = useT()
  const [off, setOff] = useState(false)
  useEffect(() => {
    const sync = () => setOff(!navigator.onLine)
    const back = () => { setOff(false); askRefresh() }
    sync()
    window.addEventListener('offline', sync)
    window.addEventListener('online', back)
    return () => { window.removeEventListener('offline', sync); window.removeEventListener('online', back) }
  }, [])
  if (!off) return null
  return (
    <div className="msa-offline" role="status">
      <Icon name="wifi-off" /> {t('offline.bar')}
    </div>
  )
}
