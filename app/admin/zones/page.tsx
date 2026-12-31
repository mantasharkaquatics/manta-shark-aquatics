'use client'

import { useState, useEffect, Fragment } from 'react'
import { ZONE_COLORS, BAND_COLORS, TEAM_TIER_COLORS, bandColorOf, bandRange, bandSlotOf } from '@/lib/zone-colors'
import { MAX_LEVEL } from '@/lib/levels'
import { SLOT_STEP_MINUTES, formatTime12h } from '@/lib/date'
import { weekSlots, zoneStarts } from '@/lib/slots'
import { useT, useLocale } from '@/lib/i18n/provider'
import { tDb, dateTag } from '@/lib/i18n'
import { DEFAULT_LOCATION_ID, type Location } from '@/lib/locations'
import { locationColor } from '@/lib/location-colors'

const COLORS = ZONE_COLORS
const PURPLE = '#a78bfa'

const BANDS = [
  { key: '1-2', label: 'L1–2' },
  { key: '3-4', label: 'L3–4' },
  { key: '5-6', label: 'L5–6' },
  { key: '7-9', label: 'L7' },
]
const BAND_GREENS = BAND_COLORS
const TEAM_COLORS = TEAM_TIER_COLORS

// One painted lesson slot: loc = the pool it is at, i = its row in that pool's
// times (slotsOf). A pool may have its own times (lib/slots: Monrovia), so the
// tables show the times of the pool being painted: one for weekdays, one for
// the weekend.
type Cell = { t: 'private' | 'group' | 'team'; tier?: string; band?: string; loc: string; i: number }
/** Per weekday, the painted slots. */
type Week = Cell[][]
type Brush = 'private' | 'group' | 'team' | 'erase'
type ZoneRow = { zone_type: string; weekday?: number; start_time: string; end_time: string; team_tier_id?: string | null; group_level_min?: number | null; group_level_max?: number | null; location_id?: string | null }
// A row read before the migration has no location_id: it is the default pool.
const rowLoc = (z: { location_id?: string | null }) => z.location_id || DEFAULT_LOCATION_ID

const toMin = (t: string) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m }
const toHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const emptyWeek = (): Week => Array.from({ length: 7 }, () => [])
const slotsOf = (() => {
  const make = (loc: string) => weekSlots(loc).map(x => ({ ...x, s: toMin(x.start), e: toMin(x.end) }))
  const cache = new Map<string, ReturnType<typeof make>>()
  return (loc: string) => {
    if (!cache.has(loc)) cache.set(loc, make(loc))
    return cache.get(loc)!
  }
})()
const spanOf = (c: Cell) => slotsOf(c.loc)[c.i]
/** The day's cells that share any minute with s..e. */
const cellsIn = (day: Cell[], s: number, e: number) => day.filter(c => spanOf(c).s < e && spanOf(c).e > s)
const kindOf = (c: Omit<Cell, 'i'>) => [c.t, c.tier, c.band, c.loc].join('|')

/** Saved private and group blocks as painted slots. Hours saved before the
 *  times changed do not sit on them: two blocks only a turnover or the
 *  old 10-minute break apart are read as one, and what is painted is every new
 *  slot that fits inside. `moved` = families would be offered other times once
 *  this is saved. */
function readBlocks(rows: ZoneRow[], dayOf: (z: ZoneRow) => number): { week: Week; moved: boolean } {
  const week = emptyWeek()
  const spans: { d: number; cell: Omit<Cell, 'i'>; s: number; e: number }[] = []
  const was = new Set<string>()
  const sorted = rows.filter(z => z.zone_type !== 'team' && z.zone_type !== 'closed')
    .sort((a, b) => toMin(a.start_time) - toMin(b.start_time))
  for (const z of sorted) {
    const d = dayOf(z)
    const cell = { t: z.zone_type as Cell['t'], tier: z.team_tier_id || undefined, loc: rowLoc(z),
      band: z.group_level_min != null ? (bandSlotOf(z.group_level_min, z.group_level_max) ?? z.group_level_min + '-' + z.group_level_max) : undefined }
    for (const m of zoneStarts(z)) was.add(`${d}|${kindOf(cell)}|${m}`)
    const s = toMin(z.start_time), e = toMin(z.end_time)
    const prev = spans.filter(x => x.d === d).pop()
    if (prev && kindOf(prev.cell) === kindOf(cell) && s - prev.e <= 10) prev.e = Math.max(prev.e, e)
    else spans.push({ d, cell, s, e })
  }
  const now = new Set<string>()
  for (const x of spans) slotsOf(x.cell.loc).forEach((sl, i) => {
    if (!sl.days.includes(x.d) || sl.s < x.s || sl.e > x.e) return
    week[x.d].push({ ...x.cell, i })
    now.add(`${x.d}|${kindOf(x.cell)}|${sl.s}`)
  })
  return { week, moved: was.size !== now.size || [...was].some(k => !now.has(k)) }
}

