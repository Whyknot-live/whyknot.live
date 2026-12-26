/**
 * Newsletter archive merge.
 *
 * The archive page renders from `frontend/src/content/newsletter.json`, which is a checked-in
 * seed. Issues actually sent from the admin endpoint are written to Mongo and served by
 * `GET /api/newsletter/issues` (backend/src/routes/newsletter.ts). This module turns the API
 * payload into the same shape the page renders, so the rules are testable without Astro and
 * without a network.
 *
 * - an issue is only shown when it is complete: a number, slug, subject, ISO day, exactly five
 *   rising entries, exactly three deals and one usable underdog. Anything less is dropped rather
 *   than rendered as a half issue;
 * - an API issue with the same slug as a seed issue replaces that seed row in place; an API-only
 *   issue is appended, and the newest number sorts first;
 * - a slug that arrives twice in one payload produces one card.
 *
 * Nothing here imports `astro:content` or makes a request: the caller supplies the seed and the
 * rows, so the archive rules run on a machine that cannot build the site.
 */

import { createCachedBuildFetcher, loadJsonArrayPage } from './build-fetch'
import { isoDay, text } from './coerce'
import { isHttpUrl } from './http-url'

/** One archive entry, exactly the fields the issue page renders. */
export interface ArchiveEntry {
    name: string
    tagline: string
    url: string
    slug?: string
    score?: number
    votes?: number
    sponsored?: boolean
    blurb?: string
}

export interface ArchiveIssue {
    number: number
    slug: string
    subject: string
    date: string
    intro?: string
    rising: ArchiveEntry[]
    deals: ArchiveEntry[]
    underdog: ArchiveEntry
    sponsor?: { name: string; tagline: string; url: string; sponsored: boolean }
}

