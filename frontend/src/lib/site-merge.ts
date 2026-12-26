/**
 * Build-time site merge: a scanned site becomes a library page.
 *
 * The library is a checked-in Astro collection (`frontend/src/content/sites.json`), which is
 * `{}` right now. A site that the screener has scanned lives in Mongo and arrives through
 * `GET /api/sites` (backend/src/routes/sites.ts). This module is the only place that turns an
 * API row into something a page can render, so the rules are testable without Astro and without
 * a network:
 *
 * - a row needs a slug, a name, a URL, an overall score, a performance score and a scan day.
 *   Anything less cannot be an audited profile, so it is dropped rather than half-rendered;
 * - a row that normalises to the host of a checked-in site updates that site in place: the
 *   editorial fields (name, tagline, url, category) stay the editor's, and every measured field
 *   (the four scores, the composite, the scan day, the technology list when the editor left it
 *   empty) becomes the newer store truth;
 * - a row with no checked-in match is its own page at its hostname slug, with the scan's own
 *   title and description. `type` and `category` are the only labels it is given: "Website"
 *   because the scanner refuses anything that does not answer as HTML, and "Scanned" because the
 *   scan measures a site rather than categorising it. No other copy is invented;
 * - a row never appears twice, and a row whose slug is already a checked-in page is skipped so a
 *   build never emits two pages for one URL;
 * - `intent`/`industry`/`style` facets are carried only when the row states them as trimmed
 *   strings (garbage becomes null); on a matched site the editorial value wins, mirroring
 *   `category`, and a missing editorial facet takes the row value. The backend projection
 *   sends none today, so store rows normally carry null here — checked-in rows carry their
 *   own values through the collection schema;
 * - a build with no store, or a store that does not answer, uses the checked-in collection and
 *   says so in exactly one line. A database outage never fails a build.
 */

import { BUILD_FETCH_TIMEOUT_MS, createCachedBuildFetcher, normalizeApiBase } from './build-fetch'
import { score, text } from './coerce'
import { siteHost } from './domain-claim'
import { isHttpUrl } from './http-url'

/** One row as `GET /api/sites` returns it, before validation. */
export interface ApiSiteRow {
    slug?: unknown
    name?: unknown
    url?: unknown
    tagline?: unknown
    category?: unknown
    stack?: unknown
    score?: unknown
    performance?: unknown
    accessibility?: unknown
    seo?: unknown
    bestPractices?: unknown
    screenshot?: unknown
    scannedAt?: unknown
    verified?: unknown
    reviewed?: unknown
    intent?: unknown
    industry?: unknown
    style?: unknown
    editorNote?: unknown
    goodToKnow?: unknown
    credit?: unknown
    pictureTakenAt?: unknown
    addedAt?: unknown
}

/** A validated row. Mirrors the server projection (backend/src/utils/sites.ts). */
export interface PublicSite {
    slug: string
    name: string
    url: string
    tagline: string | null
    category: string | null
    stack: string[]
    score: number
    performance: number
    accessibility: number | null
    seo: number | null
    bestPractices: number | null
    screenshot: string | null
    scannedAt: Date
    verified: boolean
    reviewed: boolean
    intent: string | null
    industry: string | null
    style: string | null
    editorNote: string | null
    goodToKnow: string | null
    credit: string | null
    pictureTakenAt: Date | null
    addedAt: Date | null
}

/** The shape the site pages already read. Structural so this file does not import Astro. */
export interface SiteLike {
    slug: string
    name: string
    url: string
    tagline: string
    type: string
    category: string
    accent: 'coral' | 'blue' | 'green' | 'yellow'
    score: number
    performance: number
    accessibility?: number | null
    seo?: number | null
    bestPractices?: number | null
    stack: string[]
    scannedAt?: Date
    publishedAt: Date
    verified: boolean
    verifiedAt?: Date
    screenshot?: string | null
    /** `editor` for a checked-in row, `scan` for a store row. */
    origin?: 'editor' | 'scan'
    /** The editorial gate; only meaningful for a scan. */
    reviewed?: boolean
    intent?: string | null
    industry?: string | null
    style?: string | null
    editorNote?: string
    /** What a visitor should know first: flashing images, a paid part, who runs it. */
    goodToKnow?: string
    /** Who made the site. Set on every hand-picked entry, with the way to have it removed. */
    credit?: string
    pictureTakenAt?: Date
    [key: string]: unknown
}

function day(value: unknown): Date | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value
    const asText = text(value)
    if (!asText) return null
    const parsed = new Date(asText)
    return Number.isNaN(parsed.valueOf()) ? null : parsed
}

/**
 * One API row to one validated site, or null when it must not be shown.
 *
 * Everything required here is something the profile page actually states, so a row that cannot
 * state it is refused: a page with no score would have to invent one.
 */
