import type { Filter } from 'mongodb'
import { MAIL_SEARCH_MAX_LENGTH, buildMailListFilter } from '../routes/mail'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractBlock,
  extractCallExpression,
  extractCollectionStatements,
  readSource,
  stripJsComments,
} from './guard-helpers'
import {
  MAIL_MAX_BYTES,
  buildInboundMessage,
  ingestMail,
  listRow,
  internalMailRouter,
  type MailMessageDoc,
  type MailStore,
} from '../routes/mail'

const SECRET = 'fixture-mail-secret-0123456789'

/** An RFC822 message built from named fields, so each test says what it is about. */
function rawMessage(fields: {
  from?: string
  to?: string
  subject?: string | null
  messageId?: string | null
  body?: string
}): Uint8Array {
  const lines = [
    `From: ${fields.from ?? 'Sender <sender@example.com>'}`,
    `To: ${fields.to ?? 'hello@whyknot.live'}`,
  ]
  if (fields.messageId !== null) {
    lines.push(`Message-ID: ${fields.messageId ?? '<fixture-message@example.com>'}`)
  }
  if (fields.subject !== null) {
    lines.push(`Subject: ${fields.subject ?? 'A subject'}`)
  }
  lines.push('Date: Tue, 02 Dec 2026 10:00:00 +0000', 'MIME-Version: 1.0')
  lines.push('Content-Type: text/plain; charset=utf-8', '', fields.body ?? 'Hello from a reader.')
  return new TextEncoder().encode(lines.join('\r\n'))
}

/** A stand-in for the Mongo collection: same two calls ingestMail is allowed to make. */
function memoryStore(): { store: MailStore; rows: MailMessageDoc[] } {
  const rows: MailMessageDoc[] = []
  const store: MailStore = {
    async findOne(filter) {
      const key = (filter as { messageKey?: string }).messageKey
      return rows.find((row) => row.messageKey === key) ?? null
    },
    async insertOne(doc) {
      if (rows.some((row) => row.messageKey === doc.messageKey)) {
        throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 })
      }
      rows.push(doc)
      return { acknowledged: true }
    },
  }
  return { store, rows }
}

async function withSecret(secret: string | null, run: () => Promise<void>): Promise<void> {
  const saved = process.env.MAIL_INBOUND_SECRET
  if (secret === null) delete process.env.MAIL_INBOUND_SECRET
  else process.env.MAIL_INBOUND_SECRET = secret
  try {
    await run()
  } finally {
    if (saved === undefined) delete process.env.MAIL_INBOUND_SECRET
    else process.env.MAIL_INBOUND_SECRET = saved
  }
}

// ---------- the secret gate: 401 on a bad or missing header, before any parse ----------

test('POST /internal/mail refuses a wrong secret with 401', async () => {
  await withSecret(SECRET, async () => {
    const res = await internalMailRouter.request('/internal/mail', {
      method: 'POST',
      headers: { 'x-wyknot-mail-secret': 'not-the-secret' },
      body: 'From: sender@example.com\r\n\r\nbody',
    })
    assert.equal(res.status, 401)
    assert.deepEqual(await res.json(), { error: 'unauthorized' })
  })
})

test('POST /internal/mail refuses a missing secret with 401', async () => {
  await withSecret(SECRET, async () => {
    const res = await internalMailRouter.request('/internal/mail', {
      method: 'POST',
      body: 'From: sender@example.com\r\n\r\nbody',
    })
    assert.equal(res.status, 401)
    assert.deepEqual(await res.json(), { error: 'unauthorized' })
  })
})

test('POST /internal/mail fails closed with 503 when no secret is configured', async () => {
  await withSecret(null, async () => {
    const res = await internalMailRouter.request('/internal/mail', {
      method: 'POST',
      headers: { 'x-wyknot-mail-secret': 'anything' },
      body: 'From: sender@example.com\r\n\r\nbody',
    })
    assert.equal(res.status, 503)
    assert.deepEqual(await res.json(), { error: 'mail_not_configured' })
  })
})