export default function ZonesEditorPage() {
  const t = useT()
  const locale = useLocale()
  // 2024-01-07 is a Sunday, so day index 0..6 maps to Sun..Sat
  const dayName = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(dateTag(locale), { weekday: 'short' })
  const [coaches, setCoaches] = useState<{ id: string; first_name: string; last_name: string }[]>([])
  const [coachId, setCoachId] = useState('')
  const [tiers, setTiers] = useState<{ id: string; name: string }[]>([])
  const [legacy, setLegacy] = useState<{ day_of_week: number; start_time: string; end_time: string }[]>([])
  const [weeklyRows, setWeeklyRows] = useState<ZoneRow[]>([])
  const [teamRows, setTeamRows] = useState<ZoneRow[]>([])
  const [ovTeamRows, setOvTeamRows] = useState<any[]>([])
  const [grid, setGrid] = useState<Week>(emptyWeek)
  const [brush, setBrush] = useState<Brush>('private')
  const [brushTier, setBrushTier] = useState('')
  const [brushBand, setBrushBand] = useState(BANDS[0].key)
  // Every pool, closed-to-families ones included, so Monrovia's hours can be
  // painted before Monrovia opens. With one pool nothing about pools shows.
  const [locations, setLocations] = useState<Location[]>([])
  const [brushLoc, setBrushLoc] = useState(DEFAULT_LOCATION_ID)
  const multiLoc = locations.length > 1
  const locName = (id?: string | null) => locations.find(l => l.id === (id || DEFAULT_LOCATION_ID))?.name || (id || DEFAULT_LOCATION_ID)
  const locCol = (id?: string | null) => locationColor(id || DEFAULT_LOCATION_ID, locations)
  const [painting, setPainting] = useState(false)
  const [dirty, setDirty] = useState(false)
  // The saved hours are on older lesson times; the table shows them on the
  // new times now, and saving makes it so.
  const [moved, setMoved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; warn?: boolean; text: string } | null>(null)
  const [hasZones, setHasZones] = useState(false)
  const [hasWeekly, setHasWeekly] = useState(false)
  const [mode, setMode] = useState<'weekly' | 'date'>('weekly')
  const [ovDate, setOvDate] = useState('')
  const [dayClosed, setDayClosed] = useState(false)
  const [hasOverride, setHasOverride] = useState(false)
  const [reload, setReload] = useState(0)
  const [ovDates, setOvDates] = useState<{ date: string; closed: boolean }[]>([])
  // A weekly template with no blocks closes the coach (owner, 2026-10-16,
  // F60), so it is asked first: the payload waiting for that answer.
  const [emptyAsk, setEmptyAsk] = useState<ZoneRow[] | null>(null)

  const ovDow = ovDate ? new Date(ovDate + 'T00:00:00').getDay() : 0
  // Weekdays and the weekend have different lesson times: a table each.
  const tables = mode === 'date' && ovDate ? [[ovDow]] : [[1, 2, 3, 4, 5], [6, 0]]
  // Another pool's hours that no row on screen covers (Monrovia starts before
  // Heritage Oak): said in words, or the coach looks free then.
  const unseen = tables.flat().flatMap(d => grid[d]
    .filter(c => c.loc !== brushLoc && !slotsOf(brushLoc).some(sl => sl.s < spanOf(c).e && sl.e > spanOf(c).s && tables.some(ds => ds.includes(d) && ds.some(x => sl.days.includes(x)))))
    .reduce((out, c) => {
      const at = out.find(x => x.loc === c.loc), { s, e } = spanOf(c)
      if (at) { at.s = Math.min(at.s, s); at.e = Math.max(at.e, e) }
      else out.push({ d, loc: c.loc, s, e })
      return out
    }, [] as { d: number; loc: string; s: number; e: number }[]))

  useEffect(() => {
    fetch('/api/admin/zones').then(r => r.json()).then(d => setCoaches(d.coaches || []))
    const up = () => setPainting(false)
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [])

  function showWeekly(rows: ZoneRow[]) {
    const r = readBlocks(rows, z => z.weekday!)
    setGrid(r.week); setMoved(r.moved); setDirty(r.moved)
  }

  useEffect(() => {
    if (!coachId) return
    // A new coach starts with no date-mode team practices: the last coach's
    // must not carry over (found 2026-10-15).
    setMsg(null); setDirty(false); setMode('weekly'); setOvDate(''); setDayClosed(false); setOvTeamRows([])
    fetch(`/api/admin/zones?coach_id=${coachId}`).then(r => r.json()).then(d => {
      setTiers(d.tiers || [])
      setLegacy(d.legacy || [])
      setLocations(d.locations || [])
      setWeeklyRows(d.weekly || [])
      setTeamRows((d.weekly || []).filter((z: ZoneRow) => z.zone_type === 'team'))
      if ((d.tiers || []).length > 0 && !brushTier) setBrushTier(d.tiers[0].id)
      showWeekly(d.weekly || [])
      // Open on the pool this coach teaches at.
      const first = (d.weekly || []).find((z: ZoneRow) => z.zone_type !== 'team')
      if (first) setBrushLoc(rowLoc(first))
      setHasZones((d.weekly || []).length > 0 || (d.overrideDates || []).length > 0)
      setHasWeekly((d.weekly || []).length > 0)
      setOvDates(d.overrideDates || [])
    })
  }, [coachId])

  useEffect(() => {
    if (!coachId) return
    if (mode === 'weekly') {
      showWeekly(weeklyRows); setMsg(null); setDayClosed(false)
      return
    }
    if (!ovDate) return
    // Clear the last date's team practices before loading this one. Only the
    // open-day branch below refills them, so a closed date kept the previous
    // date's practice: listed as 'This date', blocking paint, and saved onto
    // this date once a slot was painted to reopen it (found 2026-10-15).
    setMsg(null); setDirty(false); setMoved(false); setDayClosed(false); setOvTeamRows([])
    fetch(`/api/admin/zones?coach_id=${coachId}&date=${ovDate}`).then(r => r.json()).then(d => {
      const rows: ZoneRow[] = d.dateRows || []
      let g = emptyWeek()
      if (rows.some(r => r.zone_type === 'closed')) {
        setDayClosed(true)
      } else {
        const src = rows.length > 0 ? rows.map(r => ({ ...r, weekday: ovDow })) : weeklyRows.filter(w => w.weekday === ovDow)
        setOvTeamRows(src.filter((z: any) => z.zone_type === 'team'))
        const read = readBlocks(src, () => ovDow)
        g = read.week
        // Only a date's own hours: the weekly template is saved on its own page.
        if (rows.length > 0) { setMoved(read.moved); setDirty(read.moved) }
      }
      setGrid(g)
      setHasOverride(rows.length > 0)
    })
  }, [mode, ovDate, reload])

  const teamIvs = (day: number): { s: number; e: number; tier?: string; loc: string }[] => {
    const rows: any[] = mode === 'date' ? ovTeamRows : teamRows.filter((z: any) => z.weekday === day)
    return rows.map((z: any) => ({ s: toMin(String(z.start_time).slice(0, 5)), e: toMin(String(z.end_time).slice(0, 5)), tier: z.team_tier_id || undefined, loc: rowLoc(z) }))
  }
  // A lesson slot overlapping a team block can't be painted — saving both would
  // produce overlapping zones and the API rejects the whole template
  const teamAt = (day: number, s: number, e: number) => teamIvs(day).find(iv => s < iv.e && e > iv.s)

  // Painting takes the slot: whatever else is painted across it goes, a slot
  // of another pool's times included, since a coach is in one place.
  function paint(day: number, idx: number) {
    const sl = slotsOf(brushLoc)[idx]
    if (!sl.days.includes(day)) return
    if (teamAt(day, sl.s, sl.e)) { setMsg({ ok: false, text: t('admin.zones.err.insideTeam') }); return }
    if (brush === 'team') { setMsg({ ok: false, text: t('admin.zones.err.teamSeparate') }); return }
    setGrid(prev => prev.map((cells, d) => {
      if (d !== day) return cells
      const gone = new Set(cellsIn(cells, sl.s, sl.e))
      const rest = cells.filter(c => !gone.has(c))
      return brush === 'erase' ? rest : [...rest, { t: brush, band: brush === 'group' && brushBand ? brushBand : undefined, loc: brushLoc, i: idx }]
    }))
    setDirty(true); setMsg(null); setDayClosed(false)
  }

  function loadLegacyAsPrivate() {
    const rows = legacy.map(a => ({ zone_type: 'private', weekday: a.day_of_week, start_time: a.start_time, end_time: a.end_time }))
    setGrid(readBlocks(rows, z => z.weekday!).week); setBrushLoc(DEFAULT_LOCATION_ID); setDirty(true); setMsg(null)
  }

  function compress(days: number[]) {
    const out: { zone_type: string; weekday: number; start_time: string; end_time: string; team_tier_id?: string; group_level_min?: number | null; group_level_max?: number | null; location_id: string }[] = []
    for (const d of days) {
      const cells = grid[d].filter(c => !teamAt(d, spanOf(c).s, spanOf(c).e)).sort((a, b) => spanOf(a).s - spanOf(b).s)
      // A block ends at the longer break: families' times are counted
      // from the block's start.
      for (let i = 0; i < cells.length;) {
        const c = cells[i]
        let j = i + 1
        while (j < cells.length && spanOf(cells[j]).s - spanOf(cells[j - 1]).s === SLOT_STEP_MINUTES && kindOf(cells[j]) === kindOf(c)) j++
        out.push({ zone_type: c.t, weekday: d, start_time: spanOf(c).start, end_time: spanOf(cells[j - 1]).end, team_tier_id: c.tier, group_level_min: c.band ? Number(c.band.split('-')[0]) : null, // The top band's key is '7-9' (from before seven levels); the API takes
        // nothing above MAX_LEVEL, so every L7 save failed (found 2026-10-15).
        group_level_max: c.band ? Math.min(Number(c.band.split('-')[1]), MAX_LEVEL) : null, location_id: c.loc })
        i = j
      }
    }
    return out
  }

  function teamCheck(zones: { zone_type: string; weekday: number; start_time: string; end_time: string }[]): string | null {
    for (const z of zones) {
      if (z.zone_type === 'team') {
        const dur = toMin(z.end_time) - toMin(z.start_time)
        if (dur % 90 !== 0) return t('admin.zones.err.teamMultiple', { day: dayName(z.weekday), start: z.start_time, end: z.end_time })
      }
    }
    return null
  }

  /** The coach's 4-hour limit (lib/coach-hours): which day, from when to when. */
  function overLimitText(d: { code?: string; weekday?: number; date?: string | null; from?: string; to?: string } | null): string | null {
    if (d?.code !== 'coach_over_4h' || d.weekday == null) return null
    const day = (d.date ? `${d.date} ` : '') + dayName(d.weekday)
    return t(d.date ? 'admin.zones.err.over4hBooked' : 'admin.zones.err.over4h', { day, from: formatTime12h(d.from || ''), to: formatTime12h(d.to || '') })
  }

  async function saveWeekly(zones: ZoneRow[]) {
    setSaving(true); setMsg(null)
    const res = await fetch('/api/admin/zones', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coach_id: coachId, zones }),
    }).catch(() => null)
    const data = res ? await res.json().catch(() => ({})) : {}
    setSaving(false)
    if (!res?.ok) { setMsg({ ok: false, text: overLimitText(data) || data.error || t('admin.zones.err.saveFailed') }); return }
    setWeeklyRows(zones)
    // Date overrides keep a coach on zones too, as the resolver counts them
    // (found 2026-10-15: an empty weekly save showed the legacy banner). Any
    // weekly save retires the old legacy hours (F60), so none are left.
    setMoved(false); setDirty(false); setHasZones(zones.length > 0 || ovDates.length > 0); setHasWeekly(zones.length > 0); setLegacy([])
    const w = data.warnings || []
    // Group classes left on their old level band (found 2026-10-15).
    const bw: string[] = data.band_warnings || []
    // Booked lessons left at the pool the block used to be at (F6).
    const pw: string[] = data.pool_warnings || []
    setMsg({ ok: true, warn: w.length + bw.length + pw.length > 0, text: (zones.length === 0 ? t('admin.zones.msg.savedEmpty') : t('admin.zones.msg.savedWeekly', { n: data.count })) + (w.length ? t('admin.zones.msg.warnOutside', { n: w.length, list: w.join('; ') }) : '') + (bw.length ? t('admin.zones.msg.warnBand', { n: bw.length, list: bw.join('; ') }) : '') + (pw.length ? t('admin.zones.msg.warnPool', { n: pw.length, list: pw.join('; ') }) : '') })
  }

  async function save() {
    if (mode === 'weekly') {
      const zones = [...compress([0, 1, 2, 3, 4, 5, 6]), ...teamRows.map((z: any) => ({ zone_type: 'team', weekday: z.weekday as number, start_time: String(z.start_time).slice(0, 5), end_time: String(z.end_time).slice(0, 5), team_tier_id: z.team_tier_id || undefined, group_level_min: null, group_level_max: null, location_id: rowLoc(z) }))]
      const err = teamCheck(zones)
      if (err) { setMsg({ ok: false, text: err }); return }
      // No blocks at all = the coach is closed for booking (F60): asked first.
      if (zones.length === 0) { setEmptyAsk(zones); return }
      await saveWeekly(zones)
      return
    }
    const painted = compress([ovDow])
    const zones = dayClosed ? painted : [...painted, ...ovTeamRows.map((z: any) => ({ zone_type: 'team', weekday: ovDow, start_time: String(z.start_time).slice(0, 5), end_time: String(z.end_time).slice(0, 5), team_tier_id: z.team_tier_id || undefined, group_level_min: null, group_level_max: null, location_id: rowLoc(z) }))]
    const err = teamCheck(zones)
    if (err) { setMsg({ ok: false, text: err }); return }
    setSaving(true); setMsg(null)
    const body: any = { coach_id: coachId, date: ovDate }
    if (dayClosed && painted.length === 0) body.closed = true
    else body.zones = zones.map(z => ({ zone_type: z.zone_type, start_time: z.start_time, end_time: z.end_time, team_tier_id: z.team_tier_id, group_level_min: z.group_level_min ?? null, group_level_max: z.group_level_max ?? null, location_id: z.location_id }))
    const res = await fetch('/api/admin/zones', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await res.json()
    setSaving(false)
    if (!res.ok) { setMsg({ ok: false, text: overLimitText(data) || data.error || t('admin.zones.err.saveFailed') }); return }
    setMoved(false); setDirty(false); setHasOverride(true)
    setOvDates(prev => { const rest = prev.filter(o => o.date !== ovDate); return [...rest, { date: ovDate, closed: data.mode === 'closed' }].sort((a, b) => a.date.localeCompare(b.date)) })
    const w = data.warnings || []
    const bw: string[] = data.band_warnings || []
    const pw: string[] = data.pool_warnings || []
    setMsg({ ok: true, warn: w.length + bw.length + pw.length > 0, text: (data.mode === 'closed' ? t('admin.zones.msg.dateClosed', { date: ovDate }) : t('admin.zones.msg.overrideSaved', { date: ovDate })) + (w.length ? t('admin.zones.msg.warnAffected', { n: w.length, list: w.join('; ') }) : '') + (bw.length ? t('admin.zones.msg.warnBand', { n: bw.length, list: bw.join('; ') }) : '') + (pw.length ? t('admin.zones.msg.warnPool', { n: pw.length, list: pw.join('; ') }) : '') })
  }

  function closeDay() {
    setGrid(prev => prev.map((cells, d) => (d === ovDow ? [] : cells)))
    setDayClosed(true); setMoved(false); setDirty(true); setMsg(null)
  }

  async function clearOverride() {
    setSaving(true); setMsg(null)
    const res = await fetch('/api/admin/zones', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coach_id: coachId, date: ovDate, clear: true }),
    })
    setSaving(false)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setMsg({ ok: false, text: overLimitText(data) || t('admin.zones.err.clearFailed') }); return }
    const pw: string[] = data?.pool_warnings || []
    setHasOverride(false); setReload(x => x + 1)
    setOvDates(prev => prev.filter(o => o.date !== ovDate))
    setMsg({ ok: true, warn: pw.length > 0, text: t('admin.zones.msg.overrideCleared', { date: ovDate }) + (pw.length ? t('admin.zones.msg.warnPool', { n: pw.length, list: pw.join('; ') }) : '') })
  }

  // Team practices are 90 minutes and do not align to the 35-minute lesson
  // cadence, so they are never painted on the grid — they are managed here as
  // explicit rows. save() already merges teamRows / ovTeamRows back into the
  // payload, so editing these arrays is all that is needed.
  const TEAM_MINUTES = 90
  const [newTeamDow, setNewTeamDow] = useState(1)
  const [newTeamStart, setNewTeamStart] = useState('16:00')
  const [newTeamLoc, setNewTeamLoc] = useState(DEFAULT_LOCATION_ID)
  function addTeamBlock() {
    if (!/^\d{2}:\d{2}$/.test(newTeamStart)) { setMsg({ ok: false, text: t('admin.zones.err.startFormat') }); return }
    if (tiers.length === 0) { setMsg({ ok: false, text: t('admin.zones.err.noTiers') }); return }
    const end = idxSafeEnd(newTeamStart)
    const row: any = { zone_type: 'team', start_time: newTeamStart, end_time: end, team_tier_id: brushTier || tiers[0].id, location_id: newTeamLoc }
    if (mode === 'date') { setOvTeamRows(prev => [...prev, row]) }
    else { setTeamRows(prev => [...prev, { ...row, weekday: newTeamDow }] as any) }
    setDirty(true); setMsg(null)
  }
  // Practices are not painted, so their pool is picked per row instead.
  function setTeamLoc(i: number, loc: string) {
    const upd = (prev: any[]) => prev.map((z, k) => k === i ? { ...z, location_id: loc } : z)
    if (mode === 'date') setOvTeamRows(upd)
    else setTeamRows(upd as any)
    setDirty(true); setMsg(null)
  }
  function removeTeamBlock(i: number) {
    if (mode === 'date') setOvTeamRows(prev => prev.filter((_, k) => k !== i))
    else setTeamRows(prev => prev.filter((_, k) => k !== i))
    setDirty(true)
  }
  function idxSafeEnd(start: string) {
    const m = toMin(start) + TEAM_MINUTES
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
  }

  const tierName = (id?: string) => { const tier = tiers.find(tr => tr.id === id); return tier ? tDb(locale, 'team_tiers', tier.id, tier.name) : '' }
  const tierColor = (id?: string) => { const i = tiers.findIndex(tr => tr.id === id); return TEAM_COLORS[i >= 0 ? i % TEAM_COLORS.length : 0] }
  const cellLabel = (c?: Cell) => !c ? '' : c.t === 'team' ? tierName(c.tier) : c.t === 'group' ? (c.band ? 'L' + bandRange(...(c.band.split('-') as [string, string])) : t('admin.zones.group')) : t('admin.zones.private')
  const accent = mode === 'date' ? PURPLE : '#c9a84c'

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 20px' }}>
      {emptyAsk && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setEmptyAsk(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="empty-template-confirm"
            className="bg-[#1a2744] border border-[#1e3a6e] rounded-xl p-6 max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <h3 id="empty-template-confirm" className="text-white font-semibold text-lg mb-3">{t('admin.zones.emptyAsk.title')}</h3>
            <p className="text-gray-300 text-sm mb-2">{t('admin.zones.emptyAsk.body')}</p>
            {!hasZones && legacy.length > 0 && <p className="text-gray-300 text-sm mb-2">{t('admin.zones.emptyAsk.legacy')}</p>}
            <p className="text-gray-400 text-xs mb-4">{t('admin.zones.emptyAsk.booked')}</p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEmptyAsk(null)} className="text-xs px-4 py-2 rounded border border-[#1e3a6e] text-gray-300 hover:bg-white/5">{t('common.cancel')}</button>
              <button onClick={() => { const z = emptyAsk; setEmptyAsk(null); saveWeekly(z) }}
                className="text-xs px-4 py-2 rounded bg-red-500/80 text-white font-semibold hover:bg-red-500">{t('admin.zones.emptyAsk.confirm')}</button>
            </div>
          </div>
        </div>
      )}
      <h1 style={{ fontFamily: "'Playfair Display', serif", fontSize: 28, fontWeight: 900, color: '#fff', marginBottom: 4 }}>{t('admin.zones.title')}</h1>
      <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.5)', marginBottom: 20 }}>{t('admin.zones.subtitle')}</p>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
        <select value={coachId} onChange={e => setCoachId(e.target.value)}
          style={{ background: '#1a2744', color: '#fff', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>
          <option value="">{t('admin.zones.selectCoach')}</option>
          {coaches.map(c => <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}
        </select>
        {coachId && (
          <div style={{ display: 'flex', gap: 6 }}>
            {(['weekly', 'date'] as const).map(m => (
              <button key={m} onClick={() => setMode(m)}
                style={{ padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: mode === m ? `2px solid ${m === 'date' ? PURPLE : '#c9a84c'}` : '1px solid rgba(255,255,255,0.15)', background: mode === m ? (m === 'date' ? 'rgba(167,139,250,0.12)' : 'rgba(201,168,76,0.12)') : 'transparent', color: m === 'date' ? PURPLE : '#c9a84c' }}>
                {m === 'weekly' ? t('admin.zones.weeklyTemplate') : t('admin.zones.dateOverride')}
              </button>
            ))}
            {mode === 'date' && (
              <input type="date" value={ovDate} onChange={e => setOvDate(e.target.value)}
                style={{ background: '#1a2744', color: '#fff', border: `1px solid ${PURPLE}66`, borderRadius: 10, padding: '8px 12px', fontSize: 13 }} />
            )}
          </div>
        )}
        {coachId && mode === 'weekly' && hasZones && !hasWeekly && (
          <span style={{ fontSize: 12, color: '#e8883a' }}>
            {t('admin.zones.noWeeklyTemplate')}
          </span>
        )}
        {coachId && mode === 'weekly' && !hasZones && legacy.length === 0 && (
          // No zone rows and no active old hours: closed, not legacy (lib/zones isLegacyCoach, F60).
          <span style={{ fontSize: 12, color: '#e8883a' }}>
            {t('admin.zones.closedNoBlocks')}
          </span>
        )}
        {coachId && mode === 'weekly' && !hasZones && legacy.length > 0 && (
          <span style={{ fontSize: 12, color: '#e8883a' }}>
            {t('admin.zones.legacyHours')}{' '}<button onClick={loadLegacyAsPrivate} style={{ color: '#c9a84c', background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, textDecoration: 'underline', padding: 0 }}>{t('admin.zones.copyLegacy')}</button>
          </span>
        )}
      </div>

      {coachId && (() => {
        const laToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date())
        const upcoming = ovDates.filter(o => o.date >= laToday)
        if (upcoming.length === 0) return null
        return (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: PURPLE }}>{t('admin.zones.overrides')}</span>
            {upcoming.map(o => (
              <button key={o.date} onClick={() => { setMode('date'); setOvDate(o.date) }}
                style={{ padding: '4px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: o.closed ? '1px solid rgba(224,90,74,0.5)' : `1px solid ${PURPLE}66`, background: mode === 'date' && ovDate === o.date ? (o.closed ? 'rgba(224,90,74,0.18)' : 'rgba(167,139,250,0.18)') : 'transparent', color: o.closed ? '#e05a4a' : PURPLE }}>
                {o.date.slice(5).replace('-', '/')}{o.closed ? ' ✕ ' + t('admin.zones.closed') : ''}
              </button>
            ))}
          </div>
        )
      })()}

      {coachId && (mode === 'weekly' || ovDate) && (
        <>
          <div style={{ border: '1px solid rgba(224,90,74,0.35)', background: 'rgba(224,90,74,0.06)', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#e05a4a', marginBottom: 8 }}>
              {t('admin.zones.teamHeader')}{' · '}{mode === 'date' ? t('admin.zones.thisDateOnly') : t('admin.zones.weekly')}
            </div>
            {(mode === 'date' ? ovTeamRows : teamRows.slice().sort((a: any, b: any) => (a.weekday - b.weekday) || String(a.start_time).localeCompare(String(b.start_time)))).length === 0 ? (
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.4)', marginBottom: 10 }}>{t('admin.zones.noPractices')}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                {(mode === 'date' ? ovTeamRows : teamRows).map((z: any, i: number) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'rgba(255,255,255,0.85)' }}>
                    <span style={{ fontWeight: 700, minWidth: 90 }}>{mode === 'date' ? t('admin.zones.thisDate') : dayName(z.weekday)}</span>
                    <span>{String(z.start_time).slice(0, 5)} – {String(z.end_time).slice(0, 5)}</span>
                    <span style={{ color: '#e05a4a', fontWeight: 700 }}>{tierName(z.team_tier_id) || t('admin.zones.team')}</span>
                    {multiLoc && (
                      <select value={rowLoc(z)} onChange={e => setTeamLoc(i, e.target.value)} aria-label={t('admin.zones.pool')}
                        style={{ background: '#1a2744', color: '#fff', borderTop: '1px solid rgba(255,255,255,0.2)', borderRight: '1px solid rgba(255,255,255,0.2)', borderBottom: '1px solid rgba(255,255,255,0.2)', borderLeft: `3px solid ${locCol(rowLoc(z))}`, borderRadius: 8, padding: '3px 8px', fontSize: 11 }}>
                        {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    )}
                    <button onClick={() => removeTeamBlock(i)}
                      style={{ marginLeft: 'auto', padding: '3px 10px', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer', border: '1px solid rgba(224,90,74,0.5)', background: 'transparent', color: '#e05a4a' }}>{t('admin.zones.remove')}</button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {mode === 'weekly' && (
                <select value={newTeamDow} onChange={e => setNewTeamDow(Number(e.target.value))}
                  style={{ background: '#1a2744', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8, padding: '6px 10px', fontSize: 12 }}>
                  {[0, 1, 2, 3, 4, 5, 6].map(i => <option key={i} value={i}>{dayName(i)}</option>)}
                </select>
              )}
              <input type="time" value={newTeamStart} onChange={e => setNewTeamStart(e.target.value)}
                style={{ background: '#1a2744', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8, padding: '6px 10px', fontSize: 12 }} />
              <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)' }}>→ {idxSafeEnd(newTeamStart)}</span>
              <select value={brushTier} onChange={e => setBrushTier(e.target.value)}
                style={{ background: '#1a2744', color: '#e05a4a', border: '1px solid rgba(224,90,74,0.4)', borderRadius: 8, padding: '6px 10px', fontSize: 12, fontWeight: 700 }}>
                {tiers.map(tr => <option key={tr.id} value={tr.id}>{tDb(locale, 'team_tiers', tr.id, tr.name)}</option>)}
              </select>
              {multiLoc && (
                <select value={newTeamLoc} onChange={e => setNewTeamLoc(e.target.value)} aria-label={t('admin.zones.pool')}
                  style={{ background: '#1a2744', color: '#fff', borderTop: '1px solid rgba(255,255,255,0.2)', borderRight: '1px solid rgba(255,255,255,0.2)', borderBottom: '1px solid rgba(255,255,255,0.2)', borderLeft: `3px solid ${locCol(newTeamLoc)}`, borderRadius: 8, padding: '6px 10px', fontSize: 12 }}>
                  {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              )}
              <button onClick={addTeamBlock}
                style={{ padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: '1px solid rgba(224,90,74,0.6)', background: 'rgba(224,90,74,0.15)', color: '#e05a4a' }}>{t('admin.zones.addPractice')}</button>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
            {(['private', 'group'] as const).map(b => (
              <button key={b} onClick={() => setBrush(b)}
                style={{ padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, textTransform: 'capitalize', cursor: 'pointer', border: brush === b ? `2px solid ${COLORS[b]}` : '1px solid rgba(255,255,255,0.15)', background: brush === b ? `${COLORS[b]}22` : 'transparent', color: COLORS[b] }}>
                {b === 'private' ? t('admin.zones.brushPrivate') : b === 'group' ? t('admin.zones.brushGroup') : t('admin.zones.team')}
              </button>
            ))}
            {brush === 'group' && (
              <select value={brushBand} onChange={e => setBrushBand(e.target.value)}
                style={{ background: '#1a2744', color: '#4caf72', border: '1px solid rgba(76,175,114,0.4)', borderRadius: 10, padding: '8px 10px', fontSize: 12, fontWeight: 700 }}>
                {BANDS.map(b => <option key={b.key} value={b.key}>{b.label}</option>)}
              </select>
            )}
            <button onClick={() => setBrush('erase')}
              style={{ padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: brush === 'erase' ? '2px solid rgba(255,255,255,0.6)' : '1px solid rgba(255,255,255,0.15)', background: brush === 'erase' ? 'rgba(255,255,255,0.1)' : 'transparent', color: 'rgba(255,255,255,0.7)' }}>{t('admin.zones.eraser')}</button>
            {multiLoc && (
              // The pool the brush paints and whose lesson times the tables show, and
              // at the same time the legend for the bar on each cell's left edge.
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', paddingLeft: 6, borderLeft: '1px solid rgba(255,255,255,0.12)' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.45)', marginRight: 2 }}>{t('admin.zones.pool')}</span>
                {locations.map(l => (
                  <button key={l.id} onClick={() => setBrushLoc(l.id)}
                    title={l.is_active ? undefined : t('admin.zones.poolHiddenTip')}
                    style={{ padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', borderTop: brushLoc === l.id ? `2px solid ${locCol(l.id)}` : '1px solid rgba(255,255,255,0.15)', borderRight: brushLoc === l.id ? `2px solid ${locCol(l.id)}` : '1px solid rgba(255,255,255,0.15)', borderBottom: brushLoc === l.id ? `2px solid ${locCol(l.id)}` : '1px solid rgba(255,255,255,0.15)', borderLeft: `4px solid ${locCol(l.id)}`, background: brushLoc === l.id ? 'rgba(255,255,255,0.08)' : 'transparent', color: '#fff' }}>
                    {l.name}{l.is_active ? '' : <span style={{ fontWeight: 400, color: 'rgba(255,255,255,0.45)' }}> · {t('admin.zones.poolHidden')}</span>}
                  </button>
                ))}
              </div>
            )}
            {mode === 'date' && (
              <>
                <button onClick={closeDay} style={{ padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: '1px solid rgba(224,90,74,0.4)', background: dayClosed ? 'rgba(224,90,74,0.15)' : 'transparent', color: '#e05a4a' }}>{dayClosed ? t('admin.zones.dayMarkedClosed') : t('admin.zones.closeDay')}</button>
                {hasOverride && <button onClick={clearOverride} disabled={saving} style={{ padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'rgba(255,255,255,0.6)' }}>{t('admin.zones.clearOverride')}</button>}
              </>
            )}
            <div style={{ flex: 1 }} />
            <button onClick={save} disabled={!dirty || saving}
              style={{ padding: '10px 22px', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: dirty ? 'pointer' : 'not-allowed', border: 'none', background: dirty ? accent : 'rgba(255,255,255,0.1)', color: dirty ? '#0d1529' : 'rgba(255,255,255,0.3)' }}>
              {saving ? t('admin.zones.saving') : mode === 'weekly' ? t('admin.zones.saveTemplate') : t('admin.zones.saveOverride')}
            </button>
          </div>

          {msg && <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 10, fontSize: 13, background: msg.warn ? 'rgba(232,136,58,0.1)' : msg.ok ? 'rgba(134,239,172,0.1)' : 'rgba(224,90,74,0.1)', border: msg.warn ? '1px solid rgba(232,136,58,0.4)' : msg.ok ? '1px solid rgba(134,239,172,0.3)' : '1px solid rgba(224,90,74,0.4)', color: msg.warn ? '#e8883a' : msg.ok ? '#86efac' : '#e05a4a' }}>{msg.text}</div>}
          {moved && <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 10, fontSize: 13, background: 'rgba(232,136,58,0.1)', border: '1px solid rgba(232,136,58,0.4)', color: '#e8883a' }}>{t('admin.zones.movedTimes')}</div>}
          {mode === 'date' && ovDate && <div style={{ marginBottom: 12, padding: '8px 14px', borderRadius: 10, fontSize: 12, background: 'rgba(167,139,250,0.08)', border: `1px solid ${PURPLE}44`, color: PURPLE }}>{t('admin.zones.editingDate', { date: ovDate, day: dayName(ovDow) })}{!hasOverride && !dirty ? (locale === 'en' ? ' ' : '') + t('admin.zones.showingWeekly') : ''}</div>}

          {tables.filter(ds => slotsOf(brushLoc).some(sl => ds.some(d => sl.days.includes(d)))).map(visDays => (
          <div key={visDays[0]} style={{ marginBottom: 20, display: 'grid', gridTemplateColumns: `52px repeat(${visDays.length}, 1fr)`, gap: 2, userSelect: 'none', border: mode === 'date' ? `1px solid ${PURPLE}44` : 'none', borderRadius: 8, padding: mode === 'date' ? 6 : 0 }}>
            <div />
            {visDays.map(d => <div key={d} style={{ textAlign: 'center', fontSize: 11, fontWeight: 700, color: mode === 'date' ? PURPLE : 'rgba(255,255,255,0.5)', padding: '4px 0' }}>{mode === 'date' ? `${ovDate} · ${dayName(d)}` : dayName(d)}</div>)}
            {slotsOf(brushLoc).map((sl, i) => ({ sl, i })).filter(r => visDays.some(d => r.sl.days.includes(d))).map(({ sl, i }, k, rows) => {
              const next = rows[k + 1]?.sl
              const gap = next ? next.s - sl.e : 0
              const gapH = gap >= 10 ? 14 : 7
              return (
              <Fragment key={sl.start}>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', textAlign: 'right', paddingRight: 6, lineHeight: '20px' }}>{sl.start}</div>
                {visDays.map(d => {
                  // This pool's own slot, else another pool's painted across it.
                  const over = cellsIn(grid[d], sl.s, sl.e)
                  const c = over.find(x => x.loc === brushLoc) || over[0]
                  // No lesson here then on this day (Monrovia on Tuesday).
                  const off = !sl.days.includes(d)
                  const cs = c ? spanOf(c) : sl
                  const th = teamAt(d, sl.s, sl.e)
                  if (th) {
                    // Draw the practice by its REAL minutes. Tinting the whole row
                    // made a 16:00 start look like 15:35, because 15:35 is where the
                    // row it lands in begins.
                    const ss = sl.s, se = sl.e
                    const pctA = ((Math.max(th.s, ss) - ss) / (se - ss)) * 100
                    const pctB = ((Math.min(th.e, se) - ss) / (se - ss)) * 100
                    const col = tierColor(th.tier)
                    const hhmm = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
                    const startsHere = th.s >= ss && th.s < se
                    return (
                      <div key={`c${d}-${i}`} title={t('admin.zones.tip.practice', { tier: teamIvs(d).filter(x => x.s === th.s).map(x => tierName(x.tier)).join(' + '), start: hhmm(th.s), end: hhmm(th.e) }) + (multiLoc ? ' · ' + locName(th.loc) : '')}
                        style={{ height: 20, borderRadius: 3, cursor: 'not-allowed', boxShadow: multiLoc ? `inset 3px 0 0 ${locCol(th.loc)}` : undefined, background: `linear-gradient(to bottom, transparent 0 ${pctA}%, ${col}55 ${pctA}% ${pctB}%, transparent ${pctB}% 100%)`, border: `1px dashed ${col}66`, overflow: 'hidden', textAlign: 'center', fontSize: 9, fontWeight: 700, lineHeight: '20px', color: 'rgba(255,255,255,0.8)' }}>{startsHere ? hhmm(th.s) : ''}</div>
                    )
                  }
                  return (
                    <div key={`c${d}-${i}`}
                      onMouseDown={() => { setPainting(true); paint(d, i) }}
                      onMouseEnter={() => { if (painting) paint(d, i) }}
                      title={(c ? (c.t === 'team' ? tierName(c.tier) : c.t === 'group' && c.band ? t('admin.zones.tip.groupBand', { band: c.band }) : c.t === 'group' ? t('admin.zones.tip.group') : t('admin.zones.tip.private')) + (multiLoc ? ' · ' + locName(c.loc) : '') + ' · ' : '') + (off && !c ? t('admin.zones.noLessonThen') : cs.start + '–' + cs.end)}
                      // The pool shows as a 3px bar on the left edge, so the
                      // type/band colour stays the cell's main colour.
                      style={{ height: 20, borderRadius: 3, cursor: off ? 'not-allowed' : 'crosshair', boxShadow: c && multiLoc ? `inset 3px 0 0 ${locCol(c.loc)}` : undefined, background: c ? (c.t === 'group' && c.band ? `${bandColorOf(...(c.band.split('-') as [string, string])) || BAND_GREENS['1-2']}cc` : c.t === 'team' ? `${tierColor(c.tier)}cc` : `${COLORS[c.t]}99`) : off ? 'transparent' : 'rgba(255,255,255,0.04)', overflow: 'hidden', textAlign: 'center', fontSize: 9, fontWeight: 700, lineHeight: '20px', color: '#fff', textShadow: '0 1px 2px rgba(0,0,0,0.7)', letterSpacing: 0.3 }}>{cellLabel(c)}</div>
                  )
                })}
                {gap > 0 && <div style={{ fontSize: 8, color: 'rgba(255,255,255,0.25)', textAlign: 'right', paddingRight: 6, lineHeight: `${gapH}px` }}>{gap >= 10 ? t('admin.zones.gapMin', { n: gap }) : ''}</div>}
                {gap > 0 && visDays.map(d => {
                  // A turnover strip that sits INSIDE a practice gets tinted too,
                  // or the block reads as several separate pieces.
                  const tiv = teamAt(d, sl.e, next.s)
                  return (
                    <div key={`b${d}-${i}`} title={tiv ? t('admin.zones.tip.teamPractice') : t('admin.zones.tip.turnover', { n: gap })} style={{ height: gapH, borderRadius: 2, background: tiv ? `${tierColor(tiv.tier)}55` : gap >= 10 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.035)' }} />
                  )
                })}
              </Fragment>
              )
            })}
          </div>
          ))}
          {mode === 'date' && ovDate && !slotsOf(brushLoc).some(sl => sl.days.includes(ovDow)) && (
            <p style={{ fontSize: 13, color: '#e8883a' }}>{t('admin.zones.noLessonDay', { pool: locName(brushLoc), day: dayName(ovDow) })}</p>
          )}
          {unseen.length > 0 && (
            <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)' }}>{t('admin.zones.alsoAt', { list: unseen.map(x => `${locName(x.loc)} ${dayName(x.d)} ${toHm(x.s)}–${toHm(x.e)}`).join(locale === 'en' ? ', ' : '、') })}</p>
          )}
          <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)', marginTop: 12 }}>{t('admin.zones.hint', { target: mode === 'weekly' ? t('admin.zones.hintWeekly') : t('admin.zones.hintDate') })}</p>
        </>
      )}
    </div>
  )
}
