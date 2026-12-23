import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { decode, sign } from 'hono/jwt'
import { z } from 'zod'
import claimRouter, {
  createClaimRouter,
  normalizeMakerHandle,
  startSchema,
  verifiedClaimsTruncationWarning,
  type ClaimDb,
  type ClaimDoc,
} from '../routes/claim'
import {
  CLAIM_RESUME_AUDIENCE,
  CLAIM_RESUME_TTL_SECONDS,
  claimResumeSecret,
  signClaimResumeToken,
  verifyClaimResumeToken,
} from '../utils/claim-resume'
import {
  buildClaimVerificationEmailHtml,
  buildClaimVerificationEmailText,
} from '../templates/claim-verification'
import * as emailUtils from '../utils/email'
import { signMakerSession } from '../utils/maker-session'
import {
  CLAIM_METHODS,
  DOMAIN_RE,
  VERIFY_TOKEN_RE,
  buildExpectedValue,
  checkFile,
  checkMeta,
  isBlockedHostname,
  isPrivateIp,
  isPrivateIpv4,
  matchFileBody,
  matchMetaHtml,
  normalizeDomain,
  verificationFilePath,
} from '../utils/verify-checks'

const TOKEN = '9f3c1a2b4d5e6f708192a3b4c5d6e7f8'

