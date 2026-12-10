import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { LocalRateLimiter } from '../utils/local-rate-limiter'
import { rateLimitMiddleware } from '../middleware/security'

describe('LocalRateLimiter', () => {
    it('enforces fixed-window limits and resets after window expiration', () => {
        const limiter = new LocalRateLimiter({
            windowMs: 60_000,
            maxRequests: 3,
            maxKeys: 100,
        })

        const t0 = 1_000_000
        assert.deepEqual(limiter.check('1.2.3.4', t0), {
            allowed: true,
            remaining: 2,
            resetAt: t0 + 60_000,
        })
        assert.deepEqual(limiter.check('1.2.3.4', t0 + 100), {
            allowed: true,
            remaining: 1,
            resetAt: t0 + 60_000,
        })
        assert.deepEqual(limiter.check('1.2.3.4', t0 + 200), {
            allowed: true,
            remaining: 0,
            resetAt: t0 + 60_000,
        })
        assert.deepEqual(limiter.check('1.2.3.4', t0 + 300), {
            allowed: false,
            remaining: 0,
            resetAt: t0 + 60_000,
        })

        // Window expires at t0 + 60_000
        const t1 = t0 + 60_000
        assert.deepEqual(limiter.check('1.2.3.4', t1), {
            allowed: true,
            remaining: 2,
            resetAt: t1 + 60_000,
        })
    })

    it('deletes before re-inserting on renewal so renewed keys move to the tail', () => {
        const limiter = new LocalRateLimiter({
            windowMs: 1_000,
            maxRequests: 5,
            maxKeys: 4,
            maxPrunePerCheck: 1,
        })

        // Insert k1, k2 at t=0 (expiresAt=1000) and k3, k4 at t=200 (expiresAt=1200).
        limiter.check('k1', 0)
        limiter.check('k2', 0)
        limiter.check('k3', 200)
        limiter.check('k4', 200)

        // At t=1000, head-prune pops k1 (capped at maxPrunePerCheck=1), leaving k2 expired at head.
        // Renewing k2 must delete-before-set so k2 moves to the tail: [k3, k4, k2].
        const renewed = limiter.check('k2', 1_000)
        assert.deepEqual(renewed, {
            allowed: true,
            remaining: 4,
            resetAt: 2_000,
        })

        // Adding k5 fills capacity (size=4); adding k6 evicts the oldest key (k3), NOT k2.
        limiter.check('k5', 1_001)
        limiter.check('k6', 1_002)
        assert.equal(limiter.size, 4)

        // k2 is still present with its renewed window (resetAt=2000) and increments count to 2.
        const k2Again = limiter.check('k2', 1_003)
        assert.deepEqual(k2Again, {
            allowed: true,
            remaining: 3,
            resetAt: 2_000,
        })

        // k3 was evicted, so checking it starts a fresh window.
        const k3Fresh = limiter.check('k3', 1_004)
        assert.deepEqual(k3Fresh, {
            allowed: true,
            remaining: 4,
            resetAt: 2_004,
        })
    })

    it('bounds head expiry per check after an idle expiry wave', () => {
        const limiter = new LocalRateLimiter({
            windowMs: 1_000,
            maxRequests: 5,
            maxKeys: 200,
            maxPrunePerCheck: 32,
        })

        for (let i = 0; i < 100; i += 1) {
            limiter.check(`ip-${i}`, 0)
        }
        assert.equal(limiter.size, 100)

        // One check pops at most 32 expired entries and inserts 1 new key => 100 - 32 + 1 = 69.
        limiter.check('fresh-1', 2_000)
        assert.equal(limiter.size, 69)

        // Three more checks finish draining the remaining 68 expired entries.
        limiter.check('fresh-2', 2_001)
        limiter.check('fresh-3', 2_002)
        limiter.check('fresh-4', 2_003)
        assert.equal(limiter.size, 4)
    })

    it('evicts the oldest key in O(1) when exceeding maxKeys', () => {
        const limiter = new LocalRateLimiter({
            windowMs: 60_000,
            maxRequests: 5,
            maxKeys: 1_000,
        })

        for (let i = 0; i < 1_050; i += 1) {
            limiter.check(`ip-${i}`, 1_000 + i)
        }
        assert.equal(limiter.size, 1_000)

        // ip-0..ip-49 were evicted; ip-50 is still tracked with its original resetAt (1_050 + 60_000).
        const surviving = limiter.check('ip-50', 2_500)
        assert.equal(surviving.remaining, 3)
        assert.equal(surviving.resetAt, 61_050)

        // ip-0 was evicted so checking it starts a brand new window.
        const evicted = limiter.check('ip-0', 2_501)
        assert.equal(evicted.remaining, 4)
        assert.equal(evicted.resetAt, 62_501)
        assert.equal(limiter.size, 1_000)
    })

    it('does not scan the full map or sort entries during steady-state or overflow checks', () => {
        const limiter = new LocalRateLimiter({
            windowMs: 60_000,
            maxRequests: 100,
            maxKeys: 2_000,
        })

        for (let i = 0; i < 2_000; i += 1) {
            limiter.check(`ip-${i}`, 10_000 + i)
        }

        const originalArrayFrom = Array.from
        const originalArraySort = Array.prototype.sort
        const originalMapIterator = Map.prototype[Symbol.iterator]

        let arrayFromCalls = 0
        let arraySortCalls = 0
        let mapIteratorSteps = 0

        Reflect.set(Array, 'from', (...args: Parameters<typeof Array.from>) => {
            arrayFromCalls += 1
            return originalArrayFrom.apply(Array, args)
        })

        Reflect.set(Array.prototype, 'sort', function sortSpy(this: unknown[], compareFn?: (a: unknown, b: unknown) => number) {
            arraySortCalls += 1
            return originalArraySort.call(this, compareFn)
        })

        Reflect.set(Map.prototype, Symbol.iterator, function iteratorSpy(this: Map<unknown, unknown>) {
            const inner = originalMapIterator.call(this)
            return {
                [Symbol.iterator]() {
                    return this
                },
                next() {
                    mapIteratorSteps += 1
                    return inner.next()
                },
            } as MapIterator<[unknown, unknown]>
        })

        try {
            // Steady-state check on an existing key
            const steady = limiter.check('ip-1999', 20_000)
            assert.equal(steady.allowed, true)
            assert.equal(steady.remaining, 98)

            // Overflow check inserting a brand new key above maxKeys
            const overflow = limiter.check('ip-2000', 20_001)
            assert.equal(overflow.allowed, true)
            assert.equal(overflow.remaining, 99)
            assert.equal(limiter.size, 2_000)
        } finally {
            Reflect.set(Array, 'from', originalArrayFrom)
            Reflect.set(Array.prototype, 'sort', originalArraySort)
            Reflect.set(Map.prototype, Symbol.iterator, originalMapIterator)
        }

        assert.equal(arrayFromCalls, 0)
        assert.equal(arraySortCalls, 0)
        // Each check inspects only the single live head entry before breaking.
        assert.ok(mapIteratorSteps <= 2, `Expected <= 2 map iterator steps, got ${mapIteratorSteps}`)
    })

    it('rejects invalid configuration options', () => {
        assert.throws(() => new LocalRateLimiter({ windowMs: 0, maxRequests: 10, maxKeys: 10 }), RangeError)
        assert.throws(() => new LocalRateLimiter({ windowMs: 1_000, maxRequests: -1, maxKeys: 10 }), RangeError)
        assert.throws(() => new LocalRateLimiter({ windowMs: 1_000, maxRequests: 10, maxKeys: 0 }), RangeError)
        assert.throws(
            () => new LocalRateLimiter({ windowMs: 1_000, maxRequests: 10, maxKeys: 10, maxPrunePerCheck: 0 }),
            RangeError,
        )
    })
})

