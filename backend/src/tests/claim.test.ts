import { describe, it, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import { MongoClient } from 'mongodb'
import { z } from 'zod'
import claimRouter, { normalizeMakerHandle, type ClaimDoc } from '../routes/claim'
import adminRouter from '../routes/admin'
import { closeMongo } from '../utils/mongo'
import { sendClaimVerificationEmail } from '../utils/email'
import {
  buildClaimVerificationEmailHtml,
  buildClaimVerificationEmailText,
} from '../templates/claim-verification'
import {
  CLAIM_METHODS,
  DOMAIN_RE,
  VERIFY_TOKEN_RE,
  buildExpectedValue,
  isBlockedHostname,
  isPrivateIp,
  isPrivateIpv4,
  matchFileBody,
  matchMetaHtml,
  normalizeDomain,
  verificationFilePath,
} from '../utils/verify-checks'

const TOKEN = '9f3c1a2b4d5e6f708192a3b4c5d6e7f8'

describe('Claim token format', () => {
  it('accepts a 32-char lowercase hex token', () => {
    assert.strictEqual(VERIFY_TOKEN_RE.test(TOKEN), true)
  })

  it('rejects short, long, uppercase, and non-hex tokens', () => {
    assert.strictEqual(VERIFY_TOKEN_RE.test('abc123'), false)
    assert.strictEqual(VERIFY_TOKEN_RE.test(`${TOKEN}00`), false)
    assert.strictEqual(VERIFY_TOKEN_RE.test(TOKEN.toUpperCase()), false)
    assert.strictEqual(VERIFY_TOKEN_RE.test('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'), false)
    assert.strictEqual(VERIFY_TOKEN_RE.test(''), false)
  })
})

describe('Claim domain normalize', () => {
  it('lowercases and strips protocol, path, query, and port', () => {
    assert.strictEqual(normalizeDomain('https://Example.COM/blog?x=1'), 'example.com')
    assert.strictEqual(normalizeDomain('http://EXAMPLE.com:8080/'), 'example.com')
    assert.strictEqual(normalizeDomain('  Acme.IO. '), 'acme.io')
  })

  it('keeps subdomains intact', () => {
    assert.strictEqual(normalizeDomain('https://app.example.com/'), 'app.example.com')
  })

  it('validates public hostnames with DOMAIN_RE', () => {
    assert.strictEqual(DOMAIN_RE.test('example.com'), true)
    assert.strictEqual(DOMAIN_RE.test('app.example.co.uk'), true)
    assert.strictEqual(DOMAIN_RE.test('not a domain'), false)
    assert.strictEqual(DOMAIN_RE.test('localhost'), false)
    assert.strictEqual(DOMAIN_RE.test(''), false)
  })
})

describe('Claim method validation', () => {
  const schema = z.object({ method: z.enum(CLAIM_METHODS as unknown as ['dns', 'file', 'meta']) })

  it('accepts dns, file, and meta', () => {
    for (const method of CLAIM_METHODS) {
      assert.strictEqual(schema.safeParse({ method }).success, true)
    }
  })

  it('rejects unknown methods', () => {
    assert.strictEqual(schema.safeParse({ method: 'api-key' }).success, false)
    assert.strictEqual(schema.safeParse({ method: '' }).success, false)
    assert.strictEqual(schema.safeParse({}).success, false)
  })
})

describe('Claim SSRF guard', () => {
  it('blocks localhost variants', () => {
    assert.strictEqual(isBlockedHostname('localhost'), true)
    assert.strictEqual(isBlockedHostname('LOCALHOST'), true)
    assert.strictEqual(isBlockedHostname('app.localhost'), true)
  })

  it('blocks private IPv4 literals', () => {
    assert.strictEqual(isBlockedHostname('127.0.0.1'), true)
    assert.strictEqual(isBlockedHostname('10.0.0.5'), true)
    assert.strictEqual(isBlockedHostname('192.168.1.1'), true)
    assert.strictEqual(isBlockedHostname('172.16.4.2'), true)
    assert.strictEqual(isPrivateIpv4('172.31.255.255'), true)
    assert.strictEqual(isPrivateIpv4('172.32.0.1'), false)
  })

  it('blocks loopback IPv6', () => {
    assert.strictEqual(isPrivateIp('::1'), true)
    assert.strictEqual(isBlockedHostname('::1'), true)
  })

  it('allows public domains', () => {
    assert.strictEqual(isBlockedHostname('example.com'), false)
    assert.strictEqual(isBlockedHostname('app.example.co.uk'), false)
    assert.strictEqual(isPrivateIp('93.184.216.34'), false)
  })
})

describe('Claim file matcher', () => {
  it('matches the exact expected value in the body', () => {
    const body = `<html><body>${buildExpectedValue(TOKEN)}</body></html>`
    assert.strictEqual(matchFileBody(body, TOKEN), true)
  })

  it('rejects bodies with a different token or bare token', () => {
    assert.strictEqual(matchFileBody('whyknot-verify=wrongtoken', TOKEN), false)
    assert.strictEqual(matchFileBody(TOKEN, TOKEN), false)
    assert.strictEqual(matchFileBody('', TOKEN), false)
  })

  it('builds the canonical file path', () => {
    assert.strictEqual(verificationFilePath(TOKEN), `/whyknot-verify-${TOKEN}.html`)
  })
})

describe('Claim meta matcher', () => {
  const tag = `<meta name="whyknot-verify" content="${TOKEN}">`

  it('matches name-first tag on a fixture homepage', () => {
    const html = `<!doctype html><html><head>${tag}<title>x</title></head><body>hi</body></html>`
    assert.strictEqual(matchMetaHtml(html, TOKEN), true)
  })

  it('matches content-first attribute order', () => {
    const html = `<head><meta content="${TOKEN}" name="whyknot-verify" /></head>`
    assert.strictEqual(matchMetaHtml(html, TOKEN), true)
  })

  it('matches single quotes, extra attributes, and case differences', () => {
    const html = `<HEAD><META NAME='whyknot-verify' DATA-x="1" CONTENT='${TOKEN}'></HEAD>`
    assert.strictEqual(matchMetaHtml(html, TOKEN), true)
  })

  it('rejects wrong tokens and unrelated meta tags', () => {
    assert.strictEqual(matchMetaHtml(tag.replace(TOKEN, 'wrongtoken'), TOKEN), false)
    assert.strictEqual(matchMetaHtml('<meta name="description" content="hi">', TOKEN), false)
    assert.strictEqual(matchMetaHtml('', TOKEN), false)
  })
})

describe('Claim handle normalization', () => {
  it('strips leading @ symbols and trims whitespace', () => {
    assert.strictEqual(normalizeMakerHandle('@ada'), 'ada')
    assert.strictEqual(normalizeMakerHandle('  @@ada_1  '), 'ada_1')
    assert.strictEqual(normalizeMakerHandle('ada-dev'), 'ada-dev')
    assert.strictEqual(normalizeMakerHandle('@@@'), '')
  })
})

describe('Claim verification email templates and sender', () => {
  it('renders DNS, file, and meta instructions with token and resume link', () => {
    const resumeUrl = 'https://www.whyknot.live/maker/claim?handle=ada'
    for (const method of CLAIM_METHODS) {
      const html = buildClaimVerificationEmailHtml({
        makerHandle: 'ada',
        domain: 'ada.build',
        method,
        token: TOKEN,
        resumeUrl,
      })
      const text = buildClaimVerificationEmailText({
        makerHandle: 'ada',
        domain: 'ada.build',
        method,
        token: TOKEN,
        resumeUrl,
      })
      assert.ok(html.includes(TOKEN), `HTML (${method}) must include token`)
      assert.ok(html.includes(resumeUrl), `HTML (${method}) must include resume link`)
      assert.ok(text.includes(TOKEN), `Text (${method}) must include token`)
      assert.ok(text.includes(resumeUrl), `Text (${method}) must include resume link`)
      if (method === 'dns') {
        assert.ok(html.includes(`whyknot-verify=${TOKEN}`))
        assert.ok(text.includes(`Value: whyknot-verify=${TOKEN}`))
      } else if (method === 'file') {
        assert.ok(html.includes(verificationFilePath(TOKEN)))
        assert.ok(text.includes(`Path: ${verificationFilePath(TOKEN)}`))
      } else {
        assert.ok(html.includes('&lt;meta name=&quot;whyknot-verify&quot;'))
        assert.ok(text.includes(`<meta name="whyknot-verify" content="${TOKEN}">`))
      }
    }
  })

  it('skips sending cleanly when ENABLE_EMAIL is disabled or RESEND_API_KEY is missing', async () => {
    const prevEnable = process.env.ENABLE_EMAIL
    const prevKey = process.env.RESEND_API_KEY
    try {
      delete process.env.ENABLE_EMAIL
      const disabled = await sendClaimVerificationEmail('ada@ada.build', {
        makerHandle: 'ada',
        domain: 'ada.build',
        method: 'dns',
        token: TOKEN,
      })
      assert.deepStrictEqual(disabled, { ok: false, reason: 'disabled' })

      process.env.ENABLE_EMAIL = '1'
      delete process.env.RESEND_API_KEY
      const noKey = await sendClaimVerificationEmail('ada@ada.build', {
        makerHandle: 'ada',
        domain: 'ada.build',
        method: 'dns',
        token: TOKEN,
      })
      assert.deepStrictEqual(noKey, { ok: false, reason: 'no_key' })
    } finally {
      if (prevEnable === undefined) delete process.env.ENABLE_EMAIL
      else process.env.ENABLE_EMAIL = prevEnable
      if (prevKey === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = prevKey
    }
  })
})

describe('Claim and Admin Claims routes', () => {
  const ADMIN_SECRET = 'test_admin_secret_at_least_32_characters_long'
  const claimsStore: ClaimDoc[] = []
  const origConnect = MongoClient.prototype.connect
  const origDb = MongoClient.prototype.db
  const origClose = MongoClient.prototype.close
  const savedEnv: Record<string, string | undefined> = {}

  function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
      const val = doc[key]
      if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
        const obj = cond as Record<string, unknown>
        if ('$in' in obj && Array.isArray(obj.$in)) {
          if (!obj.$in.includes(val)) return false
        } else if ('$exists' in obj) {
          const exists = val !== undefined
          if (Boolean(obj.$exists) !== exists) return false
        } else if ('$regex' in obj && typeof obj.$regex === 'string') {
          const re = new RegExp(obj.$regex, typeof obj.$options === 'string' ? obj.$options : '')
          if (typeof val !== 'string' || !re.test(val)) return false
        }
      } else if (val !== cond) {
        return false
      }
    }
    return true
  }

  function makeFakeDb() {
    const fakeCollection = {
      createIndex: async () => 'ok',
      indexes: async () => [],
      dropIndex: async () => ({}),
      insertOne: async (doc: ClaimDoc) => {
        claimsStore.push({ ...doc })
        return { acknowledged: true, insertedId: doc.claimId }
      },
      findOne: async (filter: Record<string, unknown>) => {
        const hit = claimsStore.find((d) => matchesFilter(d as unknown as Record<string, unknown>, filter))
        return hit ? { ...hit } : null
      },
      countDocuments: async (filter: Record<string, unknown> = {}) => {
        return claimsStore.filter((d) => matchesFilter(d as unknown as Record<string, unknown>, filter)).length
      },
      updateOne: async (filter: Record<string, unknown>, update: { $set?: Partial<ClaimDoc> }) => {
        const idx = claimsStore.findIndex((d) => matchesFilter(d as unknown as Record<string, unknown>, filter))
        if (idx === -1) return { matchedCount: 0, modifiedCount: 0 }
        if (update.$set) {
          claimsStore[idx] = { ...claimsStore[idx], ...update.$set }
        }
        return { matchedCount: 1, modifiedCount: 1 }
      },
      find: (filter: Record<string, unknown> = {}) => {
        let rows = claimsStore
          .filter((d) => matchesFilter(d as unknown as Record<string, unknown>, filter))
          .map((d) => ({ ...d }))
        const cursor = {
          sort: (spec: Record<string, number>) => {
            if (spec.createdAt) {
              rows = rows.sort((a, b) => (a.createdAt.valueOf() - b.createdAt.valueOf()) * spec.createdAt)
            }
            return cursor
          },
          skip: (n: number) => {
            rows = rows.slice(n)
            return cursor
          },
          limit: (n: number) => {
            rows = rows.slice(0, n)
            return cursor
          },
          project: () => cursor,
          toArray: async () => rows,
        }
        return cursor
      },
    }

    return {
      admin: () => ({ ping: async () => ({ ok: 1 }) }),
      collection: () => fakeCollection,
    }
  }

  const app = new Hono()
  app.route('/api', claimRouter)
  app.route('/api', adminRouter)

  before(async () => {
    for (const key of ['MONGODB_URI', 'MONGODB_DB', 'ADMIN_JWT_SECRET', 'ADMIN_PASSWORD_HASH', 'ENABLE_EMAIL', 'USE_REDIS_RATE_LIMIT']) {
      savedEnv[key] = process.env[key]
    }
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_JWT_SECRET = ADMIN_SECRET
    process.env.ADMIN_PASSWORD_HASH = `$2b$10$${'a'.repeat(53)}`
    delete process.env.ENABLE_EMAIL
    delete process.env.USE_REDIS_RATE_LIMIT

    await closeMongo()
    MongoClient.prototype.connect = (async function (this: MongoClient) {
      return this
    }) as typeof MongoClient.prototype.connect
    MongoClient.prototype.db = (() => makeFakeDb()) as unknown as typeof MongoClient.prototype.db
    MongoClient.prototype.close = (async () => {}) as typeof MongoClient.prototype.close
  })

  beforeEach(() => {
    claimsStore.length = 0
  })

  after(async () => {
    await closeMongo()
    MongoClient.prototype.connect = origConnect
    MongoClient.prototype.db = origDb
    MongoClient.prototype.close = origClose
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  })

  it('normalizes @ada on POST /api/claim/start and returns 201 when email is disabled', async () => {
    const res = await app.request('/api/claim/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
      body: JSON.stringify({
        makerHandle: '@ada',
        domain: 'https://Ada.Build/about',
        method: 'dns',
        ownerEmail: 'ada@ada.build',
      }),
    })
    assert.strictEqual(res.status, 201)
    const body = (await res.json()) as Record<string, unknown>
    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.makerHandle, 'ada')
    assert.strictEqual(body.domain, 'ada.build')
    assert.strictEqual(body.status, 'pending')
    assert.strictEqual(claimsStore.length, 1)
    assert.strictEqual(claimsStore[0].makerHandle, 'ada')
  })

  it('returns field-specific validation error codes for handle, domain, and email', async () => {
    const cases: Array<{ body: Record<string, unknown>; expected: string }> = [
      { body: { makerHandle: '@@@', domain: 'ada.build', method: 'dns', ownerEmail: 'ada@ada.build' }, expected: 'invalid_handle' },
      { body: { makerHandle: 'ada', domain: 'not a domain', method: 'dns', ownerEmail: 'ada@ada.build' }, expected: 'invalid_domain' },
      { body: { makerHandle: 'ada', domain: 'localhost', method: 'dns', ownerEmail: 'ada@ada.build' }, expected: 'blocked_domain' },
      { body: { makerHandle: 'ada', domain: 'ada.build', method: 'dns', ownerEmail: 'not-an-email' }, expected: 'invalid_email' },
    ]
    for (let i = 0; i < cases.length; i += 1) {
      const res = await app.request('/api/claim/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `198.51.100.${i + 10}` },
        body: JSON.stringify(cases[i].body),
      })
      assert.strictEqual(res.status, 400)
      const data = (await res.json()) as { error: string }
      assert.strictEqual(data.error, cases[i].expected)
    }
  })

  it('normalizes @ada on GET /api/claim/status and never exposes token or ownerEmail', async () => {
    claimsStore.push({
      claimId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      makerHandle: 'ada',
      domain: 'ada.build',
      method: 'dns',
      ownerEmail: 'ada@ada.build',
      token: TOKEN,
      status: 'verified',
      checkLog: [{ at: new Date(), ok: true, detail: 'dns_txt_match' }],
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const res = await app.request('/api/claim/status?makerHandle=@ada')
    assert.strictEqual(res.status, 200)
    const body = (await res.json()) as { ok: boolean; claim: Record<string, unknown> }
    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.claim.makerHandle, 'ada')
    assert.strictEqual(body.claim.status, 'verified')
    assert.strictEqual('token' in body.claim, false)
    assert.strictEqual('ownerEmail' in body.claim, false)
  })

  it('counts verified and open claims in GET /api/admin/claims?stats=1', async () => {
    const now = new Date()
    const earlier = new Date(now.valueOf() - 3_600_000)
    claimsStore.push(
      { claimId: '111111111111111111111111', makerHandle: 'a', domain: 'a.com', method: 'dns', ownerEmail: 'a@a.com', token: TOKEN, status: 'verified', checkLog: [], createdAt: now, updatedAt: now },
      { claimId: '222222222222222222222222', makerHandle: 'b', domain: 'b.com', method: 'file', ownerEmail: 'b@b.com', token: TOKEN, status: 'pending', checkLog: [], createdAt: now, updatedAt: now },
      { claimId: '333333333333333333333333', makerHandle: 'c', domain: 'c.com', method: 'meta', ownerEmail: 'c@c.com', token: TOKEN, status: 'failed', checkLog: [], createdAt: now, updatedAt: now },
      { claimId: '444444444444444444444444', makerHandle: 'd', domain: 'd.com', method: 'dns', ownerEmail: 'd@d.com', token: TOKEN, status: 'approved', checkLog: [], createdAt: earlier, updatedAt: now, reviewedAt: now }
    )

    const jwt = await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 }, ADMIN_SECRET)
    const res = await app.request('/api/admin/claims?stats=1', {
      headers: { Cookie: `adminToken=${jwt}` },
    })
    assert.strictEqual(res.status, 200)
    const body = (await res.json()) as { ok: boolean; stats: { verified: number; open: number; pending: number; approved: number; medianReviewTimeMs: number } }
    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.stats.verified, 1)
    assert.strictEqual(body.stats.open, 3)
    assert.strictEqual(body.stats.pending, 1)
    assert.strictEqual(body.stats.approved, 1)
    assert.strictEqual(body.stats.medianReviewTimeMs, 3_600_000)
  })

  it('approves verified claims with note/reviewedAt and returns 409 when already decided', async () => {
    const now = new Date()
    claimsStore.push({
      claimId: '555555555555555555555555',
      makerHandle: 'ada',
      domain: 'ada.build',
      method: 'dns',
      ownerEmail: 'ada@ada.build',
      token: TOKEN,
      status: 'verified',
      checkLog: [{ at: now, ok: true, detail: 'dns_txt_match' }],
      createdAt: now,
      updatedAt: now,
    })

    const jwt = await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 }, ADMIN_SECRET)
    const approveRes = await app.request('/api/admin/claims/555555555555555555555555', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `adminToken=${jwt}` },
      body: JSON.stringify({ decision: 'approved', note: 'DNS TXT verified on ada.build' }),
    })
    assert.strictEqual(approveRes.status, 200)
    assert.strictEqual(claimsStore[0].status, 'approved')
    assert.strictEqual(claimsStore[0].reviewerNote, 'DNS TXT verified on ada.build')
    assert.ok(claimsStore[0].reviewedAt instanceof Date)

    const duplicateRes = await app.request('/api/admin/claims/555555555555555555555555', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `adminToken=${jwt}` },
      body: JSON.stringify({ decision: 'rejected', note: 'Too late' }),
    })
    assert.strictEqual(duplicateRes.status, 409)
    const dupBody = (await duplicateRes.json()) as { error: string; status: string }
    assert.strictEqual(dupBody.error, 'already_decided')
    assert.strictEqual(dupBody.status, 'approved')

    const missingRes = await app.request('/api/admin/claims/999999999999999999999999', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `adminToken=${jwt}` },
      body: JSON.stringify({ decision: 'approved' }),
    })
    assert.strictEqual(missingRes.status, 404)
  })
})
