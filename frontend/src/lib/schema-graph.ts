/**
 * Pure Schema.org JSON-LD `@graph` builders shared by `Head.astro` and public pages.
 *
 * Every indexable page emits one `@graph` block whose nodes link via stable `@id` references
 * (`#organization`, `#website`, `#webpage`, `#breadcrumb`). `noindex` routes omit JSON-LD
 * completely. No builder invents ratings, prices, or review counts.
 */

export const DEFAULT_ORIGIN = 'https://www.whyknot.live'

export const ORGANIZATION_SAME_AS = [
    'https://twitter.com/whyknot_live',
    'https://linkedin.com/company/whyknot-live',
    'https://github.com/whyknot-live',
] as const

export interface BreadcrumbCrumb {
    label: string
    href?: string
}

export type SchemaNode = Record<string, unknown>

export interface SchemaGraph extends Record<string, unknown> {
    '@context': 'https://schema.org'
    '@graph': SchemaNode[]
}

export interface ListEntry {
    name: string
    url: string
}

export interface FaqEntry {
    question: string
    answer: string
}

export interface OfferEntry {
    name: string
    price: number
    priceCurrency: string
    description?: string
    url?: string
}

export interface WebPageOptions {
    url: string
    title: string
    description: string
    origin?: string
    type?: 'WebPage' | 'CollectionPage' | 'AboutPage' | 'ContactPage' | 'ProfilePage'
    hasBreadcrumb?: boolean
    mainEntityId?: string
    aboutId?: string
}

export interface CollectionPageGraphOptions {
    url: string
    title: string
    description: string
    origin?: string
    breadcrumbs?: BreadcrumbCrumb[]
    items?: ListEntry[]
    itemListName?: string
}

export interface WebApplicationOptions {
    url: string
    name: string
    description: string
    applicationCategory: string
    origin?: string
    operatingSystem?: string
    urlOverride?: string
    isFree?: boolean
    datePublished?: Date | string | null
    screenshot?: string | null
    creatorName?: string | null
    creatorUrl?: string | null
}

export interface PricingGraphOptions {
    url: string
    title: string
    description: string
    origin?: string
    breadcrumbs?: BreadcrumbCrumb[]
    offers: OfferEntry[]
    faqs: ReadonlyArray<FaqEntry>
}

export interface ProfilePageGraphOptions {
    url: string
    title: string
    description: string
    origin?: string
    breadcrumbs?: BreadcrumbCrumb[]
    person: {
        name: string
        handle: string
        bio?: string | null
        location?: string | null
        links?: Record<string, string>
    }
}

export interface ArticleGraphOptions {
    type: 'NewsArticle' | 'TechArticle' | 'Blog'
    url: string
    title: string
    description: string
    origin?: string
    breadcrumbs?: BreadcrumbCrumb[]
    headline?: string
    datePublished?: Date | string | null
    dateModified?: Date | string | null
    image?: string | null
    authorName?: string | null
}

export interface ResolveHeadSchemaOptions {
    noindex?: boolean
    schema?: Record<string, unknown>
    title: string
    description: string
    currentUrl: string
    site?: string
    breadcrumbs?: BreadcrumbCrumb[]
}

export function normalizeOrigin(origin?: string): string {
    const trimmed = typeof origin === 'string' ? origin.trim() : ''
    return (trimmed || DEFAULT_ORIGIN).replace(/\/+$/, '')
}

export function resolveUrl(href: string, origin?: string): string {
    const base = normalizeOrigin(origin)
    if (/^https?:\/\//i.test(href)) return href
    if (href === '/') return base
    return new URL(href, `${base}/`).href
}

export function organizationId(origin?: string): string {
    return `${normalizeOrigin(origin)}/#organization`
}

export function websiteId(origin?: string): string {
    return `${normalizeOrigin(origin)}/#website`
}

export function webpageId(url: string): string {
    return `${url}#webpage`
}

export function breadcrumbId(url: string): string {
    return `${url}#breadcrumb`
}

function isoDate(value: Date | string | null | undefined): string | null {
    if (!value) return null
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.toISOString().slice(0, 10)
    const trimmed = value.trim()
    if (!trimmed) return null
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
    const parsed = new Date(trimmed)
    return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString().slice(0, 10)
}

function isHttpUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https?:\/\//i.test(value.trim())
}

