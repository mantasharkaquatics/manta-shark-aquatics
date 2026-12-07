import { activeLocations, showLocations, type Location } from './locations'

/* The place the site names in its titles, descriptions and the home page's
   top line ("Swim lessons in Southern California").

   While one pool is open to families -- whichever it is -- this is the
   region, "Southern California" (南加州), never a town (owner, 2026-12-07:
   the first launch is for existing families, who know where they swim; and
   the Brea address is not one to advertise). It is also what a failed read
   of the pools gives. With more than one pool it names each one, joined the
   reader's way, with the state: "Brea & Monrovia, California",
   "加州 Brea 與 Monrovia". The strings around {place} carry no state of
   their own. Pool names stay as they are in every language.

   Safe in the browser: no server imports. */

type Tr = (key: string, vars?: Record<string, string | number>) => string

/** The place for a page that does not read the pools. */
export const homePlace = (t: Tr) => t('location.place.region')

export function placeName(all: Location[], t: Tr): string {
  if (!showLocations(all)) return homePlace(t)
  const names = activeLocations(all).map(l => l.name.trim())
  const head = names.slice(0, -1).reduce((a, b) => t('location.place.list', { a, b }))
  return t('location.place.inState', { names: t('location.place.last', { a: head, b: names[names.length - 1] }) })
}
