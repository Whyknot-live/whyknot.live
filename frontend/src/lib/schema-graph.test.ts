import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { serializeJsonLd } from './json-ld'
import {
    ORGANIZATION_SAME_AS,
    buildArticleGraph,
    buildBreadcrumbListNode,
    buildCollectionPageGraph,
    buildOrganizationNode,
    buildPricingGraph,
    buildProfilePageGraph,
    buildSchemaGraph,
    buildWebApplicationNode,
    buildWebPageNode,
    buildWebSiteNode,
    organizationId,
    resolveHeadSchema,
    websiteId,
    type SchemaNode,
} from './schema-graph'

const SRC_ROOT = resolve(import.meta.dirname, '..')

function graphNodes(schema: Record<string, unknown> | null): SchemaNode[] {
    assert.ok(schema, 'expected non-null schema')
    assert.strictEqual(schema['@context'], 'https://schema.org')
    const graph = schema['@graph']
    assert.ok(Array.isArray(graph), 'expected @graph array')
    return graph as SchemaNode[]
}

function findNode(schema: Record<string, unknown> | null, type: string): SchemaNode {
    const found = graphNodes(schema).find((entry) => entry['@type'] === type)
    assert.ok(found, `expected a ${type} node`)
    return found
}

describe('resolveHeadSchema', () => {
    it('returns null when noindex is true so Head.astro omits the JSON-LD script tag', () => {
        const result = resolveHeadSchema({
            noindex: true,
            title: 'Search | WhyKnot',
            description: 'Search the library.',
            currentUrl: 'https://www.whyknot.live/search',
            site: 'https://www.whyknot.live',
            breadcrumbs: [{ label: 'Search' }],
        })
        assert.strictEqual(result, null)

        const withExplicitSchema = resolveHeadSchema({
            noindex: true,
            schema: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Hidden' },
            title: 'Hidden',
            description: 'Hidden',
            currentUrl: 'https://www.whyknot.live/hidden',
        })
        assert.strictEqual(withExplicitSchema, null)
    })

    it('defaults indexable pages to a WebPage @graph instead of bare Organization', () => {
        const result = resolveHeadSchema({
            noindex: false,
            title: 'Privacy Policy - WhyKnot',
            description: 'What WhyKnot collects.',
            currentUrl: 'https://www.whyknot.live/privacy-policy',
            site: 'https://www.whyknot.live',
        })
        const nodes = graphNodes(result)
        assert.strictEqual(nodes.length, 1)
        const page = findNode(result, 'WebPage')
        assert.strictEqual(page['@id'], 'https://www.whyknot.live/privacy-policy#webpage')
        assert.strictEqual(page.name, 'Privacy Policy - WhyKnot')
        assert.strictEqual(page.description, 'What WhyKnot collects.')
        assert.deepStrictEqual(page.isPartOf, { '@id': 'https://www.whyknot.live/#website' })
        assert.strictEqual(nodes.some((n) => n['@type'] === 'Organization'), false)
    })

    it('adds a synchronized BreadcrumbList when breadcrumbs are provided', () => {
        const result = resolveHeadSchema({
            title: 'Badges | WhyKnot',
            description: 'Embeddable badges.',
            currentUrl: 'https://www.whyknot.live/badges',
            site: 'https://www.whyknot.live',
            breadcrumbs: [{ label: 'Badges' }],
        })
        const page = findNode(result, 'WebPage')
        assert.deepStrictEqual(page.breadcrumb, { '@id': 'https://www.whyknot.live/badges#breadcrumb' })
        const crumb = findNode(result, 'BreadcrumbList')
        const items = crumb.itemListElement as SchemaNode[]
        assert.deepStrictEqual(
            items.map((item) => [item.position, item.name, item.item]),
            [
                [1, 'Home', 'https://www.whyknot.live'],
                [2, 'Badges', 'https://www.whyknot.live/badges'],
            ],
        )
    })

    it('merges BreadcrumbList into an explicit schema when not already present', () => {
        const base = buildSchemaGraph([
            buildWebPageNode({
                url: 'https://www.whyknot.live/submit',
                title: 'Submit',
                description: 'Submit a launch.',
            }),
        ])
        const result = resolveHeadSchema({
            schema: base,
            title: 'Submit',
            description: 'Submit a launch.',
            currentUrl: 'https://www.whyknot.live/submit',
            breadcrumbs: [{ label: 'Launches', href: '/launches' }, { label: 'Submit' }],
        })
        const crumb = findNode(result, 'BreadcrumbList')
        const items = crumb.itemListElement as SchemaNode[]
        assert.deepStrictEqual(
            items.map((item) => item.name),
            ['Home', 'Launches', 'Submit'],
        )
    })
})

