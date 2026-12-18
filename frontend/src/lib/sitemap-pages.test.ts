import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { STATIC_PAGES, buildSitemapPages, type SitemapInput } from './sitemap-pages'
import { stripAstroComments } from './guard-helpers'

const today = '2026-12-03'

function input(overrides: Partial<SitemapInput> = {}): SitemapInput {
    return {
        today,
        sites: [],
        categories: [],
        stacks: [],
        collections: [],
        topics: [],
        launches: [],
        makers: [],
        issues: [],
        ...overrides,
    }
}

function urls(pages: Array<{ url: string }>): string[] {
    return pages.map((page) => page.url)
}

describe('buildSitemapPages', () => {
    it('lists both checked-in and store-backed site URLs', () => {
        const pages = buildSitemapPages(
            input({
                sites: [{ slug: 'linear' }, { slug: 'linear.app' }],
                categories: [{ slug: 'project-tools' }, { slug: 'scanned' }],
                stacks: [{ slug: 'next-js' }],
            }),
        )
        const list = urls(pages)
        assert.ok(list.includes('/sites/linear'))
        assert.ok(list.includes('/sites/linear.app'), 'a store-backed site must have a sitemap line')
        assert.ok(list.includes('/categories/scanned'))
        assert.ok(list.includes('/stack/next-js'))
        assert.strictEqual(list.length, STATIC_PAGES.length + 2 + 2 + 1)
    })

    it('does not list a site the store did not return', () => {
        const pages = buildSitemapPages(input({ sites: [{ slug: 'linear.app' }] }))
        const list = urls(pages)
        assert.ok(list.includes('/sites/linear.app'))
        assert.strictEqual(list.includes('/sites/never-scanned.example'), false)
    })

    // Machine-produced rows are noindex until an editor reviews them, and the sitemap must agree:
    // inviting a search engine to a page the page itself marks noindex is a contradiction.
    it('leaves a store scan out until an editor reviews it', () => {
        const unreviewed = buildSitemapPages(
            input({ sites: [{ slug: 'scan.example', origin: 'scan', reviewed: false }] }),
        )
        assert.strictEqual(urls(unreviewed).includes('/sites/scan.example'), false)

        const reviewed = buildSitemapPages(
            input({ sites: [{ slug: 'scan.example', origin: 'scan', reviewed: true }] }),
        )
        assert.ok(urls(reviewed).includes('/sites/scan.example'))

        // Checked-in (editor) rows are unaffected by the gate.
        const curated = buildSitemapPages(input({ sites: [{ slug: 'curated.example', origin: 'editor' }] }))
        assert.ok(urls(curated).includes('/sites/curated.example'))
    })

    it('keeps every static page, each with today as its lastmod', () => {
        const pages = buildSitemapPages(input())
        assert.strictEqual(pages.length, STATIC_PAGES.length)
        for (const page of pages) {
            assert.strictEqual(page.lastmod, today)
            assert.ok(page.changefreq.length > 0)
            assert.ok(page.priority.length > 0)
        }
    })

    it('forbids a page without a sitemap line for the launch, maker and issue lists it is given', () => {
        const pages = buildSitemapPages(
            input({
                launches: [
                    { slug: 'arcade-atlas', publishedAt: new Date('2026-11-30T00:00:00.000Z'), votes: 4, comments: 1 },
                ],
                makers: [{ slug: 'jo' }],
                issues: [{ slug: 'issue-4' }],
                collections: [{ slug: 'small-web' }],
                topics: [{ slug: 'maps' }],
            }),
        )
        const list = urls(pages)
        // Every page the build is given must be listed, and a page it was not given must not be.
        for (const expected of ['/launches/arcade-atlas', '/maker/jo', '/newsletter/issue-4', '/collections/small-web', '/topics/maps']) {
            assert.ok(list.includes(expected), `${expected} must have a sitemap line`)
        }
        // Facet instances built from site fields (industries/intent/styles) get a line each,
        // exactly like categories; with no facet terms given, no facet URL is listed (above).
        const facetPages = buildSitemapPages(
            input({
                industries: [{ slug: 'saas' }],
                intents: [{ slug: 'portfolio' }],
                styles: [{ slug: 'minimal' }],
            }),
        )
        const facetUrls = urls(facetPages)
        for (const expected of ['/industries/saas', '/intent/portfolio', '/styles/minimal']) {
            assert.ok(facetUrls.includes(expected), `${expected} must have a sitemap line`)
        }
        assert.strictEqual(new Set(facetUrls).size, facetUrls.length, 'no URL is listed twice')
        for (const forbidden of ['/launches/never-published', '/maker/never-joined', '/newsletter/issue-99', '/collections/never-curated', '/topics/never-used']) {
            assert.strictEqual(list.includes(forbidden), false, `${forbidden} must not have a sitemap line`)
        }
        assert.ok(list.includes('/launches/winners/2026-W49'), 'the launch week page is listed')
        assert.strictEqual(new Set(list).size, list.length, 'no URL is listed twice')
    })
})

