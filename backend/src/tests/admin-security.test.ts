import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { csrf } from 'hono/csrf'
import { sign } from 'hono/jwt'
import bcrypt from 'bcrypt'
import adminRouter from '../routes/admin'
import { getCorsOrigins } from '../middleware/security'

const ALLOWED_ORIGIN = 'https://admin.whyknot.live'
const UNTRUSTED_ORIGIN = 'https://untrusted.example'
const TEST_JWT_SECRET = 'admin_security_test_jwt_secret_at_least_32_chars'
const TEST_PASSWORD = 'correct-horse-battery-staple'

const NEWSLETTER_PAYLOAD = {
  rising: Array.from({ length: 5 }, (_, i) => ({
    name: `Rising ${i + 1}`,
    tagline: `Tagline ${i + 1}`,
    url: `https://example.com/rising-${i + 1}`,
  })),
  deals: Array.from({ length: 3 }, (_, i) => ({
    name: `Deal ${i + 1}`,
    tagline: `Deal tagline ${i + 1}`,
    url: `https://example.com/deal-${i + 1}`,
  })),
  underdog: {
    name: 'Underdog',
    tagline: 'Underdog tagline',
    url: 'https://example.com/underdog',
  },
}

function buildTestApp() {
  const app = new Hono()
  const corsOrigins = getCorsOrigins()

  app.use('/api/*', cors({
    origin: corsOrigins,
    credentials: true,
    allowMethods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    exposeHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
    maxAge: 86400,
  }))
  app.use('/api/admin/*', csrf({ origin: corsOrigins }))
  app.route('/api', adminRouter)

  return app
}