describe('Claim verification email', () => {
  it('sends method-specific instructions without treating email as ownership proof', async () => {
    const savedEnable = process.env.ENABLE_EMAIL
    const savedKey = process.env.RESEND_API_KEY
    const originalFetch = globalThis.fetch
    const messages: Array<{ to: string[]; html: string; text: string }> = []
    try {
      process.env.ENABLE_EMAIL = '1'
      process.env.RESEND_API_KEY = 're_fixture_only'
      globalThis.fetch = async () => new Response(JSON.stringify({ id: 'fixture-email' }))
      const send = emailUtils.sendClaimVerificationEmail
      assert.strictEqual(typeof send, 'function')
      globalThis.fetch = async (_url, init) => {
        messages.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ id: 'fixture-email' }))
      }
      for (const method of CLAIM_METHODS) {
        const result = await send('owner@example.com', { makerHandle: '<maker>', domain: 'example.com', method, token: TOKEN })
        assert.strictEqual(result.ok, true)
      }
      assert.strictEqual(messages.length, 3)
      assert.deepStrictEqual(messages[0].to, ['owner@example.com'])
      assert.ok(messages[0].text.includes('_whyknot.example.com'))
      assert.ok(messages[0].text.includes(buildExpectedValue(TOKEN)))
      assert.ok(messages[1].text.includes(verificationFilePath(TOKEN)))
      assert.ok(messages[2].text.includes(`<meta name="whyknot-verify" content="${TOKEN}">`))
      assert.ok(messages[0].html.includes('&lt;maker&gt;'))
      assert.ok(!messages[0].html.includes('<maker>'))
      assert.ok(messages[0].text.includes('does not verify ownership'))

      globalThis.fetch = async () => new Response(JSON.stringify({ name: 'validation_error', message: 'Fixture rejection' }), { status: 422 })
      assert.strictEqual((await send('owner@example.com', { makerHandle: 'maker', domain: 'example.com', method: 'dns', token: TOKEN })).ok, false)
      globalThis.fetch = async () => { throw new Error('Fixture network failure') }
      assert.strictEqual((await send('owner@example.com', { makerHandle: 'maker', domain: 'example.com', method: 'dns', token: TOKEN })).ok, false)

      process.env.ENABLE_EMAIL = '0'
      let requested = false
      globalThis.fetch = async () => { requested = true; throw new Error('Disabled email must not make a request') }
      assert.deepStrictEqual(await send('owner@example.com', { makerHandle: 'maker', domain: 'example.com', method: 'dns', token: TOKEN }), { ok: false, reason: 'disabled' })
      assert.strictEqual(requested, false)
      process.env.ENABLE_EMAIL = '1'
      delete process.env.RESEND_API_KEY
      assert.deepStrictEqual(await send('owner@example.com', { makerHandle: 'maker', domain: 'example.com', method: 'dns', token: TOKEN }), { ok: false, reason: 'no_key' })
      assert.strictEqual(requested, false)
    } finally {
      globalThis.fetch = originalFetch
      if (savedEnable === undefined) delete process.env.ENABLE_EMAIL
      else process.env.ENABLE_EMAIL = savedEnable
      if (savedKey === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = savedKey
    }
  })

  it('stores the claim, then reports the provider result it parsed on the response', async () => {
    const fixtures = {
      MONGODB_URI: 'mongodb://127.0.0.1:1',
      MONGODB_DB: 'whyknot_claim_fixture',
      ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
      ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
    }
    const saved = new Map(Object.keys(fixtures).map((key) => [key, process.env[key]]))
    Object.assign(process.env, fixtures)
    try {
      const rows: ClaimDoc[] = []
      const db: ClaimDb = {
        collection: () => ({
          insertOne: async (doc: ClaimDoc) => {
            rows.push(doc)
            return { acknowledged: true }
          },
          findOne: async () => null,
          updateOne: async () => ({ matchedCount: 0 }),
          find: () => ({
            sort: () => ({
              limit: () => ({ toArray: async () => [] }),
            }),
          }),
        }),
      }
      let sentAfterInsert = false
      const router = createClaimRouter({
        db: async () => db,
        sendEmail: async (to, doc) => {
          sentAfterInsert = rows.length === 1 && rows[0].claimId === doc.claimId && to === doc.ownerEmail
          return { ok: false, reason: 'disabled' }
        },
      })
      const response = await router.request('/claim/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          makerHandle: 'maker',
          domain: 'example.com',
          method: 'dns',
          ownerEmail: 'owner@example.com',
        }),
      })
      assert.strictEqual(response.status, 201)
      const body = (await response.json()) as { ok: boolean; emailSent: boolean; claimId: string }
      assert.strictEqual(body.ok, true)
      assert.strictEqual(sentAfterInsert, true, 'the mail is sent only after the claim is stored')
      assert.strictEqual(body.emailSent, false, 'the response carries the provider result, not a constant')
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})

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
    assert.strictEqual(isPrivateIpv4('100.64.0.1'), true)
  })

  it('blocks loopback, link-local, NAT64, and IPv4-mapped IPv6', () => {
    assert.strictEqual(isPrivateIp('::1'), true)
    assert.strictEqual(isBlockedHostname('::1'), true)
    for (const ip of [
      '::ffff:7f00:1',
      '::ffff:a9fe:a9fe',
      '0:0:0:0:0:0:0:1',
      'fe81::1',
      '::127.0.0.1',
      '64:ff9b::7f00:1',
    ]) {
      assert.strictEqual(isPrivateIp(ip), true, `Expected isPrivateIp(${ip}) to be true`)
      assert.strictEqual(isBlockedHostname(ip), true, `Expected isBlockedHostname(${ip}) to be true`)
    }
  })

  it('allows public domains and public IPs', () => {
    assert.strictEqual(isBlockedHostname('example.com'), false)
    assert.strictEqual(isBlockedHostname('app.example.co.uk'), false)
    assert.strictEqual(isPrivateIp('93.184.216.34'), false)
    assert.strictEqual(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946'), false)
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

describe('Claim maker handle normalization', () => {
  it('strips a leading @ and surrounding whitespace', () => {
    assert.strictEqual(normalizeMakerHandle('@ada'), 'ada')
    assert.strictEqual(normalizeMakerHandle('  @ada_dev  '), 'ada_dev')
    assert.strictEqual(normalizeMakerHandle('ada-1'), 'ada-1')
  })

  it('accepts @ada in startSchema and outputs normalized ada', () => {
    const parsed = startSchema.safeParse({
      makerHandle: '@ada',
      domain: 'example.com',
      method: 'dns',
      ownerEmail: 'founder@example.com',
    })
    assert.strictEqual(parsed.success, true)
    if (parsed.success) {
      assert.strictEqual(parsed.data.makerHandle, 'ada')
    }
  })

  it('rejects bare @ or double @@ handles in startSchema', () => {
    for (const badHandle of ['@', '@@ada', '   ', 'ada!']) {
      const parsed = startSchema.safeParse({
        makerHandle: badHandle,
        domain: 'example.com',
        method: 'dns',
        ownerEmail: 'founder@example.com',
      })
      assert.strictEqual(parsed.success, false, `expected ${badHandle} to fail`)
    }
  })
})

describe('Claim resume JWT tokens', () => {
  const SECRET = 'claim_resume_test_secret_at_least_32_chars'
  const OTHER_SECRET = 'another_claim_resume_secret_at_least_32'
  const CLAIM_ID = 'a1b2c3d4e5f60718293a4b5c'

  it('round-trips a claimId with 7-day expiry and claim-resume audience', async () => {
    const jwt = await signClaimResumeToken(CLAIM_ID, SECRET)
    const verified = await verifyClaimResumeToken(jwt, SECRET)
    assert.deepStrictEqual(verified, { claimId: CLAIM_ID })

    const decoded = decode(jwt)
    assert.strictEqual(decoded.payload.aud, CLAIM_RESUME_AUDIENCE)
    const exp = decoded.payload.exp
    assert.ok(typeof exp === 'number')
    assert.ok(Math.abs(exp - (Math.floor(Date.now() / 1000) + CLAIM_RESUME_TTL_SECONDS)) <= 2)
  })

  it('rejects tampered, wrong-secret, expired, and wrong-audience tokens', async () => {
    const valid = await signClaimResumeToken(CLAIM_ID, SECRET)
    assert.strictEqual(await verifyClaimResumeToken(`${valid.slice(0, -3)}xyz`, SECRET), null)
    assert.strictEqual(await verifyClaimResumeToken(valid, OTHER_SECRET), null)

    const expired = await sign(
      { aud: CLAIM_RESUME_AUDIENCE, claimId: CLAIM_ID, exp: Math.floor(Date.now() / 1000) - 5 },
      SECRET,
      'HS256'
    )
    assert.strictEqual(await verifyClaimResumeToken(expired, SECRET), null)

    const makerToken = await sign(
      { aud: 'whyknot-maker', claimId: CLAIM_ID, exp: Math.floor(Date.now() / 1000) + 3600 },
      SECRET,
      'HS256'
    )
    assert.strictEqual(await verifyClaimResumeToken(makerToken, SECRET), null)
  })

  it('prefers MAKER_SESSION_SECRET and falls back to ADMIN_JWT_SECRET', () => {
    assert.strictEqual(
      claimResumeSecret({ MAKER_SESSION_SECRET: 'dedicated', ADMIN_JWT_SECRET: 'admin' }),
      'dedicated'
    )
    assert.strictEqual(claimResumeSecret({ ADMIN_JWT_SECRET: 'admin' }), 'admin')
  })
})

describe('GET /api/claim/resume auth and privacy guards', () => {
  const SECRET = 'claim_resume_route_secret_at_least_32_chars'
  const saved = {
    MONGODB_URI: process.env.MONGODB_URI,
    MONGODB_DB: process.env.MONGODB_DB,
    ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    MAKER_SESSION_SECRET: process.env.MAKER_SESSION_SECRET,
  }

  async function withEnv(fn: () => Promise<Response>): Promise<Response> {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_JWT_SECRET = SECRET
    process.env.ADMIN_PASSWORD_HASH = `$2b$12$${'a'.repeat(53)}`
    delete process.env.MAKER_SESSION_SECRET
    try {
      return await fn()
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  }

  it('returns 401 when token is missing or invalid before touching MongoDB', async () => {
    const resMissing = await withEnv(() => Promise.resolve(claimRouter.request('/claim/resume')))
    assert.strictEqual(resMissing.status, 401)
    assert.deepStrictEqual(await resMissing.json(), { error: 'invalid_resume_token' })

    const resBad = await withEnv(() =>
      Promise.resolve(claimRouter.request('/claim/resume?token=not-a-jwt'))
    )
    assert.strictEqual(resBad.status, 401)
  })

  it('validates resume token before resolveDb and removes email TODO (source guard)', () => {
    const src = readFileSync(new URL('../routes/claim.ts', import.meta.url), 'utf8')
    assert.ok(!src.includes('TODO: send owner email'), 'email TODO must be removed')

    const resumeStart = src.indexOf("router.get('/claim/resume'")
    assert.ok(resumeStart > -1)
    const resumeBody = src.slice(resumeStart, src.indexOf("router.post('/claim/check'"))
    assert.ok(resumeBody.indexOf('enforceRateLimit(') < resumeBody.indexOf('verifyClaimResumeToken('))
    assert.ok(resumeBody.indexOf('verifyClaimResumeToken(') < resumeBody.indexOf('resolveDb('))

    const statusStart = src.indexOf("router.get('/claim/status'")
    const statusEnd = src.indexOf("router.get('/claims/verified'")
    const statusBody = src.slice(statusStart, statusEnd)
    assert.ok(!statusBody.includes('ownerEmail'), 'public status must never expose ownerEmail')
    assert.ok(!statusBody.includes('token:'), 'public status must never expose token')
  })
})

describe('Claim verification email template and delivery', () => {
  it('renders DNS, file, and meta instructions plus signed resume URL without exclamation marks', () => {
    for (const method of ['dns', 'file', 'meta'] as const) {
      const input = {
        makerHandle: 'ada',
        domain: 'example.com',
        method,
        token: TOKEN,
        expected: buildExpectedValue(TOKEN),
        filePath: verificationFilePath(TOKEN),
        resumeUrl: 'https://www.whyknot.live/maker/claim?resume=signed.jwt.here',
      }
      const html = buildClaimVerificationEmailHtml(input)
      const text = buildClaimVerificationEmailText(input)
      assert.ok(html.includes(TOKEN))
      assert.ok(html.includes(input.resumeUrl))
      assert.ok(text.includes(TOKEN))
      assert.ok(text.includes(input.resumeUrl))
      assert.ok(!text.includes('!'), 'copy voice must avoid exclamation marks')
    }
  })

  it('returns disabled cleanly when ENABLE_EMAIL is not 1', async () => {
    const prev = process.env.ENABLE_EMAIL
    process.env.ENABLE_EMAIL = '0'
    try {
      const res = await emailUtils.sendClaimVerificationEmail('founder@example.com', {
        makerHandle: 'ada',
        domain: 'example.com',
        method: 'dns',
        token: TOKEN,
        expected: buildExpectedValue(TOKEN),
        filePath: verificationFilePath(TOKEN),
        resumeToken: 'jwt-token',
      })
      assert.deepStrictEqual(res, { ok: false, reason: 'disabled' })
    } finally {
      if (prev === undefined) delete process.env.ENABLE_EMAIL
      else process.env.ENABLE_EMAIL = prev
    }
  })
})

describe('Claim checkMeta redirect handling and SSRF protection', () => {
  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

  it('follows 301 redirect from example.com to www.example.com and matches meta tag', async () => {
    const visited: string[] = []
    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input)
      visited.push(url)
      if (url === 'https://example.com/') {
        return new Response(null, {
          status: 301,
          headers: { location: 'https://www.example.com/' },
        })
      }
      return new Response(
        `<!doctype html><html><head><meta name="whyknot-verify" content="${TOKEN}"></head></html>`,
        { status: 200, headers: { 'content-type': 'text/html' } }
      )
    }) as typeof fetch

    const res = await checkMeta('example.com', TOKEN, {
      fetchFn,
      lookupFn: publicLookup,
    })
    assert.deepStrictEqual(res, { ok: true, detail: 'meta_match' })
    assert.deepStrictEqual(visited, ['https://example.com/', 'https://www.example.com/'])
  })

  it('follows relative redirects up to 5 hops and stops after 5 hops', async () => {
    const fetchFive = (async (input: string | URL | Request) => {
      const url = new URL(String(input))
      const step = url.pathname === '/' ? 0 : Number(url.pathname.slice(1))
      if (step < 5) {
        return new Response(null, { status: 302, headers: { location: `/${step + 1}` } })
      }
      return new Response(`<meta name="whyknot-verify" content="${TOKEN}">`, { status: 200 })
    }) as typeof fetch

    const okRes = await checkMeta('example.com', TOKEN, {
      fetchFn: fetchFive,
      lookupFn: publicLookup,
    })
    assert.deepStrictEqual(okRes, { ok: true, detail: 'meta_match' })

    const fetchSix = (async (input: string | URL | Request) => {
      const url = new URL(String(input))
      const step = url.pathname === '/' ? 0 : Number(url.pathname.slice(1))
      if (step < 6) {
        return new Response(null, { status: 308, headers: { location: `/${step + 1}` } })
      }
      return new Response(`<meta name="whyknot-verify" content="${TOKEN}">`, { status: 200 })
    }) as typeof fetch

    const tooMany = await checkMeta('example.com', TOKEN, {
      fetchFn: fetchSix,
      lookupFn: publicLookup,
    })
    assert.deepStrictEqual(tooMany, { ok: false, detail: 'meta_too_many_redirects' })
  })

  it('blocks redirect hops targeting localhost or private IPs before fetching them', async () => {
    const visited: string[] = []
    const fetchToLocalhost = (async (input: string | URL | Request) => {
      const url = String(input)
      visited.push(url)
      return new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1/admin' },
      })
    }) as typeof fetch

    const res1 = await checkMeta('example.com', TOKEN, {
      fetchFn: fetchToLocalhost,
      lookupFn: publicLookup,
    })
    assert.deepStrictEqual(res1, { ok: false, detail: 'blocked_target' })
    assert.deepStrictEqual(visited, ['https://example.com/'])

    const visitedDns: string[] = []
    const fetchToInternalHost = (async (input: string | URL | Request) => {
      visitedDns.push(String(input))
      return new Response(null, {
        status: 307,
        headers: { location: 'https://internal.corp.example/' },
      })
    }) as typeof fetch

    const res2 = await checkMeta('example.com', TOKEN, {
      fetchFn: fetchToInternalHost,
      lookupFn: async (hostname: string) => {
        if (hostname === 'internal.corp.example') return [{ address: '10.0.0.42', family: 4 }]
        return [{ address: '93.184.216.34', family: 4 }]
      },
    })
    assert.deepStrictEqual(res2, { ok: false, detail: 'blocked_target' })
    assert.deepStrictEqual(visitedDns, ['https://example.com/'])
  })

  it('keeps checkFile non-redirecting on 3xx responses', async () => {
    const fetchRedirect = (async () =>
      new Response(null, {
        status: 301,
        headers: { location: 'https://www.example.com/file.html' },
      })) as typeof fetch

    const res = await checkFile('example.com', TOKEN, {
      fetchFn: fetchRedirect,
      lookupFn: publicLookup,
    })
    assert.deepStrictEqual(res, { ok: false, detail: 'redirect_not_followed' })
  })
})

