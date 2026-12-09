import { liveMarketingMetadata } from '@/lib/marketing-metadata'
import { publicLocations } from '@/lib/public-locations'
import type { Locale } from '@/lib/i18n'
import HomeContent from '@/app/(public)/HomeContent'
import { siteJsonLd, jsonLdHtml } from '@/lib/site-jsonld'

// See app/(public)/page.tsx.
export const revalidate = 300

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return liveMarketingMetadata('home', '', locale as Locale)
}

export default async function Page() {
  return (
    <>
      {/* Who the school is and where it teaches, for search engines (lib/site-jsonld.ts). */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(siteJsonLd()) }} />
      <HomeContent locations={await publicLocations()} />
    </>
  )
}
