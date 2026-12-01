/* Points are written one way everywhere (owner, 2026-12-01, 決定 7):
   what was bought, and the bonus beside it -- "125 點＋1,800 贈送" -- as
   我的's member card writes it. Never one total: bonus points follow other
   rules (they expire, are spent first, cannot be refunded). */

type T = (key: string, vars?: Record<string, string | number>) => string
const nf = (n: number) => Math.round(n).toLocaleString('en-US')

/** total and the bonus part of it -> "125 點＋1,800 贈送" (or "1,925 點" with no bonus). */
export function pointsText(t: T, total: number, gift = 0): string {
  const g = Math.max(0, Math.min(gift, total))
  return g > 0 ? t('points.split', { bought: nf(total - g), gift: nf(g) }) : t('points.unit', { n: nf(total) })
}

/** What is left after spending `cost`: bonus points go first. */
export function afterSpend(total: number, gift: number, cost: number): { total: number; gift: number } {
  const g = Math.max(0, Math.min(gift, total))
  const left = Math.max(0, total - cost)
  return { total: left, gift: Math.max(0, Math.min(left, g - cost)) }
}
