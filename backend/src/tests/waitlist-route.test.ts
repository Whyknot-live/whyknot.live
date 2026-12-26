import { beforeEach, describe, it } from 'node:test'
import { resetLocalRateLimiter } from '../utils/rate-limit'
import assert from 'node:assert/strict'
import { createWaitlistRouter, type WaitlistDb } from '../routes/waitlist'

const BASE_FIXTURES: Record<string, string> = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_waitlist_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
}

async function withEnv(
    overrides: Record<string, string | undefined>,
    run: () => Promise<void>
): Promise<void> {
    const merged: Record<string, string | undefined> = { ...BASE_FIXTURES, ...overrides }
    const keys = Object.keys(merged)
    const saved = new Map(keys.map((key) => [key, process.env[key]]))
    for (const [key, value] of Object.entries(merged)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
    try {
        await run()
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

interface FakeWaitlistDb extends WaitlistDb {
    inserted: Array<Record<string, unknown>>
}

function fakeDb(options: {
    onInsert?: (doc: Record<string, unknown>) => Promise<{ insertedId: { toString(): string } }>
    count?: () => Promise<number>
} = {}): FakeWaitlistDb {
    const inserted: Array<Record<string, unknown>> = []
    return {
        inserted,
        collection: () => ({
            insertOne: async (doc) => {
                if (options.onInsert) {
                    return options.onInsert(doc)
                }
                inserted.push(doc)
                return { insertedId: `id-${inserted.length}` }
            },
            countDocuments: async () => (options.count ? options.count() : inserted.length),
        }),
    }
}

function postWaitlist(
    router: ReturnType<typeof createWaitlistRouter>,
    body: unknown,
    headers: Record<string, string> = {}
) {
    return router.request('/waitlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    })
}

// One limiter serves every route, so each case starts with no counted requests.
beforeEach(resetLocalRateLimiter)

describe('POST /waitlist', () => {
    it('accepts a valid signup, stores document, sets rate-limit headers, and triggers welcome email', async () => {
        await withEnv({ USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            const db = fakeDb()
            const emailed: Array<{ email: string; position?: number }> = []
            const nowMs = Date.parse('2026-12-15T12:00:00.000Z')
            const router = createWaitlistRouter({
                db: async () => db,
                sendWelcomeEmail: (email, position) => {
                    emailed.push({ email, position })
                },
                now: () => nowMs,
            })

            const res = await postWaitlist(router, {
                email: 'founder@example.com',
                interests: ['launches', 'deals'],
                timestamp: '2026-12-15T11:59:00.000Z',
                type: 'early-access',
            })

            assert.equal(res.status, 200)
            assert.equal(res.headers.get('X-RateLimit-Limit'), '10')
            assert.equal(res.headers.get('X-RateLimit-Remaining'), '9')
            assert.equal(res.headers.get('X-RateLimit-Reset'), String(nowMs + 60_000))

            const json = (await res.json()) as { ok: boolean; id: string; position: number }
            assert.deepEqual(json, { ok: true, id: 'id-1', position: 1 })

            assert.equal(db.inserted.length, 1)
            assert.equal(db.inserted[0].email, 'founder@example.com')
            assert.deepEqual(db.inserted[0].interests, ['launches', 'deals'])
            assert.equal(db.inserted[0].type, 'early-access')
            assert.equal((db.inserted[0].createdAt as Date).toISOString(), '2026-12-15T12:00:00.000Z')
            assert.equal((db.inserted[0].submittedAt as Date).toISOString(), '2026-12-15T11:59:00.000Z')
            assert.deepEqual(emailed, [{ email: 'founder@example.com', position: 1 }])
        })
    })

    it('rejects an invalid email with 400', async () => {
        await withEnv({ USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            const db = fakeDb()
            const router = createWaitlistRouter({
                db: async () => db,
                sendWelcomeEmail: () => {},
            })

            const res = await postWaitlist(router, { email: 'not-an-email' })
            assert.equal(res.status, 400)
            assert.deepEqual(await res.json(), { error: 'invalid_email' })
            assert.equal(db.inserted.length, 0)
        })
    })

    it('rejects an invalid timestamp with 400', async () => {
        await withEnv({ USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            const db = fakeDb()
            const router = createWaitlistRouter({
                db: async () => db,
                sendWelcomeEmail: () => {},
            })

            const res = await postWaitlist(router, {
                email: 'founder@example.com',
                timestamp: 'not-a-real-date',
            })
            assert.equal(res.status, 400)
            assert.deepEqual(await res.json(), { error: 'invalid_timestamp' })
            assert.equal(db.inserted.length, 0)
        })
    })

    it('returns 409 on duplicate email (Mongo error code 11000)', async () => {
        await withEnv({ USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            const db = fakeDb({
                onInsert: async () => {
                    const err = Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
                    throw err
                },
            })
            const router = createWaitlistRouter({
                db: async () => db,
                sendWelcomeEmail: () => {},
            })

            const res = await postWaitlist(router, { email: 'dup@example.com' })
            assert.equal(res.status, 409)
            assert.deepEqual(await res.json(), { error: 'already_exists' })
        })
    })

    it('rejects an oversized payload (> 16KB) with 413', async () => {
        await withEnv({ USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            const db = fakeDb()
            const router = createWaitlistRouter({
                db: async () => db,
                sendWelcomeEmail: () => {},
            })

            const oversized = JSON.stringify({
                email: 'founder@example.com',
                padding: 'x'.repeat(17 * 1024),
            })
            const res = await postWaitlist(router, oversized)
            assert.equal(res.status, 413)
            assert.equal(db.inserted.length, 0)
        })
    })

    it('enforces Redis rate limit with 429 and X-RateLimit headers', async () => {
        await withEnv(
            { USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://127.0.0.1:6379' },
            async () => {
                const db = fakeDb()
                const resetAt = Date.parse('2026-12-15T12:01:00.000Z')
                const router = createWaitlistRouter({
                    db: async () => db,
                    redisRateLimit: async () => ({
                        allowed: false,
                        remaining: 0,
                        resetAt,
                    }),
                    sendWelcomeEmail: () => {},
                })

                const res = await postWaitlist(router, { email: 'blocked@example.com' })
                assert.equal(res.status, 429)
                assert.deepEqual(await res.json(), { error: 'rate_limited' })
                assert.equal(res.headers.get('X-RateLimit-Limit'), '10')
                assert.equal(res.headers.get('X-RateLimit-Remaining'), '0')
                assert.equal(res.headers.get('X-RateLimit-Reset'), String(resetAt))
                assert.equal(db.inserted.length, 0)
            }
        )
    })

    it('falls back to local in-memory throttling and returns 429 after 10 requests during a Redis outage', async () => {
        await withEnv(
            { USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://127.0.0.1:6379' },
            async () => {
                const db = fakeDb()
                const nowMs = Date.parse('2026-12-15T12:00:00.000Z')
                const router = createWaitlistRouter({
                    db: async () => db,
                    redisRateLimit: async () => {
                        throw new Error('Redis connection refused')
                    },
                    sendWelcomeEmail: () => {},
                    now: () => nowMs,
                })

                for (let i = 1; i <= 10; i++) {
                    const res = await postWaitlist(router, { email: `user${i}@example.com` })
                    assert.equal(res.status, 200, `request ${i} should succeed`)
                    assert.equal(res.headers.get('X-RateLimit-Limit'), '10')
                    assert.equal(res.headers.get('X-RateLimit-Remaining'), String(10 - i))
                    assert.equal(res.headers.get('X-RateLimit-Reset'), String(nowMs + 60_000))
                }

                const blocked = await postWaitlist(router, { email: 'user11@example.com' })
                assert.equal(blocked.status, 429)
                assert.deepEqual(await blocked.json(), { error: 'rate_limited' })
                assert.equal(blocked.headers.get('X-RateLimit-Limit'), '10')
                assert.equal(blocked.headers.get('X-RateLimit-Remaining'), '0')
                assert.equal(blocked.headers.get('X-RateLimit-Reset'), String(nowMs + 60_000))
                assert.equal(db.inserted.length, 10)
            }
        )
    })

    it('returns 500 on unexpected database errors', async () => {
        await withEnv({ USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            const db = fakeDb({
                onInsert: async () => {
                    throw new Error('Mongo write concern failed')
                },
            })
            const router = createWaitlistRouter({
                db: async () => db,
                sendWelcomeEmail: () => {},
            })

            const res = await postWaitlist(router, { email: 'boom@example.com' })
            assert.equal(res.status, 500)
            assert.deepEqual(await res.json(), { error: 'server_error' })
        })
    })
})
