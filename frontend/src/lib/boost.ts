/**
 * One vote, from the browser: cast it, take it back, or read which launches have yours.
 *
 * The count this returns is the **server's** count, never the local number plus one, so a refresh
 * and the number on screen agree. A double tap answers 200 with `created:false` and the same count.
 *
 * The token travels in the `Authorization` header and nowhere else: never a query string, never a
 * cookie, never a body field, so it cannot leak through a referrer or a log line.
 */

/** What the server refuses with, and what the button then says. */
export const VOTE_REFUSALS: Record<string, string> = {
    own_launch: 'This is your own launch, so you cannot vote for it.',
    voting_closed: 'Voting on this launch has closed. The count stays as it is.',
    voting_not_open: 'Voting opens on launch day.',
    daily_limit: 'You have used all of today’s votes. You can vote again after 00:00 UTC.',
    vote_removed: 'An editor removed your vote on this launch, so it cannot be cast again.',
}

export type BoostResult =
    | { kind: 'ok'; votes: number; created: boolean }
    | { kind: 'refused'; message: string }
    | { kind: 'unauthorized' }
    | { kind: 'not_found' }
    | { kind: 'unavailable' }
    | { kind: 'unconfigured' }
    | { kind: 'failed'; status: number }

export interface BoostInput {
    apiBase: string
    slug: string
    token: string
    /** Take the vote back instead of casting it. */
    takeBack?: boolean
    fetchImpl?: typeof fetch
}

const apiUrl = (apiBase: string, path: string) => `${apiBase.trim().replace(/\/+$/, '')}/api${path}`

export function boostUrl(apiBase: string, slug: string): string {
    return apiUrl(apiBase, `/launches/${encodeURIComponent(slug)}/vote`)
}

/** A count the board can print: a non-negative integer. Anything else is a broken answer. */
function servedCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

export async function boostLaunch(input: BoostInput): Promise<BoostResult> {
    const base = input.apiBase.trim()
    if (!base) return { kind: 'unconfigured' }
    if (!input.token) return { kind: 'unauthorized' }

    const doFetch = input.fetchImpl ?? fetch

    let response: Response
    try {
        response = await doFetch(boostUrl(base, input.slug), {
            method: input.takeBack ? 'DELETE' : 'POST',
            headers: { Authorization: `Bearer ${input.token}` },
        })
    } catch {
        return { kind: 'failed', status: 0 }
    }

    if (response.status === 401) return { kind: 'unauthorized' }
    if (response.status === 404) return { kind: 'not_found' }
    if (response.status === 503) return { kind: 'unavailable' }

    let body: { votes?: unknown; created?: unknown; error?: unknown } | null
    try {
        body = (await response.json()) as typeof body
    } catch {
        return { kind: 'failed', status: response.status }
    }
    const refusal = VOTE_REFUSALS[String(body?.error)]
    if (refusal) return { kind: 'refused', message: refusal }
    if (!response.ok) return { kind: 'failed', status: response.status }

    const votes = servedCount(body?.votes)
    if (votes === null) return { kind: 'failed', status: response.status }
    return { kind: 'ok', votes, created: body?.created === true }
}

/** Today's counts by launch, because a page shows the ones from when it was built. */
export async function liveCounts(input: { apiBase: string; fetchImpl?: typeof fetch }): Promise<Map<string, number>> {
    const counts = new Map<string, number>()
    if (!input.apiBase.trim()) return counts
    try {
        const response = await (input.fetchImpl ?? fetch)(apiUrl(input.apiBase, '/launches?limit=60'))
        const body = response.ok ? ((await response.json()) as { launches?: unknown }) : null
        for (const row of Array.isArray(body?.launches) ? body.launches : []) {
            const votes = servedCount(row?.votes)
            if (typeof row?.slug === 'string' && votes !== null) counts.set(row.slug, votes)
        }
    } catch {
        // The page keeps the counts it was built with.
    }
    return counts
}

/** The launches this account has a vote on. Empty when it cannot be read: the button then casts,
 *  and the server answers that the vote is already there. */
export async function myVotes(input: { apiBase: string; token: string; fetchImpl?: typeof fetch }): Promise<Set<string>> {
    if (!input.apiBase.trim() || !input.token) return new Set()
    try {
        const response = await (input.fetchImpl ?? fetch)(apiUrl(input.apiBase, '/votes/mine'), {
            headers: { Authorization: `Bearer ${input.token}` },
        })
        const body = response.ok ? ((await response.json()) as { slugs?: unknown }) : null
        return new Set(Array.isArray(body?.slugs) ? body.slugs.filter((slug) => typeof slug === 'string') : [])
    } catch {
        return new Set()
    }
}