describe('Organization and WebSite builders', () => {
    it('includes Twitter, LinkedIn, and GitHub in Organization sameAs and links WebSite by @id', () => {
        const origin = 'https://staging.whyknot.live/'
        const graph = buildSchemaGraph([
            buildOrganizationNode(origin),
            buildWebSiteNode(origin, 'Curated websites.'),
        ])
        const org = findNode(graph, 'Organization')
        assert.strictEqual(org['@id'], organizationId(origin))
        assert.strictEqual(org.url, 'https://staging.whyknot.live')
        assert.deepStrictEqual(org.sameAs, [...ORGANIZATION_SAME_AS])
        assert.ok((org.sameAs as string[]).includes('https://github.com/whyknot-live'))
        assert.deepStrictEqual(org.logo, {
            '@type': 'ImageObject',
            url: 'https://staging.whyknot.live/images/logo-y-knot.png',
            width: 1024,
            height: 1024,
        })

        const site = findNode(graph, 'WebSite')
        assert.strictEqual(site['@id'], websiteId(origin))
        assert.deepStrictEqual(site.publisher, { '@id': 'https://staging.whyknot.live/#organization' })
        assert.strictEqual('potentialAction' in site, false)
    })
})

describe('buildBreadcrumbListNode', () => {
    it('deduplicates a leading Home crumb so Home is never emitted twice', () => {
        const node = buildBreadcrumbListNode(
            [
                { label: 'Home', href: '/' },
                { label: 'Screener', href: '/screener' },
                { label: 'Scan' },
            ],
            'https://www.whyknot.live/screener/scan',
            'https://www.whyknot.live',
        )
        const items = node.itemListElement as SchemaNode[]
        assert.deepStrictEqual(
            items.map((item) => [item.position, item.name, item.item]),
            [
                [1, 'Home', 'https://www.whyknot.live'],
                [2, 'Screener', 'https://www.whyknot.live/screener'],
                [3, 'Scan', 'https://www.whyknot.live/screener/scan'],
            ],
        )
    })

    it('omits item URL on intermediate crumbs without href while keeping final item URL', () => {
        const node = buildBreadcrumbListNode(
            [{ label: 'Makers' }, { label: 'Claim a profile' }],
            'https://www.whyknot.live/maker/claim',
        )
        const items = node.itemListElement as SchemaNode[]
        assert.strictEqual(items[1].name, 'Makers')
        assert.strictEqual('item' in items[1], false)
        assert.strictEqual(items[2].item, 'https://www.whyknot.live/maker/claim')
    })
})

