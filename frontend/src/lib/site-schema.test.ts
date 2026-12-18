import { describe, it } from 'node:test'
import assert from 'node:assert'
import { SCAN_CATEGORY, siteFaqPairs, siteSchemaGraph, type SchemaSite } from './site-schema'

function site(overrides: Partial<SchemaSite> = {}): SchemaSite {
    return {
        slug: 'linear.app',
        name: 'Linear',
        url: 'https://linear.app/',
        tagline: 'A purpose-built tool for planning and building products.',
        category: 'Project tools',
        type: 'Website',
        stack: ['Next.js', 'Vercel'],
        score: 91,
        performance: 88,
        accessibility: 94,
        seo: 92,
        bestPractices: 90,
        scannedAt: new Date('2026-12-03T10:00:00.000Z'),
        publishedAt: new Date('2026-12-03T10:00:00.000Z'),
        verified: false,
        ...overrides,
    }
}

function graphNodes(schema: Record<string, unknown>) {
    const graph = schema['@graph']
    assert.ok(Array.isArray(graph))
    return graph as Array<Record<string, unknown>>
}

function node(schema: Record<string, unknown>, type: string) {
    const found = graphNodes(schema).find((entry) => entry['@type'] === type)
    assert.ok(found, `expected a ${type} node`)
    return found
}

describe('siteSchemaGraph', () => {
    it('emits WebApplication, BreadcrumbList and FAQPage for a full row', () => {
        const schema = siteSchemaGraph(site())
        assert.strictEqual(schema['@context'], 'https://schema.org')
        const application = node(schema, 'WebApplication')
        assert.strictEqual(application.name, 'Linear')
        assert.strictEqual(application.url, 'https://linear.app/')
        assert.strictEqual(application.applicationCategory, 'Project tools')
        assert.strictEqual(application.mainEntityOfPage, 'https://www.whyknot.live/sites/linear.app')
        assert.strictEqual(application.datePublished, '2026-12-03')

        const rating = application.aggregateRating as Record<string, unknown>
        assert.strictEqual(rating['@type'], 'AggregateRating')
        assert.strictEqual(rating.ratingValue, 91)
        assert.strictEqual(rating.bestRating, 100)

        const breadcrumb = node(schema, 'BreadcrumbList')
        const items = breadcrumb.itemListElement as Array<Record<string, unknown>>
        assert.deepStrictEqual(
            items.map((item) => item.name),
            ['Home', 'Discover', 'Project tools', 'Linear'],
        )
        assert.deepStrictEqual(
            items.map((item) => item.item),
            [
                'https://www.whyknot.live',
                'https://www.whyknot.live/discover',
                'https://www.whyknot.live/categories/project-tools',
                'https://www.whyknot.live/sites/linear.app',
            ],
        )

        const faq = node(schema, 'FAQPage')
        const questions = faq.mainEntity as Array<Record<string, unknown>>
        assert.strictEqual(questions.length, 2)
        for (const question of questions) {
            assert.strictEqual(question['@type'], 'Question')
            const answer = question.acceptedAnswer as Record<string, unknown>
            assert.strictEqual(answer['@type'], 'Answer')
            assert.ok(typeof answer.text === 'string' && (answer.text as string).length > 0)
        }
    })

    it('emits offers only when the row states a price', () => {
        const without = node(siteSchemaGraph(site()), 'WebApplication')
        assert.strictEqual('offers' in without, false)
        assert.strictEqual(without.offers, undefined)

        const priced = node(siteSchemaGraph(site({ price: 12, priceCurrency: 'EUR' })), 'WebApplication')
        assert.deepStrictEqual(priced.offers, { '@type': 'Offer', price: 12, priceCurrency: 'EUR' })
    })

    it('emits no rating when there is no measured score', () => {
        const application = node(siteSchemaGraph(site({ score: null, performance: null })), 'WebApplication')
        assert.strictEqual('aggregateRating' in application, false)
    })

    it('never uses the scanner label as an application category', () => {
        const application = node(siteSchemaGraph(site({ category: SCAN_CATEGORY })), 'WebApplication')
        assert.strictEqual('applicationCategory' in application, false)
    })

    it('carries the screenshot only when the scan found one', () => {
        assert.strictEqual('screenshot' in node(siteSchemaGraph(site()), 'WebApplication'), false)
        const withShot = node(siteSchemaGraph(site({ screenshot: 'https://linear.app/og.png' })), 'WebApplication')
        assert.strictEqual(withShot.screenshot, 'https://linear.app/og.png')
    })
})

describe('siteFaqPairs', () => {
    it('asks what the site is and what it runs on', () => {
        const [first, second] = siteFaqPairs(site())
        assert.strictEqual(first.question, 'What is Linear?')
        assert.match(first.answer, /project tools/)
        assert.match(first.answer, /planning and building products/)
        assert.strictEqual(second.question, 'What does Linear run on?')
        assert.strictEqual(second.answer, 'Linear uses Next.js and Vercel.')
    })

    it('asks how it scored when there is no technology list, and the answer is true', () => {
        const [first, second] = siteFaqPairs(site({ stack: [] }))
        assert.strictEqual(first.question, 'What is Linear?')
        assert.strictEqual(second.question, 'How did Linear score?')
        assert.match(second.answer, /91 out of 100 overall/)
        assert.match(second.answer, /performance 88 out of 100/)
        assert.match(second.answer, /accessibility 94 out of 100/)
        assert.match(second.answer, /2026-12-03/)
    })

    it('does not emit the same pair on two different sites', () => {
        const withTech = siteFaqPairs(site({ name: 'Linear', slug: 'linear.app' }))
        const withoutTech = siteFaqPairs(
            site({ slug: 'calm.example', name: 'Calm', url: 'https://calm.example/', stack: [], score: 71 }),
        )
        assert.notDeepStrictEqual(withTech, withoutTech)
        assert.notStrictEqual(withTech[0].answer, withoutTech[0].answer)
        assert.notStrictEqual(withTech[1].answer, withoutTech[1].answer)
        assert.strictEqual(withoutTech[1].answer.includes('Next.js'), false)
    })

    it('asks a real question when the row has no description', () => {
        const [first, second] = siteFaqPairs(site({ tagline: null, stack: [] }))
        assert.strictEqual(first.question, 'What is Linear?')
        assert.match(first.answer, /Project tools/)
        assert.strictEqual(second.question, 'How did Linear score?')
        for (const pair of [first, second]) {
            assert.strictEqual(/undefined|null|NaN/.test(pair.answer), false, pair.answer)
        }
    })

    it('asks where the site is when nothing else is known, rather than padding a blank', () => {
        const pairs = siteFaqPairs({
            slug: 'bare.example',
            name: 'Bare',
            url: 'https://bare.example/',
            tagline: null,
            category: null,
            stack: [],
            score: null,
        })
        assert.strictEqual(pairs.length, 2)
        assert.strictEqual(pairs[0].question, 'Where is Bare listed?')
        assert.strictEqual(pairs[0].answer, 'Bare is listed on WhyKnot at https://bare.example/.')
        assert.strictEqual(pairs[1].answer, 'Bare is published at https://bare.example/.')
        assert.strictEqual(/undefined|null|NaN/.test(JSON.stringify(pairs)), false)
    })
})