// ---------- the size cap matches Cloudflare's own 25 MiB inbound limit ----------

test('POST /internal/mail refuses a body over 25 MiB with 413', async () => {
  assert.equal(MAIL_MAX_BYTES, 25 * 1024 * 1024)
  await withSecret(SECRET, async () => {
    // Bytes, not a 26-million-character string: the string form doubles the cost and
    // starved the other test files that share this run.
    const res = await internalMailRouter.request('/internal/mail', {
      method: 'POST',
      headers: { 'x-wyknot-mail-secret': SECRET, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(MAIL_MAX_BYTES + 1),
    })
    assert.equal(res.status, 413)
    assert.deepEqual(await res.json(), { error: 'payload_too_large' })
  })
})

// ---------- idempotency: Message-ID + recipient is the key, a retry stores nothing ----------

test('a duplicate Message-ID to the same recipient stores one row', async () => {
  const raw = rawMessage({ messageId: '<retried@example.com>', to: 'hello@whyknot.live' })
  const first = await buildInboundMessage(raw, { from: 'sender@example.com', to: 'hello@whyknot.live' })
  // A retry may carry the recipient in any case: the key must still match.
  const retry = await buildInboundMessage(raw, { from: 'sender@example.com', to: 'HELLO@whyknot.live' })
  const { store, rows } = memoryStore()

  const one = await ingestMail(first, store)
  const two = await ingestMail(retry, store)

  assert.equal(one.stored, true)
  assert.equal(one.duplicate, false)
  assert.equal(two.stored, false)
  assert.equal(two.duplicate, true)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].messageKey, first.messageKey)
})

test('the same Message-ID to two different recipients stores two rows', async () => {
  const raw = rawMessage({ messageId: '<broadcast@example.com>' })
  const a = await buildInboundMessage(raw, { to: 'hello@whyknot.live' })
  const b = await buildInboundMessage(raw, { to: 'support@whyknot.live' })
  const { store, rows } = memoryStore()
  await ingestMail(a, store)
  await ingestMail(b, store)
  assert.equal(rows.length, 2)
})

test('a duplicate-key race is reported as a duplicate instead of throwing', async () => {
  const raw = rawMessage({ messageId: '<raced@example.com>' })
  const doc = await buildInboundMessage(raw, { to: 'hello@whyknot.live' })
  const racing: MailStore = {
    // The pre-check loses the race: another delivery inserts between findOne and insertOne.
    async findOne() {
      return null
    },
    async insertOne() {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 })
    },
  }
  const result = await ingestMail(doc, racing)
  assert.equal(result.stored, false)
  assert.equal(result.duplicate, true)
})

// ---------- missing fields are tolerated, never thrown ----------

test('a message with no subject, no text and no html is stored, not thrown', async () => {
  const raw = rawMessage({ subject: null, body: '', messageId: '<bare@example.com>' })
  const doc = await buildInboundMessage(raw, { to: 'hello@whyknot.live' })
  assert.equal(doc.subject, '')
  assert.equal(doc.text, '')
  assert.equal(doc.html, '')
  const { store, rows } = memoryStore()
  const result = await ingestMail(doc, store)
  assert.equal(result.stored, true)
  assert.equal(rows.length, 1)
})

test('a message with no Message-ID still gets a stable key so a retry dedupes', async () => {
  const raw = rawMessage({ messageId: null, body: 'A body with no Message-ID header.' })
  const first = await buildInboundMessage(raw, { to: 'hello@whyknot.live' })
  const retry = await buildInboundMessage(raw, { to: 'hello@whyknot.live' })
  assert.ok(first.messageId.startsWith('<'))
  assert.equal(first.messageKey, retry.messageKey)
})

// ---------- the spam guard flags, it never drops ----------

