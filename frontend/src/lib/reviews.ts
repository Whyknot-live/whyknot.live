/**
 * Reviews on a site profile, from the browser.
 *
 * The numbers are the server's, never a local count: `boost.ts` states the same rule for a vote and
 * it holds here - a page that adds up its own cards would disagree with the profile's summary the
 * moment the server caps the list it serves.
 *
 * The maker session travels in the `Authorization` header and nowhere else: never a query string,
 * never a cookie, never a body field, so it cannot leak through a referrer or a log line.
 */

export type PublicReview = {
    author: string
    handle: string
    rating: number
    date: string
    body: string
}

export type ReviewSummary = {
    average: number | null
    count: number
    reviews: PublicReview[]
}

export type ReviewsResult =
    | { kind: 'ok'; summary: ReviewSummary }
    | { kind: 'unavailable' }
    | { kind: 'failed'; status: number }

export type WriteResult =
    | { kind: 'ok'; created: boolean; summary: ReviewSummary; review: PublicReview | null }
    | { kind: 'unauthorized' }
    | { kind: 'invalid'; reason: string }
    | { kind: 'not_found' }
    | { kind: 'unavailable' }
    | { kind: 'unconfigured' }
    | { kind: 'failed'; status: number }

/** The same limits the server enforces, so the form can say what is wrong before a round trip. */
export const MIN_BODY = 20
export const MAX_BODY = 600

export function reviewsUrl(apiBase: string, slug: string): string {
    const base = apiBase.trim().replace(/\/+$/, '')
    return `${base}/api/sites/${encodeURIComponent(slug)}/reviews`
}

function isWholeRating(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
}

function isReview(value: unknown): value is PublicReview {
    if (!value || typeof value !== 'object') return false
    const row = value as Record<string, unknown>
    return (
        typeof row.author === 'string' &&
        typeof row.handle === 'string' &&
        isWholeRating(row.rating) &&
        typeof row.date === 'string' &&
        typeof row.body === 'string'
    )
}

/**
 * Narrow an answer, or null when it cannot be printed honestly: a fractional or negative count, an
 * average outside 0.1..5, or a `reviews` that is not an array is a broken answer, not an empty site.
 * An average of `null` is honest and is kept - that is a site nobody has reviewed.
 */
export function readReviews(payload: unknown): ReviewSummary | null {
    if (!payload || typeof payload !== 'object') return null
    const body = payload as Record<string, unknown>
    if (body.ok !== true) return null
    const count = body.count
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null
    const average = body.average
    if (average !== null && !(typeof average === 'number' && Number.isFinite(average) && average > 0 && average <= 5)) {
        return null
    }
    if (!Array.isArray(body.reviews)) return null
    const reviews = body.reviews.filter(isReview)
    if (reviews.length !== body.reviews.length) return null
    return { average: average as number | null, count, reviews }
}

/** What is wrong with a draft, in the author's words, or null when it may be sent. */
export function reviewFormProblem(rating: number | null, body: string): string | null {
    if (rating === null || !isWholeRating(rating)) return 'Choose a rating from 1 to 5 stars.'
    const text = body.trim()
    if (text.length < MIN_BODY) return `Write at least ${MIN_BODY} characters (${text.length} so far).`
    if (text.length > MAX_BODY) return `Keep it to ${MAX_BODY} characters or fewer (${text.length} so far).`
    return null
}

/** "4.5 from 3 reviews", or "No reviews yet" - never a bare 0.0. */
export function averageLabel(average: number | null, count: number): string {
    if (average === null || count === 0) return 'No reviews yet'
    return `${average.toFixed(1)} from ${count} review${count === 1 ? '' : 's'}`
}

export type ReadResult =
    | { kind: 'ok'; summary: ReviewSummary }
    | { kind: 'unavailable' }
    | { kind: 'failed'; status: number }

export interface ReadInput {
    apiBase: string
    slug: string
    fetchImpl?: typeof fetch
}