export function buildSchemaGraph(nodes: Array<SchemaNode | null | undefined>): SchemaGraph {
    return {
        '@context': 'https://schema.org',
        '@graph': nodes.filter((node): node is SchemaNode => Boolean(node)),
    }
}

export function buildOrganizationLogo(origin?: string): SchemaNode {
    const base = normalizeOrigin(origin)
    return {
        '@type': 'ImageObject',
        url: `${base}/images/logo-y-knot.png`,
        width: 1024,
        height: 1024,
    }
}

export function buildOrganizationNode(origin?: string): SchemaNode {
    const base = normalizeOrigin(origin)
    return {
        '@type': 'Organization',
        '@id': organizationId(base),
        name: 'WhyKnot',
        description: 'Discover innovative websites and tools',
        url: base,
        logo: buildOrganizationLogo(base),
        sameAs: [...ORGANIZATION_SAME_AS],
        contactPoint: {
            '@type': 'ContactPoint',
            contactType: 'customer service',
            email: 'hello@whyknot.live',
        },
    }
}

export function buildWebSiteNode(origin?: string, description?: string): SchemaNode {
    const base = normalizeOrigin(origin)
    const node: SchemaNode = {
        '@type': 'WebSite',
        '@id': websiteId(base),
        name: 'WhyKnot',
        url: base,
        publisher: { '@id': organizationId(base) },
    }
    if (description && description.trim().length > 0) {
        node.description = description.trim()
    }
    return node
}

export function buildWebPageNode(options: WebPageOptions): SchemaNode {
    const base = normalizeOrigin(options.origin)
    const node: SchemaNode = {
        '@type': options.type ?? 'WebPage',
        '@id': webpageId(options.url),
        url: options.url,
        name: options.title,
        description: options.description,
        isPartOf: { '@id': websiteId(base) },
    }
    if (options.hasBreadcrumb) {
        node.breadcrumb = { '@id': breadcrumbId(options.url) }
    }
    if (options.mainEntityId) {
        node.mainEntity = { '@id': options.mainEntityId }
    }
    if (options.aboutId) {
        node.about = { '@id': options.aboutId }
    }
    return node
}

/**
 * Builds a `BreadcrumbList` aligned with `Breadcrumbs.astro`.
 *
 * `Breadcrumbs.astro` prepends the root `/` link automatically, so `trail` normally starts at the
 * first child segment. Pages that explicitly include `{ label: 'Home', href: '/' }` at index 0 are
 * deduplicated so Home is never emitted twice.
 */
export function buildBreadcrumbListNode(
    trail: ReadonlyArray<BreadcrumbCrumb>,
    currentUrl: string,
    origin?: string,
): SchemaNode {
    const base = normalizeOrigin(origin)
    const startsAtHome = trail.length > 0 && trail[0]?.href === '/'
    const normalized: BreadcrumbCrumb[] = startsAtHome
        ? [{ label: 'Home', href: '/' }, ...trail.slice(1)]
        : [{ label: 'Home', href: '/' }, ...trail]

    return {
        '@type': 'BreadcrumbList',
        '@id': breadcrumbId(currentUrl),
        itemListElement: normalized.map((crumb, index) => {
            const isLast = index === normalized.length - 1
            const item: SchemaNode = {
                '@type': 'ListItem',
                position: index + 1,
                name: crumb.label,
            }
            if (crumb.href) {
                item.item = resolveUrl(crumb.href, base)
            } else if (isLast) {
                item.item = currentUrl
            }
            return item
        }),
    }
}

export function buildItemListNode(options: {
    url: string
    name: string
    items: ReadonlyArray<ListEntry>
    origin?: string
}): SchemaNode {
    const base = normalizeOrigin(options.origin)
    return {
        '@type': 'ItemList',
        '@id': `${options.url}#itemlist`,
        name: options.name,
        numberOfItems: options.items.length,
        itemListElement: options.items.map((entry, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: entry.name,
            url: resolveUrl(entry.url, base),
        })),
    }
}