function positiveInt(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

function parseEntry(raw: unknown): ArchiveEntry | null {
    if (!raw || typeof raw !== 'object') return null
    const row = raw as Record<string, unknown>
    const name = text(row.name)
    const tagline = text(row.tagline)
    const url = text(row.url)
    if (!name || !tagline || !url || !isHttpUrl(url)) return null
    const entry: ArchiveEntry = { name, tagline, url }
    const slug = text(row.slug)
    if (slug) entry.slug = slug
    if (typeof row.score === 'number' && Number.isFinite(row.score)) entry.score = row.score
    if (typeof row.votes === 'number' && Number.isFinite(row.votes)) entry.votes = row.votes
    if (row.sponsored === true) entry.sponsored = true
    const blurb = text(row.blurb)
    if (blurb) entry.blurb = blurb
    return entry
}

function parseEntries(raw: unknown, expected: number): ArchiveEntry[] | null {
    if (!Array.isArray(raw) || raw.length !== expected) return null
    const entries: ArchiveEntry[] = []
    for (const row of raw) {
        const entry = parseEntry(row)
        if (!entry) return null
        entries.push(entry)
    }
    return entries
}

function parseSponsor(raw: unknown): ArchiveIssue['sponsor'] | null {
    if (raw === undefined || raw === null) return undefined
    if (typeof raw !== 'object') return null
    const row = raw as Record<string, unknown>
    const name = text(row.name)
    const tagline = text(row.tagline)
    const url = text(row.url)
    if (!name || !tagline || !url || !isHttpUrl(url)) return null
    return { name, tagline, url, sponsored: row.sponsored === true }
}

/**
 * One API row to one archive issue, or null when it must not be shown.
 *
 * The counts are checked again on purpose: the send path builds 5-3-1
 * (backend/src/jobs/send-newsletter.ts:35-43), so a stored issue with a different shape came from
 * a manual write, and the archive is the last place that could publish it.
 */
export function parseArchiveIssue(raw: unknown): ArchiveIssue | null {
    if (!raw || typeof raw !== 'object') return null
    const row = raw as Record<string, unknown>
    const number = positiveInt(row.number)
    const slug = text(row.slug)
    const subject = text(row.subject)
    const date = isoDay(row.date)
    const rising = parseEntries(row.rising, 5)
    const deals = parseEntries(row.deals, 3)
    const underdog = parseEntry(row.underdog)
    const sponsor = parseSponsor(row.sponsor)
    if (number === null || !slug || !subject || !date || !rising || !deals || !underdog || sponsor === null) return null
    const intro = text(row.intro)
    return {
        number,
        slug,
        subject,
        date,
        ...(intro ? { intro } : {}),
        rising,
        deals,
        underdog,
        ...(sponsor ? { sponsor } : {}),
    }
}

/**
 * Parse a whole list the way the page consumes it. The checked-in seed and the store's rows both
 * go through this: a malformed seed row is dropped instead of rendering a half issue, and a slug
 * that arrives twice produces one card.
 */
export function parseArchiveIssues(rows: unknown[]): ArchiveIssue[] {
    const seen = new Set<string>()
    const issues: ArchiveIssue[] = []
    for (const raw of rows) {
        const issue = parseArchiveIssue(raw)
        if (!issue || seen.has(issue.slug)) continue
        seen.add(issue.slug)
        issues.push(issue)
    }
    return issues
}

/**
 * Merge API issues over the static seed.
 *
 * A seed issue the API also has is replaced in place with the store's wording (the store is the
 * newer truth); an API-only issue is appended. The result sorts newest first, matching the page.
 */
export function mergeIssues(seed: ArchiveIssue[], rows: unknown[]): ArchiveIssue[] {
    const incoming: ArchiveIssue[] = []
    const seen = new Set<string>()
    for (const raw of rows) {
        const issue = parseArchiveIssue(raw)
        if (!issue || seen.has(issue.slug)) continue
        seen.add(issue.slug)
        incoming.push(issue)
    }

    const bySlug = new Map(incoming.map((issue) => [issue.slug, issue]))
    const merged = seed.map((issue) => {
        const replacement = bySlug.get(issue.slug)
        if (!replacement) return issue
        bySlug.delete(issue.slug)
        return replacement
    })
    for (const issue of incoming) {
        if (bySlug.has(issue.slug)) merged.push(issue)
    }
    return merged.slice().sort((a, b) => b.number - a.number)
}

/** A page size the route accepts; one page covers the archive for years. */
export const ARCHIVE_PAGE_SIZE = 50

/**
 * One endpoint, one request per build. Several pages render the archive and the global rate limit
 * is 100/min (docs/API.md), so a fetch per page 429s a long archive and silently ships it short.
 * The cache lives for one process: a production build starts clean, and a dev server is restarted
 * after the store returns, so a failed read is never served to a later build.
 */
const cachedIssueRows = createCachedBuildFetcher((base, fetchImpl, log) =>
    loadJsonArrayPage(base, fetchImpl, log, {
        path: '/api/newsletter/issues',
        field: 'issues',
        pageSize: ARCHIVE_PAGE_SIZE,
        messages: {
            httpError: (status) => `newsletter archive read answered ${status}; falling back to the seed`,
            invalidBody: 'newsletter archive read did not answer an issue list; falling back to the seed',
            // No paging scheme yet: a full page may have cut off an issue that was already sent, which
            // would take it off the archive. Say so instead of shipping it quietly.
            pageFull: (pageSize) => `newsletter archive page is full (${pageSize}); an older issue may be missing`,
            requestFailed: (reason) => `newsletter archive read failed (${reason}); falling back to the seed`,
        },
    })
)

/**
 * Fetch the archive rows. Returns null - never throws - when the store cannot answer, so a build
 * never fails because a database is down; the caller falls back to the seed. The fallback and any
 * possible truncation are announced once so the build log says why.
 */
export function fetchIssueRows(
    apiBase: string,
    fetchImpl: typeof fetch = fetch,
    log: (line: string) => void = (line) => console.warn(line)
): Promise<unknown[] | null> {
    return cachedIssueRows(apiBase, fetchImpl, log)
}
