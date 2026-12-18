import { describe, it } from 'node:test'
import assert from 'node:assert'
import { Hono } from 'hono'
import { rateLimitMiddleware, type RateLimitOptions } from '../middleware/security'
import waitlistRouter from '../routes/waitlist'
import newsletterRouter from '../routes/newsletter'
import { createClaimRouter } from '../routes/claim'
import sponsorRouter from '../routes/sponsor'
import scrapeRouter from '../routes/scrape'
import submitRouter from '../routes/submit'
import { createScreenerRouter } from '../routes/screener'

function withEnv(overrides: Record<string, string | undefined>, run: () => Promise<void>) {
    const saved = { ...process.env }
    Object.assign(process.env, overrides)
    for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key]
    }
    return run().finally(() => {
        for (const key of Object.keys(process.env)) {
            if (!(key in saved)) delete process.env[key]
        }
        for (const [key, value] of Object.entries(saved)) {
            if (value !== undefined) process.env[key] = value
        }
    })
}

function createTestApp(options: RateLimitOptions) {
    const app = new Hono()
    app.post('/test', rateLimitMiddleware(options), (c) => c.json({ ok: true }))
    return app
}

function assertRateLimitHeaders(res: Response, expectedLimit: number, expectedRemaining: number) {
    assert.strictEqual(res.headers.get('X-RateLimit-Limit'), String(expectedLimit))
    assert.strictEqual(res.headers.get('X-RateLimit-Remaining'), String(expectedRemaining))
    const reset = Number(res.headers.get('X-RateLimit-Reset'))
    assert.ok(Number.isFinite(reset) && reset > Date.now() - 1000, 'X-RateLimit-Reset should be a valid timestamp')
}

