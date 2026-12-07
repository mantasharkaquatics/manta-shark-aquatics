import { redirect } from 'next/navigation'
import { GROUP_CLASSES_OPEN } from '@/lib/points'
import { liveMarketingMetadata } from '@/lib/marketing-metadata'
import ProgramDetail from '../ProgramDetail'

// {place} in the title follows the pools open to families (lib/marketing-metadata.ts).
export const revalidate = 300

export async function generateMetadata() {
  return liveMarketingMetadata('programsGroup', '/programs/group')
}

// 1-on-4 is closed to families (lib/points GROUP_CLASSES_OPEN): the page
// sends visitors to the programme list instead.
export default function ProgramsGroupPage() {
  if (!GROUP_CLASSES_OPEN) redirect('/programs')
  return <ProgramDetail kind="group" />
}
