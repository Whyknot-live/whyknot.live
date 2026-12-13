import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    badgeVariant,
    canEditListing,
    describeListing,
    fetchListing,
    formatReviewedDate,
    readListingSlug,
    toListingState,
} from './launch-status'

describe('readListingSlug', () => {
    it('reads the last path segment', () => {
        assert.strictEqual(readListingSlug('/launches/acme-notes'), 'acme-notes')
    })

    it('ignores a trailing slash', () => {
        assert.strictEqual(readListingSlug('/launches/acme-notes/'), 'acme-notes')
    })

    it('decodes an encoded slug', () => {
        assert.strictEqual(readListingSlug('/launches/acme%20notes'), 'acme notes')
    })

    // Negative control: a board path must never be read as a listing slug.
    it('reads no slug from a bare /launches', () => {
        assert.strictEqual(readListingSlug('/launches'), null)
        assert.strictEqual(readListingSlug('/launches/'), null)
        assert.strictEqual(readListingSlug(''), null)
        assert.strictEqual(readListingSlug('/'), null)
    })
})

describe('toListingState', () => {
    it('passes the four stored statuses through', () => {
        assert.strictEqual(toListingState('queued'), 'queued')
        assert.strictEqual(toListingState('changes_requested'), 'changes_requested')
        assert.strictEqual(toListingState('approved'), 'approved')
        assert.strictEqual(toListingState('rejected'), 'rejected')
    })

    // Negative control: an unknown or absent status must never read as approved.
    it('never turns an unknown status into approved', () => {
        assert.strictEqual(toListingState('published'), 'unknown')
        assert.strictEqual(toListingState(''), 'unknown')
        assert.strictEqual(toListingState(undefined), 'unknown')
        assert.strictEqual(toListingState(null), 'unknown')
        assert.strictEqual(toListingState(42), 'unknown')
        assert.strictEqual(toListingState({ status: 'approved' }), 'unknown')
    })
})

describe('describeListing', () => {
    it('says in review for a queued listing and names its reserved day', () => {
        const { state, copy } = describeListing({
            slug: 'acme-notes',
            status: 'queued',
            slotDate: '2027-01-12',
        })
        assert.strictEqual(state, 'queued')
        assert.match(copy.body, /2027-01-12/)
        assert.doesNotMatch(copy.headline.toLowerCase(), /live/)
    })

    it('names changes requested without inventing the note or making false inbox claims', () => {
        const { state, copy } = describeListing({ slug: 'x', status: 'changes_requested' })
        assert.strictEqual(state, 'changes_requested')
        assert.match(copy.body.toLowerCase(), /note/)
        assert.doesNotMatch(copy.body, /reason:/)
        assert.doesNotMatch(copy.body.toLowerCase(), /inbox/)
    })

    it('says approved publishes on the next build, not live', () => {
        const { state, copy } = describeListing({ slug: 'x', status: 'approved' })
        assert.strictEqual(state, 'approved')
        assert.match(copy.body.toLowerCase(), /next/)
        assert.doesNotMatch(copy.body.toLowerCase(), /is live/)
    })

    it('states a rejection plainly without false inbox claims', () => {
        const { state, copy } = describeListing({ slug: 'x', status: 'rejected' })
        assert.strictEqual(state, 'rejected')
        assert.doesNotMatch(copy.body.toLowerCase(), /inbox/)
    })

    // Negative control: a body without a status must not be described as approved.
    it('falls back to unknown for a listing without a status', () => {
        const { state, copy } = describeListing({ slug: 'x' })
        assert.strictEqual(state, 'unknown')
        assert.doesNotMatch(copy.headline.toLowerCase(), /approved/)
    })
})

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

