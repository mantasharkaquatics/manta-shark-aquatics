import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/api-auth'
import { allRows } from '@/lib/db-paging'
import { getT, dateTag } from '@/lib/i18n/all'
import { getAdminLocale } from '@/lib/i18n/admin-locale'

export const dynamic = 'force-dynamic'

export async function generateMetadata() {
  const t = getT(await getAdminLocale())
  return { title: t('admin.aiUsage.title') }
}

// What the AI cost, month by month (owner, 2026-12-09). The rows come from
// lib/ai-usage.ts; this page only adds them up. Months are Los Angeles months.
const FEATURES = ['parent_chat', 'guest_chat', 'lesson_note', 'transcribe', 'note_translate', 'monthly_report', 'report_translate'] as const

const monthOf = (iso: string) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).formatToParts(new Date(iso))
  return `${p.find(x => x.type === 'year')!.value}-${p.find(x => x.type === 'month')!.value}`
}
const usd = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const daysAgoIso = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

type Row = { created_at: string; feature: string; provider: string; cost_usd: number | string }
type Sum = { calls: number; cost: number }

export default async function AdminAiUsagePage() {
  const auth = await requireAdmin()
  if (!auth) redirect('/login')
  const locale = await getAdminLocale()
  const t = getT(locale)

  // A year and a bit, so last year's same month is on the page.
  const since = daysAgoIso(400)
  const { data, error } = await allRows(() => auth.svc.from('ai_usage')
    .select('id, created_at, feature, provider, cost_usd')
    .gte('created_at', since)
    .order('created_at', { ascending: false }).order('id'))
  const missing = !!error && ['42P01', 'PGRST205'].includes((error as { code?: string }).code || '')

  const byMonth = new Map<string, Sum>()
  const byFeature = new Map<string, Sum>()
  const thisMonth = monthOf(new Date().toISOString())
  for (const r of (data || []) as Row[]) {
    const m = monthOf(r.created_at)
    const c = Number(r.cost_usd) || 0
    const s = byMonth.get(m) || { calls: 0, cost: 0 }
    s.calls++; s.cost += c; byMonth.set(m, s)
    if (m === thisMonth) {
      const f = byFeature.get(r.feature) || { calls: 0, cost: 0 }
      f.calls++; f.cost += c; byFeature.set(r.feature, f)
    }
  }
  const now = byMonth.get(thisMonth) || { calls: 0, cost: 0 }
  const months = [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 13)
  const monthName = (ym: string) => new Date(ym + '-15T12:00:00Z').toLocaleDateString(dateTag(locale), { year: 'numeric', month: 'long', timeZone: 'UTC' })

  // A whole-month projection from the days so far (LA date).
  const today = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', day: 'numeric' }).format(new Date()))
  const [y, mo] = thisMonth.split('-').map(Number)
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  const projected = today > 0 ? (now.cost / today) * daysInMonth : now.cost

  return (
    <div className="p-6 md:p-8 max-w-4xl">
      <h1 className="text-2xl font-bold text-white">{t('admin.aiUsage.title')}</h1>
      <p className="text-gray-400 text-sm mt-1 max-w-2xl">{t('admin.aiUsage.intro')}</p>

      {missing && <div className="mt-6 rounded-lg border border-amber-700 bg-amber-900/20 px-4 py-3 text-sm text-amber-300">{t('admin.aiUsage.notInstalled')}</div>}
      {error && !missing && <div className="mt-6 rounded-lg border border-amber-700 bg-amber-900/20 px-4 py-3 text-sm text-amber-300">{t('admin.aiUsage.loadFailed')}</div>}

      <div className="grid gap-3 sm:grid-cols-3 mt-6">
        <div className="rounded-xl border border-[#1e3a6e] bg-[#111d38] p-4">
          <p className="text-gray-400 text-xs">{t('admin.aiUsage.thisMonth')}</p>
          <p className="text-white text-2xl font-bold mt-1">{usd(now.cost)}</p>
        </div>
        <div className="rounded-xl border border-[#1e3a6e] bg-[#111d38] p-4">
          <p className="text-gray-400 text-xs">{t('admin.aiUsage.projected')}</p>
          <p className="text-white text-2xl font-bold mt-1">{usd(projected)}</p>
        </div>
        <div className="rounded-xl border border-[#1e3a6e] bg-[#111d38] p-4">
          <p className="text-gray-400 text-xs">{t('admin.aiUsage.calls')}</p>
          <p className="text-white text-2xl font-bold mt-1">{now.calls.toLocaleString('en-US')}</p>
        </div>
      </div>

      <h2 className="text-white font-semibold mt-8 mb-2">{t('admin.aiUsage.byFeature')}</h2>
      <div className="rounded-xl border border-[#1e3a6e] bg-[#111d38] overflow-hidden">
        <table className="w-full text-sm">
          <thead><tr className="text-gray-400 text-xs text-left">
            <th className="px-4 py-2 font-medium">{t('admin.aiUsage.col.feature')}</th>
            <th className="px-4 py-2 font-medium text-right">{t('admin.aiUsage.col.calls')}</th>
            <th className="px-4 py-2 font-medium text-right">{t('admin.aiUsage.col.cost')}</th>
            <th className="px-4 py-2 font-medium text-right">{t('admin.aiUsage.col.each')}</th>
          </tr></thead>
          <tbody>
            {FEATURES.map(f => {
              const s = byFeature.get(f) || { calls: 0, cost: 0 }
              return (
                <tr key={f} className="border-t border-[#1e3a6e] text-gray-200">
                  <td className="px-4 py-2">{t('admin.aiUsage.feature.' + f)}</td>
                  <td className="px-4 py-2 text-right">{s.calls.toLocaleString('en-US')}</td>
                  <td className="px-4 py-2 text-right">{usd(s.cost)}</td>
                  <td className="px-4 py-2 text-right text-gray-400">{s.calls ? '$' + (s.cost / s.calls).toFixed(3) : '–'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <h2 className="text-white font-semibold mt-8 mb-2">{t('admin.aiUsage.byMonth')}</h2>
      <div className="rounded-xl border border-[#1e3a6e] bg-[#111d38] overflow-hidden">
        {months.length === 0 ? (
          <p className="px-4 py-3 text-sm text-gray-400">{t('admin.aiUsage.none')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="text-gray-400 text-xs text-left">
              <th className="px-4 py-2 font-medium">{t('admin.aiUsage.col.month')}</th>
              <th className="px-4 py-2 font-medium text-right">{t('admin.aiUsage.col.calls')}</th>
              <th className="px-4 py-2 font-medium text-right">{t('admin.aiUsage.col.cost')}</th>
            </tr></thead>
            <tbody>
              {months.map(([m, s]) => (
                <tr key={m} className="border-t border-[#1e3a6e] text-gray-200">
                  <td className="px-4 py-2">{monthName(m)}</td>
                  <td className="px-4 py-2 text-right">{s.calls.toLocaleString('en-US')}</td>
                  <td className="px-4 py-2 text-right">{usd(s.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="text-gray-500 text-xs mt-6 max-w-2xl">{t('admin.aiUsage.note')}</p>
    </div>
  )
}
