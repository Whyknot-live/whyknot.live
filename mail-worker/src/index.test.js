import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import worker from './index.js'

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024

function makeMessage({
  from = 'sender@example.com',
  to = 'hello@whyknot.live',
  body = 'Subject: Hello\r\n\r\nTest body\r\n',
  rawSize,
  messageId = '<msg-1@example.com>',
  rawStream,
} = {}) {
  const bytes = new TextEncoder().encode(body)
  const stream =
    rawStream ??
    new ReadableStream({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })

  return {
    from,
    to,
    raw: stream,
    rawSize: rawSize ?? bytes.byteLength,
    headers: new Headers(messageId ? { 'message-id': messageId } : {}),
  }
}

async function withStubs(fetchImpl, fn) {
  const originalFetch = globalThis.fetch
  const originalLog = console.log
  const logs = []

  globalThis.fetch = fetchImpl
  console.log = (line) => {
    logs.push(typeof line === 'string' ? JSON.parse(line) : line)
  }

  try {
    return await fn(logs)
  } finally {
    globalThis.fetch = originalFetch
    console.log = originalLog
  }
}

describe('mail-worker email handler', () => {
  it('throws and skips fetch when MAIL_API_URL is missing', async () => {
    let fetchCalls = 0
    await withStubs(
      async () => {
        fetchCalls++
        return new Response('ok', { status: 200 })
      },
      async (logs) => {
        await assert.rejects(
          () => worker.email(makeMessage(), { MAIL_INBOUND_SECRET: 'test-secret' }, {}),
          /MAIL_API_URL is not set/,
        )
        assert.equal(fetchCalls, 0)
        assert.equal(logs[0]?.outcome, 'relay-failed')
        assert.equal(logs[0]?.reason, 'MAIL_API_URL is not set')
      },
    )
  })

  it('throws and skips fetch when MAIL_INBOUND_SECRET is missing', async () => {
    let fetchCalls = 0
    await withStubs(
      async () => {
        fetchCalls++
        return new Response('ok', { status: 200 })
      },
      async (logs) => {
        await assert.rejects(
          () => worker.email(makeMessage(), { MAIL_API_URL: 'https://api.whyknot.live' }, {}),
          /MAIL_INBOUND_SECRET is not set/,
        )
        assert.equal(fetchCalls, 0)
        assert.equal(logs[0]?.outcome, 'relay-failed')
        assert.equal(logs[0]?.reason, 'MAIL_INBOUND_SECRET is not set')
      },
    )
  })

  it('drops messages larger than 25 MiB without throwing or calling fetch', async () => {
    let fetchCalls = 0
    await withStubs(
      async () => {
        fetchCalls++
        return new Response('ok', { status: 200 })
      },
      async (logs) => {
        const message = makeMessage({ rawSize: MAX_MESSAGE_BYTES + 1 })
        await worker.email(
          message,
          { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'test-secret' },
          {},
        )
        assert.equal(fetchCalls, 0)
        assert.equal(logs[0]?.outcome, 'refused-too-large')
        assert.equal(logs[0]?.size, MAX_MESSAGE_BYTES + 1)
      },
    )
  })

  it('relays messages at the exact 25 MiB ceiling', async () => {
    let fetchCalls = 0
    await withStubs(
      async () => {
        fetchCalls++
        return new Response('ok', { status: 202 })
      },
      async (logs) => {
        const message = makeMessage({ rawSize: MAX_MESSAGE_BYTES })
        await worker.email(
          message,
          { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'test-secret' },
          {},
        )
        assert.equal(fetchCalls, 1)
        assert.equal(logs[0]?.outcome, 'relayed')
        assert.equal(logs[0]?.status, 202)
      },
    )
  })

  it('forwards raw RFC822 bytes and required headers to /internal/mail', async () => {
    const rawBody = 'From: a@example.com\r\nTo: hello@whyknot.live\r\nSubject: Hi\r\n\r\nBody\r\n'
    const expectedBytes = new TextEncoder().encode(rawBody)
    const calls = []

    await withStubs(
      async (url, init) => {
        calls.push({ url, init })
        return new Response('accepted', { status: 200 })
      },
      async (logs) => {
        const message = makeMessage({
          from: 'a@example.com',
          to: 'hello@whyknot.live',
          body: rawBody,
          messageId: '<abc@example.com>',
        })
        await worker.email(
          message,
          {
            MAIL_API_URL: 'https://api.whyknot.live///',
            MAIL_INBOUND_SECRET: 'shared-relay-secret',
          },
          {},
        )

        assert.equal(calls.length, 1)
        assert.equal(calls[0].url, 'https://api.whyknot.live/internal/mail')
        assert.equal(calls[0].init.method, 'POST')
        assert.deepEqual(calls[0].init.headers, {
          'x-wyknot-mail-secret': 'shared-relay-secret',
          'content-type': 'application/octet-stream',
          'x-wyknot-from': 'a@example.com',
          'x-wyknot-to': 'hello@whyknot.live',
          'x-wyknot-size': String(expectedBytes.byteLength),
        })
        assert.deepEqual(new Uint8Array(calls[0].init.body), expectedBytes)
        assert.equal(logs[0]?.outcome, 'relayed')
        assert.equal(logs[0]?.messageId, '<abc@example.com>')
      },
    )
  })

  it('throws on non-2xx API responses so Cloudflare retries delivery', async () => {
    await withStubs(
      async () => new Response('upstream unavailable', { status: 503 }),
      async (logs) => {
        await assert.rejects(
          () =>
            worker.email(
              makeMessage(),
              { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'test-secret' },
              {},
            ),
          /mail api answered 503/,
        )
        assert.equal(logs[0]?.outcome, 'relay-failed')
        assert.equal(logs[0]?.status, 503)
      },
    )
  })

  it('rethrows network failures from fetch so Cloudflare retries delivery', async () => {
    await withStubs(
      async () => {
        throw new Error('network timeout')
      },
      async (logs) => {
        await assert.rejects(
          () =>
            worker.email(
              makeMessage(),
              { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'test-secret' },
              {},
            ),
          /network timeout/,
        )
        assert.equal(logs[0]?.outcome, 'relay-failed')
        assert.equal(logs[0]?.reason, 'fetch failed')
      },
    )
  })

  it('rethrows errors when reading message.raw fails', async () => {
    const failingStream = new ReadableStream({
      start(controller) {
        controller.error(new Error('stream aborted'))
      },
    })

    await withStubs(
      async () => new Response('ok', { status: 200 }),
      async (logs) => {
        await assert.rejects(
          () =>
            worker.email(
              makeMessage({ rawStream: failingStream, rawSize: 16 }),
              { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'test-secret' },
              {},
            ),
          /stream aborted/,
        )
        assert.equal(logs[0]?.outcome, 'relay-failed')
        assert.equal(logs[0]?.reason, 'raw stream read failed')
      },
    )
  })
})
