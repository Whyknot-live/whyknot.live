import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { decode, sign } from 'hono/jwt'
import { z } from 'zod'
import claimRouter, { normalizeMakerHandle, startSchema } from '../routes/claim'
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
import { sendClaimVerificationEmail } from '../utils/email'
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

  it('validates resume token before connectMongo and removes email TODO (source guard)', () => {
    const src = readFileSync(new URL('../routes/claim.ts', import.meta.url), 'utf8')
    assert.ok(!src.includes('TODO: send owner email'), 'email TODO must be removed')

    const resumeStart = src.indexOf("router.get('/claim/resume'")
    assert.ok(resumeStart > -1)
    const resumeBody = src.slice(resumeStart, src.indexOf("router.post('/claim/check'"))
    assert.ok(resumeBody.indexOf('enforceRateLimit(') < resumeBody.indexOf('verifyClaimResumeToken('))
    assert.ok(resumeBody.indexOf('verifyClaimResumeToken(') < resumeBody.indexOf('connectMongo('))

    const statusStart = src.indexOf("router.get('/claim/status'")
    const statusBody = src.slice(statusStart)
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
      const res = await sendClaimVerificationEmail('founder@example.com', {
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
      lookupFn: publicLookup as never,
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
      lookupFn: publicLookup as never,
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
      lookupFn: publicLookup as never,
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
      lookupFn: publicLookup as never,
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
      lookupFn: (async (hostname: string) => {
        if (hostname === 'internal.corp.example') return [{ address: '10.0.0.42', family: 4 }]
        return [{ address: '93.184.216.34', family: 4 }]
      }) as never,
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
      lookupFn: publicLookup as never,
    })
    assert.deepStrictEqual(res, { ok: false, detail: 'redirect_not_followed' })
  })
})
