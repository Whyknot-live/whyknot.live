/**
 * Scanned sites as stored listings.
 *
 * The screener audit (`backend/src/utils/screener.ts`) used to live only in a 500-entry
 * in-memory Map (`backend/src/routes/screener.ts:70-71`), so a scanned site disappeared on
 * restart and could never become a page. One completed scan now upserts one document per host
 * into `site_scans`, and `GET /api/sites` (backend/src/routes/sites.ts) is the only way it
 * leaves the server.
 *
 * The rules:
 *
 * - one row per host: the filter is the host and the index is unique on it, so a rescan updates
 *   instead of appending; `createdAt` sits in `$setOnInsert`, so the first sighting is never lost;
 * - the newest scan wins for everything the scan measured (scores, technology, screenshot,
 *   title, description, scannedAt);
 * - the scan does not categorise a site, so `category` is written as null on insert only and an
 *   editorial value, once set, survives every later scan;
 * - `verified` is never set by a scan. A verified badge comes from an approved domain claim
 *   (backend/src/routes/admin.ts:431-441), so a scan records false on insert only and a rescan
 *   never erases an admin's verification;
 * - `reviewed` is the editorial gate, and it is not the same thing. A scan is anonymous visitor
 *   input, so a row starts unreviewed and only an editor flips it (routes/admin-sites.ts). It is
 *   written on insert only, so a rescan can neither invent a review nor erase one;
 * - the public projection is a whitelist (toPublicSite). Nothing else in the document - scan id,
 *   raw audit, headers - leaves the server.
 */

import type { ScreenerAuditResult } from './screener'

export const SITE_SCANS_COLLECTION = 'site_scans'
/** The picture we show for a hand-picked entry, one per host. Kept out of the public repo. */
export const SITE_PICTURES_COLLECTION = 'site_pictures'

/** Title and description are display copy; a page cannot render a 2,000-character paragraph. */
const NAME_MAX = 160
const TAGLINE_MAX = 320

export interface SiteScanDocument {
    host: string
    slug: string
    url: string
    name: string
    tagline: string | null
    category: string | null
    stack: string[]
    screenshot: string | null
    score: number
    performance: number
    accessibility: number
    seo: number
    bestPractices: number
    scanId: string
    scannedAt: Date
    verified: false
    reviewed: false
}

/**
 * True only for root homepage URLs (http/https, pathname === '/', and no query string).
 *
 * Sub-path scans (for example `/pricing` or `/?ref=1`) still run and return a live audit,
 * but must never overwrite the canonical host listing in `site_scans`.
 */
export function isRootUrl(raw: string): boolean {
    if (typeof raw !== 'string') return false
    const trimmed = raw.trim()
    if (!trimmed) return false
    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
        if (!parsed.hostname) return false
        const beforeHash = trimmed.split('#')[0] ?? ''
        return parsed.pathname === '/' && parsed.search === '' && !beforeHash.includes('?')
    } catch {
        return false
    }
}

/**
 * The host is the identity: lowercased, no port, no trailing dot. `www.` is kept on purpose,
 * because the scanner was given that exact host and the site may answer differently without it.
 */
export function hostFromUrl(raw: string): string | null {
    try {
        const host = new URL(raw).hostname.trim().toLowerCase().replace(/\.+$/, '')
        return host.length > 0 ? host : null
    } catch {
        return null
    }
}

/**
 * A page slug. The host is already unique (it is the collection's key), so it is used as-is
 * rather than squeezed into a kebab slug that two different hosts could collide on
 * (`a.b.com` and `a-b.com` would both become `a-b-com`).
 */
export function siteSlugFromHost(host: string): string {
    return host.trim().toLowerCase().replace(/\.+$/, '')
}

function cleanText(value: unknown, max: number): string | null {
    if (typeof value !== 'string') return null
    // This text comes from a page the scanner did not write (backend/src/utils/screener.ts reads
    // the meta description), so angle brackets are removed at the boundary. A tagline must never be
    // able to close an inline element when the build puts it in a page or a JSON-LD script.
    const trimmed = value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
    if (!trimmed) return null
    return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}

export function isHttpUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false
    try {
        const parsed = new URL(value)
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password
    } catch {
        return false
    }
}

function httpUrl(value: unknown): string | null {
    if (!isHttpUrl(value)) return null
    return new URL(value).toString()
}

