import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import {
    createFixedWindowRateLimiter,
    type FixedWindowRateLimiter,
    type RateLimitEnforceOptions
} from '../utils/rate-limit'

function createTestApp(
    limiter: FixedWindowRateLimiter,
    enforceOptions?: (ip: string) => RateLimitEnforceOptions
) {
    const app = new Hono()
    app.post('/test', async (c) => {
        const ip = c.req.header('x-test-ip') ?? '127.0.0.1'
        const limited = await limiter.enforce(c, {
            ip,
            ...(enforceOptions ? enforceOptions(ip) : {})
        })
        if (limited) return limited
        return c.json({ ok: true }, 200)
    })
    return app
}

async function post(app: Hono, ip: string): Promise<Response> {
    return app.request('/test', {
        method: 'POST',
        headers: { 'x-test-ip': ip }
    })
}

describe('createFixedWindowRateLimiter', () => {
    it('enforces fixed-window cap, sets X-RateLimit-* headers, and resets after windowMs', async () => {
        let now = 1_000_000
        const warnings: Array<{ message: string; context?: Record<string, unknown> }> = []
        const limiter = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            useRedis: false,
            endpoint: 'waitlist',
            now: () => now,
            logger: {
                warn: (message, context) => warnings.push({ message, context }),
                error: () => {}
            }
        })
        const app = createTestApp(limiter)

        const r1 = await post(app, '1.2.3.4')
        assert.strictEqual(r1.status, 200)
        assert.strictEqual(r1.headers.get('X-RateLimit-Limit'), '2')
        assert.strictEqual(r1.headers.get('X-RateLimit-Remaining'), '1')
        assert.strictEqual(r1.headers.get('X-RateLimit-Reset'), String(1_060_000))

        now += 5_000
        const r2 = await post(app, '1.2.3.4')
        assert.strictEqual(r2.status, 200)
        assert.strictEqual(r2.headers.get('X-RateLimit-Limit'), '2')
        assert.strictEqual(r2.headers.get('X-RateLimit-Remaining'), '0')
        assert.strictEqual(r2.headers.get('X-RateLimit-Reset'), String(1_060_000))

        now += 1_000
        const r3 = await post(app, '1.2.3.4')
        assert.strictEqual(r3.status, 429)
        assert.strictEqual(r3.headers.get('X-RateLimit-Limit'), '2')
        assert.strictEqual(r3.headers.get('X-RateLimit-Remaining'), '0')
        assert.strictEqual(r3.headers.get('X-RateLimit-Reset'), String(1_060_000))
        assert.deepStrictEqual(await r3.json(), { error: 'rate_limited' })
        assert.strictEqual(warnings.length, 1)
        assert.strictEqual(warnings[0]?.context?.endpoint, 'waitlist')

        // Advance past window expiration -> counter resets
        now = 1_060_001
        const r4 = await post(app, '1.2.3.4')
        assert.strictEqual(r4.status, 200)
        assert.strictEqual(r4.headers.get('X-RateLimit-Limit'), '2')
        assert.strictEqual(r4.headers.get('X-RateLimit-Remaining'), '1')
        assert.strictEqual(r4.headers.get('X-RateLimit-Reset'), String(1_120_001))
    })

    it('isolates in-memory maps across separate limiter instances', async () => {
        const limiterA = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 1,
            useRedis: false,
            endpoint: 'route-a',
            logger: { warn: () => {}, error: () => {} }
        })
        const limiterB = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 1,
            useRedis: false,
            endpoint: 'route-b',
            logger: { warn: () => {}, error: () => {} }
        })
        const appA = createTestApp(limiterA)
        const appB = createTestApp(limiterB)

        assert.strictEqual((await post(appA, '9.9.9.9')).status, 200)
        assert.strictEqual((await post(appA, '9.9.9.9')).status, 429)

        // Same IP on a separate limiter instance is unaffected
        assert.strictEqual((await post(appB, '9.9.9.9')).status, 200)
        assert.strictEqual(limiterA.size, 1)
        assert.strictEqual(limiterB.size, 1)
    })

    it('prunes expired keys and evicts oldest entries when maxTrackedKeys is exceeded', async () => {
        let now = 10_000
        const limiter = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            maxTrackedKeys: 2,
            useRedis: false,
            endpoint: 'screener-scan',
            now: () => now,
            logger: { warn: () => {}, error: () => {} }
        })
        const app = createTestApp(limiter)

        // ip-1 gets oldest window (expiresAt = 70_000) and hits its cap
        assert.strictEqual((await post(app, '10.0.0.1')).status, 200)
        assert.strictEqual((await post(app, '10.0.0.1')).status, 200)
        assert.strictEqual(limiter.size, 1)

        // ip-2 gets newer window (expiresAt = 75_000)
        now = 15_000
        assert.strictEqual((await post(app, '10.0.0.2')).status, 200)
        assert.strictEqual(limiter.size, 2)

        // ip-3 exceeds maxTrackedKeys=2 -> evicts oldest (ip-1), keeps ip-2 and ip-3
        now = 20_000
        assert.strictEqual((await post(app, '10.0.0.3')).status, 200)
        assert.strictEqual(limiter.size, 2)

        // ip-2 was NOT evicted, so its second request has remaining=0
        const ip2Second = await post(app, '10.0.0.2')
        assert.strictEqual(ip2Second.status, 200)
        assert.strictEqual(ip2Second.headers.get('X-RateLimit-Remaining'), '0')

        // ip-1 WAS evicted, so it gets a fresh window instead of 429
        now = 25_000
        const ip1Fresh = await post(app, '10.0.0.1')
        assert.strictEqual(ip1Fresh.status, 200)
        assert.strictEqual(ip1Fresh.headers.get('X-RateLimit-Remaining'), '1')
        assert.strictEqual(limiter.size, 2)
    })

    it('uses Redis with exact key formats (bare IP and prefixed IP) when enabled', async () => {
        const calls: Array<{ key: string; maxRequests: number; windowSeconds: number }> = []
        const connectedUrls: Array<string | undefined> = []

        const bareLimiter = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 10,
            useRedis: true,
            endpoint: 'waitlist',
            getEnv: () => ({ USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://localhost:6379' }),
            connectRedisFn: async (url) => {
                connectedUrls.push(url)
            },
            rateLimitCheckFn: async (key, maxRequests, windowSeconds) => {
                calls.push({ key, maxRequests, windowSeconds })
                return { allowed: true, remaining: 9, resetAt: 123456 }
            },
            logger: { warn: () => {}, error: () => {} }
        })

        const prefixedLimiter = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 30,
            useRedis: true,
            keyPrefix: 'sponsor-event:',
            endpoint: 'sponsor-event',
            getEnv: () => ({ USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://localhost:6379' }),
            connectRedisFn: async (url) => {
                connectedUrls.push(url)
            },
            rateLimitCheckFn: async (key, maxRequests, windowSeconds) => {
                calls.push({ key, maxRequests, windowSeconds })
                return { allowed: false, remaining: 0, resetAt: 999999 }
            },
            logger: { warn: () => {}, error: () => {} }
        })

        const bareApp = createTestApp(bareLimiter)
        const prefixedApp = createTestApp(prefixedLimiter)

        const r1 = await post(bareApp, '203.0.113.10')
        assert.strictEqual(r1.status, 200)
        assert.strictEqual(r1.headers.get('X-RateLimit-Limit'), '10')
        assert.strictEqual(r1.headers.get('X-RateLimit-Remaining'), '9')
        assert.strictEqual(r1.headers.get('X-RateLimit-Reset'), '123456')

        const r2 = await post(prefixedApp, '203.0.113.10')
        assert.strictEqual(r2.status, 429)
        assert.strictEqual(r2.headers.get('X-RateLimit-Limit'), '30')
        assert.strictEqual(r2.headers.get('X-RateLimit-Remaining'), '0')
        assert.strictEqual(r2.headers.get('X-RateLimit-Reset'), '999999')
        assert.deepStrictEqual(await r2.json(), { error: 'rate_limited' })

        assert.deepStrictEqual(connectedUrls, ['redis://localhost:6379', 'redis://localhost:6379'])
        assert.deepStrictEqual(calls, [
            { key: '203.0.113.10', maxRequests: 10, windowSeconds: 60 },
            { key: 'sponsor-event:203.0.113.10', maxRequests: 30, windowSeconds: 60 }
        ])
    })

    it('logs Redis errors and always falls back to in-memory enforcement', async () => {
        const now = 50_000
        const errors: Array<{ message: string; context?: Record<string, unknown> }> = []
        const limiter = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            useRedis: true,
            endpoint: 'waitlist',
            now: () => now,
            getEnv: () => ({ USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://broken:6379' }),
            connectRedisFn: async () => {
                throw new Error('ECONNREFUSED')
            },
            logger: {
                warn: () => {},
                error: (message, context) => errors.push({ message, context })
            }
        })
        const app = createTestApp(limiter)

        const r1 = await post(app, '198.51.100.5')
        assert.strictEqual(r1.status, 200)
        assert.strictEqual(r1.headers.get('X-RateLimit-Limit'), '2')
        assert.strictEqual(r1.headers.get('X-RateLimit-Remaining'), '1')
        assert.strictEqual(r1.headers.get('X-RateLimit-Reset'), String(110_000))

        const r2 = await post(app, '198.51.100.5')
        assert.strictEqual(r2.status, 200)
        assert.strictEqual(r2.headers.get('X-RateLimit-Remaining'), '0')

        // Third request must be blocked by in-memory fallback even while Redis keeps failing
        const r3 = await post(app, '198.51.100.5')
        assert.strictEqual(r3.status, 429)
        assert.strictEqual(r3.headers.get('X-RateLimit-Remaining'), '0')
        assert.deepStrictEqual(await r3.json(), { error: 'rate_limited' })

        assert.strictEqual(errors.length, 3)
        assert.strictEqual(errors[0]?.context?.error, 'ECONNREFUSED')
        assert.strictEqual(errors[0]?.context?.endpoint, 'waitlist')
    })

    it('never calls getEnv or Redis when useRedis is false', async () => {
        let envCalled = false
        let redisCalled = false
        const limiter = createFixedWindowRateLimiter({
            windowMs: 60_000,
            maxRequests: 5,
            useRedis: false,
            endpoint: 'scrape-preview',
            getEnv: () => {
                envCalled = true
                return { USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://localhost:6379' }
            },
            connectRedisFn: async () => {
                redisCalled = true
            },
            logger: { warn: () => {}, error: () => {} }
        })
        const app = createTestApp(limiter)

        const res = await post(app, '192.0.2.1')
        assert.strictEqual(res.status, 200)
        assert.strictEqual(envCalled, false)
        assert.strictEqual(redisCalled, false)
    })

    it('supports custom 429 response payloads via buildLimitResponse', async () => {
        const limiter = createFixedWindowRateLimiter({
            windowMs: 5 * 60 * 1000,
            maxRequests: 1,
            useRedis: false,
            endpoint: 'screener-scan',
            buildLimitResponse: (c) =>
                c.json(
                    {
                        error: 'rate_limited',
                        message:
                            'Scan rate limit reached. Please wait a few minutes before scanning again.'
                    },
                    429
                ),
            logger: { warn: () => {}, error: () => {} }
        })
        const app = createTestApp(limiter)

        assert.strictEqual((await post(app, '192.0.2.99')).status, 200)
        const blocked = await post(app, '192.0.2.99')
        assert.strictEqual(blocked.status, 429)
        assert.deepStrictEqual(await blocked.json(), {
            error: 'rate_limited',
            message: 'Scan rate limit reached. Please wait a few minutes before scanning again.'
        })
    })
})
