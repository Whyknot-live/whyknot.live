/**
 * /newsletter/<slug> live fallback shell logic.
 *
 * The site is static (`astro.config.mjs`, `output: 'static'`), so an issue sent from
 * `POST /api/admin/newsletter/send` lives in MongoDB before the next static rebuild runs.
 * Render rewrites unbuilt `/newsletter/*` paths to `/newsletter/issue/index`; this module
 * reads the slug from the URL, fetches `GET /api/newsletter/issues/:slug`, and validates
 * the payload through `parseArchiveIssue` so malformed records never render partial issues.
 */
import { parseArchiveIssue, type ArchiveIssue } from './newsletter-archive'

const RESERVED_SLUGS = new Set(['confirm', 'unsubscribe', 'issue'])

export interface IssueShellCopy {
    eyebrow: string
    headline: string
    body: string
}

export type LiveIssueOutcome =
    | { state: 'ok'; issue: ArchiveIssue }
    | { state: 'not_found'; copy: IssueShellCopy }
    | { state: 'invalid'; copy: IssueShellCopy }
    | { state: 'server_error'; copy: IssueShellCopy }
    | { state: 'network_error'; copy: IssueShellCopy }

const NOT_FOUND_COPY: IssueShellCopy = {
    eyebrow: 'Issue not found',
    headline: 'No newsletter issue at this address',
    body: 'This slug does not match a published 5-3-1 issue. Browse the archive for every sent roundup.',
}

const INVALID_COPY: IssueShellCopy = {
    eyebrow: 'Incomplete issue',
    headline: 'This issue cannot be displayed',
    body: 'The stored record is missing required 5-3-1 sections. Check the archive for complete issues.',
}

const SERVER_ERROR_COPY: IssueShellCopy = {
    eyebrow: 'Archive unavailable',
    headline: 'Could not load this issue',
    body: 'The newsletter service did not answer. Try reloading in a moment.',
}

const NETWORK_ERROR_COPY: IssueShellCopy = {
    eyebrow: 'Connection error',
    headline: 'Could not reach the archive',
    body: 'Check your connection and reload the page.',
}

/**
 * Extract the issue slug from `/newsletter/<slug>`.
 * Rejects reserved static routes (`/newsletter/confirm`, `/newsletter/unsubscribe`, `/newsletter/issue`).
 */
export function readNewsletterSlug(pathname: string): string | null {
    const path = pathname.split('?')[0].split('#')[0]
    const match = /^\/newsletter\/([^/]+)\/?$/.exec(path)
    if (!match) return null
    let decoded: string
    try {
        decoded = decodeURIComponent(match[1]).trim()
    } catch {
        decoded = match[1].trim()
    }
    if (!decoded || RESERVED_SLUGS.has(decoded.toLowerCase())) return null
    return decoded
}

/**
 * Validate external/internal URLs before attaching to `href` in client-rendered DOM.
 * Only permits http(s) URLs or root-relative paths.
 */
export function safeIssueHref(url: string): string {
    const trimmed = url.trim()
    if (trimmed.startsWith('/')) return trimmed
    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return parsed.href
        }
    } catch {
        // fall through
    }
    return '/newsletter'
}

export interface LiveIssueDeps {
    apiBase: string
    fetchImpl?: typeof fetch
}

/**
 * Fetch one published issue from `GET /api/newsletter/issues/:slug` and validate it
 * strictly with `parseArchiveIssue`.
 */
export async function fetchLiveNewsletterIssue(
    slug: string | null,
    deps: LiveIssueDeps,
): Promise<LiveIssueOutcome> {
    if (!slug) {
        return { state: 'not_found', copy: NOT_FOUND_COPY }
    }
    const doFetch = deps.fetchImpl ?? fetch
    const url = `${deps.apiBase.replace(/\/+$/, '')}/api/newsletter/issues/${encodeURIComponent(slug)}`
    let res: Response
    try {
        res = await doFetch(url, { headers: { accept: 'application/json' } })
    } catch {
        return { state: 'network_error', copy: NETWORK_ERROR_COPY }
    }
    if (res.status === 404) {
        return { state: 'not_found', copy: NOT_FOUND_COPY }
    }
    let body: unknown = null
    try {
        body = await res.json()
    } catch {
        body = null
    }
    if (!res.ok) {
        return { state: 'server_error', copy: SERVER_ERROR_COPY }
    }
    const raw = (body ?? {}) as { ok?: unknown; issue?: unknown }
    if (raw.ok !== true || !raw.issue) {
        return { state: 'invalid', copy: INVALID_COPY }
    }
    const parsed = parseArchiveIssue(raw.issue)
    if (!parsed) {
        return { state: 'invalid', copy: INVALID_COPY }
    }
    return { state: 'ok', issue: parsed }
}