/** Scores are integers 0-100 in the screener; clamp a stray float instead of trusting it. */
function score(value: unknown): number {
    const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
    return Math.min(100, Math.max(0, parsed))
}

function techNames(audit: ScreenerAuditResult): string[] {
    return audit.techStack
        .map((item) => cleanText(item.name, 60))
        .filter((name): name is string => name !== null)
        .filter((name, index, all) => all.indexOf(name) === index)
}

/**
 * One completed audit to one stored row. Pure: callers pass the clock, tests pass a fixed one.
 *
 * `name` falls back to the host when the page published no `<title>`, which is the site's address
 * rather than an invented name. `tagline` stays null rather than borrowing other copy.
 */
export function buildSiteScanDocument(audit: ScreenerAuditResult, now: Date): SiteScanDocument {
    const host = hostFromUrl(audit.url) ?? hostFromUrl(`https://${audit.domain}`) ?? audit.domain.trim().toLowerCase()
    return {
        host,
        slug: siteSlugFromHost(host),
        url: audit.url,
        name: cleanText(audit.meta.title, NAME_MAX) ?? host,
        tagline: cleanText(audit.meta.description, TAGLINE_MAX),
        category: null,
        stack: techNames(audit),
        screenshot: httpUrl(audit.meta.ogImage),
        score: score(audit.scores.overall),
        performance: score(audit.scores.performance),
        accessibility: score(audit.scores.accessibility),
        seo: score(audit.scores.seo),
        bestPractices: score(audit.scores.bestPractices),
        scanId: audit.scanId,
        scannedAt: now,
        verified: false,
        reviewed: false,
    }
}

export interface SiteScanUpsert {
    filter: { host: string; reviewed: { $ne: true }; removed: { $ne: true } }
    update: { $set: Record<string, unknown>; $setOnInsert: Record<string, unknown> }
    options: { upsert: true }
}

export interface SiteScanScoreUpdate {
    filter: { host: string; reviewed: true }
    update: { $set: Record<string, unknown> }
    options: { upsert: false }
}

/**
 * The upsert, split out from the driver so a test can apply it to a plain in-memory collection.
 *
 * `category` is deliberately absent from `$set`: a rescan must not wipe an editor's category.
 * The filter excludes `reviewed: true` rows so an unauthenticated scan can never overwrite
 * editorially reviewed display fields (`url`, `name`, `tagline`, `screenshot`), and `removed: true`
 * rows so a scan can never bring back a site whose owner asked us to take it down.
 */
export function siteScanUpsert(doc: SiteScanDocument): SiteScanUpsert {
    return {
        filter: { host: doc.host, reviewed: { $ne: true }, removed: { $ne: true } },
        update: {
            $set: {
                url: doc.url,
                name: doc.name,
                tagline: doc.tagline,
                stack: doc.stack,
                screenshot: doc.screenshot,
                score: doc.score,
                performance: doc.performance,
                accessibility: doc.accessibility,
                seo: doc.seo,
                bestPractices: doc.bestPractices,
                scanId: doc.scanId,
                scannedAt: doc.scannedAt,
            },
            $setOnInsert: {
                host: doc.host,
                slug: doc.slug,
                category: null,
                // A scan never sets the badge (an approved domain claim does), so it is written only
                // when the row is first created; a rescan must not erase an admin's verification.
                verified: false,
                // Same rule for the editorial gate: a scan is anonymous input, so a new row is
                // unreviewed and only routes/admin-sites.ts may change it.
                reviewed: false,
                createdAt: doc.scannedAt,
            },
        },
        options: { upsert: true },
    }
}

/**
 * Score-only refresh for a root-URL rescan of an already-reviewed host.
 *
 * Keeps canonical display fields (`url`, `name`, `tagline`, `screenshot`, `stack`, `category`)
 * and editorial/verification flags untouched while refreshing measured scores.
 */
export function siteScanReviewedScoreUpdate(doc: SiteScanDocument): SiteScanScoreUpdate {
    return {
        filter: { host: doc.host, reviewed: true },
        update: {
            $set: {
                score: doc.score,
                performance: doc.performance,
                accessibility: doc.accessibility,
                seo: doc.seo,
                bestPractices: doc.bestPractices,
                scanId: doc.scanId,
                scannedAt: doc.scannedAt,
            },
        },
        options: { upsert: false },
    }
}

function isDuplicateKeyError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false
    const code = (err as { code?: unknown }).code
    return code === 11000
}

