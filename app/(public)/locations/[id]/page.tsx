import { notFound } from 'next/navigation'
import { marketingMetadata } from '@/lib/marketing-metadata'
import { isTeamOnlyPool, poolCity } from '@/lib/locations'
import { locationIds, locationPageData } from '@/lib/public-locations'
import LocationContent from './LocationContent'

// Rebuilt at most every five minutes, so a pool turned on or off in
// Admin > Locations shows here without a deploy (lib/public-locations.ts).
// Only a public pool that is open has a page (PUBLIC_POOLS); others are a 404.
export const revalidate = 300

export async function generateStaticParams() {
  return (await locationIds()).map(id => ({ id }))
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const data = await locationPageData(id)
  if (!data) return {}
  return marketingMetadata(isTeamOnlyPool(id) ? 'locationTeam' : 'location', '/locations/' + id, 'en', { name: poolCity(data.location) })
}

export default async function LocationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const data = await locationPageData(id)
  if (!data) notFound()
  return <LocationContent {...data} />
}
