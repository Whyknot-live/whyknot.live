import { describe, it } from 'node:test'
import assert from 'node:assert'
import { z } from 'zod'
import * as emailUtils from '../utils/email'
import { createClaimRouter, verifiedClaimsTruncationWarning, type ClaimDb, type ClaimDoc } from '../routes/claim'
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

  it('trims ownerEmail whitespace before validation and returns flattened field errors on invalid payloads', async () => {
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
      const sentTo: string[] = []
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
      const router = createClaimRouter({
        db: async () => db,
        sendEmail: async (to) => {
          sentTo.push(to)
          return { ok: false, reason: 'disabled' }
        },
      })

      const trimmedResponse = await router.request('/claim/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          makerHandle: 'maker',
          domain: 'example.com',
          method: 'dns',
          ownerEmail: '  owner@example.com  ',
        }),
      })
      assert.strictEqual(trimmedResponse.status, 201)
      assert.strictEqual(rows.length, 1)
      assert.strictEqual(rows[0].ownerEmail, 'owner@example.com')
      assert.deepStrictEqual(sentTo, ['owner@example.com'])

      const invalidResponse = await router.request('/claim/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          makerHandle: 'maker',
          domain: 'example.com',
          method: 'dns',
          ownerEmail: 'not-an-email',
        }),
      })
      assert.strictEqual(invalidResponse.status, 400)
      const invalidBody = (await invalidResponse.json()) as {
        error: string
        details: { formErrors: string[]; fieldErrors: Record<string, string[]> }
      }
      assert.strictEqual(invalidBody.error, 'invalid_request')
      assert.ok(Array.isArray(invalidBody.details.formErrors))
      assert.ok(Array.isArray(invalidBody.details.fieldErrors.ownerEmail))
      assert.ok(invalidBody.details.fieldErrors.ownerEmail.length > 0)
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

// A full page may have cut off an approved claim; a missing claim takes a live badge off a
// maker's profile. The read must say so, and must stay quiet when nothing can have been dropped.
describe('verified claims truncation warning', () => {
  it('warns only when the page came back full', () => {
    assert.match(String(verifiedClaimsTruncationWarning(500, 500)), /older approved claim may be missing/)
    assert.strictEqual(verifiedClaimsTruncationWarning(499, 500), null)
    assert.strictEqual(verifiedClaimsTruncationWarning(0, 500), null)
  })
})