describe('rateLimitMiddleware unit behavior', () => {
    it('supports redisMode: auto and default retryAfter 429 payload', async () => {
        const calls: Array<{ url?: string; key: string; max?: number; window?: number }> = []
        const app = createTestApp({
            maxRequests: 2,
            windowSeconds: 60,
            keyPrefix: 'payments-verify',
            redisMode: 'auto',
            connectRedisFn: (async (url?: string) => {
                calls.push({ url, key: '', max: 0, window: 0 })
                return {} as never
            }) as RateLimitOptions['connectRedisFn'],
            rateLimitCheckFn: async (key, max, window) => {
                calls[calls.length - 1] = { ...calls[calls.length - 1], key, max, window }
                const count = calls.length
                return {
                    allowed: count <= 2,
                    remaining: Math.max(0, 2 - count),
                    resetAt: Date.now() + 60_000,
                }
            },
        })

        await withEnv({ TRUST_PROXY_FORWARDED: '1', REDIS_URL: 'redis://fixture:6379', USE_REDIS_RATE_LIMIT: undefined }, async () => {
            for (let i = 0; i < 2; i++) {
                const res = await app.request('/test', {
                    method: 'POST',
                    headers: { 'x-forwarded-for': '203.0.113.10' },
                })
                assert.strictEqual(res.status, 200)
                assertRateLimitHeaders(res, 2, 1 - i)
            }

            const blocked = await app.request('/test', {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.10' },
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 2, 0)
            const body = (await blocked.json()) as { error: string; message: string; retryAfter: number }
            assert.strictEqual(body.error, 'rate_limited')
            assert.strictEqual(body.message, 'Too many requests, please try again later')
            assert.strictEqual(typeof body.retryAfter, 'number')
            assert.strictEqual(calls.length, 3)
            assert.strictEqual(calls[0].key, 'payments-verify:203.0.113.10')
        })
    })

    it('respects redisMode: flag (skips Redis unless USE_REDIS_RATE_LIMIT=1)', async () => {
        const redisKeys: string[] = []
        const app = createTestApp({
            maxRequests: 2,
            windowSeconds: 60,
            keyPrefix: 'waitlist',
            redisMode: 'flag',
            redisKeyPrefix: '',
            buildErrorBody: () => ({ error: 'rate_limited' }),
            connectRedisFn: (async () => ({}) as never) as RateLimitOptions['connectRedisFn'],
            rateLimitCheckFn: async (key) => {
                redisKeys.push(key)
                return { allowed: true, remaining: 1, resetAt: Date.now() + 60_000 }
            },
        })

        // Flag not set -> should use in-memory, never Redis
        await withEnv({ TRUST_PROXY_FORWARDED: '1', REDIS_URL: 'redis://fixture:6379', USE_REDIS_RATE_LIMIT: '0' }, async () => {
            const res = await app.request('/test', {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.20' },
            })
            assert.strictEqual(res.status, 200)
            assert.strictEqual(redisKeys.length, 0)
        })

        // Flag set to '1' -> should use Redis with bare IP key
        await withEnv({ TRUST_PROXY_FORWARDED: '1', REDIS_URL: 'redis://fixture:6379', USE_REDIS_RATE_LIMIT: '1' }, async () => {
            const res = await app.request('/test', {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.21' },
            })
            assert.strictEqual(res.status, 200)
            assert.deepStrictEqual(redisKeys, ['203.0.113.21'])
        })
    })

    it('respects redisMode: disabled even when REDIS_URL and USE_REDIS_RATE_LIMIT=1 are set', async () => {
        let redisCalled = false
        const app = createTestApp({
            maxRequests: 2,
            windowSeconds: 60,
            keyPrefix: 'scrape-preview',
            redisMode: 'disabled',
            buildErrorBody: () => ({ error: 'rate_limited' }),
            connectRedisFn: (async () => {
                redisCalled = true
                return {} as never
            }) as RateLimitOptions['connectRedisFn'],
        })

        await withEnv({ TRUST_PROXY_FORWARDED: '1', REDIS_URL: 'redis://fixture:6379', USE_REDIS_RATE_LIMIT: '1' }, async () => {
            for (let i = 0; i < 2; i++) {
                const res = await app.request('/test', {
                    method: 'POST',
                    headers: { 'x-forwarded-for': '203.0.113.30' },
                })
                assert.strictEqual(res.status, 200)
            }
            const blocked = await app.request('/test', {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.30' },
            })
            assert.strictEqual(blocked.status, 429)
            assert.strictEqual(redisCalled, false)
        })
    })

    it('falls back to in-memory limiting when Redis throws', async () => {
        let attempts = 0
        const app = createTestApp({
            maxRequests: 2,
            windowSeconds: 60,
            keyPrefix: 'waitlist',
            redisMode: 'flag',
            redisKeyPrefix: '',
            buildErrorBody: () => ({ error: 'rate_limited' }),
            connectRedisFn: (async () => {
                attempts += 1
                throw new Error('Redis connection refused')
            }) as RateLimitOptions['connectRedisFn'],
        })

        await withEnv({ TRUST_PROXY_FORWARDED: '1', REDIS_URL: 'redis://fixture:6379', USE_REDIS_RATE_LIMIT: '1' }, async () => {
            for (let i = 0; i < 2; i++) {
                const res = await app.request('/test', {
                    method: 'POST',
                    headers: { 'x-forwarded-for': '203.0.113.40' },
                })
                assert.strictEqual(res.status, 200)
                assertRateLimitHeaders(res, 2, 1 - i)
            }
            const blocked = await app.request('/test', {
                method: 'POST',
                headers: { 'x-forwarded-for': '203.0.113.40' },
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 2, 0)
            assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })
            assert.strictEqual(attempts, 3)
        })
    })

    it('evicts oldest keys above maxLocalKeys', async () => {
        const app = createTestApp({
            maxRequests: 2,
            windowSeconds: 60,
            keyPrefix: 'evict-test',
            redisMode: 'disabled',
            maxLocalKeys: 2,
            buildErrorBody: () => ({ error: 'rate_limited' }),
        })

        await withEnv({ TRUST_PROXY_FORWARDED: '1' }, async () => {
            // Fill IP1 to limit (2 requests -> remaining 0)
            await app.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.51' } })
            const ip1Second = await app.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.51' } })
            assertRateLimitHeaders(ip1Second, 2, 0)

            // Add IP2 (map size = 2)
            await app.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.52' } })

            // Add IP3 -> map size exceeds maxLocalKeys (2), evicting oldest (IP1)
            await app.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.53' } })

            // IP2 is still tracked (remaining drops to 0 on its 2nd request)
            const ip2Second = await app.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.52' } })
            assert.strictEqual(ip2Second.status, 200)
            assertRateLimitHeaders(ip2Second, 2, 0)

            // IP1 was evicted -> gets a fresh window (status 200, remaining 1)
            const ip1Fresh = await app.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.51' } })
            assert.strictEqual(ip1Fresh.status, 200)
            assertRateLimitHeaders(ip1Fresh, 2, 1)
        })
    })

    it('isolates local maps across separate middleware instances', async () => {
        const appA = createTestApp({ maxRequests: 1, windowSeconds: 60, keyPrefix: 'shared', redisMode: 'disabled' })
        const appB = createTestApp({ maxRequests: 1, windowSeconds: 60, keyPrefix: 'shared', redisMode: 'disabled' })

        await withEnv({ TRUST_PROXY_FORWARDED: '1' }, async () => {
            const firstA = await appA.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.60' } })
            assert.strictEqual(firstA.status, 200)
            const secondA = await appA.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.60' } })
            assert.strictEqual(secondA.status, 429)

            // Separate instance is unaffected for the same IP and keyPrefix
            const firstB = await appB.request('/test', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.60' } })
            assert.strictEqual(firstB.status, 200)
        })
    })
})

describe('route-level rate limiting across all seven migrated routes', () => {
    it('POST /waitlist enforces 10 req/min and exact 429 payload (including Redis error fallback)', async () => {
        await withEnv(
            { TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'invalid://redis-unreachable' },
            async () => {
                for (let i = 0; i < 10; i++) {
                    const res = await waitlistRouter.request('/waitlist', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.101' },
                        body: '{}',
                    })
                    assert.strictEqual(res.status, 400)
                    assertRateLimitHeaders(res, 10, 9 - i)
                }

                const blocked = await waitlistRouter.request('/waitlist', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.101' },
                    body: '{}',
                })
                assert.strictEqual(blocked.status, 429)
                assertRateLimitHeaders(blocked, 10, 0)
                assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })
            }
        )
    })

    it('POST /newsletter/subscribe enforces 10 req/min and exact 429 payload', async () => {
        await withEnv({ TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            for (let i = 0; i < 10; i++) {
                const res = await newsletterRouter.request('/newsletter/subscribe', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.102' },
                    body: '{}',
                })
                assert.strictEqual(res.status, 400)
                assertRateLimitHeaders(res, 10, 9 - i)
            }

            const blocked = await newsletterRouter.request('/newsletter/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.102' },
                body: '{}',
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 10, 0)
            assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })
        })
    })

    it('POST /claim/start and POST /claim/check share one 10 req/min budget while GET /claim/status stays unthrottled', async () => {
        const routerA = createClaimRouter()
        const routerB = createClaimRouter()

        await withEnv({ TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            for (let i = 0; i < 5; i++) {
                const startRes = await routerA.request('/claim/start', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.103' },
                    body: '{}',
                })
                assert.strictEqual(startRes.status, 400)
                assertRateLimitHeaders(startRes, 10, 9 - i)
            }
            for (let i = 0; i < 5; i++) {
                const checkRes = await routerA.request('/claim/check', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.103' },
                    body: '{}',
                })
                assert.strictEqual(checkRes.status, 400)
                assertRateLimitHeaders(checkRes, 10, 4 - i)
            }

            const blocked = await routerA.request('/claim/check', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.103' },
                body: '{}',
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 10, 0)
            assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })

            // GET /claim/status is free of per-route write limiter
            const statusRes = await routerA.request('/claim/status', {
                method: 'GET',
                headers: { 'x-forwarded-for': '198.51.100.103' },
            })
            assert.strictEqual(statusRes.status, 400)
            assert.strictEqual(statusRes.headers.get('X-RateLimit-Limit'), null)

            // Separate createClaimRouter instance has isolated state
            const isolatedRes = await routerB.request('/claim/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.103' },
                body: '{}',
            })
            assert.strictEqual(isolatedRes.status, 400)
            assertRateLimitHeaders(isolatedRes, 10, 9)
        })
    })

    it('POST /sponsor/event enforces 30 req/min and exact 429 payload', async () => {
        await withEnv({ TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: undefined, REDIS_URL: undefined }, async () => {
            for (let i = 0; i < 30; i++) {
                const res = await sponsorRouter.request('/sponsor/event', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.104' },
                    body: '{}',
                })
                assert.strictEqual(res.status, 400)
                assertRateLimitHeaders(res, 30, 29 - i)
            }

            const blocked = await sponsorRouter.request('/sponsor/event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.104' },
                body: '{}',
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 30, 0)
            assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })
        })
    })

    it('POST /scrape-preview enforces 10 req/min and exact 429 payload', async () => {
        await withEnv({ TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'invalid://unused' }, async () => {
            for (let i = 0; i < 10; i++) {
                const res = await scrapeRouter.request('/scrape-preview', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.105' },
                    body: '{}',
                })
                assert.strictEqual(res.status, 400)
                assertRateLimitHeaders(res, 10, 9 - i)
            }

            const blocked = await scrapeRouter.request('/scrape-preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.105' },
                body: '{}',
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 10, 0)
            assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })
        })
    })

    it('POST /submit and PATCH /submissions/:slug share one 10 req/min budget and exact 429 payload', async () => {
        await withEnv({ TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'invalid://unused' }, async () => {
            for (let i = 0; i < 5; i++) {
                const submitRes = await submitRouter.request('/submit', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.106' },
                    body: '{}',
                })
                assert.strictEqual(submitRes.status, 400)
                assertRateLimitHeaders(submitRes, 10, 9 - i)
            }
            for (let i = 0; i < 5; i++) {
                const patchRes = await submitRouter.request('/submissions/test-slug', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.106' },
                    body: '{}',
                })
                assert.strictEqual(patchRes.status, 400)
                assertRateLimitHeaders(patchRes, 10, 4 - i)
            }

            const blocked = await submitRouter.request('/submissions/test-slug', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.106' },
                body: '{}',
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 10, 0)
            assert.deepStrictEqual(await blocked.json(), { error: 'rate_limited' })
        })
    })

    it('POST /screener/scan enforces 10 req/5min with exact message while GET /screener/report/:id stays unthrottled', async () => {
        const screenerRouter = createScreenerRouter({
            runAudit: async () => {
                throw new Error('unexpected audit call')
            },
            collections: async () => ({
                siteScans: {
                    updateOne: async () => ({ matchedCount: 0, upsertedCount: 1 }),
                },
                reports: {
                    updateOne: async () => ({ matchedCount: 0, upsertedCount: 1 }),
                    findOne: async () => null,
                },
            }),
        })
        await withEnv({ TRUST_PROXY_FORWARDED: '1', USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'invalid://unused' }, async () => {
            const before = Date.now()
            for (let i = 0; i < 10; i++) {
                const res = await screenerRouter.request('/screener/scan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.107' },
                    body: '{}',
                })
                assert.strictEqual(res.status, 400)
                assertRateLimitHeaders(res, 10, 9 - i)
            }

            const blocked = await screenerRouter.request('/screener/scan', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.107' },
                body: '{}',
            })
            assert.strictEqual(blocked.status, 429)
            assertRateLimitHeaders(blocked, 10, 0)
            const resetAt = Number(blocked.headers.get('X-RateLimit-Reset'))
            assert.ok(resetAt >= before + 295_000, 'Screener reset window should be ~5 minutes (300s)')
            assert.deepStrictEqual(await blocked.json(), {
                error: 'rate_limited',
                message: 'Scan rate limit reached. Please wait a few minutes before scanning again.',
            })

            // GET /screener/report/:id is free of per-route write limiter
            const reportRes = await screenerRouter.request('/screener/report/missing-id', {
                method: 'GET',
                headers: { 'x-forwarded-for': '198.51.100.107' },
            })
            assert.strictEqual(reportRes.status, 404)
            assert.strictEqual(reportRes.headers.get('X-RateLimit-Limit'), null)
        })
    })
})
