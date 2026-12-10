import { describe, it } from 'node:test'
import assert from 'node:assert'
import { z } from 'zod'
import {
  CLAIM_METHODS,
  DOMAIN_RE,
  MAX_BODY_BYTES,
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
  readCappedText,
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

function createTrackedStream(
  chunks: Uint8Array[],
  stats: { bytesPulled: number; cancelled: boolean }
): ReadableStream<Uint8Array> {
  let index = 0
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (index >= chunks.length) {
          controller.close()
          return
        }
        const chunk = chunks[index]!
        index += 1
        stats.bytesPulled += chunk.byteLength
        controller.enqueue(chunk)
      },
      cancel() {
        stats.cancelled = true
      },
    },
    { highWaterMark: 0 }
  )
}

describe('Claim streaming byte cap', () => {
  it('returns empty string when response.body is null', async () => {
    const response = new Response(null, { status: 204 })
    const text = await readCappedText(response, MAX_BODY_BYTES)
    assert.strictEqual(text, '')
  })

  it('truncates the boundary chunk and cancels the stream at maxBytes', async () => {
    const stats = { bytesPulled: 0, cancelled: false }
    const encoder = new TextEncoder()
    const stream = createTrackedStream(
      [encoder.encode('hello '), encoder.encode('world!'), encoder.encode('extra')],
      stats
    )
    const text = await readCappedText(new Response(stream), 9)
    assert.strictEqual(text, 'hello wor')
    assert.strictEqual(stats.cancelled, true)
    assert.strictEqual(stats.bytesPulled, 12)
  })

  it('handles multi-byte UTF-8 characters across chunk and cap boundaries without throwing', async () => {
    const emoji = new TextEncoder().encode('😀') // 4 bytes: F0 9F 98 80
    // Split across two chunks within the cap
    const splitStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(emoji.subarray(0, 2))
        controller.enqueue(emoji.subarray(2))
        controller.close()
      },
    })
    assert.strictEqual(await readCappedText(new Response(splitStream), 10), '😀')

    // Truncated mid-codepoint at the cap boundary
    const truncatedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(emoji)
        controller.close()
      },
    })
    const decoded = await readCappedText(new Response(truncatedStream), 2)
    assert.strictEqual(decoded, '\uFFFD')
  })

  it('caps checkFile streaming reads at MAX_BODY_BYTES and ignores tokens past the cap', async () => {
    const chunkSize = 64 * 1024
    const totalChunks = 96 // 6 MB of 'A'
    const filler = new Uint8Array(chunkSize).fill(0x41)
    const suffix = new TextEncoder().encode(buildExpectedValue(TOKEN))
    const chunks = [...Array.from({ length: totalChunks }, () => filler), suffix]
    const stats = { bytesPulled: 0, cancelled: false }

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(createTrackedStream(chunks, stats), { status: 200 })) as typeof fetch
    try {
      const result = await checkFile('https://verify-test.invalid', TOKEN)
      assert.strictEqual(result.ok, false)
      assert.strictEqual(result.detail, 'file_token_not_found')
      assert.strictEqual(stats.cancelled, true)
      assert.ok(
        stats.bytesPulled <= MAX_BODY_BYTES + chunkSize,
        `expected bytesPulled (${stats.bytesPulled}) <= ${MAX_BODY_BYTES + chunkSize}`
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('caps checkMeta streaming reads at MAX_BODY_BYTES and ignores tokens past the cap', async () => {
    const chunkSize = 64 * 1024
    const totalChunks = 96 // 6 MB of 'A'
    const filler = new Uint8Array(chunkSize).fill(0x41)
    const suffix = new TextEncoder().encode(`<meta name="whyknot-verify" content="${TOKEN}">`)
    const chunks = [...Array.from({ length: totalChunks }, () => filler), suffix]
    const stats = { bytesPulled: 0, cancelled: false }

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(createTrackedStream(chunks, stats), { status: 200 })) as typeof fetch
    try {
      const result = await checkMeta('https://verify-test.invalid', TOKEN)
      assert.strictEqual(result.ok, false)
      assert.strictEqual(result.detail, 'meta_token_not_found')
      assert.strictEqual(stats.cancelled, true)
      assert.ok(
        stats.bytesPulled <= MAX_BODY_BYTES + chunkSize,
        `expected bytesPulled (${stats.bytesPulled}) <= ${MAX_BODY_BYTES + chunkSize}`
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('still matches checkFile and checkMeta when the token appears within MAX_BODY_BYTES', async () => {
    const chunkSize = 64 * 1024
    const filler = new Uint8Array(chunkSize).fill(0x41)
    const filePrefix = new TextEncoder().encode(`${buildExpectedValue(TOKEN)}\n`)
    const metaPrefix = new TextEncoder().encode(
      `<head><meta name="whyknot-verify" content="${TOKEN}"></head>`
    )

    const originalFetch = globalThis.fetch
    try {
      const fileStats = { bytesPulled: 0, cancelled: false }
      globalThis.fetch = (async () =>
        new Response(
          createTrackedStream([filePrefix, ...Array.from({ length: 32 }, () => filler)], fileStats),
          { status: 200 }
        )) as typeof fetch
      const fileRes = await checkFile('https://verify-test.invalid', TOKEN)
      assert.deepStrictEqual(fileRes, { ok: true, detail: 'file_match' })
      assert.strictEqual(fileStats.cancelled, true)
      assert.ok(fileStats.bytesPulled <= MAX_BODY_BYTES + chunkSize)

      const metaStats = { bytesPulled: 0, cancelled: false }
      globalThis.fetch = (async () =>
        new Response(
          createTrackedStream([metaPrefix, ...Array.from({ length: 32 }, () => filler)], metaStats),
          { status: 200 }
        )) as typeof fetch
      const metaRes = await checkMeta('https://verify-test.invalid', TOKEN)
      assert.deepStrictEqual(metaRes, { ok: true, detail: 'meta_match' })
      assert.strictEqual(metaStats.cancelled, true)
      assert.ok(metaStats.bytesPulled <= MAX_BODY_BYTES + chunkSize)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