describe('rateLimitMiddleware', () => {
    it('isolates per-instance limiters and preserves 429 headers and payload', async () => {
        const previousRedisUrl = process.env.REDIS_URL
        delete process.env.REDIS_URL

        try {
            const app = new Hono()
            app.use('/a/*', rateLimitMiddleware({ maxRequests: 2, windowSeconds: 60, keyPrefix: 'a' }))
            app.use('/b/*', rateLimitMiddleware({ maxRequests: 2, windowSeconds: 60, keyPrefix: 'b' }))
            app.get('/a/ping', (c) => c.json({ ok: true }))
            app.get('/b/ping', (c) => c.json({ ok: true }))

            const headers = { 'x-forwarded-for': '203.0.113.10' }

            const r1 = await app.request('/a/ping', { headers })
            assert.equal(r1.status, 200)
            assert.equal(r1.headers.get('X-RateLimit-Limit'), '2')
            assert.equal(r1.headers.get('X-RateLimit-Remaining'), '1')
            assert.ok(Number(r1.headers.get('X-RateLimit-Reset')) > Date.now())

            const r2 = await app.request('/a/ping', { headers })
            assert.equal(r2.status, 200)
            assert.equal(r2.headers.get('X-RateLimit-Remaining'), '0')

            const r3 = await app.request('/a/ping', { headers })
            assert.equal(r3.status, 429)
            assert.equal(r3.headers.get('X-RateLimit-Limit'), '2')
            assert.equal(r3.headers.get('X-RateLimit-Remaining'), '0')
            const body = (await r3.json()) as { error: string; message: string; retryAfter: number }
            assert.equal(body.error, 'rate_limited')
            assert.equal(body.message, 'Too many requests, please try again later')
            assert.equal(typeof body.retryAfter, 'number')

            // Isolated middleware instance on /b/* still allows requests from the same IP.
            const rb = await app.request('/b/ping', { headers })
            assert.equal(rb.status, 200)
            assert.equal(rb.headers.get('X-RateLimit-Remaining'), '1')
        } finally {
            if (previousRedisUrl !== undefined) {
                process.env.REDIS_URL = previousRedisUrl
            }
        }
    })
})