// A full page may have cut off an approved claim; a missing claim takes a live badge off a
// maker's profile. The read must say so, and must stay quiet when nothing can have been dropped.
describe('verified claims truncation warning', () => {
  it('warns only when the page came back full', () => {
    assert.match(String(verifiedClaimsTruncationWarning(500, 500)), /older approved claim may be missing/)
    assert.strictEqual(verifiedClaimsTruncationWarning(499, 500), null)
    assert.strictEqual(verifiedClaimsTruncationWarning(0, 500), null)
  })
})

function makeInMemoryClaimDb(initial: ClaimDoc[]): { db: ClaimDb; rows: ClaimDoc[] } {
  const rows: ClaimDoc[] = [...initial]
  const matches = (doc: ClaimDoc, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([key, value]) => (doc as Record<string, unknown>)[key] === value)

  const db: ClaimDb = {
    collection: () => ({
      insertOne: async (doc: ClaimDoc) => {
        rows.push(doc)
        return { acknowledged: true }
      },
      findOne: async (filter: Record<string, unknown>) => rows.find((doc) => matches(doc, filter)) ?? null,
      updateOne: async (
        filter: Record<string, unknown>,
        update: { $set?: Partial<ClaimDoc>; $push?: { checkLog?: ClaimDoc['checkLog'][number] } }
      ) => {
        const target = rows.find((doc) => matches(doc, filter))
        if (!target) return { matchedCount: 0 }
        if (update.$set) Object.assign(target, update.$set)
        if (update.$push?.checkLog) target.checkLog.push(update.$push.checkLog)
        return { matchedCount: 1 }
      },
      find: (filter: Record<string, unknown>) => {
        const filtered = rows.filter((doc) => matches(doc, filter))
        return {
          sort: (spec: { createdAt?: number }) => {
            const sorted = [...filtered].sort((a, b) =>
              spec.createdAt === -1
                ? b.createdAt.getTime() - a.createdAt.getTime()
                : a.createdAt.getTime() - b.createdAt.getTime()
            )
            return {
              limit: (n: number) => ({
                toArray: async () => sorted.slice(0, n),
              }),
            }
          },
        }
      },
    }),
  }

  return { db, rows }
}