/** The slice of the driver this module needs; a fake in a test can be three fields wide. */
export interface SiteScansCollection {
    updateOne(
        filter: SiteScanUpsert['filter'] | SiteScanScoreUpdate['filter'],
        update: SiteScanUpsert['update'] | SiteScanScoreUpdate['update'],
        options: SiteScanUpsert['options'] | SiteScanScoreUpdate['options']
    ): Promise<unknown>
}

/**
 * Store one completed scan for a root homepage URL.
 *
 * Non-root URLs (sub-paths or query strings) are skipped and return false without touching the
 * store. Reviewed rows keep their canonical display fields intact and only refresh measured
 * scores on root rescans. Never throws: a store outage must not fail the scan it describes.
 */
export async function persistSiteScan(
    collection: SiteScansCollection,
    audit: ScreenerAuditResult,
    now: Date
): Promise<boolean> {
    if (!isRootUrl(audit.url)) {
        return false
    }
    const doc = buildSiteScanDocument(audit, now)
    try {
        const op = siteScanUpsert(doc)
        await collection.updateOne(op.filter, op.update, op.options)
        return true
    } catch (err: unknown) {
        if (isDuplicateKeyError(err)) {
            try {
                const scoreOp = siteScanReviewedScoreUpdate(doc)
                await collection.updateOne(scoreOp.filter, scoreOp.update, scoreOp.options)
                return true
            } catch {
                return false
            }
        }
        return false
    }
}

/** A stored row as the public read sees it, before projection. */
export interface StoredSiteScan {
    host?: unknown
    slug?: unknown
    url?: unknown
    name?: unknown
    tagline?: unknown
    category?: unknown
    stack?: unknown
    screenshot?: unknown
    score?: unknown
    performance?: unknown
    accessibility?: unknown
    seo?: unknown
    bestPractices?: unknown
    scannedAt?: unknown
    verified?: unknown
    reviewed?: unknown
    editorNote?: unknown
    goodToKnow?: unknown
    credit?: unknown
    pictureTakenAt?: unknown
    addedAt?: unknown
    removed?: unknown
}

export interface PublicSite {
    slug: string
    name: string
    url: string
    tagline: string | null
    category: string | null
    stack: string[]
    score: number | null
    performance: number | null
    accessibility: number | null
    seo: number | null
    bestPractices: number | null
    screenshot: string | null
    scannedAt: string | null
    verified: boolean
    reviewed: boolean
    /** Written by an editor for a hand-picked entry; null on a plain scan. */
    editorNote: string | null
    goodToKnow: string | null
    credit: string | null
    /** The day our own picture was taken; null when there is none to serve. */
    pictureTakenAt: string | null
    addedAt: string | null
}

function publicText(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function publicScore(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : null
}

function publicDate(value: unknown): string | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.toISOString()
    const text = publicText(value)
    if (!text) return null
    const parsed = new Date(text)
    return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString()
}

/**
 * One stored row to one public row, or null when it cannot be a page.
 *
 * A row without a slug, a name or a URL is refused rather than half-rendered. Everything the
 * document holds that is not named here - scanId, category overrides' history, any audit detail a
 * future version stores - stays inside the server.
 */
export function toPublicSite(doc: StoredSiteScan | null | undefined): PublicSite | null {
    if (!doc || typeof doc !== 'object' || doc.removed === true) return null
    const slug = publicText(doc.slug)
    const name = publicText(doc.name)
    const url = publicText(doc.url)
    if (!slug || !name || !url) return null
    const stack = Array.isArray(doc.stack)
        ? doc.stack.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : []
    return {
        slug,
        name,
        url,
        tagline: publicText(doc.tagline),
        category: publicText(doc.category),
        stack,
        score: publicScore(doc.score),
        performance: publicScore(doc.performance),
        accessibility: publicScore(doc.accessibility),
        seo: publicScore(doc.seo),
        bestPractices: publicScore(doc.bestPractices),
        screenshot: publicText(doc.screenshot),
        scannedAt: publicDate(doc.scannedAt),
        verified: doc.verified === true,
        // Only a literal true opens the gate; a stray string must not.
        reviewed: doc.reviewed === true,
        editorNote: publicText(doc.editorNote),
        goodToKnow: publicText(doc.goodToKnow),
        credit: publicText(doc.credit),
        pictureTakenAt: publicDate(doc.pictureTakenAt),
        addedAt: publicDate(doc.addedAt),
    }
}