export function buildCollectionPageGraph(options: CollectionPageGraphOptions): SchemaGraph {
    const base = normalizeOrigin(options.origin)
    const hasBreadcrumbs = Boolean(options.breadcrumbs && options.breadcrumbs.length > 0)
    const items = options.items ?? []
    const hasItems = items.length > 0

    const page = buildWebPageNode({
        url: options.url,
        title: options.title,
        description: options.description,
        origin: base,
        type: 'CollectionPage',
        hasBreadcrumb: hasBreadcrumbs,
        mainEntityId: hasItems ? `${options.url}#itemlist` : undefined,
    })

    const nodes: Array<SchemaNode | null> = [
        page,
        hasBreadcrumbs ? buildBreadcrumbListNode(options.breadcrumbs!, options.url, base) : null,
        hasItems
            ? buildItemListNode({
                  url: options.url,
                  name: options.itemListName ?? options.title,
                  items,
                  origin: base,
              })
            : null,
    ]
    return buildSchemaGraph(nodes)
}

export function buildWebApplicationNode(options: WebApplicationOptions): SchemaNode {
    const node: SchemaNode = {
        '@type': 'WebApplication',
        '@id': `${options.url}#application`,
        name: options.name,
        description: options.description,
        url: options.urlOverride ?? options.url,
        applicationCategory: options.applicationCategory,
        operatingSystem: options.operatingSystem ?? 'Web',
        mainEntityOfPage: { '@id': webpageId(options.url) },
    }
    if (options.isFree) {
        node.offers = {
            '@type': 'Offer',
            price: 0,
            priceCurrency: 'USD',
        }
    }
    const published = isoDate(options.datePublished)
    if (published) {
        node.datePublished = published
    }
    if (options.screenshot && options.screenshot.trim().length > 0) {
        node.screenshot = options.screenshot.trim()
    }
    if (options.creatorName && options.creatorName.trim().length > 0) {
        const creator: SchemaNode = {
            '@type': 'Person',
            name: options.creatorName.trim(),
        }
        if (options.creatorUrl) {
            creator.url = resolveUrl(options.creatorUrl, options.origin)
        }
        node.creator = creator
    }
    return node
}

export function buildFaqPageNode(faqs: ReadonlyArray<FaqEntry>, url: string): SchemaNode {
    return {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: faqs.map((faq) => ({
            '@type': 'Question',
            name: faq.question,
            acceptedAnswer: {
                '@type': 'Answer',
                text: faq.answer,
            },
        })),
    }
}

export function buildPricingGraph(options: PricingGraphOptions): SchemaGraph {
    const base = normalizeOrigin(options.origin)
    const hasBreadcrumbs = Boolean(options.breadcrumbs && options.breadcrumbs.length > 0)
    const productId = `${options.url}#product`

    const page = buildWebPageNode({
        url: options.url,
        title: options.title,
        description: options.description,
        origin: base,
        hasBreadcrumb: hasBreadcrumbs,
        mainEntityId: productId,
    })

    const product: SchemaNode = {
        '@type': 'Product',
        '@id': productId,
        name: 'WhyKnot',
        description: options.description,
        brand: { '@id': organizationId(base) },
        offers: options.offers.map((offer) => {
            const node: SchemaNode = {
                '@type': 'Offer',
                name: offer.name,
                price: offer.price,
                priceCurrency: offer.priceCurrency,
                url: offer.url ? resolveUrl(offer.url, base) : options.url,
            }
            if (offer.description) node.description = offer.description
            return node
        }),
    }

    return buildSchemaGraph([
        page,
        hasBreadcrumbs ? buildBreadcrumbListNode(options.breadcrumbs!, options.url, base) : null,
        product,
        options.faqs.length > 0 ? buildFaqPageNode(options.faqs, options.url) : null,
    ])
}

export function buildProfilePageGraph(options: ProfilePageGraphOptions): SchemaGraph {
    const base = normalizeOrigin(options.origin)
    const hasBreadcrumbs = Boolean(options.breadcrumbs && options.breadcrumbs.length > 0)
    const personId = `${options.url}#person`

    const page = buildWebPageNode({
        url: options.url,
        title: options.title,
        description: options.description,
        origin: base,
        type: 'ProfilePage',
        hasBreadcrumb: hasBreadcrumbs,
        mainEntityId: personId,
    })

    const sameAs = Object.values(options.person.links ?? {})
        .filter(isHttpUrl)
        .map((href) => href.trim())

    const person: SchemaNode = {
        '@type': 'Person',
        '@id': personId,
        name: options.person.name,
        alternateName: `@${options.person.handle}`,
        url: options.url,
    }
    if (options.person.bio && options.person.bio.trim().length > 0) {
        person.description = options.person.bio.trim()
    }
    if (options.person.location && options.person.location.trim().length > 0) {
        person.homeLocation = {
            '@type': 'Place',
            name: options.person.location.trim(),
        }
    }
    if (sameAs.length > 0) {
        person.sameAs = sameAs
    }

    return buildSchemaGraph([
        page,
        hasBreadcrumbs ? buildBreadcrumbListNode(options.breadcrumbs!, options.url, base) : null,
        person,
    ])
}

