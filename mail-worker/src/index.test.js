import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import worker from './index.js'

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024

const originalFetch = globalThis.fetch
const originalConsoleLog = console.log

/** @type {Array<Record<string, unknown>>} */
let loggedLines = []
/** @type {string[]} */
let rawLogOutputs = []

function makeReadableStream(content) {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

function makeMessage(overrides = {}) {
  const bodyText = overrides.bodyText ?? 'Subject: Hello\r\n\r\nTop-secret raw body content 987654321'
  const bytes = new TextEncoder().encode(bodyText)
  const headers = new Headers(overrides.headers ?? { 'message-id': '<msg-1@example.com>' })
  return {
    from: 'sender@example.com',
    to: 'hello@whyknot.live',
    rawSize: bytes.byteLength,
    headers,
    raw: makeReadableStream(bytes),
    ...overrides,
  }
}

beforeEach(() => {
  loggedLines = []
  rawLogOutputs = []
  console.log = (...args) => {
    const line = args.map((a) => String(a)).join(' ')
    rawLogOutputs.push(line)
    try {
      loggedLines.push(JSON.parse(line))
    } catch {
      // Ignore non-JSON log lines if any
    }
  }
})

afterEach(() => {
  globalThis.fetch = originalFetch
  console.log = originalConsoleLog
})

describe('mail-worker email handler', () => {
  it('throws and logs relay-failed when MAIL_API_URL is missing', async () => {
    let fetchCalled = false
    globalThis.fetch = async () => {
      fetchCalled = true
      return new Response('ok', { status: 200 })
    }

    await assert.rejects(
      () => worker.email(makeMessage(), { MAIL_INBOUND_SECRET: 'secret-123' }, {}),
      { message: 'MAIL_API_URL is not set' },
    )

    assert.equal(fetchCalled, false)
    assert.equal(loggedLines.length, 1)
    assert.deepEqual(loggedLines[0], {
      event: 'mail.relay',
      messageId: '<msg-1@example.com>',
      from: 'sender@example.com',
      to: 'hello@whyknot.live',
      size: new TextEncoder().encode('Subject: Hello\r\n\r\nTop-secret raw body content 987654321').byteLength,
      outcome: 'relay-failed',
      reason: 'MAIL_API_URL is not set',
    })
  })

  it('throws and logs relay-failed when MAIL_INBOUND_SECRET is missing', async () => {
    let fetchCalled = false
    globalThis.fetch = async () => {
      fetchCalled = true
      return new Response('ok', { status: 200 })
    }

    await assert.rejects(
      () => worker.email(makeMessage(), { MAIL_API_URL: 'https://api.whyknot.live' }, {}),
      { message: 'MAIL_INBOUND_SECRET is not set' },
    )

    assert.equal(fetchCalled, false)
    assert.equal(loggedLines.length, 1)
    assert.equal(loggedLines[0].outcome, 'relay-failed')
    assert.equal(loggedLines[0].reason, 'MAIL_INBOUND_SECRET is not set')
  })

  it('drops messages larger than 25 MiB without throwing, reading raw stream, or calling fetch', async () => {
    let fetchCalled = false
    let streamRead = false
    globalThis.fetch = async () => {
      fetchCalled = true
      return new Response('ok', { status: 200 })
    }

    const oversized = makeMessage({
      rawSize: MAX_MESSAGE_BYTES + 1,
    })
    Object.defineProperty(oversized, 'raw', {
      get() {
        streamRead = true
        return makeReadableStream('should-not-be-read')
      },
    })

    const result = await worker.email(
      oversized,
      { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'secret-123' },
      {},
    )

    assert.equal(result, undefined)
    assert.equal(fetchCalled, false)
    assert.equal(streamRead, false)
    assert.equal(loggedLines.length, 1)
    assert.equal(loggedLines[0].outcome, 'refused-too-large')
    assert.equal(loggedLines[0].size, MAX_MESSAGE_BYTES + 1)
  })

  it('relays messages at the exact 25 MiB ceiling', async () => {
    let fetchCalls = 0
    globalThis.fetch = async () => {
      fetchCalls++
      return new Response('ok', { status: 202 })
    }

    await worker.email(
      makeMessage({ rawSize: MAX_MESSAGE_BYTES }),
      { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'secret-123' },
      {},
    )

    assert.equal(fetchCalls, 1)
    assert.equal(loggedLines.length, 1)
    assert.equal(loggedLines[0].outcome, 'relayed')
    assert.equal(loggedLines[0].status, 202)
  })

  it('rethrows and logs relay-failed when reading message.raw fails', async () => {
    let fetchCalled = false
    globalThis.fetch = async () => {
      fetchCalled = true
      return new Response('ok', { status: 200 })
    }

    const brokenStream = new ReadableStream({
      start(controller) {
        controller.error(new Error('stream read boom'))
      },
    })

    await assert.rejects(
      () =>
        worker.email(
          makeMessage({ raw: brokenStream }),
          { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'secret-123' },
          {},
        ),
      { message: 'stream read boom' },
    )

    assert.equal(fetchCalled, false)
    assert.equal(loggedLines.length, 1)
    assert.equal(loggedLines[0].outcome, 'relay-failed')
    assert.equal(loggedLines[0].reason, 'raw stream read failed')
  })

  it('strips trailing slashes, forwards headers and raw body, and never logs email body or secret', async () => {
    const rawBodyText = 'Subject: Private\r\n\r\nDO_NOT_LOG_THIS_SECRET_BODY_42'
    const expectedBytes = new TextEncoder().encode(rawBodyText)

    /** @type {{ url: string, init: RequestInit } | null} */
    let captured = null
    globalThis.fetch = async (url, init) => {
      captured = { url: String(url), init: init ?? {} }
      return new Response('accepted', { status: 202 })
    }

    await worker.email(
      makeMessage({
        bodyText: rawBodyText,
        rawSize: 9999,
      }),
      {
        MAIL_API_URL: 'https://api.whyknot.live///',
        MAIL_INBOUND_SECRET: 'shared-secret-value',
      },
      {},
    )

    assert.ok(captured, 'expected fetch to be called')
    assert.equal(captured.url, 'https://api.whyknot.live/internal/mail')
    assert.equal(captured.init.method, 'POST')
    assert.deepEqual(captured.init.headers, {
      'x-wyknot-mail-secret': 'shared-secret-value',
      'content-type': 'application/octet-stream',
      'x-wyknot-from': 'sender@example.com',
      'x-wyknot-to': 'hello@whyknot.live',
      'x-wyknot-size': String(expectedBytes.byteLength),
    })

    assert.ok(captured.init.body instanceof ArrayBuffer)
    assert.deepEqual(new Uint8Array(captured.init.body), expectedBytes)

    assert.equal(loggedLines.length, 1)
    assert.deepEqual(loggedLines[0], {
      event: 'mail.relay',
      messageId: '<msg-1@example.com>',
      from: 'sender@example.com',
      to: 'hello@whyknot.live',
      size: 9999,
      outcome: 'relayed',
      status: 202,
    })

    for (const line of rawLogOutputs) {
      assert.equal(line.includes('DO_NOT_LOG_THIS_SECRET_BODY_42'), false)
      assert.equal(line.includes('shared-secret-value'), false)
    }
  })

  it('defaults missing envelope fields and non-numeric rawSize gracefully', async () => {
    /** @type {RequestInit | undefined} */
    let capturedInit
    globalThis.fetch = async (_url, init) => {
      capturedInit = init
      return new Response('ok', { status: 200 })
    }

    const payload = new TextEncoder().encode('raw-payload')
    await worker.email(
      {
        from: undefined,
        to: undefined,
        rawSize: undefined,
        headers: new Headers(),
        raw: makeReadableStream(payload),
      },
      { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'secret-123' },
      {},
    )

    assert.deepEqual(capturedInit?.headers, {
      'x-wyknot-mail-secret': 'secret-123',
      'content-type': 'application/octet-stream',
      'x-wyknot-from': '',
      'x-wyknot-to': '',
      'x-wyknot-size': String(payload.byteLength),
    })
    assert.equal(loggedLines[0].messageId, '')
    assert.equal(loggedLines[0].size, 0)
    assert.equal(loggedLines[0].outcome, 'relayed')
  })

  it('throws and logs relay-failed with status on non-2xx API response', async () => {
    globalThis.fetch = async () => new Response('service unavailable', { status: 503 })

    await assert.rejects(
      () =>
        worker.email(
          makeMessage(),
          { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'secret-123' },
          {},
        ),
      { message: 'mail api answered 503' },
    )

    assert.equal(loggedLines.length, 1)
    assert.equal(loggedLines[0].outcome, 'relay-failed')
    assert.equal(loggedLines[0].status, 503)
  })

  it('rethrows and logs relay-failed when fetch rejects on network error', async () => {
    globalThis.fetch = async () => {
      throw new TypeError('network unreachable')
    }

    await assert.rejects(
      () =>
        worker.email(
          makeMessage(),
          { MAIL_API_URL: 'https://api.whyknot.live', MAIL_INBOUND_SECRET: 'secret-123' },
          {},
        ),
      { message: 'network unreachable' },
    )

    assert.equal(loggedLines.length, 1)
    assert.equal(loggedLines[0].outcome, 'relay-failed')
    assert.equal(loggedLines[0].reason, 'fetch failed')
  })
})
