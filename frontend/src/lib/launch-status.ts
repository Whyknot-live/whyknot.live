/**
 * /launches/<slug> for a listing that is not built yet.
 *
 * A submission is minted with a permanent slug the moment it is queued
 * (`backend/src/routes/submit.ts:241`), but the site is static and only builds
 * `/launches/<slug>` for `status: 'approved'` rows (`routes/catalog.ts:24`). The
 * Render rewrite in `public/_redirects` sends every unbuilt slug here.
 *
 * The page never asserts a status of its own: `describeListing` maps whatever
 * the API said, and an unknown or missing status is never shown as approved.
 */

export type ListingState = 'queued' | 'changes_requested' | 'approved' | 'rejected' | 'unknown'

export interface ListingView {
    slug: string
    name: string
    tagline: string
    slotDate: string
    status: string
    reviewReason: string | null
    reviewedAt: string | null
}

export interface ListingCopy {
    eyebrow: string
    headline: string
    body: string
}

export type ListingOutcome =
    | { state: 'ok'; listing: ListingView; listingState: ListingState; copy: ListingCopy }
    | { state: 'not_found'; copy: ListingCopy }
    | { state: 'error'; copy: ListingCopy }

const BASE: Record<ListingState, ListingCopy> = {
    queued: {
        eyebrow: 'In review',
        headline: 'This launch is in the queue',
        body: 'It is waiting for editorial review. The launch day below is the day it is reserved for.',
    },
    changes_requested: {
        eyebrow: 'Changes requested',
        headline: 'The reviewer asked for changes',
        body: 'Review the editor note below, update your listing, and resubmit to return to the review queue.',
    },
    approved: {
        eyebrow: 'Approved',
        headline: 'This launch is approved',
        body: 'The public page appears on the next site build. Until then this is the honest state.',
    },
    rejected: {
        eyebrow: 'Not accepted',
        headline: 'This launch was not accepted',
        body: 'This listing will not be published. Any reviewer note is shown below for the maker.',
    },
    unknown: {
        eyebrow: 'Status unavailable',
        headline: 'This listing cannot be shown yet',
        body: 'We could not read a review status for it. Try again in a minute.',
    },
}

const NOT_FOUND: ListingCopy = {
    eyebrow: 'No listing',
    headline: 'No launch at this address',
    body: 'The link may be mistyped, or the listing may have been removed. You can still submit a launch.',
}

export const ERROR: ListingCopy = {
    eyebrow: 'Could not load',
    headline: 'This listing did not load',
    body: 'The launch service did not answer. The address is right; try again in a moment.',
}

/**
 * The slug a launch URL carries: the segment after `/launches/`.
 *
 * `/launches`, `/launches/` and a bare `/` name no listing, and the shell must
 * not invent one from them. A board path such as `/launches/week` never reaches
 * this page — the build produces it, and a real resource beats the rewrite.
 */
export function readListingSlug(pathname: string): string | null {
    const path = pathname.split('?')[0].split('#')[0]
    const match = /^\/launches\/([^/]+)\/?$/.exec(path)
    if (!match) return null
    try {
        return decodeURIComponent(match[1])
    } catch {
        return match[1]
    }
}

const KNOWN: Record<string, ListingState> = {
    queued: 'queued',
    changes_requested: 'changes_requested',
    approved: 'approved',
    rejected: 'rejected',
}

/** Map a stored status to one of the page's states. Anything unrecognised is `unknown`. */
export function toListingState(status: unknown): ListingState {
    if (typeof status !== 'string') return 'unknown'
    return KNOWN[status] ?? 'unknown'
}

/**
 * Badge tone per state. Only `approved` and `rejected` are final; the rest are in flight. Kept
 * here, not in the page, so a test can prove an approved listing renders success and never a
 * warning — the page used to pass the transport result ('ok') and paint every listing the same.
 */
