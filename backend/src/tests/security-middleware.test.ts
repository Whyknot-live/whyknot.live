import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import {
   MAX_LOCAL_RATE_KEYS,
   getLocalRateLimiterSize,
   rateLimitMiddleware,
   resetLocalRateLimiter,
   securityHeaders
} from '../middleware/security'

const EXPECTED_CSP =
   "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"

const TRACKED_ENV_KEYS = [
   'NODE_ENV',
   'REDIS_URL',
   'USE_REDIS_RATE_LIMIT',
   'TRUST_PROXY_FORWARDED'
] as const

type TrackedEnvKey = (typeof TRACKED_ENV_KEYS)[number]

describe('securityHeaders middleware', () => {
   const savedEnv = new Map<TrackedEnvKey, string | undefined>()

   beforeEach(() => {
      for (const key of TRACKED_ENV_KEYS) {
         savedEnv.set(key, process.env[key])
      }
   })

   afterEach(() => {
      for (const [key, value] of savedEnv) {
         if (value === undefined) {
            delete process.env[key]
         } else {
            process.env[key] = value
         }
      }
      savedEnv.clear()
   })

   function createHeaderApp() {
      const app = new Hono()
      app.use('*', securityHeaders)
      app.get('/api/ping', (c) => c.json({ ok: true }))
      return app
   }

   it('sets all five base security headers and strict CSP without unsafe-inline', async () => {
      process.env.NODE_ENV = 'test'
      const app = createHeaderApp()

      const res = await app.request('/api/ping')
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('X-Frame-Options'), 'DENY')
      assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff')
      assert.equal(res.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin')
      assert.equal(res.headers.get('X-XSS-Protection'), '1; mode=block')
      assert.equal(res.headers.get('Permissions-Policy'), 'geolocation=(), microphone=(), camera=()')

      const csp = res.headers.get('Content-Security-Policy')
      assert.equal(csp, EXPECTED_CSP)
      assert.equal(csp?.includes('unsafe-inline'), false)
   })

   it('sets HSTS header in production', async () => {
      process.env.NODE_ENV = 'production'
      const app = createHeaderApp()

      const res = await app.request('/api/ping')
      assert.equal(res.status, 200)
      assert.equal(
         res.headers.get('Strict-Transport-Security'),
         'max-age=63072000; includeSubDomains; preload'
      )
   })

   it('negative control: omits HSTS header outside production', async () => {
      const app = createHeaderApp()

      for (const envValue of ['development', 'test', undefined]) {
         if (envValue === undefined) {
            delete process.env.NODE_ENV
         } else {
            process.env.NODE_ENV = envValue
         }
         const res = await app.request('/api/ping')
         assert.equal(res.status, 200)
         assert.equal(
            res.headers.get('Strict-Transport-Security'),
            null,
            `HSTS must not be set when NODE_ENV=${String(envValue)}`
         )
      }
   })
})

