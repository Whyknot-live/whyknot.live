import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { STATIC_PAGES, buildSitemapPages, renderSitemapXml, type SitemapInput } from './sitemap-pages'
import { stripAstroComments } from './guard-helpers'

function input(overrides: Partial<SitemapInput> = {}): SitemapInput {
    return {
        sites: [],
        categories: [],
        industries: [],
        intents: [],
        styles: [],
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
    it('lists both checked-in and store-backed site URLs with trailing slashes', () => {
        const pages = buildSitemapPages(
            input({
                sites: [{ slug: 'linear' }, { slug: 'linear.app' }],
                categories: [{ slug: 'project-tools' }, { slug: 'scanned' }],
                stacks: [{ slug: 'next-js' }],
            }),
        )
        const list = urls(pages)
        assert.ok(list.includes('/sites/linear/'))
        assert.ok(list.includes('/sites/linear.app/'), 'a store-backed site must have a sitemap line')
        assert.ok(list.includes('/categories/scanned/'))
        assert.ok(list.includes('/stack/next-js/'))
        assert.strictEqual(list.length, STATIC_PAGES.length + 2 + 2 + 1)
    })

    it('lists industries, intent, and styles facet URLs and handles empty or omitted lists', () => {
        const pages = buildSitemapPages(
            input({
                industries: [{ slug: 'fintech' }, { slug: 'developer-tools' }],
                intents: [{ slug: 'inspiration' }],
                styles: [{ slug: 'minimal' }],
            }),
        )
        const list = urls(pages)
        assert.ok(list.includes('/industries/fintech/'))
        assert.ok(list.includes('/industries/developer-tools/'))
        assert.ok(list.includes('/intent/inspiration/'))
        assert.ok(list.includes('/styles/minimal/'))
        assert.strictEqual(list.length, STATIC_PAGES.length + 2 + 1 + 1)

        const omitted = buildSitemapPages({
            sites: [],
            categories: [],
            stacks: [],
            collections: [],
            topics: [],
            launches: [],
            makers: [],
            issues: [],
        })
        assert.strictEqual(omitted.length, STATIC_PAGES.length)
        assert.strictEqual(urls(omitted).some((u) => u.startsWith('/industries/') || u.startsWith('/intent/') || u.startsWith('/styles/')), false)
    })

    it('does not list a site the store did not return', () => {
        const pages = buildSitemapPages(input({ sites: [{ slug: 'linear.app' }] }))
        const list = urls(pages)
        assert.ok(list.includes('/sites/linear.app/'))
        assert.strictEqual(list.includes('/sites/never-scanned.example/'), false)
    })

    // Machine-produced rows are noindex until an editor reviews them, and the sitemap must agree:
    // inviting a search engine to a page the page itself marks noindex is a contradiction.
    it('leaves a store scan out until an editor reviews it', () => {
        const unreviewed = buildSitemapPages(
            input({ sites: [{ slug: 'scan.example', origin: 'scan', reviewed: false }] }),
        )
        assert.strictEqual(urls(unreviewed).includes('/sites/scan.example/'), false)

        const reviewed = buildSitemapPages(
            input({ sites: [{ slug: 'scan.example', origin: 'scan', reviewed: true }] }),
        )
        assert.ok(urls(reviewed).includes('/sites/scan.example/'))

        // Checked-in (editor) rows are unaffected by the gate.
        const curated = buildSitemapPages(input({ sites: [{ slug: 'curated.example', origin: 'editor' }] }))
        assert.ok(urls(curated).includes('/sites/curated.example/'))
    })

    it('formats every static and dynamic URL as root or trailing-slash directory path', () => {
        const pages = buildSitemapPages(
            input({
                sites: [{ slug: 'linear' }],
                categories: [{ slug: 'tools' }],
                industries: [{ slug: 'saas' }],
                intents: [{ slug: 'learn' }],
                styles: [{ slug: 'editorial' }],
                stacks: [{ slug: 'astro' }],
                collections: [{ slug: 'small-web' }],
                topics: [{ slug: 'maps' }],
                launches: [{ slug: 'arcade-atlas', publishedAt: new Date('2026-11-30T00:00:00.000Z'), votes: 4, comments: 1 }],
                makers: [{ slug: 'jo' }],
                issues: [{ slug: 'issue-4' }],
                alternatives: [{ slug: 'linear' }],
            }),
        )
        for (const page of pages) {
            assert.ok(page.url === '/' || page.url.endsWith('/'), `${page.url} must end with a trailing slash`)
            assert.strictEqual(page.url.includes('//'), false, `${page.url} must not contain double slashes`)
        }
    })

    it('keeps every static page without fabricating lastmod dates', () => {
        const pages = buildSitemapPages(input())
        assert.strictEqual(pages.length, STATIC_PAGES.length)
        for (const page of pages) {
            assert.strictEqual(page.lastmod, undefined)
            assert.ok(page.changefreq.length > 0)
            assert.ok(page.priority.length > 0)
        }
    })

    it('emits real content lastmod dates and omits lastmod when dates are missing or invalid', () => {
        const pages = buildSitemapPages(
            input({
                sites: [
                    {
                        slug: 'scanned-site',
                        scannedAt: new Date('2026-12-01T14:30:00.000Z'),
                        publishedAt: new Date('2026-10-15T00:00:00.000Z'),
                    },
                    {
                        slug: 'published-only',
                        publishedAt: '2026-11-05T12:00:00.000Z',
                    },
                    {
                        slug: 'invalid-scan-falls-back',
                        scannedAt: 'not-a-date',
                        publishedAt: new Date('2026-09-20T00:00:00.000Z'),
                    },
                    {
                        slug: 'undated-site',
                        scannedAt: new Date('invalid'),
                        publishedAt: Number.NaN,
                    },
                ],
                launches: [
                    { slug: 'arcade-atlas', publishedAt: new Date('2026-11-30T00:00:00.000Z'), votes: 4, comments: 1 },
                ],
                makers: [
                    { slug: 'jo', joinedAt: new Date('2026-08-12T00:00:00.000Z') },
                    { slug: 'undated-maker', joinedAt: 'bad-date' },
                ],
                issues: [
                    { slug: 'issue-4', date: '2026-11-24' },
                    { slug: 'undated-issue', date: '' },
                ],
                categories: [{ slug: 'tools' }],
                collections: [{ slug: 'small-web' }],
                topics: [{ slug: 'maps' }],
            }),
        )
        const byUrl = new Map(pages.map((page) => [page.url, page]))
        assert.strictEqual(byUrl.get('/sites/scanned-site/')?.lastmod, '2026-12-01')
        assert.strictEqual(byUrl.get('/sites/published-only/')?.lastmod, '2026-11-05')
        assert.strictEqual(byUrl.get('/sites/invalid-scan-falls-back/')?.lastmod, '2026-09-20')
        assert.strictEqual(byUrl.get('/sites/undated-site/')?.lastmod, undefined)
        assert.strictEqual(byUrl.get('/launches/arcade-atlas/')?.lastmod, '2026-11-30')
        assert.strictEqual(byUrl.get('/launches/winners/2026-W49/')?.lastmod, '2026-11-30')
        assert.strictEqual(byUrl.get('/maker/jo/')?.lastmod, '2026-08-12')
        assert.strictEqual(byUrl.get('/maker/undated-maker/')?.lastmod, undefined)
        assert.strictEqual(byUrl.get('/newsletter/issue-4/')?.lastmod, '2026-11-24')
        assert.strictEqual(byUrl.get('/newsletter/undated-issue/')?.lastmod, undefined)
        assert.strictEqual(byUrl.get('/categories/tools/')?.lastmod, undefined)
        assert.strictEqual(byUrl.get('/collections/small-web/')?.lastmod, undefined)
        assert.strictEqual(byUrl.get('/topics/maps/')?.lastmod, undefined)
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
        for (const expected of ['/launches/arcade-atlas/', '/maker/jo/', '/newsletter/issue-4/', '/collections/small-web/', '/topics/maps/']) {
            assert.ok(list.includes(expected), `${expected} must have a sitemap line`)
        }
        for (const forbidden of ['/launches/never-published/', '/maker/never-joined/', '/newsletter/issue-99/', '/collections/never-curated/', '/topics/never-used/']) {
            assert.strictEqual(list.includes(forbidden), false, `${forbidden} must not have a sitemap line`)
        }
        assert.ok(list.includes('/launches/winners/2026-W49/'), 'the launch week page is listed')
        assert.strictEqual(new Set(list).size, list.length, 'no URL is listed twice')
    })
})