describe('fetchListing', () => {
    it('reads a queued listing from the API', async () => {
        const seen: string[] = []
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test/',
            fetchImpl: (async (url: string) => {
                seen.push(url)
                return jsonResponse({
                    slug: 'acme-notes',
                    name: 'Acme Notes',
                    tagline: 'Notes that keep up',
                    status: 'queued',
                    slotDate: '2027-01-12',
                })
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'ok')
        if (outcome.state !== 'ok') return
        assert.strictEqual(outcome.listing.name, 'Acme Notes')
        assert.strictEqual(outcome.copy.eyebrow, 'In review')
        assert.deepStrictEqual(seen, ['https://api.example.test/api/submissions/acme-notes'])
    })

    it('encodes a slug that holds URL characters', async () => {
        const seen: string[] = []
        await fetchListing('a b/c', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async (url: string) => {
                seen.push(url)
                return jsonResponse({ slug: 'a b/c', status: 'queued' })
            }) as unknown as typeof fetch,
        })
        assert.deepStrictEqual(seen, ['https://api.example.test/api/submissions/a%20b%2Fc'])
    })

    // Negative control: a missing listing is not_found, and never a made-up approval.
    it('reports a 404 as not found', async () => {
        const outcome = await fetchListing('ghost', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => jsonResponse({ error: 'not_found' }, 404)) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'not_found')
    })

    // Negative control: a dropped connection is an error, not a missing listing.
    it('reports a dropped connection as an error', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => {
                throw new Error('fetch failed')
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'error')
    })

    it('reports a 500 as an error', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => jsonResponse({ error: 'server_error' }, 500)) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'error')
    })

    // Negative control: a 200 with no slug in the body is an error, not an empty listing.
    it('never renders a 200 body that is not a listing', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => jsonResponse({ ok: true })) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'error')
    })

    it('survives a body that is not JSON', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => new Response('<html>nope</html>', { status: 502 })) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'error')
    })

    // A pitch in progress is only readable by its maker, so the status page must present this
    // listing's key. Without it the API answers 404 for a queued listing.
    it('presents the maker session so the maker can read their own queued listing', async () => {
        let sentAuthorization: string | null = null
        let sawSignal: unknown = undefined
        await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            makerSession: 'maker-key-123',
            fetchImpl: (async (_url: string, init?: RequestInit) => {
                const headers = (init?.headers ?? {}) as Record<string, string>
                sentAuthorization = headers.authorization ?? null
                sawSignal = init?.signal
                return jsonResponse({ slug: 'acme-notes', status: 'queued' })
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(sentAuthorization, 'Bearer maker-key-123')
        assert.ok(sawSignal instanceof AbortSignal, 'fetchListing passes an abort signal so a hung fetch cannot strand the loading shell')
    })

    it('sends no authorization header when the browser holds no key', async () => {
        let sawAuthorization = false
        await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async (_url: string, init?: RequestInit) => {
                const headers = (init?.headers ?? {}) as Record<string, string>
                sawAuthorization = 'authorization' in headers
                return jsonResponse({ slug: 'acme-notes', status: 'approved' })
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(sawAuthorization, false)
    })
})

// The badge tone is the listing's own status. The page used to pass the transport result ('ok'),
// so an approved listing rendered as a warning — the one thing a maker most needs to read right.
describe('badgeVariant', () => {
    it('paints an approved listing success and a rejection danger', () => {
        assert.strictEqual(badgeVariant('approved'), 'success')
        assert.strictEqual(badgeVariant('rejected'), 'danger')
    })

    it('keeps in-flight states informational and unknown neutral', () => {
        assert.strictEqual(badgeVariant('queued'), 'info')
        assert.strictEqual(badgeVariant('changes_requested'), 'warning')
        assert.strictEqual(badgeVariant('ok'), 'warning')
        assert.strictEqual(badgeVariant(''), 'warning')
    })
})

describe('review feedback parsing and edit eligibility', () => {
    it('parses reviewReason and reviewedAt when returned to the maker', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            makerSession: 'maker-key-123',
            fetchImpl: (async () =>
                jsonResponse({
                    slug: 'acme-notes',
                    name: 'Acme Notes',
                    tagline: 'Fast local-first notes',
                    slotDate: '2027-01-12',
                    status: 'changes_requested',
                    reviewReason: '  Add a direct demo link.  ',
                    reviewedAt: '2026-12-11T10:30:00.000Z',
                })) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'ok')
        if (outcome.state !== 'ok') return
        assert.strictEqual(outcome.listing.reviewReason, 'Add a direct demo link.')
        assert.strictEqual(outcome.listing.reviewedAt, '2026-12-11T10:30:00.000Z')
    })

    it('normalizes missing or blank reviewReason and reviewedAt to null', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () =>
                jsonResponse({
                    slug: 'acme-notes',
                    status: 'approved',
                    reviewReason: '   ',
                    reviewedAt: '',
                })) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'ok')
        if (outcome.state !== 'ok') return
        assert.strictEqual(outcome.listing.reviewReason, null)
        assert.strictEqual(outcome.listing.reviewedAt, null)
    })

    it('allows editing only with a maker session when queued or changes_requested', () => {
        assert.strictEqual(canEditListing('queued', true), true)
        assert.strictEqual(canEditListing('changes_requested', true), true)
        assert.strictEqual(canEditListing('approved', true), false)
        assert.strictEqual(canEditListing('rejected', true), false)
        assert.strictEqual(canEditListing('unknown', true), false)
        assert.strictEqual(canEditListing('queued', false), false)
        assert.strictEqual(canEditListing('changes_requested', false), false)
    })

    it('formats valid ISO review timestamps and ignores invalid ones', () => {
        assert.strictEqual(formatReviewedDate('2026-12-11T10:30:00.000Z'), 'Dec 11, 2026')
        assert.strictEqual(formatReviewedDate('not-a-date'), null)
        assert.strictEqual(formatReviewedDate(null), null)
    })
})