export function parseSiteRow(raw: unknown): PublicSite | null {
    if (!raw || typeof raw !== 'object') return null
    const row = raw as ApiSiteRow
    const slug = text(row.slug)
    const name = text(row.name)
    const url = text(row.url)
    const overall = score(row.score)
    const performance = score(row.performance)
    const scannedAt = day(row.scannedAt)
    if (!slug || !name || !url || overall === null || performance === null || !scannedAt) return null
    if (!isHttpUrl(url)) return null
    const stack = Array.isArray(row.stack)
        ? row.stack.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : []
    return {
        slug,
        name,
        url,
        tagline: text(row.tagline),
        category: text(row.category),
        stack,
        score: overall,
        performance,
        accessibility: score(row.accessibility),
        seo: score(row.seo),
        bestPractices: score(row.bestPractices),
        screenshot: text(row.screenshot),
        scannedAt,
        verified: row.verified === true,
        reviewed: row.reviewed === true,
        // Facet fields are carried only as trimmed strings; anything else is dropped to null
        // so a garbage value can never become a facet page (mirrors category handling).
        intent: text(row.intent),
        industry: text(row.industry),
        style: text(row.style),
        editorNote: text(row.editorNote),
        goodToKnow: text(row.goodToKnow),
        credit: text(row.credit),
        pictureTakenAt: day(row.pictureTakenAt),
        addedAt: day(row.addedAt),
    }
}

/**
 * A store-only row as a library page.
 *
 * `tagline` is left empty when the site publishes no description; the page then says so in its
 * own words rather than borrowing other copy. `type` and `category` are the only labels added,
 * and both state how the entry arrived.
 */
export function siteFromRow(row: PublicSite): SiteLike {
    return {
        slug: row.slug,
        name: row.name,
        url: row.url,
        tagline: row.tagline ?? '',
        type: 'Website',
        category: row.category ?? 'Scanned',
        accent: 'blue',
        score: row.score,
        performance: row.performance,
        accessibility: row.accessibility,
        seo: row.seo,
        bestPractices: row.bestPractices,
        stack: row.stack,
        scannedAt: row.scannedAt,
        // A later scan moves `scannedAt`; the day an editor added the site does not move.
        publishedAt: row.addedAt ?? row.scannedAt,
        verified: row.verified,
        // Our own picture is a file this build writes (pages/library/[slug].jpg.ts).
        screenshot: row.pictureTakenAt ? `/library/${row.slug}.jpg` : row.screenshot,
        editorNote: row.editorNote ?? undefined,
        goodToKnow: row.goodToKnow ?? undefined,
        credit: row.credit ?? undefined,
        pictureTakenAt: row.pictureTakenAt ?? undefined,
        origin: 'scan',
        reviewed: row.reviewed,
        intent: row.intent,
        industry: row.industry,
        style: row.style,
    }
}

/**
 * Merge store rows into the checked-in list.
 *
 * The checked-in order and copy are kept; a matched site takes only measured fields. A row the
 * store returns twice, that fails validation, or whose slug already names a checked-in page
 * produces no second page.
 */
export function mergeSiteRows(curated: SiteLike[], rows: unknown[]): SiteLike[] {
    const incoming: PublicSite[] = []
    const seen = new Set<string>()
    for (const raw of rows) {
        const row = parseSiteRow(raw)
        if (!row || seen.has(row.slug)) continue
        seen.add(row.slug)
        incoming.push(row)
    }

    const byHost = new Map<string, PublicSite>()
    for (const row of incoming) {
        const host = siteHost(row.url)
        // One page per host. An editor's entry wins, or a visitor's scan of `www.` or of the front
        // page could push a reviewed entry off the site.
        if (host && (!byHost.has(host) || (row.reviewed && !byHost.get(host)?.reviewed))) byHost.set(host, row)
    }

    const merged: SiteLike[] = curated.map((entry) => {
        const host = siteHost(entry.url)
        const row = host ? byHost.get(host) : undefined
        if (!row) return entry
        byHost.delete(host)
        return {
            ...entry,
            score: row.score,
            performance: row.performance,
            accessibility: row.accessibility ?? entry.accessibility,
            seo: row.seo ?? entry.seo,
            bestPractices: row.bestPractices ?? entry.bestPractices,
            scannedAt: row.scannedAt,
            verified: entry.verified || row.verified,
            stack: entry.stack.length > 0 ? entry.stack : row.stack,
            screenshot: entry.screenshot ?? row.screenshot,
            // Editorial facets win like editorial category; a missing one takes the row value.
            intent: entry.intent ?? row.intent,
            industry: entry.industry ?? row.industry,
            style: entry.style ?? row.style,
            // A matched row is still the editor's page: the store only refreshes measurements.
            origin: entry.origin ?? 'editor',
        }
    })

    const slugs = new Set(curated.map((entry) => entry.slug))
    for (const row of byHost.values()) {
        if (slugs.has(row.slug)) continue
        slugs.add(row.slug)
        merged.push(siteFromRow(row))
    }
    return merged
}

/** One page the store accepts; ten pages bound a build's worst case. */
export const SITE_PAGE_SIZE = 60
export const MAX_SITE_PAGES = 10