describe('renderSitemapXml', () => {
    it('omits xmlns:xhtml, omits <lastmod> when absent, and escapes XML entities in <loc>', () => {
        const xml = renderSitemapXml('https://www.whyknot.live/', [
            { url: '/makers/', changefreq: 'weekly', priority: '0.7' },
            { url: '/sites/a&b<c>/', lastmod: '2026-12-01', changefreq: 'weekly', priority: '0.9' },
        ])
        assert.strictEqual(xml.includes('xmlns:xhtml'), false)
        assert.ok(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'))
        assert.ok(xml.includes('<loc>https://www.whyknot.live/makers/</loc>'))
        assert.ok(xml.includes('<loc>https://www.whyknot.live/sites/a&amp;b&lt;c&gt;/</loc>'))
        assert.ok(xml.includes('<lastmod>2026-12-01</lastmod>'))
        assert.strictEqual(xml.match(/<lastmod>/g)?.length, 1)
    })
})

describe('the sitemap names every indexable page the build produces', () => {
    // The promise at the top of sitemap-pages.ts, made checkable: a new static page at any depth
    // cannot ship without a line, and a page deliberately kept out of search cannot be listed.
    const pagesDir = new URL('../pages/', import.meta.url)

    function staticPageFiles(dir: URL = pagesDir, prefix = ''): string[] {
        const files: string[] = []
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name
            if (entry.isDirectory()) {
                files.push(...staticPageFiles(new URL(`${entry.name}/`, dir), rel))
            } else if (entry.name.endsWith('.astro') && !rel.includes('[')) {
                files.push(rel)
            }
        }
        return files.sort()
    }

    function routeUrlForPage(relPath: string): string {
        if (relPath === 'index.astro') return '/'
        if (relPath.endsWith('/index.astro')) {
            return `/${relPath.slice(0, -'/index.astro'.length)}/`
        }
        return `/${relPath.replace(/\.astro$/, '')}/`
    }

    function hasNoindexDirective(source: string): boolean {
        return /\bnoindex\b/.test(stripAstroComments(source))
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

    // A 404 is never invited into search.
    const neverListed = new Set(['404.astro'])

    it('gives every indexable static page a line recursively', () => {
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
            ['/beta/'],
            'an unlisted page with only a commented noindex must be flagged as missing',
        )
        assert.strictEqual(hasNoindexDirective('<Layout noindex title="Private" />'), true)
        assert.deepStrictEqual(
            listedNoindexUrls([{ name: 'private.astro', source: '<Layout noindex />' }], new Set(['/private/'])),
            ['/private/'],
            'listing a real noindex page in the sitemap must be flagged',
        )
    })

    it('does not list a page that is kept out of search', () => {
        const listed = new Set(STATIC_PAGES.map((page) => page.url))
        const pages = staticPageFiles().map((name) => ({
            name,
            source: readFileSync(new URL(name, pagesDir), 'utf8'),
        }))
        assert.deepStrictEqual(listedNoindexUrls(pages, listed), [])
        for (const relPath of neverListed) {
            assert.strictEqual(listed.has(routeUrlForPage(relPath)), false)
        }
        for (const excluded of ['/screener/scan/', '/newsletter/confirm/', '/payment/success/', '/payment/failure/', '/sitemap/']) {
            assert.strictEqual(listed.has(excluded), false, `${excluded} must not be listed in STATIC_PAGES`)
        }
    })

    it('lists /makers/, /screener/, and /stats/', () => {
        assert.ok(STATIC_PAGES.some((page) => page.url === '/makers/'))
        assert.ok(STATIC_PAGES.some((page) => page.url === '/screener/'))
        assert.ok(STATIC_PAGES.some((page) => page.url === '/stats/'))
    })
})
