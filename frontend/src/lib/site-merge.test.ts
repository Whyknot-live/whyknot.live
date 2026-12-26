import { DISCOVER_CARD_LIMIT, loadDiscoverBoard } from './discover'
import type { FlatSite } from './content'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import {
    MAX_SITE_PAGES,
    SITE_PAGE_SIZE,
    fetchSitePicture,
    fetchSiteRows,
    loadSiteRows,
    mergeSiteRows,
    onceLogger,
    parseSiteRow,
    siteFromRow,
    type SiteLike,
} from './site-merge'

/** A row as GET /api/sites returns it. */
function row(overrides: Record<string, unknown> = {}) {
    return {
        slug: 'linear.app',
        name: 'Linear - Plan and build products',
        url: 'https://linear.app/',
        tagline: 'Linear is a purpose-built tool for planning and building products.',
        category: null,
        stack: ['Next.js', 'Vercel'],
        score: 91,
        performance: 88,
        accessibility: 94,
        seo: 92,
        bestPractices: 90,
        screenshot: 'https://linear.app/og.png',
        scannedAt: '2026-12-03T10:00:00.000Z',
        verified: false,
        ...overrides,
    }
}

/** A checked-in site, shaped like the Astro collection entry the pages read. */
function curated(overrides: Record<string, unknown> = {}): SiteLike {
    return {
        slug: 'linear',
        name: 'Linear',
        url: 'https://linear.app',
        tagline: 'The issue tracker that feels fast',
        type: 'Web app',
        category: 'Project tools',
        accent: 'blue',
        score: 84,
        performance: 80,
        accessibility: null,
        seo: null,
        bestPractices: null,
        stack: [],
        publishedAt: new Date('2026-11-01T00:00:00.000Z'),
        verified: false,
        ...overrides,
    }
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('parseSiteRow', () => {
    it('accepts a storable row and keeps its numbers', () => {
        const site = parseSiteRow(row())
        assert.ok(site)
        assert.strictEqual(site.slug, 'linear.app')
        assert.strictEqual(site.score, 91)
        assert.strictEqual(site.accessibility, 94)
        assert.strictEqual(site.scannedAt.toISOString(), '2026-12-03T10:00:00.000Z')
        assert.strictEqual(site.category, null)
    })

    it('refuses a row that cannot be an audited profile', () => {
        assert.strictEqual(parseSiteRow(null), null)
        assert.strictEqual(parseSiteRow(row({ slug: '' })), null)
        assert.strictEqual(parseSiteRow(row({ name: '  ' })), null)
        assert.strictEqual(parseSiteRow(row({ score: null })), null)
        assert.strictEqual(parseSiteRow(row({ performance: 'fast' })), null)
        assert.strictEqual(parseSiteRow(row({ scannedAt: 'yesterday' })), null)
        assert.strictEqual(parseSiteRow(row({ url: 'not a url' })), null)
    })

    it('drops non-string technology entries rather than rendering them', () => {
        const site = parseSiteRow(row({ stack: ['Astro', 42, '  ', 'Vercel'] }))
        assert.ok(site)
        assert.deepStrictEqual(site.stack, ['Astro', 'Vercel'])
    })

    it('carries trimmed intent/industry/style facet values when a row states them', () => {
        const site = parseSiteRow(row({ intent: '  portfolio ', industry: ' SaaS', style: 'Minimal ' }))
        assert.ok(site)
        assert.strictEqual(site.intent, 'portfolio')
        assert.strictEqual(site.industry, 'SaaS')
        assert.strictEqual(site.style, 'Minimal')
    })

    it('leaves facets null when a row states none, without dropping the row', () => {
        const site = parseSiteRow(row())
        assert.ok(site)
        assert.strictEqual(site.intent, null)
        assert.strictEqual(site.industry, null)
        assert.strictEqual(site.style, null)
    })

    it('drops garbage facet values to null rather than rendering them', () => {
        const site = parseSiteRow(row({ intent: 42, industry: { name: 'SaaS' }, style: ['Minimal'] }))
        assert.ok(site)
        assert.strictEqual(site.intent, null)
        assert.strictEqual(site.industry, null)
        assert.strictEqual(site.style, null)
        const blank = parseSiteRow(row({ intent: '   ', industry: '', style: null }))
        assert.ok(blank)
        assert.strictEqual(blank.intent, null)
        assert.strictEqual(blank.industry, null)
        assert.strictEqual(blank.style, null)
    })
})

describe('mergeSiteRows', () => {
    it('lets the store update a checked-in site without taking its editorial copy', () => {
        const [site] = mergeSiteRows([curated()], [row()])
        assert.strictEqual(site.slug, 'linear')
        assert.strictEqual(site.name, 'Linear', 'editorial name wins')
        assert.strictEqual(site.category, 'Project tools', 'editorial category wins')
        assert.strictEqual(site.tagline, 'The issue tracker that feels fast')
        assert.strictEqual(site.score, 91, 'measured score comes from the scan')
        assert.strictEqual(site.performance, 88)
        assert.strictEqual(site.accessibility, 94)
        assert.deepStrictEqual(site.stack, ['Next.js', 'Vercel'], 'an empty editorial stack takes the measured one')
    })

    it('keeps an editorial stack when one exists', () => {
        const [site] = mergeSiteRows([curated({ stack: ['Next.js'] })], [row({ stack: ['Next.js', 'Vercel', 'Sentry'] })])
        assert.deepStrictEqual(site.stack, ['Next.js'])
    })

    it('turns a store-only site into its own page with only labels the data supports', () => {
        const merged = mergeSiteRows([], [row()])
        assert.strictEqual(merged.length, 1)
        const site = merged[0]
        assert.strictEqual(site.slug, 'linear.app')
        assert.strictEqual(site.name, 'Linear - Plan and build products')
        assert.strictEqual(site.type, 'Website')
        assert.strictEqual(site.category, 'Scanned')
        assert.strictEqual(site.publishedAt.toISOString(), '2026-12-03T10:00:00.000Z')
        assert.strictEqual(site.screenshot, 'https://linear.app/og.png')
    })

    it('never publishes an empty tagline it was not given', () => {
        const [site] = mergeSiteRows([], [row({ slug: 'bare.example', url: 'https://bare.example/', tagline: null })])
        assert.strictEqual(site.tagline, '')
    })

    it('produces one page for a row the store returns twice', () => {
        const merged = mergeSiteRows([], [row(), row()])
        assert.strictEqual(merged.length, 1)
    })

    it('skips a store row whose slug is already a checked-in page, so no URL is built twice', () => {
        const merged = mergeSiteRows([curated({ slug: 'linear.app', url: 'https://elsewhere.example' })], [row()])
        assert.strictEqual(merged.length, 1)
        assert.strictEqual(merged[0].slug, 'linear.app')
        assert.strictEqual(merged[0].name, 'Linear')
    })

    it('matches on host, ignoring a www prefix and a trailing slash', () => {
        const [site] = mergeSiteRows([curated({ url: 'https://www.linear.app/' })], [row({ url: 'https://linear.app' })])
        assert.strictEqual(site.slug, 'linear')
        assert.strictEqual(site.score, 91)
    })

    it('keeps a badge an approved claim already raised', () => {
        const [site] = mergeSiteRows([curated({ verified: true })], [row({ verified: false })])
        assert.strictEqual(site.verified, true)
    })

    it('drops a row that cannot be a page without dropping the rows beside it', () => {
        const merged = mergeSiteRows([], [
            row({ slug: 'one.example', url: 'https://one.example/' }),
            { slug: '' },
            row({ slug: 'two.example', url: 'https://two.example/' }),
        ])
        assert.deepStrictEqual(merged.map((site) => site.slug), ['one.example', 'two.example'])
    })

    it('carries the review gate and the scan origin onto a store-only page', () => {
        const [unreviewed] = mergeSiteRows([], [row()])
        assert.strictEqual(unreviewed.origin, 'scan')
        assert.strictEqual(unreviewed.reviewed, false)

        const [reviewed] = mergeSiteRows([], [row({ reviewed: true })])
        assert.strictEqual(reviewed.reviewed, true)
    })
})

describe('fetchSiteRows', () => {
    it('pages until the store says there is nothing left', async () => {
        const pageOne = Array.from({ length: SITE_PAGE_SIZE }, (_, index) => row({ slug: `site-${index}.example` }))
        const pageTwo = [row({ slug: 'last.example' })]
        const seen: string[] = []
        const fetchImpl = (async (url: string | URL | Request) => {
            seen.push(String(url))
            return String(url).includes('offset=0')
                ? jsonResponse({ ok: true, sites: pageOne, total: SITE_PAGE_SIZE + 1 })
                : jsonResponse({ ok: true, sites: pageTwo, total: SITE_PAGE_SIZE + 1 })
        }) as typeof fetch

        const rows = await fetchSiteRows('https://api.whyknot.live/', fetchImpl)
        assert.ok(rows)
        assert.strictEqual(rows.length, SITE_PAGE_SIZE + 1)
        assert.strictEqual(seen.length, 2)
    })

    it('returns null when the store does not answer', async () => {
        const unavailable = (async () => jsonResponse({ ok: false, sites: [] }, 503)) as unknown as typeof fetch
        assert.strictEqual(await fetchSiteRows('https://api.whyknot.live', unavailable), null)

        const broken = (async () => {
            throw new Error('ECONNREFUSED')
        }) as unknown as typeof fetch
        assert.strictEqual(await fetchSiteRows('https://api.whyknot.live', broken), null)

        const noBase = (async () => jsonResponse({ ok: true, sites: [] })) as unknown as typeof fetch
        assert.strictEqual(await fetchSiteRows('  ', noBase), null)
    })

    it('refuses an answer that is not the documented shape', async () => {
        const wrong = (async () => jsonResponse({ ok: true, launches: [] })) as unknown as typeof fetch
        assert.strictEqual(await fetchSiteRows('https://api.whyknot.live', wrong), null)
    })

    // A row the store cannot project is dropped from `sites`, so a page can be short even though the
    // store answered a full requested limit. The end of the library is `received < limit`, not the
    // filtered count.
    it('asks for the next page when a full raw page filtered down to a short one', async () => {
        const firstPage = Array.from({ length: SITE_PAGE_SIZE - 1 }, (_, index) => row({ slug: `site-${index}.example` }))
        const secondPage = [row({ slug: 'last.example' })]
        const fetchImpl = (async (url: string | URL | Request) =>
            String(url).includes('offset=0')
                ? jsonResponse({ ok: true, sites: firstPage, received: SITE_PAGE_SIZE })
                : jsonResponse({ ok: true, sites: secondPage, received: 1 })) as typeof fetch
        const rows = await fetchSiteRows('https://api.whyknot.live', fetchImpl)
        assert.ok(rows)
        assert.strictEqual(rows.length, SITE_PAGE_SIZE)
    })

    // Ten full pages is the page budget; hitting it silently would truncate the library with no line
    // in the build log. `catalog-merge.ts` announces the same condition.
    it('says in one line when the page cap was reached', async () => {
        const lines: string[] = []
        const fullPage = Array.from({ length: SITE_PAGE_SIZE }, (_, index) => row({ slug: `cap-${index}.example` }))
        const fetchImpl = (async () => jsonResponse({ ok: true, sites: fullPage, received: SITE_PAGE_SIZE })) as unknown as typeof fetch
        const rows = await fetchSiteRows('https://api.whyknot.live', fetchImpl, (line) => lines.push(line))
        assert.ok(rows)
        assert.strictEqual(rows.length, SITE_PAGE_SIZE * MAX_SITE_PAGES)
        assert.strictEqual(lines.length, 1)
        assert.match(lines[0], /page cap|pages/i)
    })
})

// The library is asked for on every page, three facet builders and twice per profile. One endpoint,
// one request: the global rate limit is 100/min (docs/API.md), so per-call fetches 429 a 100-page
// build and ship an empty /sites section. The timeout stops a half-open socket hanging the build.
describe('fetchSiteRows build safety', () => {
    it('fetches once across fifty page renders and asks for a timeout', async () => {
        let calls = 0
        let sawSignal: AbortSignal | undefined
        const stub = (async (_url: string, init?: RequestInit) => {
            calls += 1
            sawSignal = init?.signal ?? undefined
            return jsonResponse({ ok: true, sites: [row()] })
        }) as unknown as typeof fetch
        const results = await Promise.all(
            Array.from({ length: 50 }, () => fetchSiteRows('https://build.example', stub)),
        )
        assert.strictEqual(calls, 1)
        assert.ok(results.every((rows) => Array.isArray(rows) && rows.length === 1))
        assert.ok(sawSignal instanceof AbortSignal)
    })

    // The stub answers successfully when the request carries no signal, so deleting
    // `AbortSignal.timeout` from the fetch options makes this test fail rather than pass.
    it('returns the fallback and prints one line when the socket times out', async () => {
        const lines: string[] = []
        const stub = (async (_url: string, init?: RequestInit) => {
            if (!(init?.signal instanceof AbortSignal)) {
                return jsonResponse({ ok: true, sites: [row()] })
            }
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
        }) as unknown as typeof fetch
        // Production wraps the log in onceLogger (content.ts:66,80); use the same shape here.
        const announce = onceLogger((line) => lines.push(line))
        for (let i = 0; i < 50; i += 1) {
            assert.strictEqual(await loadSiteRows('https://slow.example', false, stub, announce), null)
        }
        assert.strictEqual(lines.length, 1)
    })
})

describe('loadSiteRows', () => {
    it('says one line, and only one, when no API base is set', async () => {
        const lines: string[] = []
        const rows = await loadSiteRows('', false, undefined, (line) => lines.push(line))
        assert.strictEqual(rows, null)
        assert.strictEqual(lines.length, 1)
        assert.match(lines[0], /no API base/i)
    })

    it('says the library is empty when there is no base and nothing checked in', async () => {
        const lines: string[] = []
        await loadSiteRows('', true, undefined, (line) => lines.push(line))
        assert.strictEqual(lines.length, 1)
        assert.match(lines[0], /empty library/i)
    })

    it('says one line and falls back when the store errors', async () => {
        const lines: string[] = []
        const unavailable = (async () => jsonResponse({ ok: false, sites: [] }, 503)) as unknown as typeof fetch
        const rows = await loadSiteRows('https://api.whyknot.live', false, unavailable, (line) => lines.push(line))
        assert.strictEqual(rows, null)
        assert.strictEqual(lines.length, 1)
        assert.match(lines[0], /store did not answer/i)
    })

    it('does not speak when the store answers', async () => {
        const lines: string[] = []
        const answered = (async () => jsonResponse({ ok: true, sites: [row()], total: 1 })) as unknown as typeof fetch
        const rows = await loadSiteRows('https://api.whyknot.live', false, answered, (line) => lines.push(line))
        assert.ok(rows)
        assert.strictEqual(rows.length, 1)
        assert.deepStrictEqual(lines, [])
    })
})

describe('siteFromRow', () => {
    it('uses the stored category when an editor has set one', () => {
        const site = siteFromRow(parseSiteRow(row({ category: 'Project tools' }))!)
        assert.strictEqual(site.category, 'Project tools')
    })

    it('carries facet values onto the page shape of a store-only site', () => {
        const site = siteFromRow(parseSiteRow(row({ intent: 'portfolio', industry: 'SaaS', style: 'Minimal' }))!)
        assert.strictEqual(site.intent, 'portfolio')
        assert.strictEqual(site.industry, 'SaaS')
        assert.strictEqual(site.style, 'Minimal')
    })

    it('makes a store-only site with facets visible to facetTerms-style grouping', () => {
        const [site] = mergeSiteRows([], [row({ intent: 'portfolio', industry: 'SaaS', style: 'Minimal' })])
        assert.strictEqual(site.intent, 'portfolio')
        assert.strictEqual(site.industry, 'SaaS')
        assert.strictEqual(site.style, 'Minimal')
    })

    it('keeps an editorial facet on a matched site and fills a missing one from the row', () => {
        const [editorial] = mergeSiteRows(
            [curated({ intent: 'docs', industry: undefined, style: undefined })],
            [row({ intent: 'portfolio', industry: 'SaaS', style: 'Minimal' })],
        )
        assert.strictEqual(editorial.intent, 'docs', 'editorial intent wins')
        assert.strictEqual(editorial.industry, 'SaaS', 'a missing editorial facet takes the row value')
        assert.strictEqual(editorial.style, 'Minimal')
    })

    it('leaves a matched site facetless when neither side states one', () => {
        const [site] = mergeSiteRows([curated()], [row()])
        assert.strictEqual(site.intent ?? null, null)
        assert.strictEqual(site.industry ?? null, null)
        assert.strictEqual(site.style ?? null, null)
    })
})

describe('onceLogger', () => {
    it('speaks one line however many pages ask', () => {
        const lines: string[] = []
        const announce = onceLogger((line) => lines.push(line))
        announce('[sites] no API base is set')
        announce('[sites] no API base is set')
        announce('[sites] the store did not answer')
        assert.deepStrictEqual(lines, ['[sites] no API base is set'])
    })
})

describe('hand-picked entries', () => {
    const picked = { slug: 'photo.example', url: 'https://photo.example/', reviewed: true, credit: 'Ada', editorNote: 'Note.', goodToKnow: 'Paid part.', pictureTakenAt: '2026-12-24', addedAt: '2026-12-24' }

    it('carry the credit, the notes, our own picture and the day they were added', () => {
        const [site] = mergeSiteRows([], [row(picked)])
        assert.deepStrictEqual([site.credit, site.editorNote, site.goodToKnow, site.screenshot], ['Ada', 'Note.', 'Paid part.', '/library/photo.example.jpg'])
        assert.strictEqual(site.publishedAt.toISOString().slice(0, 10), '2026-12-24')
    })

    it('are not pushed off the site by a scan of the same host', () => {
        const scan = row({ slug: 'www.photo.example', url: 'https://www.photo.example/' })
        for (const rows of [[scan, row(picked)], [row(picked), scan]]) {
            assert.deepStrictEqual(mergeSiteRows([], rows).map((site) => site.slug), ['photo.example'])
        }
    })

    it('wait for the rate limit, and stop the build when a picture is missing', async () => {
        const answers = [429, 200]
        let waited = 0
        const bytes = await fetchSitePicture('https://api.example/', 'photo.example', (async (url: string) => {
            assert.strictEqual(url, 'https://api.example/api/sites/photo.example/picture')
            return new Response('jpg', { status: answers.shift() })
        }) as unknown as typeof fetch, async () => { waited += 1 })
        assert.deepStrictEqual([Buffer.from(bytes).toString(), waited], ['jpg', 1])
        const missing = (async () => new Response('', { status: 404 })) as unknown as typeof fetch
        await assert.rejects(fetchSitePicture('https://api.example', 'x', missing), /answered 404/)
    })

    it('show their picture without the empty tile\'s grid over it', () => {
        const css = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8')
        assert.match(css, /\.site-shot:has\(img\)::before \{ display: none; \}/)
    })
})

// Joined from discover.test.ts
;(() => {

/** A row as GET /api/sites returns it. */
function row(overrides: Record<string, unknown> = {}) {
    return {
        slug: 'linear.app',
        name: 'Linear - Plan and build products',
        url: 'https://linear.app/',
        tagline: 'Linear is a purpose-built tool for planning and building products.',
        category: null,
        stack: ['Next.js'],
        score: 91,
        performance: 88,
        accessibility: 94,
        seo: 92,
        bestPractices: 90,
        screenshot: null,
        scannedAt: '2026-12-03T10:00:00.000Z',
        verified: false,
        ...overrides,
    }
}

// The capture run found /discover saying "0 sites / Nothing listed yet" while two store rows had
// working /sites/<slug> pages: the board read the checked-in collection instead of the merged
// library. With nothing checked in and two rows in the store, the board must show the two rows.
describe('discover board', () => {
    it('shows the store rows when the checked-in collection is empty', async () => {
        const stored = [
            row({ slug: 'alpha.example', name: 'Alpha', url: 'https://alpha.example/', score: 70 }),
            row({ slug: 'beta.example', name: 'Beta', url: 'https://beta.example/', score: 95 }),
        ]
        // The same merge the app runs: curated is empty, the store answers two rows.
        const loadSites = async () => mergeSiteRows([], stored) as unknown as FlatSite[]
        const board = await loadDiscoverBoard(loadSites)
        assert.deepStrictEqual(board.map((site) => site.slug), ['beta.example', 'alpha.example'])
        assert.strictEqual(board[0].name, 'Beta')
    })

    // Negative control: the same empty collection with the real store accessor answering null is an
    // empty board, so the assertion above is about the store rows and not about the loader answering
    // anything.
    it('shows nothing when the real store accessor returns null', async () => {
        const unavailable = (async () =>
            new Response(JSON.stringify({ ok: false, sites: [] }), {
                status: 503,
                headers: { 'content-type': 'application/json' },
            })) as unknown as typeof fetch
        const rows = await loadSiteRows('https://unavailable.example', true, unavailable, () => {})
        assert.strictEqual(rows, null)
        const board = await loadDiscoverBoard(async () => mergeSiteRows([], rows ?? []) as unknown as FlatSite[])
        assert.deepStrictEqual(board, [])
    })

    // The board rendered every row the store returned, up to ten pages of sixty. A visitor-facing
    // grid is capped and the page says so.
    it('caps the grid instead of rendering every stored page', async () => {
        const stored = Array.from({ length: DISCOVER_CARD_LIMIT + 80 }, (_, index) =>
            row({ slug: `s-${index}.example`, url: `https://s-${index}.example/`, score: index % 100 }),
        )
        const board = await loadDiscoverBoard(async () => mergeSiteRows([], stored) as unknown as FlatSite[])
        assert.strictEqual(board.length, DISCOVER_CARD_LIMIT)
        assert.ok(DISCOVER_CARD_LIMIT < DISCOVER_CARD_LIMIT + 80)
    })
})
})()
