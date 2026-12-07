import { redirect } from 'next/navigation'
import { GROUP_CLASSES_OPEN } from '@/lib/points'
import { liveMarketingMetadata } from '@/lib/marketing-metadata'
import type { Locale } from '@/lib/i18n'
import ProgramDetail from '@/app/(public)/programs/ProgramDetail'

// {place} in the title follows the pools open to families (lib/marketing-metadata.ts).
export const revalidate = 300

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return liveMarketingMetadata('programsGroup', '/programs/group', locale as Locale)
}

// 1-on-4 is closed to families (lib/points GROUP_CLASSES_OPEN): the page
// sends visitors to the programme list instead.
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  if (!GROUP_CLASSES_OPEN) redirect('/' + locale + '/programs')
  return <ProgramDetail kind="group" />
}
