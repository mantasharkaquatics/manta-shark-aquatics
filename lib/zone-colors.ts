import { MAX_LEVEL } from './levels'
// Single source of truth for zone / band / tier colors.
// Used by: Zones editor, admin booking Day view, parent booking page.
export const ZONE_COLORS: Record<string, string> = { private: '#c9a84c', group: '#4caf72', team: '#e05a4a' }
export const BAND_COLORS: Record<string, string> = { '1-2': '#38bdf8', '3-4': '#2dd4bf', '5-6': '#818cf8', '7-9': '#fb923c' }
export const TEAM_TIER_COLORS = ['#ef4444', '#ec4899', '#9f1239']

/* The four 1-on-4 level bands: a group class takes one band's swimmers
   (app/api/bookings/group-classes). */
export const GROUP_BANDS: [number, number][] = [[1, 2], [3, 4], [5, 6], [7, 9]]
/** Which band a swimmer's level is in (its index), or null with no level. */
export const groupBandOf = (level: number | null | undefined) =>
  level == null ? null : GROUP_BANDS.findIndex(([a, z]) => level >= a && level <= z)

/* The top band is stored as levels 7-9, from before the curriculum settled on
   seven levels; there is no Level 8 or 9. What a person reads is "7", and
   "1–2" for the others -- the stored key stays as it is. */
export function bandRange(min: number | string, max: number | string): string {
  const lo = Number(min), hi = Math.min(Number(max), MAX_LEVEL)
  return lo >= hi ? String(lo) : `${lo}–${hi}`
}

/* Which of the four bands a stored range belongs to. Zones for the top band
   exist both as 7-9 and as 7-7 in the table, so a band is found by where its
   lower level falls, never by comparing keys. */
export function bandSlotOf(min?: number | string | null, max?: number | string | null): string | null {
  if (min == null || max == null) return null
  const lo = Number(min)
  return Object.keys(BAND_COLORS).find(k => { const [a, b] = k.split('-').map(Number); return lo >= a && lo <= b }) ?? null
}

export function bandColorOf(min?: number | string | null, max?: number | string | null): string | undefined {
  const k = bandSlotOf(min, max)
  return k ? BAND_COLORS[k] : undefined
}

export function bandKey(min?: number | null, max?: number | null): string | null {
  return min != null && max != null ? `${min}-${max}` : null
}

// Calendar fill for a zone row. Private returns null (base background stays).
export function zoneFill(
  z: { zone_type: string; group_level_min?: number | null; group_level_max?: number | null; team_tier_id?: string | null },
  tierOrder: string[],
): string | null {
  if (z.zone_type === 'group') {
    return bandColorOf(z.group_level_min, z.group_level_max) || ZONE_COLORS.group
  }
  if (z.zone_type === 'team') {
    const i = z.team_tier_id ? tierOrder.indexOf(z.team_tier_id) : -1
    return i >= 0 ? TEAM_TIER_COLORS[i % TEAM_TIER_COLORS.length] : ZONE_COLORS.team
  }
  return null
}
