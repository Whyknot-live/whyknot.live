import { describe, it } from 'node:test'
import assert from 'node:assert'

describe('API method handling', () => {
    // Importing the whole app module is the slow part, and on a loaded build box it has been seen
    // to cross the five-second default. The assertion is about routing, not speed, so the budget
    // is explicit rather than the box's luck.
    it('returns 405 for registered paths, 404 for unknown paths and preserves preflight', { timeout: 30_000 }, async () => {
        const fixtures = {
            NODE_ENV: 'test',
            MONGODB_URI: 'mongodb://127.0.0.1:1',
            MONGODB_DB: 'whyknot_method_fixture',
            ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
            ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
        }
        const saved = new Map(Object.keys(fixtures).map((key) => [key, process.env[key]]))
        try {
            Object.assign(process.env, fixtures)
            const { app } = await import('../index')
            const wrong = await app.request('/api/submit')
            assert.strictEqual(wrong.status, 405)
            assert.strictEqual(wrong.headers.get('Allow'), 'POST')
            assert.deepStrictEqual(await wrong.json(), { error: 'method_not_allowed' })
            assert.strictEqual((await app.request('/api/does-not-exist')).status, 404)
            assert.strictEqual((await app.request('/api/submissions/fixture', { method: 'DELETE' })).status, 405)
            assert.strictEqual((await app.request('/api/payments/config')).status, 200)
            const preflight = await app.request('/api/submit', {
                method: 'OPTIONS',
                headers: { Origin: 'https://www.whyknot.live', 'Access-Control-Request-Method': 'POST' },
            })
            assert.strictEqual(preflight.status, 204)
            assert.strictEqual(preflight.headers.get('Access-Control-Allow-Origin'), 'https://www.whyknot.live')
            // Taking a vote back is a DELETE from the site's own pages.
            const takeBack = await app.request('/api/launches/fixture/vote', {
                method: 'OPTIONS',
                headers: { Origin: 'https://www.whyknot.live', 'Access-Control-Request-Method': 'DELETE' },
            })
            assert.match(takeBack.headers.get('Access-Control-Allow-Methods') ?? '', /DELETE/)
        } finally {
            for (const [key, value] of saved) {
                if (value === undefined) delete process.env[key]
                else process.env[key] = value
            }
        }
    })
})
