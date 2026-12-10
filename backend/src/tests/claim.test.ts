import { describe, it } from 'node:test'
import assert from 'node:assert'
import { z } from 'zod'
import {
  CLAIM_METHODS,
  DOMAIN_RE,
  VERIFY_TOKEN_RE,
  buildExpectedValue,
  checkMeta,
  isBlockedHostname,
  isPrivateIp,
  isPrivateIpv4,
  matchFileBody,
  matchMetaHtml,
  normalizeDomain,
  verificationFilePath,
} from '../utils/verify-checks'
import { normalizeMakerHandle } from '../routes/claim'
import {
  buildClaimVerificationEmailHtml,
  buildClaimVerificationEmailText,
} from '../templates/claim-verification'
import { sendClaimVerificationEmail } from '../utils/email'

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

describe('Maker handle normalization', () => {
  it('strips whitespace and a single leading @', () => {
    assert.strictEqual(normalizeMakerHandle('@ada'), 'ada')
    assert.strictEqual(normalizeMakerHandle('  @ada_lovelace  '), 'ada_lovelace')
    assert.strictEqual(normalizeMakerHandle('ada-1'), 'ada-1')
    assert.strictEqual(normalizeMakerHandle('@'), '')
    assert.strictEqual(normalizeMakerHandle('@@ada'), '@ada')
  })
})

describe('Claim verification email template & sender', () => {
  const baseInput = {
    makerHandle: 'ada',
    domain: 'example.com',
    token: TOKEN,
    expected: buildExpectedValue(TOKEN),
    filePath: verificationFilePath(TOKEN),
    claimUrl: 'https://www.whyknot.live/maker/claim?handle=ada',
  }

  it('renders DNS, file, and meta setup details in HTML and text', () => {
    const dnsHtml = buildClaimVerificationEmailHtml({ ...baseInput, method: 'dns' })
    const dnsText = buildClaimVerificationEmailText({ ...baseInput, method: 'dns' })
    assert.ok(dnsHtml.includes('TXT'))
    assert.ok(dnsHtml.includes(baseInput.expected))
    assert.ok(dnsText.includes('Type: TXT'))
    assert.ok(dnsText.includes(`Value: ${baseInput.expected}`))

    const fileHtml = buildClaimVerificationEmailHtml({ ...baseInput, method: 'file' })
    const fileText = buildClaimVerificationEmailText({ ...baseInput, method: 'file' })
    assert.ok(fileHtml.includes(baseInput.filePath))
    assert.ok(fileHtml.includes(baseInput.expected))
    assert.ok(fileText.includes(`Path: ${baseInput.filePath}`))

    const metaHtml = buildClaimVerificationEmailHtml({ ...baseInput, method: 'meta' })
    const metaText = buildClaimVerificationEmailText({ ...baseInput, method: 'meta' })
    assert.ok(metaHtml.includes('&lt;meta name=&quot;whyknot-verify&quot; content=&quot;'))
    assert.ok(metaText.includes(`<meta name="whyknot-verify" content="${TOKEN}">`))
  })

  it('escapes untrusted characters in HTML output', () => {
    const html = buildClaimVerificationEmailHtml({
      ...baseInput,
      method: 'dns',
      makerHandle: '<script>alert(1)</script>',
      domain: 'evil.com"><img src=x>',
    })
    assert.ok(!html.includes('<script>alert(1)</script>'))
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  })

  it('returns disabled or no_key without throwing when Resend is not enabled', async () => {
    const prevEnable = process.env.ENABLE_EMAIL
    const prevKey = process.env.RESEND_API_KEY
    try {
      delete process.env.ENABLE_EMAIL
      const disabled = await sendClaimVerificationEmail('founder@example.com', {
        ...baseInput,
        method: 'dns',
      })
      assert.strictEqual(disabled.ok, false)
      assert.strictEqual(disabled.reason, 'disabled')

      process.env.ENABLE_EMAIL = '1'
      delete process.env.RESEND_API_KEY
      const noKey = await sendClaimVerificationEmail('founder@example.com', {
        ...baseInput,
        method: 'dns',
      })
      assert.strictEqual(noKey.ok, false)
      assert.strictEqual(noKey.reason, 'no_key')
    } finally {
      if (prevEnable === undefined) delete process.env.ENABLE_EMAIL
      else process.env.ENABLE_EMAIL = prevEnable
      if (prevKey === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = prevKey
    }
  })
})

describe('Claim checkMeta redirect handling & SSRF guard', () => {
  const publicLookup = (async () => [{ address: '93.184.216.34', family: 4 }]) as unknown as NonNullable<
    Parameters<typeof checkMeta>[2]
  >['lookupImpl']

  it('follows safe 3xx redirects up to 5 hops and matches the meta tag', async () => {
    const visited: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      const s = String(url)
      visited.push(s)
      if (s === 'https://example.com/') {
        return new Response(null, { status: 301, headers: { location: 'https://www.example.com/' } })
      }
      if (s === 'https://www.example.com/') {
        return new Response(null, { status: 302, headers: { location: '/home' } })
      }
      return new Response(
        `<!doctype html><html><head><meta name="whyknot-verify" content="${TOKEN}"></head></html>`,
        { status: 200 }
      )
    }) as unknown as typeof fetch

    const result = await checkMeta('example.com', TOKEN, { fetchImpl, lookupImpl: publicLookup })
    assert.deepStrictEqual(result, { ok: true, detail: 'meta_match' })
    assert.deepStrictEqual(visited, [
      'https://example.com/',
      'https://www.example.com/',
      'https://www.example.com/home',
    ])
  })

  it('rejects redirect chains exceeding 5 hops', async () => {
    let hop = 0
    const fetchImpl = (async () => {
      hop += 1
      return new Response(null, {
        status: 302,
        headers: { location: `https://example.com/hop-${hop}` },
      })
    }) as unknown as typeof fetch

    const result = await checkMeta('example.com', TOKEN, { fetchImpl, lookupImpl: publicLookup })
    assert.deepStrictEqual(result, { ok: false, detail: 'too_many_redirects' })
    assert.strictEqual(hop, 6)
  })

  it('blocks redirect hops targeting localhost or private IPs', async () => {
    const fetchImpl = (async (url: string | URL) => {
      const s = String(url)
      if (s === 'https://example.com/') {
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } })
      }
      throw new Error('should not fetch blocked redirect target')
    }) as unknown as typeof fetch

    const result = await checkMeta('example.com', TOKEN, { fetchImpl, lookupImpl: publicLookup })
    assert.deepStrictEqual(result, { ok: false, detail: 'blocked_target' })
  })

  it('blocks redirect hops whose hostname resolves to a private IP', async () => {
    const fetchImpl = (async (url: string | URL) => {
      const s = String(url)
      if (s === 'https://example.com/') {
        return new Response(null, { status: 302, headers: { location: 'https://internal.example.com/' } })
      }
      throw new Error('should not fetch private-resolved host')
    }) as unknown as typeof fetch

    const rebindLookup = (async (hostname: string) => {
      if (hostname === 'internal.example.com') {
        return [{ address: '10.0.0.12', family: 4 }]
      }
      return [{ address: '93.184.216.34', family: 4 }]
    }) as unknown as NonNullable<Parameters<typeof checkMeta>[2]>['lookupImpl']

    const result = await checkMeta('example.com', TOKEN, { fetchImpl, lookupImpl: rebindLookup })
    assert.deepStrictEqual(result, { ok: false, detail: 'blocked_target' })
  })
})
