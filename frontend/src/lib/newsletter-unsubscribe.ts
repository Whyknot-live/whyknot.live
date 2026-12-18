/**
 * /newsletter/unsubscribe — the page the Sunday roundup email links to
 * (`backend/src/jobs/send-newsletter.ts` mails `${siteBase}/newsletter/unsubscribe?token=...`).
 *
 * The HMAC token is the credential: the GET route behind the API verifies the token and
 * marks the subscriber `unsubscribed`, answering `already: true` on a repeat visit.
 * Nothing here decides the truth by itself — every outcome is read from the API response.
 */

export type UnsubscribeState =
    | 'unsubscribed'
    | 'already'
    | 'invalid'
    | 'missing'
    | 'server_error'
    | 'network_error'

export interface UnsubscribeCopy {
    headline: string
    title: string
    body: string
}

export interface UnsubscribeOutcome {
    state: UnsubscribeState
    copy: UnsubscribeCopy
}

const COPY: Record<UnsubscribeState, UnsubscribeCopy> = {
    unsubscribed: {
        headline: 'You are unsubscribed',
        title: 'No more Sunday roundups',
        body: 'Your address has been removed from the WhyKnot 5-3-1 list. No login was required.',
    },
    already: {
        headline: 'Already unsubscribed',
        title: 'No more Sunday roundups',
        body: 'This address is already off the WhyKnot 5-3-1 list. Nothing else is needed.',
    },
    invalid: {
        headline: 'Unsubscribe link not recognized',
        title: 'This link is no longer valid',
        body: 'We could not match this unsubscribe link. Use the link from a recent Sunday roundup, or write to hello@whyknot.live.',
    },
    missing: {
        headline: 'Unsubscribe link incomplete',
        title: 'This link is missing its token',
        body: 'Open the unsubscribe link directly from your Sunday roundup email to opt out in one click.',
    },
    server_error: {
        headline: 'Could not unsubscribe just now',
        title: 'The newsletter service did not answer',
        body: 'Your link still works. Reload this page in a moment to finish opting out.',
    },
    network_error: {
        headline: 'Could not reach the server',
        title: 'Connection interrupted',
        body: 'Check your connection and open the unsubscribe link again.',
    },
}

export function readUnsubscribeToken(search: string): string | null {
    const token = new URLSearchParams(search).get('token')
    if (!token) return null
    const trimmed = token.trim()
    return trimmed.length > 0 ? trimmed : null
}

/** Map one API answer to the page state. `body` is whatever JSON the route returned, if any. */
export function describeUnsubscribeResponse(status: number, body: unknown): UnsubscribeOutcome {
    const data = (body ?? {}) as { ok?: unknown; already?: unknown; error?: unknown }
    if (status >= 200 && status < 300 && data.ok === true) {
        const state: UnsubscribeState = data.already === true ? 'already' : 'unsubscribed'
        return { state, copy: COPY[state] }
    }
    if (status === 404) return { state: 'invalid', copy: COPY.invalid }
    if (status === 400) return { state: 'missing', copy: COPY.missing }
    return { state: 'server_error', copy: COPY.server_error }
}

export interface UnsubscribeDeps {
    apiBase: string
    fetchImpl?: typeof fetch
}

/**
 * Ask the API to unsubscribe the token. A network failure is its own state: the reader is never
 * told they are unsubscribed because a request failed, and never told the link is dead because
 * the network was.
 */
export async function unsubscribeNewsletter(token: string | null, deps: UnsubscribeDeps): Promise<UnsubscribeOutcome> {
    if (!token) return { state: 'missing', copy: COPY.missing }
    const doFetch = deps.fetchImpl ?? fetch
    const url = `${deps.apiBase.replace(/\/+$/, '')}/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`
    try {
        const res = await doFetch(url, { headers: { accept: 'application/json' } })
        let body: unknown = null
        try {
            body = await res.json()
        } catch {
            body = null
        }
        return describeUnsubscribeResponse(res.status, body)
    } catch {
        return { state: 'network_error', copy: COPY.network_error }
    }
}