describe('route entity builders', () => {
    it('builds CollectionPage with ItemList and BreadcrumbList', () => {
        const graph = buildCollectionPageGraph({
            url: 'https://www.whyknot.live/discover',
            title: 'Discover | WhyKnot',
            description: 'Curated library.',
            breadcrumbs: [{ label: 'Discover' }],
            items: [
                { name: 'Linear', url: '/sites/linear.app' },
                { name: 'Raycast', url: '/sites/raycast.com' },
            ],
        })
        const page = findNode(graph, 'CollectionPage')
        assert.deepStrictEqual(page.mainEntity, { '@id': 'https://www.whyknot.live/discover#itemlist' })
        const list = findNode(graph, 'ItemList')
        assert.strictEqual(list.numberOfItems, 2)
        const elements = list.itemListElement as SchemaNode[]
        assert.strictEqual(elements[0].url, 'https://www.whyknot.live/sites/linear.app')
        assert.strictEqual(elements[1].position, 2)
        findNode(graph, 'BreadcrumbList')
    })

    it('builds Pricing graph with Product, INR Offers, and FAQPage without fabricated ratings', () => {
        const graph = buildPricingGraph({
            url: 'https://www.whyknot.live/pricing',
            title: 'Pricing | WhyKnot',
            description: 'Plans.',
            breadcrumbs: [{ label: 'Pricing' }],
            offers: [
                { name: 'Explorer', price: 0, priceCurrency: 'INR' },
                { name: 'Pro', price: 1499, priceCurrency: 'INR' },
            ],
            faqs: [{ question: 'Can I cancel?', answer: 'Yes, anytime.' }],
        })
        const product = findNode(graph, 'Product')
        assert.strictEqual('aggregateRating' in product, false)
        assert.strictEqual('review' in product, false)
        const offers = product.offers as SchemaNode[]
        assert.strictEqual(offers.length, 2)
        assert.strictEqual(offers[1].price, 1499)
        assert.strictEqual(offers[1].priceCurrency, 'INR')
        const faq = findNode(graph, 'FAQPage')
        assert.strictEqual((faq.mainEntity as SchemaNode[]).length, 1)
    })

    it('builds WebApplication without fabricated offers or ratings unless explicitly free', () => {
        const tool = buildWebApplicationNode({
            url: 'https://www.whyknot.live/screener',
            name: 'WhyKnot Screener',
            description: 'Technical audits.',
            applicationCategory: 'DeveloperApplication',
            isFree: true,
        })
        assert.deepStrictEqual(tool.offers, { '@type': 'Offer', price: 0, priceCurrency: 'USD' })
        assert.strictEqual('aggregateRating' in tool, false)

        const launch = buildWebApplicationNode({
            url: 'https://www.whyknot.live/launches/demo',
            name: 'Demo',
            description: 'A launched product.',
            applicationCategory: 'Design',
            urlOverride: 'https://demo.example',
        })
        assert.strictEqual('offers' in launch, false)
        assert.strictEqual('aggregateRating' in launch, false)
        assert.strictEqual(launch.url, 'https://demo.example')
    })

    it('builds ProfilePage with Person and only valid HTTP(S) sameAs links', () => {
        const graph = buildProfilePageGraph({
            url: 'https://www.whyknot.live/maker/ada',
            title: 'Ada (@ada) | WhyKnot Maker',
            description: 'Builder.',
            breadcrumbs: [{ label: 'Makers', href: '/makers' }, { label: 'Ada' }],
            person: {
                name: 'Ada',
                handle: 'ada',
                bio: 'Builds web tools.',
                location: 'Bengaluru',
                links: {
                    web: 'https://ada.example',
                    bad: 'javascript:alert(1)',
                },
            },
        })
        const page = findNode(graph, 'ProfilePage')
        assert.deepStrictEqual(page.mainEntity, { '@id': 'https://www.whyknot.live/maker/ada#person' })
        const person = findNode(graph, 'Person')
        assert.strictEqual(person.alternateName, '@ada')
        assert.deepStrictEqual(person.sameAs, ['https://ada.example'])
    })

    it('builds NewsArticle with image and publisher logo dimensions', () => {
        const graph = buildArticleGraph({
            type: 'NewsArticle',
            url: 'https://www.whyknot.live/newsletter/issue-1',
            title: 'Issue #1',
            headline: 'Issue #1',
            description: 'Weekly roundup.',
            breadcrumbs: [{ label: 'Newsletter', href: '/newsletter' }, { label: 'Issue #1' }],
            datePublished: '2026-12-01',
        })
        const article = findNode(graph, 'NewsArticle')
        assert.strictEqual(article.image, 'https://www.whyknot.live/images/og-image.png')
        const publisher = article.publisher as SchemaNode
        const logo = publisher.logo as SchemaNode
        assert.strictEqual(logo.width, 1024)
        assert.strictEqual(logo.height, 1024)
        assert.strictEqual(serializeJsonLd(graph).includes('</script'), false)
    })
})

describe('source guardrails', () => {
    it('Head.astro gates JSON-LD script rendering on finalSchema and keeps serializeJsonLd', () => {
        const head = readFileSync(resolve(SRC_ROOT, 'components/Head.astro'), 'utf8')
        assert.ok(head.includes('resolveHeadSchema'))
        assert.ok(head.includes('serializeJsonLd(finalSchema)'))
        assert.ok(head.includes('{finalSchema && ('))
    })

    it('fixes invalid PrivacyPolicy type, removes design-system schema, and marks 404 noindex', () => {
        const privacy = readFileSync(resolve(SRC_ROOT, 'pages/privacy-policy.astro'), 'utf8')
        assert.strictEqual(privacy.includes('PrivacyPolicy'), false)

        const ds = readFileSync(resolve(SRC_ROOT, 'pages/design-system.astro'), 'utf8')
        assert.strictEqual(ds.includes('schema={schema}'), false)
        assert.ok(ds.includes('noindex'))

        const notFound = readFileSync(resolve(SRC_ROOT, 'pages/404.astro'), 'utf8')
        assert.ok(notFound.includes('noindex'))
    })
})