const VARIANTS: Record<ListingState, string> = {
    queued: 'info',
    changes_requested: 'warning',
    approved: 'success',
    rejected: 'danger',
    unknown: 'warning',
}

export function badgeVariant(state: string): string {
    return VARIANTS[state as ListingState] ?? VARIANTS.unknown
}

/** True only when this browser holds the listing's maker key and the listing is still editable. */
export function canEditListing(status: string, hasMakerSession: boolean): boolean {
    if (!hasMakerSession) return false
    const state = toListingState(status)
    return state === 'queued' || state === 'changes_requested'
}

/** Format an ISO review timestamp for display (e.g. "Dec 11, 2026"), or null if absent/invalid. */
export function formatReviewedDate(reviewedAt: string | null | undefined): string | null {
    if (typeof reviewedAt !== 'string' || reviewedAt.trim().length === 0) return null
    const parsed = new Date(reviewedAt)
    if (Number.isNaN(parsed.getTime())) return null
    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(parsed)
}

/** The copy for a listing. Never says approved unless the stored status said so. */
export function describeListing(listing: {
    slug: string
    name?: unknown
    tagline?: unknown
    slotDate?: unknown
    status?: unknown
}): { state: ListingState; copy: ListingCopy } {
    const state = toListingState(listing.status)
    const base = BASE[state]
    const slot =
        typeof listing.slotDate === 'string' && listing.slotDate.trim().length > 0
            ? `Reserved for ${listing.slotDate.trim()}.`
            : ''
    return {
        state,
        copy: {
            eyebrow: base.eyebrow,
            headline: base.headline,
            body: slot ? `${base.body} ${slot}` : base.body,
        },
    }
}

export interface FetchDeps {
    apiBase: string
    fetchImpl?: typeof fetch
    /** This listing's maker key, when the browser holds one. Without it a pitch in progress is a 404. */
    makerSession?: string | null
}

/**
 * Read one submission's public view. The state comes from the API's answer alone:
 * a 404 is `not_found`, anything else that is not a usable 2xx body is `error`,
 * and a dropped or timed-out (10s) connection is `error` (never `not_found`).
 */
export async function fetchListing(slug: string, deps: FetchDeps): Promise<ListingOutcome> {
    const doFetch = deps.fetchImpl ?? fetch
    const url = `${deps.apiBase.replace(/\/+$/, '')}/api/submissions/${encodeURIComponent(slug)}`
    const headers: Record<string, string> = { accept: 'application/json' }
    if (deps.makerSession) headers.authorization = `Bearer ${deps.makerSession}`
    let res: Response
    try {
        res = await doFetch(url, { headers, signal: AbortSignal.timeout(10000) })
    } catch {
        return { state: 'error', copy: ERROR }
    }
    if (res.status === 404) return { state: 'not_found', copy: NOT_FOUND }
    let body: unknown = null
    try {
        body = await res.json()
    } catch {
        body = null
    }
    if (!res.ok) return { state: 'error', copy: ERROR }
    const raw = (body ?? {}) as Record<string, unknown>
    if (typeof raw.slug !== 'string' || raw.slug.length === 0) {
        return { state: 'error', copy: ERROR }
    }
    const listing: ListingView = {
        slug: raw.slug,
        name: typeof raw.name === 'string' ? raw.name : '',
        tagline: typeof raw.tagline === 'string' ? raw.tagline : '',
        slotDate: typeof raw.slotDate === 'string' ? raw.slotDate : '',
        status: typeof raw.status === 'string' ? raw.status : '',
        reviewReason:
            typeof raw.reviewReason === 'string' && raw.reviewReason.trim().length > 0
                ? raw.reviewReason.trim()
                : null,
        reviewedAt:
            typeof raw.reviewedAt === 'string' && raw.reviewedAt.trim().length > 0
                ? raw.reviewedAt.trim()
                : null,
    }
    const { state, copy } = describeListing(listing)
    return { state: 'ok', listing, listingState: state, copy }
}