/**
 * One endpoint, one request per build. `getFlatSites` is called from every page that shows the
 * library (18 page modules, three facet builders, twice per profile), and the global rate limit is
 * 100/min (docs/API.md), so a fetch per call 429s a full library and silently ships an empty
 * `/sites` section. The in-flight promise is cached at module scope, successes for the process.
 * The cache lives for one process: a production build starts clean, and a dev server is restarted
 * after the store returns, so a failed read is never served to a later build.
 */
const cachedSiteRows = createCachedBuildFetcher(loadSiteRowsFromStore, () => {})

/**
 * Fetch every stored site. Returns null - never throws - when the store cannot answer, so a
 * build never fails because a database is down; the caller falls back to the checked-in list.
 */
export function fetchSiteRows(
    apiBase: string,
    fetchImpl: typeof fetch = fetch,
    log: (line: string) => void = () => {},
): Promise<unknown[] | null> {
    return cachedSiteRows(apiBase, fetchImpl, log)
}

async function loadSiteRowsFromStore(
    base: string,
    fetchImpl: typeof fetch,
    log: (line: string) => void,
): Promise<unknown[] | null> {
    const rows: unknown[] = []
    let offset = 0
    for (let page = 0; page < MAX_SITE_PAGES; page += 1) {
        let body: { ok?: unknown; sites?: unknown; received?: unknown }
        try {
            const response = await fetchImpl(`${base}/api/sites?limit=${SITE_PAGE_SIZE}&offset=${offset}`, {
                headers: { accept: 'application/json' },
                signal: AbortSignal.timeout(BUILD_FETCH_TIMEOUT_MS),
            })
            if (!response.ok) return null
            body = (await response.json()) as typeof body
        } catch {
            return null
        }
        if (body?.ok === false || !Array.isArray(body?.sites)) return null
        const sites = body.sites
        // `received` is the raw rows before the server dropped any that cannot be a page. Paging
        // must end on `received < limit`: ending on the filtered length would read a dropped row as
        // the end of the library.
        const received = typeof body.received === 'number' ? body.received : sites.length
        rows.push(...sites)
        if (received < SITE_PAGE_SIZE) return rows
        offset += received
    }
    // Ten full pages is the budget. Hitting it silently would truncate the library with nothing in
    // the build log, so it says so in one line, the way the other merges announce a fallback.
    log(
        `[sites] the store answered ${MAX_SITE_PAGES} full pages (${rows.length} rows); the library may be larger than this build publishes`,
    )
    return rows
}

/**
 * A logger that speaks once, however many pages call the accessor.
 *
 * A build asks for sites from several places (the index, the sitemap, every facet page), so the
 * fallback would otherwise print the same line a dozen times. One build gets one line.
 */
export function onceLogger(log: (line: string) => void = console.info): (line: string) => void {
    let announced = false
    return (line: string) => {
        if (announced) return
        announced = true
        log(line)
    }
}

/**
 * The build's one decision, with its one line of output.
 *
 * Returns null when the checked-in collection is the list. Exactly one line is logged in that
 * case, and it says whether the build is publishing an empty library, so an empty collection is
 * never silent.
 */
export async function loadSiteRows(
    apiBase: string,
    curatedIsEmpty: boolean,
    fetchImpl: typeof fetch = fetch,
    log: (line: string) => void = console.info,
    production = false,
): Promise<unknown[] | null> {
    if (!apiBase.trim()) {
        log(
            curatedIsEmpty
                ? '[sites] no API base is set and no sites are checked in; this build publishes an empty library'
                : '[sites] no API base is set; the library is the checked-in collection',
        )
        return null
    }
    const rows = await fetchSiteRows(apiBase, fetchImpl, log)
    // With no editorial fallback, an unreachable production store must not replace the live library with nothing.
    if (production && curatedIsEmpty && !rows) {
        throw new Error('[sites] production build stopped: the store did not answer and no sites are checked in')
    }
    if (!rows) {
        log(
            curatedIsEmpty
                ? '[sites] the store did not answer and no sites are checked in; this build publishes an empty library'
                : '[sites] the store did not answer; the library is the checked-in collection',
        )
        return null
    }
    return rows
}

/**
 * One picture's bytes. It throws when the store cannot give them: the list that named the picture
 * came from the same store a moment earlier, and a page with a broken picture must not ship.
 * The store allows 100 reads a minute, so a large library waits its turn instead of failing.
 */
export async function fetchSitePicture(
    apiBase: string,
    slug: string,
    fetchImpl: typeof fetch = fetch,
    wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<ArrayBuffer> {
    const url = `${normalizeApiBase(apiBase)}/api/sites/${encodeURIComponent(slug)}/picture`
    for (let attempt = 0; ; attempt += 1) {
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(BUILD_FETCH_TIMEOUT_MS) })
        if (response.ok) return response.arrayBuffer()
        if (response.status !== 429 || attempt === 3) {
            throw new Error(`[sites] the picture for ${slug} answered ${response.status}`)
        }
        await wait(30_000)
    }
}
