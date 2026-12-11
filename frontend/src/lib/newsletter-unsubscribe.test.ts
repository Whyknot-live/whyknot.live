import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    describeUnsubscribeResponse,
    readUnsubscribeToken,
    unsubscribeNewsletter,
} from './newsletter-unsubscribe'

describe('readUnsubscribeToken', () => {
    it('reads the token from the query string', () => {
        assert.strictEqual(readUnsubscribeToken('?token=abc123'), 'abc123')
    })

    it('reads it when other parameters come first', () => {
        assert.strictEqual(readUnsubscribeToken('?utm_source=email&token=abc123'), 'abc123')
    })

    it('returns null when the token is absent or blank', () => {
        assert.strictEqual(readUnsubscribeToken(''), null)
        assert.strictEqual(readUnsubscribeToken('?utm_source=email'), null)
        assert.strictEqual(readUnsubscribeToken('?token='), null)
        assert.strictEqual(readUnsubscribeToken('?token=%20%20'), null)
    })
})

describe('describeUnsubscribeResponse', () => {
    it('maps 200 ok to unsubscribed and already: true to already', () => {
        assert.strictEqual(describeUnsubscribeResponse(200, { ok: true }).state, 'unsubscribed')
        assert.strictEqual(describeUnsubscribeResponse(200, { ok: true, already: true }).state, 'already')
    })

    it('maps 404 to invalid and 400 to missing', () => {
        assert.strictEqual(describeUnsubscribeResponse(404, { error: 'invalid_token' }).state, 'invalid')
        assert.strictEqual(describeUnsubscribeResponse(400, { error: 'missing_token' }).state, 'missing')
    })

    it('never claims unsubscribed on a 200 without ok or on 500', () => {
        assert.strictEqual(describeUnsubscribeResponse(200, { error: 'server_error' }).state, 'server_error')
        assert.strictEqual(describeUnsubscribeResponse(200, null).state, 'server_error')
        assert.strictEqual(describeUnsubscribeResponse(500, { error: 'server_error' }).state, 'server_error')
    })
})

describe('unsubscribeNewsletter', () => {
    it('calls GET /api/newsletter/unsubscribe with encoded token', async () => {
        const seen: string[] = []
        const outcome = await unsubscribeNewsletter('a b&c', {
            apiBase: 'https://api.example.test/',
            fetchImpl: (async (url: string) => {
                seen.push(url)
                return new Response(JSON.stringify({ ok: true }), { status: 200 })
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'unsubscribed')
        assert.deepStrictEqual(seen, ['https://api.example.test/api/newsletter/unsubscribe?token=a%20b%26c'])
    })

    it('never calls the API without a token', async () => {
        let called = false
        const outcome = await unsubscribeNewsletter(null, {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => {
                called = true
                return new Response('{}', { status: 200 })
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'missing')
        assert.strictEqual(called, false)
    })

    it('reports a dropped connection as network_error', async () => {
        const outcome = await unsubscribeNewsletter('tok123', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => {
                throw new Error('fetch failed')
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'network_error')
    })

    it('survives a non-JSON 502 response', async () => {
        const outcome = await unsubscribeNewsletter('tok123', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => new Response('<html>502</html>', { status: 502 })) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'server_error')
    })
})
