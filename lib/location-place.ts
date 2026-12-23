import { activeLocations, poolCity, type Location } from './locations'

/* The place the site names in its titles, descriptions and the home page's
   top line ("Swim lessons in Southern California").

   While no PUBLIC pool is open (PUBLIC_POOLS in lib/locations.ts) this is the
   region, "Southern California" (南加州), never a town (owner, 2026-12-07 and
   12-14: a private pool is not advertised). Once public pools are open it
   names their towns, joined the reader's way, with the state: "Yorba Linda &
   Pasadena, California", "加州 Yorba Linda 與 Pasadena". The strings around
   {place} carry no state of their own. Callers pass publicLocations(), which
   holds no private pool.

   Safe in the browser: no server imports. */

type Tr = (key: string, vars?: Record<string, string | number>) => string

/** The place for a page that does not read the pools. */
export const homePlace = (t: Tr) => t('location.place.region')

export function placeName(all: Location[], t: Tr): string {
  const names = [...new Set(activeLocations(all).map(poolCity))]
  if (names.length === 0) return homePlace(t)
  if (names.length === 1) return t('location.place.inState', { names: names[0] })
  const head = names.slice(0, -1).reduce((a, b) => t('location.place.list', { a, b }))
  return t('location.place.inState', { names: t('location.place.last', { a: head, b: names[names.length - 1] }) })
}
