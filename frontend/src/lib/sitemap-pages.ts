/**
 * The sitemap's page list, in one testable place.
 *
 * The sitemap must name every URL the build actually produced. Every list below comes from the
 * same accessors the pages use (`frontend/src/lib/content.ts`), so a page cannot exist without a
 * sitemap line and a sitemap line cannot point at a page the build skipped:
 *
 * - `/sites/<slug>` comes from `getFlatSites()`, which is the same list `getStaticPaths` builds
 *   the profile pages from (store-backed sites included);
 * - `/categories/<slug>`, `/stack/<slug>` and the `/industries`, `/intent`, `/styles` facet
 *   instances come from the same sites list, grouped by the accessor and passed in;
 * - topics, collections, launches, makers, weekly winners and newsletter issues each come from
 *   their own accessor;
 * - `/alternatives/<slug>` comes from `alternativesPageSubjects` over the same sites list, so a
 *   subject is listed exactly when its page is built (indexable, with a derived alternative).
 *
 * Pure: the caller passes the lists, so a test can prove a store-backed site is listed and a
 * site the store did not return is not. Nothing here imports `astro:content`.
 */
import { weeklyWinners, type ScoredLaunchInput } from './launch-events'
import { isSellerComplete } from './seller'

export interface SitemapEntry {
    url: string
    /** Only when the content carries a real date. */
    lastmod?: string
    changefreq: string
    priority: string
}

export interface SitemapInput {
    /** `origin` and `reviewed` gate a store scan; a checked-in row carries neither. */
    sites: Array<{ slug: string; origin?: 'editor' | 'scan'; reviewed?: boolean; publishedAt?: Date }>
    categories: Array<{ slug: string }>
    stacks: Array<{ slug: string }>
    collections: Array<{ slug: string }>
    topics: Array<{ slug: string }>
    launches: Array<ScoredLaunchInput>
    makers: Array<{ slug: string }>
    issues: Array<{ slug: string; date?: string }>
    /** Built `/alternatives/<slug>` subjects; optional so older callers list none. */
    alternatives?: Array<{ slug: string }>
    /** Built facet instances; optional so older callers list none (empty data lists none). */
    industries?: Array<{ slug: string }>
    intents?: Array<{ slug: string }>
    styles?: Array<{ slug: string }>
}

export const STATIC_PAGES: ReadonlyArray<Omit<SitemapEntry, 'lastmod'>> = [
    { url: '/', changefreq: 'weekly', priority: '1.0' },
    { url: '/discover/', changefreq: 'daily', priority: '0.9' },
    { url: '/trending/', changefreq: 'daily', priority: '0.8' },
    { url: '/rising/', changefreq: 'daily', priority: '0.8' },
    { url: '/new/', changefreq: 'daily', priority: '0.8' },
    { url: '/editors-picks/', changefreq: 'weekly', priority: '0.8' },
    { url: '/collections/', changefreq: 'weekly', priority: '0.8' },
    { url: '/topics/', changefreq: 'weekly', priority: '0.7' },
    { url: '/launches/', changefreq: 'daily', priority: '0.8' },
    { url: '/launches/week/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/rising/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/month/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/upcoming/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/winners/', changefreq: 'weekly', priority: '0.6' },
    { url: '/sponsor/', changefreq: 'monthly', priority: '0.6' },
    { url: '/newsletter/', changefreq: 'weekly', priority: '0.7' },
    { url: '/badges/', changefreq: 'monthly', priority: '0.5' },
    { url: '/tools/inspector/', changefreq: 'monthly', priority: '0.5' },
    { url: '/tools/og-card/', changefreq: 'monthly', priority: '0.5' },
    { url: '/maker/claim/', changefreq: 'monthly', priority: '0.6' },
    { url: '/submit/', changefreq: 'monthly', priority: '0.6' },
    { url: '/verify/', changefreq: 'monthly', priority: '0.6' },
    { url: '/verified/', changefreq: 'weekly', priority: '0.7' },
    { url: '/pricing/', changefreq: 'monthly', priority: '0.7' },
    { url: '/about/', changefreq: 'monthly', priority: '0.8' },
    { url: '/contact/', changefreq: 'monthly', priority: '0.7' },
    { url: '/blog/', changefreq: 'weekly', priority: '0.9' },
    { url: '/sites/', changefreq: 'daily', priority: '0.9' },
    { url: '/careers/', changefreq: 'monthly', priority: '0.4' },
    { url: '/status/', changefreq: 'monthly', priority: '0.4' },
    { url: '/stats/', changefreq: 'daily', priority: '0.6' },
    { url: '/feedback/', changefreq: 'monthly', priority: '0.4' },
    { url: '/cookie-policy/', changefreq: 'yearly', priority: '0.3' },
    { url: '/legal/methodology/', changefreq: 'monthly', priority: '0.6' },
    { url: '/privacy-policy/', changefreq: 'yearly', priority: '0.3' },
    { url: '/terms-of-service/', changefreq: 'yearly', priority: '0.3' },
    // Built only once the seller's details are filled in (pages/[selling].astro).
    ...(isSellerComplete()
        ? [
              { url: '/refund-policy/', changefreq: 'yearly', priority: '0.3' },
              { url: '/cancel-or-refund/', changefreq: 'yearly', priority: '0.3' },
          ]
        : []),
]

