import { describe, it } from 'node:test'
import assert from 'node:assert'
import { VOTE_REFUSALS, boostLaunch, boostUrl, liveCounts, myVotes } from './boost'

type Call = { url: string; init?: RequestInit }

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function recorder(response: () => Response): { fetchImpl: typeof fetch; calls: Call[] } {
    const calls: Call[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return response()
    }) as unknown as typeof fetch
    return { fetchImpl, calls }
}

describe('boost url', () => {
    it('trims trailing slashes and keeps the api prefix', () => {
        assert.strictEqual(
            boostUrl('https://api.example.com//', 'acme'),
            'https://api.example.com/api/launches/acme/vote'
        )
    })

    it('encodes the slug so a crafted one cannot add a path segment', () => {
        assert.strictEqual(
            boostUrl('https://api.example.com', 'a/b?c'),
            'https://api.example.com/api/launches/a%2Fb%3Fc/vote'
        )
    })
})

describe('boost launch', () => {
    it('returns the count the server served, not a local increment', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, votes: 31, created: true }))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
        assert.deepStrictEqual(result, { kind: 'ok', votes: 31, created: true })
        assert.strictEqual(calls.length, 1)
    })

    it('sends the token only in the Authorization header', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ votes: 1, created: true }))
        await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 'secret-token', fetchImpl })
        const [call] = calls
        assert.ok(!call.url.includes('secret-token'))
        assert.deepStrictEqual(call.init?.headers, { Authorization: 'Bearer secret-token' })
        assert.strictEqual(call.init?.method, 'POST')
    })

    it('treats the double-tap answer as success with the same count', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({ votes: 7, created: false }))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
        assert.deepStrictEqual(result, { kind: 'ok', votes: 7, created: false })
    })

    it('takes a vote back with DELETE and shows the lower count', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, votes: 6, takenBack: true }))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', takeBack: true, fetchImpl })
        assert.strictEqual(calls[0].init?.method, 'DELETE')
        assert.deepStrictEqual(result, { kind: 'ok', votes: 6, created: false })
    })

    it('says why the server refused, in words, for every reason it gives', async () => {
        for (const [error, status] of [['own_launch', 403], ['voting_closed', 409], ['voting_not_open', 409], ['daily_limit', 429], ['vote_removed', 403]] as const) {
            const { fetchImpl } = recorder(() => jsonResponse({ error }, status))
            const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
            assert.deepStrictEqual(result, { kind: 'refused', message: VOTE_REFUSALS[error] })
        }
    })

    it('maps 401 to unauthorized', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({ error: 'unauthorized' }, 401))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
        assert.strictEqual(result.kind, 'unauthorized')
    })

    it('maps 404 and 503 to their own answers', async () => {
        const missing = await boostLaunch({
            apiBase: 'https://api.example.com',
            slug: 'acme',
            token: 't1',
            fetchImpl: recorder(() => jsonResponse({ error: 'not_found' }, 404)).fetchImpl,
        })
        const busy = await boostLaunch({
            apiBase: 'https://api.example.com',
            slug: 'acme',
            token: 't1',
            fetchImpl: recorder(() => jsonResponse({ error: 'voting_unavailable' }, 503)).fetchImpl,
        })
        assert.strictEqual(missing.kind, 'not_found')
        assert.strictEqual(busy.kind, 'unavailable')
    })

    it('reports a network failure without throwing', async () => {
        const fetchImpl = (async () => {
            throw new Error('offline')
        }) as unknown as typeof fetch
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
        assert.deepStrictEqual(result, { kind: 'failed', status: 0 })
    })

    it('refuses to render a body whose count is not a count', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({ votes: '31', created: true }))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
        assert.deepStrictEqual(result, { kind: 'failed', status: 200 })
    })

    it('refuses a negative count', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({ votes: -1, created: true }))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: 't1', fetchImpl })
        assert.deepStrictEqual(result, { kind: 'failed', status: 200 })
    })

    it('says so plainly when no API base is configured, before any request', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ votes: 1 }))
        const result = await boostLaunch({ apiBase: '  ', slug: 'acme', token: 't1', fetchImpl })
        assert.deepStrictEqual(result, { kind: 'unconfigured' })
        assert.strictEqual(calls.length, 0)
    })

    it('does not call the network with an empty token', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ votes: 1 }))
        const result = await boostLaunch({ apiBase: 'https://api.example.com', slug: 'acme', token: '', fetchImpl })
        assert.strictEqual(result.kind, 'unauthorized')
        assert.strictEqual(calls.length, 0)
    })
})

describe('live counts', () => {
    it('keeps only real counts, and none when the list cannot be read', async () => {
        const good = recorder(() => jsonResponse({ launches: [{ slug: 'acme', votes: 7 }, { slug: 'odd', votes: '9' }, null] }))
        assert.deepStrictEqual([...(await liveCounts({ apiBase: 'https://api.example.com', fetchImpl: good.fetchImpl }))], [['acme', 7]])
        const bad = recorder(() => jsonResponse({}, 500))
        assert.strictEqual((await liveCounts({ apiBase: 'https://api.example.com', fetchImpl: bad.fetchImpl })).size, 0)
    })
})

describe('my votes', () => {
    it('reads the launches that have this account’s vote, and none when it cannot', async () => {
        const good = recorder(() => jsonResponse({ slugs: ['acme', 7] }))
        assert.deepStrictEqual([...(await myVotes({ apiBase: 'https://api.example.com/', token: 't1', fetchImpl: good.fetchImpl }))], ['acme'])
        assert.strictEqual(good.calls[0].url, 'https://api.example.com/api/votes/mine')
        const bad = recorder(() => jsonResponse({ error: 'server_error' }, 500))
        assert.strictEqual((await myVotes({ apiBase: 'https://api.example.com', token: 't1', fetchImpl: bad.fetchImpl })).size, 0)
        assert.strictEqual((await myVotes({ apiBase: 'https://api.example.com', token: '', fetchImpl: bad.fetchImpl })).size, 0)
        assert.strictEqual(bad.calls.length, 1)
    })
})
