import { describe, it } from 'node:test'
import assert from 'node:assert'
import { z } from 'zod'
import claimRouter, { startSchema } from '../routes/claim'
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

describe('Claim start schema and HTTP 400 validation', () => {
  it('trims surrounding whitespace on ownerEmail before email validation', () => {
    const parsed = startSchema.safeParse({
      makerHandle: 'alice_dev',
      domain: 'example.com',
      method: 'dns',
      ownerEmail: '  user@example.com  ',
    })
    assert.strictEqual(parsed.success, true)
    if (parsed.success) {
      assert.strictEqual(parsed.data.ownerEmail, 'user@example.com')
    }
  })

  it('rejects invalid padded ownerEmail and overlong email addresses', () => {
    const invalid = startSchema.safeParse({
      makerHandle: 'alice_dev',
      domain: 'example.com',
      method: 'dns',
      ownerEmail: '  not-an-email  ',
    })
    assert.strictEqual(invalid.success, false)

    const tooLong = startSchema.safeParse({
      makerHandle: 'alice_dev',
      domain: 'example.com',
      method: 'dns',
      ownerEmail: `${'a'.repeat(245)}@example.com`,
    })
    assert.strictEqual(tooLong.success, false)
  })

  it('returns HTTP 400 with flattened formErrors and fieldErrors on invalid POST /claim/start', async () => {
    const keys = [
      'MONGODB_URI',
      'MONGODB_DB',
      'ADMIN_PASSWORD_HASH',
      'ADMIN_JWT_SECRET',
      'USE_REDIS_RATE_LIMIT',
    ] as const
    const prev: Partial<Record<(typeof keys)[number], string | undefined>> = {}
    for (const k of keys) {
      prev[k] = process.env[k]
    }
    process.env.MONGODB_URI = 'mongodb://localhost:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_PASSWORD_HASH = '$2b$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    process.env.ADMIN_JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long'
    delete process.env.USE_REDIS_RATE_LIMIT

    try {
      const res = await claimRouter.request('/claim/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          makerHandle: '',
          domain: 'example.com',
          method: 'dns',
          ownerEmail: 'not-an-email',
        }),
      })
      assert.strictEqual(res.status, 400)
      const body = (await res.json()) as {
        error: string
        details: { formErrors: string[]; fieldErrors: Record<string, string[] | undefined> }
      }
      assert.strictEqual(body.error, 'invalid_request')
      assert.ok(Array.isArray(body.details.formErrors))
      assert.strictEqual(body.details.formErrors.length, 0)
      assert.ok(Array.isArray(body.details.fieldErrors.ownerEmail))
      assert.ok((body.details.fieldErrors.ownerEmail?.length ?? 0) > 0)
      assert.ok(Array.isArray(body.details.fieldErrors.makerHandle))
      assert.ok((body.details.fieldErrors.makerHandle?.length ?? 0) > 0)
    } finally {
      for (const k of keys) {
        if (prev[k] === undefined) {
          delete process.env[k]
        } else {
          process.env[k] = prev[k]
        }
      }
    }
  })
})