export function buildSitemapPages(input: SitemapInput): SitemapEntry[] {
    const { sites, categories, stacks, collections, topics, launches, makers, issues, alternatives, industries, intents, styles } = input
    const pages: SitemapEntry[] = STATIC_PAGES.map((page) => ({ ...page }))
    const day = (value?: ScoredLaunchInput['publishedAt']) => (value ? new Date(value).toISOString().slice(0, 10) : undefined)

    for (const site of sites) {
        // An unreviewed scan is a noindex profile (pages/sites/[slug].astro), so inviting a search
        // engine to it would contradict the page. It joins the sitemap when an editor reviews it.
        if (site.origin === 'scan' && site.reviewed !== true) continue
        pages.push({ url: `/sites/${site.slug}/`, lastmod: day(site.publishedAt), changefreq: 'weekly', priority: '0.9' })
    }
    for (const term of categories) {
        pages.push({ url: `/categories/${term.slug}/`, changefreq: 'weekly', priority: '0.7' })
    }
    for (const term of stacks) {
        pages.push({ url: `/stack/${term.slug}/`, changefreq: 'weekly', priority: '0.6' })
    }
    for (const topic of topics) {
        pages.push({ url: `/topics/${topic.slug}/`, changefreq: 'weekly', priority: '0.6' })
    }
    for (const collection of collections) {
        pages.push({ url: `/collections/${collection.slug}/`, changefreq: 'weekly', priority: '0.7' })
    }
    for (const launch of launches) {
        pages.push({ url: `/launches/${launch.slug}/`, lastmod: day(launch.publishedAt), changefreq: 'weekly', priority: '0.8' })
    }
    for (const maker of makers) {
        pages.push({ url: `/maker/${maker.slug}/`, changefreq: 'weekly', priority: '0.6' })
    }
    for (const week of weeklyWinners(launches).keys()) {
        pages.push({ url: `/launches/winners/${week}/`, changefreq: 'weekly', priority: '0.5' })
    }
    for (const issue of issues) {
        pages.push({ url: `/newsletter/${issue.slug}/`, lastmod: day(issue.date), changefreq: 'weekly', priority: '0.6' })
    }
    // Subjects arrive pre-gated by alternativesPageSubjects (indexable, >=1 derived
    // alternative), the same fn the pages build from, so no line points at a skipped page.
    for (const subject of alternatives ?? []) {
        pages.push({ url: `/alternatives/${subject.slug}/`, changefreq: 'weekly', priority: '0.6' })
    }
    // Facet instances (`/industries`, `/intent`, `/styles`) are built from the same site
    // fields as categories, so a built instance gets a line and an unbuilt one gets none.
    for (const term of industries ?? []) {
        pages.push({ url: `/industries/${term.slug}/`, changefreq: 'weekly', priority: '0.7' })
    }
    for (const term of intents ?? []) {
        pages.push({ url: `/intent/${term.slug}/`, changefreq: 'weekly', priority: '0.7' })
    }
    for (const term of styles ?? []) {
        pages.push({ url: `/styles/${term.slug}/`, changefreq: 'weekly', priority: '0.7' })
    }
    return pages
}
