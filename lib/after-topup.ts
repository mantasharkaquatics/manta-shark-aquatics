/* Where to go back to after topping up (20-role test, 2026-12-01): a page
   that sent the family to /plans because the points were short (the fixed
   class's renewal) leaves its path here, in this tab only; the success
   page offers it as the way back. */
export const AFTER_TOPUP_KEY = 'msa_after_topup'

export function takeAfterTopUp(): string | null {
  try {
    const v = sessionStorage.getItem(AFTER_TOPUP_KEY)
    // Our own pages only.
    return v && v.startsWith('/') && !v.startsWith('//') ? v : null
  } catch { return null }
}
export function clearAfterTopUp() { try { sessionStorage.removeItem(AFTER_TOPUP_KEY) } catch {} }
