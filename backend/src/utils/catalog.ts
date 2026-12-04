/**
 * Public catalog projection for approved submissions.
 *
 * The public site is static, so it cannot read Mongo itself; these helpers are the one place that
 * decides which stored submission may be seen and which fields leave the server. Everything else
 * on a submission (review reason, reviewer, tokens) stays inside the admin surface.
 *
 * Vocabulary from `backend/src/routes/admin.ts:481`: queued / approved / changes_requested / rejected.
 */

export const PUBLIC_SUBMISSION_STATUS = 'approved'

/** The fields the catalog page needs. A whitelist, never a spread of the stored document. */
export interface PublicLaunch {
    slug: string
    name: string
    tagline: string
    url: string
    topics: string[]
    makerHandle: string | null
    slotDate: string | null
    publishedAt: string | null
}

export interface SubmissionLike {
    slug?: unknown
    name?: unknown
    tagline?: unknown
    url?: unknown
    topics?: unknown
    makerHandle?: unknown
    status?: unknown
    slotDate?: unknown
    createdAt?: unknown
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function isoDate(value: unknown): string | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.toISOString()
    const asText = text(value)
    if (!asText) return null
    const parsed = new Date(asText)
    return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString()
}

/**
 * One stored submission to one public launch, or null when it is not public.
 * A document missing its slug, name or tagline is refused rather than half-rendered.
 */
export function toPublicLaunch(doc: SubmissionLike | null | undefined): PublicLaunch | null {
    if (!doc) return null
    if (doc.status !== PUBLIC_SUBMISSION_STATUS) return null
    const slug = text(doc.slug)
    const name = text(doc.name)
    const tagline = text(doc.tagline)
    if (!slug || !name || !tagline) return null
    const topics = Array.isArray(doc.topics) ? doc.topics.filter((topic): topic is string => typeof topic === 'string') : []
    return {
        slug,
        name,
        tagline,
        url: text(doc.url) ?? '',
        topics,
        makerHandle: text(doc.makerHandle),
        slotDate: text(doc.slotDate),
        publishedAt: isoDate(doc.createdAt),
    }
}

/** The catalog order: the newest launch day first, then the name, so the list is stable. */
export function sortPublicLaunches(launches: PublicLaunch[]): PublicLaunch[] {
    return launches.slice().sort((a, b) => {
        const day = (b.slotDate ?? '').localeCompare(a.slotDate ?? '')
        return day !== 0 ? day : a.name.localeCompare(b.name)
    })
}

export const DEFAULT_PAGE_SIZE = 24
export const MAX_PAGE_SIZE = 60
/** Paging past this is a bot or a mistake: the server never scans an unbounded number of rows. */
export const MAX_OFFSET = 10_000

/** Clamp untrusted paging input. A page size or offset the client picks is never trusted. */
export function pageWindow(rawLimit: string | null, rawOffset: string | null): { limit: number; offset: number } {
    const limit = Number.parseInt(rawLimit ?? '', 10)
    const offset = Number.parseInt(rawOffset ?? '', 10)
    return {
        limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
        offset: Number.isFinite(offset) && offset > 0 ? Math.min(offset, MAX_OFFSET) : 0,
    }
}
