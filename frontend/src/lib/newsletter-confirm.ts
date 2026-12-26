/**
 * /newsletter/confirm — the page the confirmation email links to
 * (`backend/src/routes/newsletter.ts:215` mails `${siteBase}/newsletter/confirm?token=…`).
 *
 * The token is the credential: the GET route behind the API confirms when it matches a
 * subscriber whose status is still `pending`, and answers `already: true` on a second visit.
 * Nothing here decides the truth by itself — every outcome is read from the API response, so
 * the page cannot tell a reader they are subscribed when the server did not say so.
 */

export type ConfirmState =
    | 'confirmed'
    | 'already'
    | 'invalid'
    | 'missing'
    | 'server_error'
    | 'network_error'

export interface ConfirmCopy {
    title: string
    body: string
    actionHref: string
    actionLabel: string
}

export interface ConfirmOutcome {
    state: ConfirmState
    copy: ConfirmCopy
}

const COPY: Record<ConfirmState, ConfirmCopy> = {
    confirmed: {
        title: 'You are subscribed',
        body: 'The next Sunday roundup arrives by email. Your address is only used for the newsletter.',
        actionHref: '/newsletter/',
        actionLabel: 'Read the archive',
    },
    already: {
        title: 'Already confirmed',
        body: 'This address is on the list. Nothing else is needed.',
        actionHref: '/newsletter/',
        actionLabel: 'Read the archive',
    },
    invalid: {
        title: 'This link is no longer valid',
        body: 'Confirmation links work once. Enter your address again to get a fresh one.',
        actionHref: '/newsletter/#subscribe',
        actionLabel: 'Subscribe again',
    },
    missing: {
        title: 'This link is incomplete',
        body: 'The confirmation link needs its token. Use the button in the email, or subscribe again.',
        actionHref: '/newsletter/#subscribe',
        actionLabel: 'Subscribe again',
    },
    server_error: {
        title: 'We could not confirm that just now',
        body: 'The newsletter service did not answer. The link still works, so try again in a moment.',
        actionHref: '',
        actionLabel: '',
    },
    network_error: {
        title: 'We could not reach the server',
        body: 'Check your connection and open the link again.',
        actionHref: '',
        actionLabel: '',
    },
}

export function readConfirmToken(search: string): string | null {
    const token = new URLSearchParams(search).get('token')
    if (!token) return null
    const trimmed = token.trim()
    return trimmed.length > 0 ? trimmed : null
}

/** Map one API answer to the page state. `body` is whatever JSON the route returned, if any. */
export function describeConfirmResponse(status: number, body: unknown): ConfirmOutcome {
    const data = (body ?? {}) as { ok?: unknown; already?: unknown; error?: unknown }
    if (status >= 200 && status < 300 && data.ok === true) {
        const state: ConfirmState = data.already === true ? 'already' : 'confirmed'
        return { state, copy: COPY[state] }
    }
    if (status === 404) return { state: 'invalid', copy: COPY.invalid }
    if (status === 400) return { state: 'missing', copy: COPY.missing }
    return { state: 'server_error', copy: COPY.server_error }
}

export interface ConfirmDeps {
    apiBase: string
    fetchImpl?: typeof fetch
}

/**
 * Ask the API to confirm the token. A network failure is its own state: the reader is never told
 * they are subscribed because a request failed, and never told the link is dead because the
 * network was.
 */
export async function confirmNewsletter(token: string | null, deps: ConfirmDeps): Promise<ConfirmOutcome> {
    if (!token) return { state: 'missing', copy: COPY.missing }
    const doFetch = deps.fetchImpl ?? fetch
    const url = `${deps.apiBase.replace(/\/+$/, '')}/api/newsletter/confirm?token=${encodeURIComponent(token)}`
    try {
        const res = await doFetch(url, { headers: { accept: 'application/json' } })
        let body: unknown = null
        try {
            body = await res.json()
        } catch {
            body = null
        }
        return describeConfirmResponse(res.status, body)
    } catch {
        return { state: 'network_error', copy: COPY.network_error }
    }
}