describe('the sitemap names every indexable page the build produces', () => {
    // The promise at the top of sitemap-pages.ts, made checkable: a new static page (top-level or
    // nested) cannot ship without a line, and a page deliberately kept out of search cannot be
    // listed by mistake.
    const pagesDir = new URL('../pages/', import.meta.url)

    function staticPageFiles(dir: URL = pagesDir, prefix = ''): string[] {
        const results: string[] = []
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.name.includes('[') || entry.name.includes(']')) continue
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name
            if (entry.isDirectory()) {
                results.push(...staticPageFiles(new URL(`${entry.name}/`, dir), rel))
            } else if (entry.name.endsWith('.astro')) {
                results.push(rel)
            }
        }
        return results.sort()
    }

    function routeUrlForPage(relPath: string): string {
        if (relPath === 'index.astro') return '/'
        if (relPath.endsWith('/index.astro')) return `/${relPath.slice(0, -'/index.astro'.length)}`
        return `/${relPath.replace(/\.astro$/, '')}`
    }

    function hasNoindexDirective(source: string): boolean {
        return /\bnoindex\b/.test(stripAstroComments(source))
    }

    function isNoindex(relPath: string): boolean {
        return hasNoindexDirective(readFileSync(new URL(relPath, pagesDir), 'utf8'))
    }

    function missingIndexableUrls(
        pages: Array<{ name: string; source: string }>,
        listed: Set<string>,
    ): string[] {
        const missing: string[] = []
        for (const { name, source } of pages) {
            if (neverListed.has(name) || hasNoindexDirective(source)) continue
            const url = routeUrlForPage(name)
            if (!listed.has(url)) missing.push(url)
        }
        return missing
    }

    function listedNoindexUrls(
        pages: Array<{ name: string; source: string }>,
        listed: Set<string>,
    ): string[] {
        const leaked: string[] = []
        for (const { name, source } of pages) {
            if (!hasNoindexDirective(source)) continue
            const url = routeUrlForPage(name)
            if (listed.has(url)) leaked.push(url)
        }
        return leaked
    }

    // A 404 is never invited into search, and /sitemap is only a redirect to /sitemap.xml.
    const neverListed = new Set(['404.astro', 'sitemap.astro'])

    it('gives every indexable static page (top-level and nested) a line', () => {
        const listed = new Set(STATIC_PAGES.map((page) => page.url))
        const pages = staticPageFiles().map((name) => ({
            name,
            source: readFileSync(new URL(name, pagesDir), 'utf8'),
        }))
        assert.deepStrictEqual(missingIndexableUrls(pages, listed), [])
    })

    it('negative control: a comment mentioning noindex does not hide an unlisted page from the sitemap guard', () => {
        const commentOnly = '---\n// Previously noindex during beta\n---\n<!-- not noindex anymore -->\n<Layout title="Pricing" />'
        assert.strictEqual(hasNoindexDirective(commentOnly), false, 'comment-only noindex must not mark a page noindex')
        assert.deepStrictEqual(
            missingIndexableUrls([{ name: 'beta.astro', source: commentOnly }], new Set(['/'])),
            ['/beta'],
            'an unlisted page with only a commented noindex must be flagged as missing',
        )
        assert.strictEqual(hasNoindexDirective('<Layout noindex title="Private" />'), true)
        assert.deepStrictEqual(
            listedNoindexUrls([{ name: 'private.astro', source: '<Layout noindex />' }], new Set(['/private'])),
            ['/private'],
            'listing a real noindex page in the sitemap must be flagged',
        )
    })

    it('does not list any page that is kept out of search', () => {
        const listed = new Set(STATIC_PAGES.map((page) => page.url))
        for (const relPath of staticPageFiles()) {
            if (!isNoindex(relPath)) continue
            const url = routeUrlForPage(relPath)
            assert.strictEqual(listed.has(url), false, `${relPath} is noindex but the sitemap lists ${url}`)
        }
        for (const relPath of neverListed) {
            assert.strictEqual(listed.has(routeUrlForPage(relPath)), false)
        }
    })

    it('marks transactional pages and rewritten dynamic shells as noindex', () => {
        const expectedNoindex = [
            'payment/success.astro',
            'payment/failure.astro',
            'newsletter/confirm.astro',
            'screener/scan.astro',
            'screener/report/[id].astro',
            'launch-status/index.astro',
        ]
        for (const relPath of expectedNoindex) {
            assert.ok(isNoindex(relPath), `${relPath} must declare noindex`)
        }
    })

    it('lists /stats, the page this change adds', () => {
        assert.ok(STATIC_PAGES.some((page) => page.url === '/stats'))
    })
})