test('a spam-shaped message is stored with its flag rather than dropped', async () => {
  const raw = rawMessage({
    subject: 'ACT NOW!!! 100% FREE CASH BONUS',
    body: 'Click here now for a risk free cash bonus. Congratulations you are a winner!',
    messageId: '<spam@example.com>',
  })
  const doc = await buildInboundMessage(raw, { to: 'hello@whyknot.live' })
  assert.equal(doc.spam.flagged, true)
  assert.ok(doc.spam.score >= 4)
  assert.ok(doc.spam.reasons.length > 0)

  const { store, rows } = memoryStore()
  const result = await ingestMail(doc, store)
  assert.equal(result.stored, true)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].spam.flagged, true)
})

test('an ordinary message is stored unflagged', async () => {
  const doc = await buildInboundMessage(
    rawMessage({ subject: 'Question about the launch board', body: 'How do I claim my domain?' }),
    { to: 'hello@whyknot.live' },
  )
  assert.equal(doc.spam.flagged, false)
})

// ---------- the list read never carries a body ----------

test('the list row carries a snippet, never text, html or headers', async () => {
  const doc = await buildInboundMessage(
    rawMessage({ subject: 'A long body', body: 'x'.repeat(400), messageId: '<list@example.com>' }),
    { to: 'hello@whyknot.live' },
  )
  const row = listRow(doc)
  assert.ok(!('text' in row))
  assert.ok(!('html' in row))
  assert.ok(!('headers' in row))
  assert.equal(typeof row.snippet, 'string')
  assert.ok(row.snippet.length <= 160)
  assert.equal(row.subject, 'A long body')
})

test('the stored headers and full body never reach the list wire', async () => {
  const doc = await buildInboundMessage(
    rawMessage({ subject: 'Headers test', body: 'short body', messageId: '<headers@example.com>' }),
    { to: 'hello@whyknot.live' },
  )
  assert.ok(Object.keys(doc.headers).length > 0)
  const row = listRow(doc)
  assert.ok(!('headers' in row))
  assert.ok(!('html' in row))
  assert.ok(!JSON.stringify(row).includes('message-id'))
})

// ---------- wiring guards ----------