export function buildArticleGraph(options: ArticleGraphOptions): SchemaGraph {
    const base = normalizeOrigin(options.origin)
    const hasBreadcrumbs = Boolean(options.breadcrumbs && options.breadcrumbs.length > 0)
    const entityId = `${options.url}#${options.type.toLowerCase()}`
    const imageUrl = options.image ? resolveUrl(options.image, base) : `${base}/images/og-image.png`

    const page = buildWebPageNode({
        url: options.url,
        title: options.title,
        description: options.description,
        origin: base,
        hasBreadcrumb: hasBreadcrumbs,
        mainEntityId: entityId,
    })

    const publisher: SchemaNode = {
        '@type': 'Organization',
        '@id': organizationId(base),
        name: 'WhyKnot',
        url: base,
        logo: buildOrganizationLogo(base),
    }

    const article: SchemaNode = {
        '@type': options.type,
        '@id': entityId,
        name: options.headline ?? options.title,
        description: options.description,
        url: options.url,
        mainEntityOfPage: { '@id': webpageId(options.url) },
        publisher,
    }

    if (options.type !== 'Blog') {
        article.headline = options.headline ?? options.title
        article.image = imageUrl
        article.author = options.authorName
            ? { '@type': 'Organization', '@id': organizationId(base), name: options.authorName, url: base }
            : { '@type': 'Organization', '@id': organizationId(base), name: 'WhyKnot', url: base }
        const published = isoDate(options.datePublished)
        if (published) article.datePublished = published
        const modified = isoDate(options.dateModified)
        if (modified) article.dateModified = modified
    } else {
        article.isPartOf = { '@id': websiteId(base) }
    }

    return buildSchemaGraph([
        page,
        hasBreadcrumbs ? buildBreadcrumbListNode(options.breadcrumbs!, options.url, base) : null,
        article,
    ])
}

function hasNodeOfType(schema: Record<string, unknown>, type: string): boolean {
    if (schema['@type'] === type) return true
    const graph = schema['@graph']
    if (Array.isArray(graph)) {
        return graph.some(
            (entry) => typeof entry === 'object' && entry !== null && (entry as SchemaNode)['@type'] === type,
        )
    }
    return false
}

/**
 * Resolves the final JSON-LD payload for `Head.astro`.
 *
 * - Returns `null` when `noindex` is true so `Head.astro` omits the `<script>` tag.
 * - Defaults to a `WebPage` `@graph` (plus `BreadcrumbList` when `breadcrumbs` are supplied)
 *   instead of repeating `Organization` on every route.
 * - Merges a `BreadcrumbList` into an explicit `schema` when `breadcrumbs` are supplied and
 *   the schema does not already include one.
 */
export function resolveHeadSchema(options: ResolveHeadSchemaOptions): Record<string, unknown> | null {
    if (options.noindex) return null

    const base = normalizeOrigin(options.site)
    const hasBreadcrumbs = Boolean(options.breadcrumbs && options.breadcrumbs.length > 0)

    if (options.schema) {
        if (!hasBreadcrumbs || hasNodeOfType(options.schema, 'BreadcrumbList')) {
            return options.schema
        }
        const breadcrumb = buildBreadcrumbListNode(options.breadcrumbs!, options.currentUrl, base)
        const existingGraph = options.schema['@graph']
        if (Array.isArray(existingGraph)) {
            return {
                ...options.schema,
                '@context': 'https://schema.org',
                '@graph': [...existingGraph, breadcrumb],
            }
        }
        const { '@context': _ctx, ...rest } = options.schema
        return buildSchemaGraph([rest, breadcrumb])
    }

    return buildSchemaGraph([
        buildWebPageNode({
            url: options.currentUrl,
            title: options.title,
            description: options.description,
            origin: base,
            hasBreadcrumb: hasBreadcrumbs,
        }),
        hasBreadcrumbs ? buildBreadcrumbListNode(options.breadcrumbs!, options.currentUrl, base) : null,
    ])
}