describe('rateLimitMiddleware', () => {
   const savedEnv = new Map<TrackedEnvKey, string | undefined>()

   beforeEach(() => {
      resetLocalRateLimiter()
      for (const key of TRACKED_ENV_KEYS) {
         savedEnv.set(key, process.env[key])
      }
      delete process.env.REDIS_URL
      delete process.env.USE_REDIS_RATE_LIMIT
      delete process.env.TRUST_PROXY_FORWARDED
   })

   afterEach(() => {
      resetLocalRateLimiter()
      for (const [key, value] of savedEnv) {
         if (value === undefined) {
            delete process.env[key]
         } else {
            process.env[key] = value
         }
      }
      savedEnv.clear()
   })

   it('bypasses rate limiting on /health and /', async () => {
      const app = new Hono()
      app.use('*', rateLimitMiddleware({ maxRequests: 1, windowSeconds: 60, keyPrefix: 'bypass' }))
      app.get('/', (c) => c.json({ ok: true }))
      app.get('/health', (c) => c.json({ ok: true }))

      for (const path of ['/', '/health']) {
         for (let i = 0; i < 3; i++) {
            const res = await app.request(path)
            assert.equal(res.status, 200)
            assert.equal(res.headers.get('X-RateLimit-Limit'), null)
            assert.equal(res.headers.get('X-RateLimit-Remaining'), null)
            assert.equal(res.headers.get('X-RateLimit-Reset'), null)
         }
      }
   })

   it('enforces in-memory limits, sets X-RateLimit-* headers, returns 429 JSON, and resets after window expiry', async () => {
      let currentTime = 1_700_000_000_000
      const app = new Hono()
      app.use(
         '/api/*',
         rateLimitMiddleware({
            maxRequests: 2,
            windowSeconds: 30,
            keyPrefix: 'local-window',
            now: () => currentTime
         })
      )
      app.get('/api/items', (c) => c.json({ ok: true }))

      const first = await app.request('/api/items')
      assert.equal(first.status, 200)
      assert.equal(first.headers.get('X-RateLimit-Limit'), '2')
      assert.equal(first.headers.get('X-RateLimit-Remaining'), '1')
      assert.equal(first.headers.get('X-RateLimit-Reset'), String(currentTime + 30_000))

      currentTime += 5_000
      const second = await app.request('/api/items')
      assert.equal(second.status, 200)
      assert.equal(second.headers.get('X-RateLimit-Remaining'), '0')

      currentTime += 5_000
      const blocked = await app.request('/api/items')
      assert.equal(blocked.status, 429)
      assert.equal(blocked.headers.get('X-RateLimit-Limit'), '2')
      assert.equal(blocked.headers.get('X-RateLimit-Remaining'), '0')
      assert.deepEqual(await blocked.json(), {
         error: 'rate_limited',
         message: 'Too many requests, please try again later',
         retryAfter: 20
      })

      // Advance past window expiry
      currentTime += 20_000
      const afterReset = await app.request('/api/items')
      assert.equal(afterReset.status, 200)
      assert.equal(afterReset.headers.get('X-RateLimit-Remaining'), '1')
      assert.equal(afterReset.headers.get('X-RateLimit-Reset'), String(currentTime + 30_000))
   })

   it('does not walk the whole list on every request', async () => {
      process.env.TRUST_PROXY_FORWARDED = '1'
      let currentTime = 1_700_000_000_000
      const app = new Hono()
      app.use('/api/*', rateLimitMiddleware({ maxRequests: 50, windowSeconds: 60, keyPrefix: 'walk', now: () => currentTime }))
      app.get('/api/items', (c) => c.json({ ok: true }))
      const ask = (ip: string) => app.request('/api/items', { headers: { 'x-real-ip': ip } })
      for (let i = 0; i < 600; i++) await ask(`198.51.${Math.floor(i / 256)}.${i % 256}`)

      let walks = 0
      const walk = Map.prototype[Symbol.iterator]
      Map.prototype[Symbol.iterator] = function (this: Map<unknown, unknown>) {
         if (this.size >= 600) walks += 1
         return walk.call(this)
      }
      try {
         for (let i = 0; i < 20; i++) await ask('198.51.0.1')
      } finally {
         Map.prototype[Symbol.iterator] = walk
      }
      assert.ok(walks <= 1, `20 requests walked the list ${walks} times`)

      // Finished entries are still cleared, so the list cannot grow forever.
      currentTime += 61_000
      await ask('198.51.0.1')
      assert.equal(getLocalRateLimiterSize(), 1)
   })

   it('evicts earliest-expiring keys when exceeding MAX_LOCAL_RATE_KEYS', async () => {
      process.env.TRUST_PROXY_FORWARDED = '1'
      let currentTime = 1_700_000_000_000
      const app = new Hono()
      app.use(
         '/api/*',
         rateLimitMiddleware({
            maxRequests: 2,
            windowSeconds: 300,
            keyPrefix: 'evict',
            now: () => currentTime
         })
      )
      app.get('/api/items', (c) => c.json({ ok: true }))

      // Fill map beyond MAX_LOCAL_RATE_KEYS with strictly increasing timestamps
      const totalDistinct = MAX_LOCAL_RATE_KEYS + 5
      for (let i = 0; i < totalDistinct; i++) {
         currentTime += 1
         const octet3 = Math.floor(i / 256)
         const octet4 = i % 256
         const res = await app.request('/api/items', {
            headers: { 'x-real-ip': `198.51.${octet3}.${octet4}` }
         })
         assert.equal(res.status, 200)
      }

      // Prune runs before set, so map size stays bounded at MAX_LOCAL_RATE_KEYS + 1
      assert.ok(
         getLocalRateLimiterSize() <= MAX_LOCAL_RATE_KEYS + 1,
         `expected map size <= ${MAX_LOCAL_RATE_KEYS + 1}, got ${getLocalRateLimiterSize()}`
      )

      // Earliest key (198.51.0.0) was evicted, so its next request starts a fresh counter (remaining = 1)
      currentTime += 1
      const evictedKeyRes = await app.request('/api/items', {
         headers: { 'x-real-ip': '198.51.0.0' }
      })
      assert.equal(evictedKeyRes.status, 200)
      assert.equal(evictedKeyRes.headers.get('X-RateLimit-Remaining'), '1')

      // Most recent key was retained, so its second request decrements remaining to 0
      const newestIdx = totalDistinct - 1
      const newestIp = `198.51.${Math.floor(newestIdx / 256)}.${newestIdx % 256}`
      currentTime += 1
      const retainedKeyRes = await app.request('/api/items', {
         headers: { 'x-real-ip': newestIp }
      })
      assert.equal(retainedKeyRes.status, 200)
      assert.equal(retainedKeyRes.headers.get('X-RateLimit-Remaining'), '0')
   })

   it('negative control: REDIS_URL alone without USE_REDIS_RATE_LIMIT=1 never calls Redis', async () => {
      let connectCalls = 0
      let checkCalls = 0

      const app = new Hono()
      app.use(
         '/api/*',
         rateLimitMiddleware({
            maxRequests: 2,
            windowSeconds: 60,
            keyPrefix: 'redis-off',
            redis: {
               connectRedis: async () => {
                  connectCalls += 1
               },
               rateLimitCheck: async () => {
                  checkCalls += 1
                  return { allowed: true, remaining: 1, resetAt: Date.now() + 60_000 }
               }
            }
         })
      )
      app.get('/api/items', (c) => c.json({ ok: true }))

      process.env.REDIS_URL = 'redis://127.0.0.1:6379'

      for (const flag of [undefined, '0', 'true']) {
         if (flag === undefined) {
            delete process.env.USE_REDIS_RATE_LIMIT
         } else {
            process.env.USE_REDIS_RATE_LIMIT = flag
         }
         resetLocalRateLimiter()

         const res = await app.request('/api/items')
         assert.equal(res.status, 200)
         assert.equal(res.headers.get('X-RateLimit-Limit'), '2')
         assert.equal(res.headers.get('X-RateLimit-Remaining'), '1')
      }

      assert.equal(connectCalls, 0, 'connectRedis must not be called unless USE_REDIS_RATE_LIMIT=1')
      assert.equal(checkCalls, 0, 'rateLimitCheck must not be called unless USE_REDIS_RATE_LIMIT=1')
   })

   it('uses Redis when USE_REDIS_RATE_LIMIT=1 and REDIS_URL are both set', async () => {
      process.env.REDIS_URL = 'redis://127.0.0.1:6379'
      process.env.USE_REDIS_RATE_LIMIT = '1'

      const currentTime = 1_700_000_000_000
      const connectArgs: Array<string | undefined> = []
      const checkArgs: Array<{ key: string; maxRequests?: number; windowSeconds?: number }> = []
      let redisRemaining = 1

      const app = new Hono()
      app.use(
         '/api/*',
         rateLimitMiddleware({
            maxRequests: 5,
            windowSeconds: 60,
            keyPrefix: 'redis-on',
            now: () => currentTime,
            redis: {
               connectRedis: async (url) => {
                  connectArgs.push(url)
               },
               rateLimitCheck: async (key, maxRequests, windowSeconds) => {
                  checkArgs.push({ key, maxRequests, windowSeconds })
                  if (redisRemaining > 0) {
                     redisRemaining -= 1
                     return { allowed: true, remaining: redisRemaining, resetAt: currentTime + 45_000 }
                  }
                  return { allowed: false, remaining: 0, resetAt: currentTime + 45_000 }
               }
            }
         })
      )
      app.get('/api/items', (c) => c.json({ ok: true }))

      const allowed = await app.request('/api/items')
      assert.equal(allowed.status, 200)
      assert.equal(allowed.headers.get('X-RateLimit-Limit'), '5')
      assert.equal(allowed.headers.get('X-RateLimit-Remaining'), '0')
      assert.equal(allowed.headers.get('X-RateLimit-Reset'), String(currentTime + 45_000))

      const denied = await app.request('/api/items')
      assert.equal(denied.status, 429)
      assert.deepEqual(await denied.json(), {
         error: 'rate_limited',
         message: 'Too many requests, please try again later',
         retryAfter: 45
      })

      assert.deepEqual(connectArgs, ['redis://127.0.0.1:6379', 'redis://127.0.0.1:6379'])
      assert.deepEqual(checkArgs, [
         { key: 'redis-on:shared', maxRequests: 5, windowSeconds: 60 },
         { key: 'redis-on:shared', maxRequests: 5, windowSeconds: 60 }
      ])
   })

   it('falls back to in-memory rate limiting when Redis throws an error', async () => {
      process.env.REDIS_URL = 'redis://127.0.0.1:6379'
      process.env.USE_REDIS_RATE_LIMIT = '1'

      const currentTime = 1_700_000_000_000
      let connectAttempts = 0

      const app = new Hono()
      app.use(
         '/api/*',
         rateLimitMiddleware({
            maxRequests: 1,
            windowSeconds: 60,
            keyPrefix: 'redis-fallback',
            now: () => currentTime,
            redis: {
               connectRedis: async () => {
                  connectAttempts += 1
                  throw new Error('ECONNREFUSED')
               },
               rateLimitCheck: async () => {
                  throw new Error('should not be reached when connectRedis throws')
               }
            }
         })
      )
      app.get('/api/items', (c) => c.json({ ok: true }))

      const first = await app.request('/api/items')
      assert.equal(first.status, 200)
      assert.equal(first.headers.get('X-RateLimit-Limit'), '1')
      assert.equal(first.headers.get('X-RateLimit-Remaining'), '0')

      const second = await app.request('/api/items')
      assert.equal(second.status, 429)
      assert.deepEqual(await second.json(), {
         error: 'rate_limited',
         message: 'Too many requests, please try again later',
         retryAfter: 60
      })

      assert.equal(connectAttempts, 2)
   })
})