function hasSafeMailListRoute(source: string): boolean {
  const listRoute = extractCallExpression(source, /mailRouter\.get\s*\(\s*['"]\/mail['"]/)
  if (!listRoute) return false
  const projectionBlock = extractBlock(source, 'MAIL_LIST_PROJECTION')
  if (!projectionBlock) return false
  return (
    listRoute.includes('verifyAdminToken') &&
    listRoute.includes('sort({ receivedAt: -1 })') &&
    listRoute.includes('listRow') &&
    !/html\s*:/.test(projectionBlock) &&
    !/headers\s*:/.test(projectionBlock)
  )
}

function hasCorrectMailMounts(source: string): boolean {
  const clean = stripJsComments(source)
  return (
    clean.includes("app.route('/api', mailRouter)") &&
    clean.includes("app.route('/', internalMailRouter)")
  )
}

function hasMailMessagesIndexes(mongoSource: string): boolean {
  const stmts = extractCollectionStatements(mongoSource, 'mail_messages')
  const hasUniqueKey = stmts.some((stmt) => stmt.includes('{ messageKey: 1 }') && stmt.includes('unique: true'))
  const hasReceivedAt = stmts.some((stmt) => stmt.includes('{ receivedAt: -1 }'))
  return hasUniqueKey && hasReceivedAt
}

test('the list read is admin-only, newest first, capped, and projects no body field', () => {
  const source = readSource(import.meta.url, '../routes/mail.ts')
  assert.equal(hasSafeMailListRoute(source), true, 'mail list route must be admin-only, newest-first, and omit html/headers')
})

test('negative control: projecting html or dropping verifyAdminToken fails the list guard', () => {
  const source = readSource(import.meta.url, '../routes/mail.ts')
  const leaksHtml = source.replace('MAIL_LIST_PROJECTION = {', 'MAIL_LIST_PROJECTION = { html: 1,')
  assert.equal(hasSafeMailListRoute(leaksHtml), false, 'projecting html must fail')
  const noAuth = `
    const MAIL_LIST_PROJECTION = { subject: 1 }
    mailRouter.get('/mail', async (c) => { sort({ receivedAt: -1 }); return listRow() })
    mailRouter.get('/mail/:id', verifyAdminToken, async (c) => c.json({}))
  `
  assert.equal(hasSafeMailListRoute(noAuth), false, 'dropping verifyAdminToken from /mail must fail')
})

test('the internal route is mounted at the root, not under /api', () => {
  const source = readSource(import.meta.url, '../index.ts')
  assert.equal(hasCorrectMailMounts(source), true)
})

test('negative control: mounting internalMailRouter under /api fails the mount guard', () => {
  const broken = "app.route('/api', mailRouter)\napp.route('/api', internalMailRouter)"
  assert.equal(hasCorrectMailMounts(broken), false)
})

// ---------- the real mounted app: both reads answer 401 before touching the store ----------
// A source-text check can pass while the route is unreachable; this asks the app itself.

test('the mounted app refuses both mail reads without an admin token', async () => {
  const fixtures = {
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_mail_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
  }
  const saved = new Map(Object.keys(fixtures).map((key) => [key, process.env[key]]))
  try {
    Object.assign(process.env, fixtures)
    const { app } = await import('../index')

    const list = await app.request('/api/mail')
    assert.equal(list.status, 401)
    assert.deepEqual(await list.json(), { error: 'unauthorized' })

    // Newest-first list is reachable only past that check; the single read too.
    const one = await app.request('/api/mail/000000000000000000000000')
    assert.equal(one.status, 401)
    assert.deepEqual(await one.json(), { error: 'unauthorized' })

    // And the relay endpoint is not under /api at all.
    const wrongPath = await app.request('/api/internal/mail', { method: 'POST' })
    assert.equal(wrongPath.status, 404)
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('the store keeps one row per messageKey and sorts by receivedAt', () => {
  const source = readSource(import.meta.url, '../utils/mongo.ts')
  assert.equal(hasMailMessagesIndexes(source), true, 'mail_messages must define unique messageKey and receivedAt indexes')
})

test('negative control: dropping a mail_messages index fails even when later collections have unique: true', () => {
  const missingUnique = `
    await db.collection('mail_messages').createIndex({ messageKey: 1 }, { background: true })
    await db.collection('mail_messages').createIndex({ receivedAt: -1 }, { background: true })
    await db.collection('site_scans').createIndex({ host: 1 }, { unique: true, background: true })
  `
  assert.equal(hasMailMessagesIndexes(missingUnique), false, 'unique: true on a later collection must not satisfy mail_messages')

  const missingSort = `
    await db.collection('mail_messages').createIndex({ messageKey: 1 }, { unique: true })
    await db.collection('other').createIndex({ receivedAt: -1 })
  `
  assert.equal(hasMailMessagesIndexes(missingSort), false, 'receivedAt index on another collection must not satisfy mail_messages')
})

// Joined from mail-search.test.ts
;(() => {

/** The regex branches of a search filter, by field name. */
function patternOf(filter: Filter<MailMessageDoc>, field: string): RegExp | undefined {
  const branches = (filter.$or ?? []) as unknown as Array<Record<string, RegExp>>
  for (const branch of branches) {
    if (branch[field]) return branch[field]
  }
  return undefined
}

test('a blank or missing query filters nothing', () => {
  assert.deepEqual(buildMailListFilter(undefined), {})
  assert.deepEqual(buildMailListFilter(''), {})
  assert.deepEqual(buildMailListFilter('   '), {})
})

test('a query searches subject, sender name, sender address, snippet and body', () => {
  const filter = buildMailListFilter('pricing')
  const branches = (filter.$or ?? []) as unknown as Array<Record<string, RegExp>>
  const fields = branches.map((branch) => Object.keys(branch)).flat().sort()
  assert.deepEqual(fields, ['from.email', 'from.name', 'snippet', 'subject', 'text'])
})

test('the search is case-insensitive across each field it names', () => {
  const filter = buildMailListFilter('READER')
  const pattern = patternOf(filter, 'from.email')
  assert.ok(pattern)
  assert.ok(pattern.flags.includes('i'))
  assert.ok(pattern.test('reader@example.com'))
  assert.ok(patternOf(filter, 'from.name')?.test('Reader'))
  assert.ok(patternOf(filter, 'subject')?.test('A reader asks'))
  assert.ok(patternOf(filter, 'snippet')?.test('the reader wrote'))
  assert.ok(patternOf(filter, 'text')?.test('DEAR READER'))
})

test('regex characters in the query are matched literally, never compiled', () => {
  const filter = buildMailListFilter('a.*b?')
  const pattern = patternOf(filter, 'subject')
  assert.ok(pattern)
  assert.ok(pattern.test('a.*b?'))
  assert.ok(!pattern.test('axxb'))
  assert.ok(pattern.source.includes('\\.'))
  assert.ok(pattern.source.includes('\\*'))
  assert.ok(pattern.source.includes('\\?'))
})

test('a query is bounded so it cannot ask the store for a huge expression', () => {
  const filter = buildMailListFilter('x'.repeat(MAIL_SEARCH_MAX_LENGTH + 400))
  const pattern = patternOf(filter, 'subject')
  assert.ok(pattern)
  assert.equal(pattern.source.length, MAIL_SEARCH_MAX_LENGTH)
})

test('bracket-heavy input stays a literal search', () => {
  const filter = buildMailListFilter('((([')
  const pattern = patternOf(filter, 'text')
  assert.ok(pattern)
  assert.ok(pattern.test('subject: (((['))
  assert.ok(!pattern.test('anything else'))
})

function hasGuardedMailSearchListRoute(source: string): boolean {
  const listRoute = extractCallExpression(source, /mailRouter\.get\s*\(\s*['"]\/mail['"]/)
  if (!listRoute) return false
  return (
    listRoute.includes('verifyAdminToken') &&
    listRoute.includes('buildMailListFilter') &&
    listRoute.includes('clampMailLimit') &&
    !/new\s+RegExp\s*\(/.test(listRoute)
  )
}

test('the list route uses the shared filter and stays admin-only', () => {
  const source = readSource(import.meta.url, '../routes/mail.ts')
  assert.equal(hasGuardedMailSearchListRoute(source), true, 'mail list route must stay admin-only and use buildMailListFilter without inline RegExp')
})

test('negative control: inline new RegExp or missing buildMailListFilter fails the list search guard', () => {
  const withRawRegex = `
    mailRouter.get('/mail', verifyAdminToken, async (c) => {
      const q = c.req.query('q')
      const rx = new RegExp(q, 'i')
      const filter = buildMailListFilter(q)
      const limit = clampMailLimit(c.req.query('limit'))
      return c.json({ rx, filter, limit })
    })
  `
  assert.equal(hasGuardedMailSearchListRoute(withRawRegex), false, 'inline new RegExp must fail')

  const missingAdmin = `
    mailRouter.get('/mail', async (c) => {
      const filter = buildMailListFilter(c.req.query('q'))
      const limit = clampMailLimit(c.req.query('limit'))
      return c.json({ filter, limit })
    })
    mailRouter.get('/mail/:id', verifyAdminToken, async (c) => c.json({}))
  `
  assert.equal(hasGuardedMailSearchListRoute(missingAdmin), false, 'missing verifyAdminToken on /mail must fail')
})
})()