async function makeAdminToken() {
  return sign(
    {
      sub: 'admin',
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    TEST_JWT_SECRET
  )
}

describe('Admin Origin and JSON Content-Type enforcement', () => {
  const savedEnv: Record<string, string | undefined> = {}
  const envKeys = [
    'CORS_ORIGIN',
    'NODE_ENV',
    'MONGODB_URI',
    'MONGODB_DB',
    'ADMIN_JWT_SECRET',
    'ADMIN_PASSWORD_HASH',
    'ADMIN_PASSWORD_PEPPER',
    'USE_REDIS_RATE_LIMIT',
    'REDIS_URL',
  ]

  let testPasswordHash = ''

  beforeEach(async () => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
    }
    if (!testPasswordHash) {
      testPasswordHash = await bcrypt.hash(TEST_PASSWORD, 4)
    }
    process.env.CORS_ORIGIN = `https://whyknot.live,https://www.whyknot.live,${ALLOWED_ORIGIN}`
    process.env.NODE_ENV = 'production'
    process.env.MONGODB_URI = 'mongodb://localhost:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_JWT_SECRET = TEST_JWT_SECRET
    process.env.ADMIN_PASSWORD_HASH = testPasswordHash
    delete process.env.ADMIN_PASSWORD_PEPPER
    delete process.env.USE_REDIS_RATE_LIMIT
    delete process.env.REDIS_URL
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = savedEnv[key]
      }
    }
  })

  it('rejects cross-origin text/plain POST /api/admin/logout with 403 and does not clear cookie', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()

    const res = await app.request('https://api.whyknot.live/api/admin/logout', {
      method: 'POST',
      headers: {
        Origin: UNTRUSTED_ORIGIN,
        'Content-Type': 'text/plain',
        Cookie: `adminToken=${adminToken}`,
      },
    })

    assert.strictEqual(res.status, 403)
    assert.strictEqual(res.headers.get('set-cookie'), null)
  })

  it('rejects cross-origin text/plain POST /api/admin/newsletter/preview with 403', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()

    const res = await app.request('https://api.whyknot.live/api/admin/newsletter/preview', {
      method: 'POST',
      headers: {
        Origin: UNTRUSTED_ORIGIN,
        'Content-Type': 'text/plain',
        Cookie: `adminToken=${adminToken}`,
      },
      body: JSON.stringify(NEWSLETTER_PAYLOAD),
    })

    assert.strictEqual(res.status, 403)
  })

  it('rejects untrusted Origin with application/json across all mutating admin routes with 403', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()
    const routes = [
      '/api/admin/login',
      '/api/admin/logout',
      '/api/admin/claims/test-claim-id',
      '/api/admin/submissions/test-slug',
      '/api/admin/newsletter/preview',
      '/api/admin/newsletter/send',
    ]

    for (const path of routes) {
      const res = await app.request(`https://api.whyknot.live${path}`, {
        method: 'POST',
        headers: {
          Origin: UNTRUSTED_ORIGIN,
          'Content-Type': 'application/json',
          Cookie: `adminToken=${adminToken}`,
        },
        body: JSON.stringify({}),
      })
      assert.strictEqual(res.status, 403, `Expected 403 for untrusted Origin on ${path}`)
    }
  })

  it('rejects missing Origin header on POST /api/admin/logout and POST /api/admin/login with 403', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()

    for (const contentType of ['application/json', 'text/plain']) {
      const logoutRes = await app.request('https://api.whyknot.live/api/admin/logout', {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          Cookie: `adminToken=${adminToken}`,
        },
      })
      assert.strictEqual(logoutRes.status, 403, `Expected 403 for missing Origin on logout (${contentType})`)

      const loginRes = await app.request('https://api.whyknot.live/api/admin/login', {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
        },
        body: JSON.stringify({ password: TEST_PASSWORD }),
      })
      assert.strictEqual(loginRes.status, 403, `Expected 403 for missing Origin on login (${contentType})`)
    }
  })

  it('rejects non-JSON Content-Type from an allowed origin with 415 on mutating admin routes', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()
    const invalidContentTypes = [
      'text/plain',
      'text/plain; charset=utf-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=----test',
    ]

    for (const contentType of invalidContentTypes) {
      const logoutRes = await app.request('https://api.whyknot.live/api/admin/logout', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Content-Type': contentType,
          Cookie: `adminToken=${adminToken}`,
        },
      })
      assert.strictEqual(logoutRes.status, 415, `Expected 415 for ${contentType} on logout`)

      const previewRes = await app.request('https://api.whyknot.live/api/admin/newsletter/preview', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Content-Type': contentType,
          Cookie: `adminToken=${adminToken}`,
        },
        body: JSON.stringify(NEWSLETTER_PAYLOAD),
      })
      assert.strictEqual(previewRes.status, 415, `Expected 415 for ${contentType} on newsletter/preview`)
    }

    // Missing Content-Type is also rejected with 415
    const missingCtRes = await app.request('https://api.whyknot.live/api/admin/logout', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        Cookie: `adminToken=${adminToken}`,
      },
    })
    assert.strictEqual(missingCtRes.status, 415)
  })

  it('allows trusted origin with application/json and valid cookie on POST /api/admin/logout', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()

    const res = await app.request('https://api.whyknot.live/api/admin/logout', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'application/json',
        Cookie: `adminToken=${adminToken}`,
      },
    })

    assert.strictEqual(res.status, 200)
    const setCookieHeader = res.headers.get('set-cookie') ?? ''
    assert.match(setCookieHeader, /adminToken=/)
    assert.match(setCookieHeader, /SameSite=Strict/i)
    assert.doesNotMatch(setCookieHeader, /SameSite=None/i)
  })

  it('allows trusted origin with application/json; charset=utf-8 on POST /api/admin/newsletter/preview', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()

    const res = await app.request('https://api.whyknot.live/api/admin/newsletter/preview', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'application/json; charset=utf-8',
        Cookie: `adminToken=${adminToken}`,
      },
      body: JSON.stringify(NEWSLETTER_PAYLOAD),
    })

    assert.strictEqual(res.status, 200)
    const body = await res.json() as { ok: boolean; html: string; text: string }
    assert.strictEqual(body.ok, true)
    assert.ok(body.html.length > 0)
    assert.ok(body.text.length > 0)
  })

  it('sets adminToken cookie with SameSite=Strict and Secure in production on POST /api/admin/login', async () => {
    const app = buildTestApp()

    const res = await app.request('https://api.whyknot.live/api/admin/login', {
      method: 'POST',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: TEST_PASSWORD }),
    })

    assert.strictEqual(res.status, 200)
    const setCookieHeader = res.headers.get('set-cookie') ?? ''
    assert.match(setCookieHeader, /adminToken=/)
    assert.match(setCookieHeader, /HttpOnly/i)
    assert.match(setCookieHeader, /Secure/i)
    assert.match(setCookieHeader, /SameSite=Strict/i)
    assert.doesNotMatch(setCookieHeader, /SameSite=None/i)
  })

  it('keeps GET /api/admin/check and GET /api/admin/verify unaffected by Origin and Content-Type checks', async () => {
    const app = buildTestApp()
    const adminToken = await makeAdminToken()

    const checkRes = await app.request('https://api.whyknot.live/api/admin/check', {
      method: 'GET',
      headers: {
        Cookie: `adminToken=${adminToken}`,
      },
    })
    assert.strictEqual(checkRes.status, 200)
    assert.deepStrictEqual(await checkRes.json(), { ok: true, authenticated: true })

    const verifyRes = await app.request('https://api.whyknot.live/api/admin/verify', {
      method: 'GET',
      headers: {
        Cookie: `adminToken=${adminToken}`,
      },
    })
    assert.strictEqual(verifyRes.status, 200)
    assert.deepStrictEqual(await verifyRes.json(), { ok: true, valid: true })
  })

  it('allows CORS OPTIONS preflight from allowed origin on /api/admin/*', async () => {
    const app = buildTestApp()

    const res = await app.request('https://api.whyknot.live/api/admin/logout', {
      method: 'OPTIONS',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    })

    assert.strictEqual(res.status, 204)
    assert.strictEqual(res.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN)
  })

  it('wires hono/csrf on /api/admin/* in backend/src/index.ts (source guard)', () => {
    const indexSrc = readFileSync(new URL('../index.ts', import.meta.url), 'utf8')
    assert.match(indexSrc, /import\s+\{\s*csrf\s*\}\s+from\s+['"]hono\/csrf['"]/)
    assert.match(indexSrc, /app\.use\(\s*['"]\/api\/admin\/\*['"]\s*,\s*csrf\(\s*\{\s*origin:\s*corsOrigins\s*\}\s*\)\s*\)/)
  })
})