/**
 * The site's reviews, as served. An outage (`503`) is its own result: the page says the reviews
 * could not be loaded, and never paints the look of an empty site.
 */
export async function readSiteReviews(input: ReadInput): Promise<ReadResult> {
    const base = input.apiBase.trim()
    if (!base) return { kind: 'failed', status: 0 }
    const doFetch = input.fetchImpl ?? fetch
    let response: Response
    try {
        response = await doFetch(reviewsUrl(base, input.slug), {
            headers: { Accept: 'application/json' },
        })
    } catch {
        return { kind: 'failed', status: 0 }
    }
    if (response.status === 503) return { kind: 'unavailable' }
    if (!response.ok) return { kind: 'failed', status: response.status }
    let payload: unknown
    try {
        payload = await response.json()
    } catch {
        return { kind: 'failed', status: response.status }
    }
    const summary = readReviews(payload)
    return summary === null ? { kind: 'failed', status: response.status } : { kind: 'ok', summary }
}

export interface ReadInput {
    apiBase: string
    slug: string
    fetchImpl?: typeof fetch
}

/** The site's reviews, as served. An outage is its own answer, never an empty site. */
export async function readSiteReviews(input: ReadInput): Promise<ReviewsResult> {
    const base = input.apiBase.trim()
    if (!base) return { kind: 'failed', status: 0 }
    const doFetch = input.fetchImpl ?? fetch

    let response: Response
    try {
        response = await doFetch(reviewsUrl(base, input.slug), {
            headers: { Accept: 'application/json' },
        })
    } catch {
        return { kind: 'failed', status: 0 }
    }

    if (response.status === 503) return { kind: 'unavailable' }
    if (!response.ok) return { kind: 'failed', status: response.status }

    let payload: unknown
    try {
        payload = await response.json()
    } catch {
        return { kind: 'failed', status: response.status }
    }
    const summary = readReviews(payload)
    return summary ? { kind: 'ok', summary } : { kind: 'failed', status: response.status }
}

export interface WriteInput {
    apiBase: string
    slug: string
    token: string
    rating: number
    body: string
    fetchImpl?: typeof fetch
}

/** One review, from the browser. The answer's summary is the server's, never a local addition. */
export async function writeReview(input: WriteInput): Promise<WriteResult> {
    const base = input.apiBase.trim()
    if (!base) return { kind: 'unconfigured' }
    if (!input.token) return { kind: 'unauthorized' }
    const problem = reviewFormProblem(input.rating, input.body)
    if (problem !== null) return { kind: 'invalid', reason: problem }

    const doFetch = input.fetchImpl ?? fetch
    let response: Response
    try {
        response = await doFetch(reviewsUrl(base, input.slug), {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${input.token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ rating: input.rating, body: input.body.trim() }),
        })
    } catch {
        return { kind: 'failed', status: 0 }
    }

    if (response.status === 401) return { kind: 'unauthorized' }
    if (response.status === 404) return { kind: 'not_found' }
    if (response.status === 503) return { kind: 'unavailable' }
    if (response.status === 400) {
        const payload = (await response.json().catch(() => null)) as { reason?: unknown } | null
        const reason =
            payload && typeof payload.reason === 'string' && payload.reason.trim()
                ? payload.reason
                : 'That review could not be saved.'
        return { kind: 'invalid', reason }
    }
    if (!response.ok) return { kind: 'failed', status: response.status }

    let payload: Record<string, unknown> | null
    try {
        payload = (await response.json()) as Record<string, unknown>
    } catch {
        return { kind: 'failed', status: response.status }
    }
    const summary = readReviews({ ...payload, reviews: payload.reviews ?? [] })
    if (summary === null) return { kind: 'failed', status: response.status }
    return { kind: 'ok', created: payload.created === true, summary, review: isReview(payload.review) ? payload.review : null }
}
