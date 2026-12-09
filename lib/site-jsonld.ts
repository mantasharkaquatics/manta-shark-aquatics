import { SITE_URL, CONTACT_EMAIL, SERVICE_CITIES } from '@/lib/site-config'
import { LOCALES } from '@/lib/i18n'

/* Structured data for the home page (2026-12-09, for launch): who the school
   is and where it teaches, in schema.org terms, so a search engine or an AI
   assistant does not have to guess it from the page.

   - SportsOrganization, not LocalBusiness: the school publishes no street
     address (pool addresses are for families with a booking, owner,
     2026-10-22), and Google treats a LocalBusiness without one as broken.
     The Walnut address in site-config is a mailbox for marketing email
     only -- never put it here.
   - areaServed is "Southern California" plus SERVICE_CITIES, which stays
     empty until the owner decides whether to name towns.
   - Every URL comes from SITE_URL, so the move to .com changes it with
     everything else. */

export function siteJsonLd() {
  const area = [
    { '@type': 'AdministrativeArea', name: 'Southern California' },
    ...SERVICE_CITIES.map(name => ({ '@type': 'City', name })),
  ]
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'SportsOrganization',
        '@id': SITE_URL + '/#organization',
        name: 'Manta Shark Aquatics',
        url: SITE_URL,
        logo: SITE_URL + '/logo.png',
        image: SITE_URL + '/og/default.png',
        email: CONTACT_EMAIL,
        sport: 'Swimming',
        description: 'Swim lessons for ages 3 and up: 1-on-1 and semi-private lessons and swim team, with structured, progression-based coaching.',
        areaServed: area.length === 1 ? area[0] : area,
        knowsLanguage: ['en', 'zh-Hant', 'zh-Hans'],
      },
      {
        '@type': 'WebSite',
        '@id': SITE_URL + '/#website',
        name: 'Manta Shark Aquatics',
        url: SITE_URL,
        inLanguage: [...LOCALES],
        publisher: { '@id': SITE_URL + '/#organization' },
      },
    ],
  }
}

/** For a <script type="application/ld+json">: no "</script>" can end it early. */
export const jsonLdHtml = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')