function makeClaimDoc(overrides: Partial<ClaimDoc> = {}): ClaimDoc {
  const now = new Date('2026-12-01T00:00:00.000Z')
  return {
    claimId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    makerHandle: 'alice',
    domain: 'alice.example',
    method: 'dns',
    ownerEmail: 'alice@example.com',
    token: TOKEN,
    status: 'approved',
    checkLog: [{ at: now, ok: true, detail: 'txt matched' }],
    createdAt: now,
    updatedAt: now,
    reviewedAt: now,
    ...overrides,
  }
}

describe('Claim route protections', () => {
  const TEST_SECRET = 'claim-route-test-secret-at-least-32-chars'
  const ENV_FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_claim_route_test',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: TEST_SECRET,
  }

  async function withEnv(fn: () => Promise<void>) {
    const saved = new Map(Object.keys(ENV_FIXTURES).map((key) => [key, process.env[key]]))
    Object.assign(process.env, ENV_FIXTURES)
    try {
      await fn()
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }

  it('rejects unauthenticated POST /claim/start when an approved claim already exists', async () => {
    await withEnv(async () => {
      const { db, rows } = makeInMemoryClaimDb([makeClaimDoc({ makerHandle: 'alice', status: 'approved' })])
      const router = createClaimRouter({
        db: async () => db,
        secret: () => TEST_SECRET,
        sendEmail: async () => ({ ok: true }),
      })

      const res = await router.request('/claim/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          makerHandle: 'alice',
          domain: 'attacker.example',
          method: 'dns',
          ownerEmail: 'attacker@example.com',
        }),
      })

      assert.strictEqual(res.status, 409)
      const body = (await res.json()) as { error: string }
      assert.strictEqual(body.error, 'already_claimed')
      assert.strictEqual(rows.length, 1, 'no new claim document should be inserted')
    })
  })

  it('rejects POST /claim/start for an approved handle when maker session belongs to another handle', async () => {
    await withEnv(async () => {
      const { db, rows } = makeInMemoryClaimDb([makeClaimDoc({ makerHandle: 'alice', status: 'approved' })])
      const router = createClaimRouter({
        db: async () => db,
        secret: () => TEST_SECRET,
        sendEmail: async () => ({ ok: true }),
      })
      const bobToken = await signMakerSession({ slug: 'bob-app', makerHandle: 'bob' }, TEST_SECRET)

      const res = await router.request('/claim/start', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          makerHandle: 'alice',
          domain: 'bob.example',
          method: 'dns',
          ownerEmail: 'bob@example.com',
        }),
      })

      assert.strictEqual(res.status, 409)
      assert.strictEqual(rows.length, 1)
    })
  })

  it('allows POST /claim/start for an approved handle with a valid maker session for that handle', async () => {
    await withEnv(async () => {
      const { db, rows } = makeInMemoryClaimDb([makeClaimDoc({ makerHandle: 'alice', status: 'approved' })])
      const router = createClaimRouter({
        db: async () => db,
        secret: () => TEST_SECRET,
        sendEmail: async () => ({ ok: true }),
      })
      const aliceToken = await signMakerSession({ slug: 'alice-app', makerHandle: 'alice' }, TEST_SECRET)

      const res = await router.request('/claim/start', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          makerHandle: 'alice',
          domain: 'new-alice.example',
          method: 'dns',
          ownerEmail: 'alice@example.com',
        }),
      })

      assert.strictEqual(res.status, 201)
      assert.strictEqual(rows.length, 2)
    })
  })

  it('prioritizes approved claims in GET /claim/status even when a newer pending claim exists and omits claimId', async () => {
    await withEnv(async () => {
      const olderApproved = makeClaimDoc({
        claimId: '111111111111111111111111',
        makerHandle: 'alice',
        domain: 'alice.example',
        status: 'approved',
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        updatedAt: new Date('2026-11-02T00:00:00.000Z'),
      })
      const newerPending = makeClaimDoc({
        claimId: '222222222222222222222222',
        makerHandle: 'alice',
        domain: 'new-alice.example',
        status: 'pending',
        createdAt: new Date('2026-12-10T00:00:00.000Z'),
        updatedAt: new Date('2026-12-10T00:00:00.000Z'),
        reviewedAt: undefined,
      })
      const { db } = makeInMemoryClaimDb([newerPending, olderApproved])
      const router = createClaimRouter({ db: async () => db })

      const res = await router.request('/claim/status?makerHandle=alice')
      assert.strictEqual(res.status, 200)
      const body = (await res.json()) as { ok: boolean; claim: Record<string, unknown> }
      assert.strictEqual(body.ok, true)
      assert.strictEqual(body.claim.status, 'approved')
      assert.strictEqual(body.claim.domain, 'alice.example')
      assert.strictEqual('claimId' in body.claim, false, 'claimId must not be exposed publicly')
      assert.strictEqual('token' in body.claim, false, 'token must not be exposed publicly')
      assert.strictEqual('ownerEmail' in body.claim, false, 'ownerEmail must not be exposed publicly')
    })
  })

  it('falls back to the newest non-approved claim in GET /claim/status when no approved claim exists', async () => {
    await withEnv(async () => {
      const olderFailed = makeClaimDoc({
        claimId: '333333333333333333333333',
        makerHandle: 'carol',
        status: 'failed',
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
      })
      const newerPending = makeClaimDoc({
        claimId: '444444444444444444444444',
        makerHandle: 'carol',
        status: 'pending',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      })
      const { db } = makeInMemoryClaimDb([olderFailed, newerPending])
      const router = createClaimRouter({ db: async () => db })

      const res = await router.request('/claim/status?makerHandle=carol')
      assert.strictEqual(res.status, 200)
      const body = (await res.json()) as { ok: boolean; claim: Record<string, unknown> }
      assert.strictEqual(body.claim.status, 'pending')
      assert.strictEqual('claimId' in body.claim, false)
    })
  })

  it('rejects POST /claim/check without a matching claimToken and allows it when claimToken matches', async () => {
    await withEnv(async () => {
      const pending = makeClaimDoc({
        claimId: '555555555555555555555555',
        makerHandle: 'dave',
        status: 'pending',
        token: TOKEN,
        checkLog: [],
      })
      const { db } = makeInMemoryClaimDb([pending])
      let checkCalls = 0
      const router = createClaimRouter({
        db: async () => db,
        runCheck: async () => {
          checkCalls += 1
          return { ok: true, detail: 'txt matched' }
        },
      })

      // Missing claimToken -> 400
      const missingRes = await router.request('/claim/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ claimId: pending.claimId }),
      })
      assert.strictEqual(missingRes.status, 400)
      assert.strictEqual(checkCalls, 0)

      // Wrong claimToken -> 403
      const wrongRes = await router.request('/claim/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ claimId: pending.claimId, claimToken: '00000000000000000000000000000000' }),
      })
      assert.strictEqual(wrongRes.status, 403)
      const wrongBody = (await wrongRes.json()) as { error: string }
      assert.strictEqual(wrongBody.error, 'invalid_claim_token')
      assert.strictEqual(checkCalls, 0)

      // Matching claimToken -> 200
      const okRes = await router.request('/claim/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ claimId: pending.claimId, claimToken: TOKEN }),
      })
      assert.strictEqual(okRes.status, 200)
      const okBody = (await okRes.json()) as { ok: boolean; verified: boolean; status: string }
      assert.strictEqual(okBody.ok, true)
      assert.strictEqual(okBody.verified, true)
      assert.strictEqual(okBody.status, 'verified')
      assert.strictEqual(checkCalls, 1)
    })
  })
})
