/**
 * GOAL-10 slice A: review-approved email alerts for watches.
 *
 * Double opt-in (PUT email -> pending -> confirm link -> confirmed), an
 * insert-first outbox (`watch_alert_sends`, unique per slug+key+event+email)
 * so the same address on two devices sends once, a transition-guarded
 * moderation trigger that never fails on mail, an admin flush for rows left
 * pending while mail was disabled, and a signed per-type unsubscribe.
 * Fake db mirrors the watches/admin-reviews fakes with real filter matching
 * (equality/$in/$exists/$regex, dotted $set, duplicate-key on the outbox).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import { createWatchesRouter } from '../routes/watches'
import { createAdminReviewsRouter } from '../routes/admin-reviews'
import {
    flushPendingWatchAlerts,
    queueReviewApprovedAlerts,
    queueScoreChangedAlerts,
    queueVerificationStateAlerts,
    createWatchUnsubToken,
    verifyWatchUnsubToken,
    type WatchAlertSend,
    type WatchAlertsDb,
} from '../jobs/send-watch-alerts'

type Row = Record<string, unknown>

const KEY_A = 'device-aaaaaaaaaaaaaaaa01'
const KEY_B = 'device-bbbbbbbbbbbbbbbb02'
const EMAIL = 'watcher@example.com'

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, cond]) => {
        if (key === '$or') return (cond as Row[]).some((sub) => matches(row, sub))
        if (key === '_id') return String(row[key]) === String(cond)
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
            const c = cond as Row
            if ('$in' in c) return (c.$in as unknown[]).includes(row[key])
            if ('$exists' in c) return (row[key] !== undefined) === Boolean(c.$exists)
            if ('$regex' in c) return new RegExp(String(c.$regex), typeof c.$options === 'string' ? c.$options : '').test(String(row[key] ?? ''))
            return false
        }
        return row[key] === cond
    })
}

function applySet(row: Row, update: Row): void {
    for (const [key, value] of Object.entries((update.$set as Row) ?? {})) {
        const parts = key.split('.')
        let target: Row = row
        for (const part of parts.slice(0, -1)) {
            if (!target[part] || typeof target[part] !== 'object') target[part] = {}
            target = target[part] as Row
        }
        target[parts[parts.length - 1]] = value
    }
    for (const key of Object.keys((update.$unset as Row) ?? {})) {
        const parts = key.split('.')
        let target: Row = row
        for (const part of parts.slice(0, -1)) target = (target[part] as Row) ?? {}
        delete target[parts[parts.length - 1]]
    }
}

interface FakeState {
    watches: Row[]
    reviews: Row[]
    sends: Row[]
    siteScans?: Row[]
}

function fakeDb(state: FakeState): WatchAlertsDb {
    let seq = 0
    const siteScans = state.siteScans ?? [{ host: 'acme.test' }, { host: 'other.test' }]
    const rowsOf = (name: string): Row[] => {
        if (name === 'watches') return state.watches
        if (name === 'reviews') return state.reviews
        if (name === 'watch_alert_sends') return state.sends
        if (name === 'site_scans') return siteScans
        throw new Error(`unexpected collection ${name}`)
    }
    return {
        collection: (name: string) => {
            // The daily mail count has its own tests; here every address is under its limit.
            if (!['watches', 'reviews', 'watch_alert_sends', 'site_scans'].includes(name)) return { updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }), createIndex: async () => 'ok' } as never
            const rows = rowsOf(name)
            return {
                find: (filter: Row) => ({
                    project: () => ({ toArray: async () => rows.filter((r) => matches(r, filter)) }),
                    sort: () => ({
                        skip: (n: number) => ({ limit: (m: number) => ({ toArray: async () => rows.filter((r) => matches(r, filter)).slice(n, n + m) }) }),
                        toArray: async () => rows.filter((r) => matches(r, filter)),
                    }),
                    toArray: async () => rows.filter((r) => matches(r, filter)),
                }),
                findOne: async (filter: Row) => rows.find((r) => matches(r, filter)) ?? null,
                countDocuments: async (filter: Row) => rows.filter((r) => matches(r, filter)).length,
                insertOne: async (doc: Row) => {
                    if (name === 'watch_alert_sends') {
                        const dup = rows.some(
                            (r) => r.slug === doc.slug && r.alertKey === doc.alertKey && r.eventId === doc.eventId && r.email === doc.email,
                        )
                        if (dup) {
                            const err = new Error('E11000 duplicate key error')
                            ;(err as unknown as { code: number }).code = 11000
                            throw err
                        }
                    }
                    const row = { _id: `id-${++seq}`, ...doc }
                    rows.push(row)
                    return { insertedId: row._id }
                },
                updateOne: async (filter: Row, update: Row, settings?: { upsert?: boolean }) => {
                    const existing = rows.find((r) => matches(r, filter))
                    if (!existing) {
                        if (settings?.upsert) {
                            const insert: Row = { ...filter, ...((update.$setOnInsert as Row) ?? {}), ...((update.$set as Row) ?? {}) }
                            rows.push({ _id: `id-${++seq}`, ...insert })
                            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
                        }
                        return { matchedCount: 0, modifiedCount: 0 }
                    }
                    applySet(existing, update)
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                updateMany: async (filter: Row, update: Row) => {
                    let modifiedCount = 0
                    for (const row of rows.filter((r) => matches(r, filter))) {
                        applySet(row, update)
                        modifiedCount += 1
                    }
                    return { matchedCount: modifiedCount, modifiedCount }
                },
                deleteOne: async (filter: Row) => {
                    const index = rows.findIndex((r) => matches(r, filter))
                    if (index === -1) return { deletedCount: 0 }
                    rows.splice(index, 1)
                    return { deletedCount: 1 }
                },
            }
        },
    } as unknown as WatchAlertsDb
}

function watchRow(over: Row = {}): Row {
    return {
        slug: 'acme.test',
        deviceKey: KEY_A,
        watching: true,
        alerts: { reviews: true, score: true, verification: true, digest: false },
        ...over,
    }
}

function reviewRow(over: Row = {}): Row {
    return {
        _id: '64b64c000000000000000001',
        slug: 'acme.test',
        authorName: 'Jay',
        authorHandle: 'jay',
        rating: 5,
        body: 'A solid audit but the crawler skipped two redirects.',
        status: 'pending',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        ...over,
    }
}

async function withEnv(run: () => Promise<void>): Promise<void> {
    const saved = new Map(['ADMIN_JWT_SECRET', 'ADMIN_PASSWORD_HASH', 'MONGODB_URI', 'MONGODB_DB', 'NEWSLETTER_UNSUB_SECRET', 'ENABLE_EMAIL', 'RESEND_API_KEY'].map((k) => [k, process.env[k]]))
    process.env.ADMIN_JWT_SECRET = 'fixture-only-secret-at-least-32-characters'
    process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1'
    process.env.MONGODB_DB = 'whyknot_watch_alerts_fixture'
    process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
    delete process.env.NEWSLETTER_UNSUB_SECRET
    delete process.env.ENABLE_EMAIL
    delete process.env.RESEND_API_KEY
    try {
        await run()
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

async function adminCookie(): Promise<string> {
    const token = await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 }, process.env.ADMIN_JWT_SECRET as string)
    return `adminToken=${token}`
}

function capturingSend(captured: Array<{ to: string; subject: string; html: string; text: string }>): WatchAlertSend {
    return async (args) => {
        captured.push(args)
        return { ok: true }
    }
}

async function moderate(db: WatchAlertsDb, id: string, status: string, now: Date) {
    const router = createAdminReviewsRouter({ db: async () => db as never, now: () => now })
    return router.request(`/admin/reviews/${id}/moderate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
        body: JSON.stringify({ status }),
    })
}

describe('review-approved watch alerts', () => {
    it('sends one alert to an eligible confirmed watcher on approve', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [reviewRow()],
                sends: [],
            }
            const db = fakeDb(state)
            // Wire the injected sender through moderation by queueing directly (same call the route makes).
            const result = await queueReviewApprovedAlerts(db, { slug: 'acme.test', reviewId: '64b64c000000000000000001', moderatedAt: new Date('2026-12-05T12:00:00.000Z') }, { send: capturingSend(captured) })
            assert.strictEqual(result.queued, 1)
            assert.strictEqual(result.sent, 1)
            assert.strictEqual(captured.length, 1)
            assert.strictEqual(captured[0].to, EMAIL)
            assert.strictEqual(state.sends.length, 1)
            assert.strictEqual(state.sends[0].status, 'sent')
            assert.strictEqual(state.sends[0].eventId, '64b64c000000000000000001:2026-12-05T12:00:00.000Z')
        })
    })

    it('sends nothing when the reviews pref is off, the email is unconfirmed, or there is no watch', async () => {
        await withEnv(async () => {
            const run = async (watches: Row[]) => {
                const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
                const state: FakeState = { watches, reviews: [], sends: [] }
                const result = await queueReviewApprovedAlerts(fakeDb(state), { slug: 'acme.test', reviewId: 'r1', moderatedAt: new Date('2026-12-05T12:00:00.000Z') }, { send: capturingSend(captured) })
                return { result, captured, state }
            }
            const off = await run([watchRow({ email: EMAIL, emailStatus: 'confirmed', alerts: { reviews: false, score: true, verification: true, digest: false } })])
            assert.strictEqual(off.result.queued, 0)
            assert.strictEqual(off.captured.length, 0)
            const pending = await run([watchRow({ email: EMAIL, emailStatus: 'pending' })])
            assert.strictEqual(pending.result.queued, 0)
            assert.strictEqual(pending.captured.length, 0)
            const none = await run([])
            assert.strictEqual(none.result.queued, 0)
        })
    })

    it('dedupes the same email on two devices to one send', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [
                    watchRow({ email: EMAIL, emailStatus: 'confirmed' }),
                    watchRow({ deviceKey: KEY_B, email: EMAIL, emailStatus: 'confirmed' }),
                ],
                reviews: [],
                sends: [],
            }
            const result = await queueReviewApprovedAlerts(fakeDb(state), { slug: 'acme.test', reviewId: 'r1', moderatedAt: new Date('2026-12-05T12:00:00.000Z') }, { send: capturingSend(captured) })
            assert.strictEqual(result.queued, 1)
            assert.strictEqual(captured.length, 1)
            assert.strictEqual(state.sends.length, 1)
        })
    })

    it('leaves rows pending when mail is disabled, and moderation still succeeds', async () => {
        await withEnv(async () => {
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [reviewRow()],
                sends: [],
            }
            const db = fakeDb(state)
            const result = await queueReviewApprovedAlerts(db, { slug: 'acme.test', reviewId: 'r1', moderatedAt: new Date('2026-12-05T12:00:00.000Z') })
            assert.strictEqual(result.queued, 1)
            assert.strictEqual(result.sent, 0)
            assert.strictEqual(state.sends[0].status, 'pending')
            const flushed = await flushPendingWatchAlerts(db, { send: async () => ({ ok: true }) })
            assert.strictEqual(flushed.sent, 1)
            assert.strictEqual(state.sends[0].status, 'sent')
        })
    })

    it('flush drains at most 100 pending rows per run', async () => {
        await withEnv(async () => {
            const sends: Row[] = Array.from({ length: 105 }, (_, i) => ({
                _id: `seed-${i}`, slug: 'acme.test', alertKey: 'reviews', eventId: `r${i}:2026-12-05T12:00:00.000Z`, email: `w${i}@example.com`, status: 'pending',
            }))
            const state: FakeState = { watches: [], reviews: [], sends }
            let sent = 0
            const result = await flushPendingWatchAlerts(fakeDb(state), {
                send: async () => {
                    sent += 1
                    return { ok: true }
                },
            })
            assert.strictEqual(sent, 100)
            assert.strictEqual(result.sent, 100)
            assert.strictEqual(result.skipped, 5)
            assert.strictEqual(state.sends.filter((s) => s.status === 'pending').length, 5)
        })
    })
})

describe('moderation trigger (admin-reviews)', () => {
    it('approving queues and sends to eligible watchers; a duplicate moderate cannot re-fire', async () => {
        await withEnv(async () => {
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [reviewRow()],
                sends: [],
            }
            const db = fakeDb(state)
            // Mail disabled in this env: the alert row is queued pending, moderation still 200.
            const first = await moderate(db, '64b64c000000000000000001', 'approved', new Date('2026-12-05T12:00:00.000Z'))
            assert.strictEqual(first.status, 200)
            assert.strictEqual(state.reviews[0].status, 'approved')
            assert.strictEqual(state.sends.length, 1)
            assert.strictEqual(state.sends[0].status, 'pending')
            assert.strictEqual(state.sends[0].eventId, '64b64c000000000000000001:2026-12-05T12:00:00.000Z')

            const dup = await moderate(db, '64b64c000000000000000001', 'approved', new Date('2026-12-05T13:00:00.000Z'))
            assert.strictEqual(dup.status, 404)
            assert.strictEqual(state.sends.length, 1)
        })
    })

    it('an edited review re-approved later sends again under a new eventId', async () => {
        await withEnv(async () => {
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [reviewRow({ status: 'approved', moderatedAt: new Date('2026-12-05T12:00:00.000Z') })],
                sends: [],
            }
            const db = fakeDb(state)
            const first = await queueReviewApprovedAlerts(db, { slug: 'acme.test', reviewId: '64b64c000000000000000001', moderatedAt: new Date('2026-12-05T12:00:00.000Z') }, { send: async () => ({ ok: true }) })
            assert.strictEqual(first.sent, 1)
            // Editor edits the words: the row goes back to pending (routes/reviews.ts), then re-approves later.
            state.reviews[0].status = 'pending'
            const secondRes = await moderate(db, '64b64c000000000000000001', 'approved', new Date('2026-12-06T12:00:00.000Z'))
            assert.strictEqual(secondRes.status, 200)
            assert.strictEqual(state.sends.length, 2)
            assert.strictEqual(state.sends[1].eventId, '64b64c000000000000000001:2026-12-06T12:00:00.000Z')
        })
    })
})

describe('double opt-in on the watches route', () => {
    it('PUT with an email stays pending, sends a confirm mail, and GET never returns the address', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = { watches: [], reviews: [], sends: [] }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never, sendEmail: capturingSend(captured) })
            const headers = { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A }

            const put = await router.request('/sites/acme.test/watches', {
                method: 'PUT',
                headers,
                body: JSON.stringify({ watching: true, alerts: { reviews: true, score: true, verification: true, digest: false }, email: EMAIL }),
            })
            assert.strictEqual(put.status, 200)
            const putBody = (await put.json()) as Row
            assert.strictEqual(putBody.alertEmailConfirmed, false)
            assert.strictEqual(putBody.alertEmailState, 'pending')
            assert.strictEqual('email' in putBody, false)
            assert.strictEqual(captured.length, 1)
            assert.strictEqual(captured[0].to, EMAIL)
            const token = /token=([0-9a-f]{64})/.exec(captured[0].text)?.[1]
            assert.ok(token, 'confirm mail carries a 64-hex token')

            const get = await router.request('/sites/acme.test/watches', { headers: { 'X-Watch-Key': KEY_A } })
            const getBody = (await get.json()) as Row
            assert.strictEqual(getBody.alertEmailState, 'pending')
            assert.strictEqual(JSON.stringify(getBody).includes(EMAIL), false, 'the address itself never leaves the server')

            const confirm = await router.request(`/sites/acme.test/watch-alerts/confirm?token=${token}`)
            assert.strictEqual(confirm.status, 200)
            assert.strictEqual(state.watches[0].emailStatus, 'confirmed')

            const get2 = await router.request('/sites/acme.test/watches', { headers: { 'X-Watch-Key': KEY_A } })
            const get2Body = (await get2.json()) as Row
            assert.strictEqual(get2Body.alertEmailConfirmed, true)
            assert.strictEqual(get2Body.alertEmailState, 'confirmed')
        })
    })

    it('changing the email resets to pending and mails the new address', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed', emailConfirmTokenHash: 'old-hash' })],
                reviews: [],
                sends: [],
            }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never, sendEmail: capturingSend(captured) })
            const res = await router.request('/sites/acme.test/watches', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A },
                body: JSON.stringify({ watching: true, email: 'other@example.com' }),
            })
            assert.strictEqual(res.status, 200)
            assert.strictEqual(state.watches[0].email, 'other@example.com')
            assert.strictEqual(state.watches[0].emailStatus, 'pending')
            assert.strictEqual(captured.length, 1)
            assert.strictEqual(captured[0].to, 'other@example.com')
        })
    })

    it('refuses an invalid email on PUT', async () => {
        await withEnv(async () => {
            const state: FakeState = { watches: [], reviews: [], sends: [] }
            const router = createWatchesRouter({ db: async () => fakeDb(state) as never })
            const res = await router.request('/sites/acme.test/watches', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A },
                body: JSON.stringify({ watching: true, email: 'not-an-email' }),
            })
            assert.strictEqual(res.status, 400)
            assert.strictEqual(state.watches.length, 0)
        })
    })
})

describe('signed unsubscribe', () => {
    it('flips only the reviews pref for that email+slug, and refuses forged tokens', async () => {
        await withEnv(async () => {
            const state: FakeState = {
                watches: [
                    watchRow({ email: EMAIL, emailStatus: 'confirmed' }),
                    watchRow({ deviceKey: KEY_B, email: EMAIL, emailStatus: 'confirmed' }),
                    watchRow({ slug: 'other.test', email: EMAIL, emailStatus: 'confirmed' }),
                ],
                reviews: [],
                sends: [],
            }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never })
            const secret = process.env.ADMIN_JWT_SECRET as string
            const token = createWatchUnsubToken(EMAIL, 'acme.test', secret)

            const forged = await router.request(`/sites/acme.test/watch-alerts/unsubscribe?email=${encodeURIComponent(EMAIL)}&token=${'0'.repeat(64)}`)
            assert.strictEqual(forged.status, 404)
            assert.strictEqual((state.watches[0].alerts as Row).reviews, true)

            const res = await router.request(`/sites/acme.test/watch-alerts/unsubscribe?email=${encodeURIComponent(EMAIL)}&token=${token}`)
            assert.strictEqual(res.status, 200)
            assert.strictEqual((state.watches[0].alerts as Row).reviews, false)
            assert.strictEqual((state.watches[1].alerts as Row).reviews, false)
            assert.strictEqual((state.watches[0].alerts as Row).score, true)
            assert.strictEqual((state.watches[2].alerts as Row).reviews, true)
        })
    })

    it('per-type unsubscribe flips only that pref, and a cross-type token is refused', async () => {
        await withEnv(async () => {
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [],
                sends: [],
            }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never })
            const secret = process.env.ADMIN_JWT_SECRET as string
            const scoreToken = createWatchUnsubToken(EMAIL, 'acme.test', secret, 'score')
            assert.strictEqual(verifyWatchUnsubToken(EMAIL, 'acme.test', scoreToken, secret, 'score'), true)
            assert.strictEqual(verifyWatchUnsubToken(EMAIL, 'acme.test', scoreToken, secret), false, 'a score token must not verify as reviews')

            const crossType = await router.request(`/sites/acme.test/watch-alerts/unsubscribe?email=${encodeURIComponent(EMAIL)}&type=score&token=${createWatchUnsubToken(EMAIL, 'acme.test', secret)}`)
            assert.strictEqual(crossType.status, 404)
            assert.strictEqual((state.watches[0].alerts as Row).score, true)

            const res = await router.request(`/sites/acme.test/watch-alerts/unsubscribe?email=${encodeURIComponent(EMAIL)}&type=score&token=${scoreToken}`)
            assert.strictEqual(res.status, 200)
            assert.strictEqual((state.watches[0].alerts as Row).score, false)
            assert.strictEqual((state.watches[0].alerts as Row).reviews, true, 'only the score pref flips')
        })
    })

    it('keeps the address and other queued types while another alert stays on', async () => {
        await withEnv(async () => {
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [],
                sends: [
                    { _id: 'review-pending', slug: 'acme.test', alertKey: 'reviews', eventId: 'r1', email: EMAIL, status: 'pending' },
                    { _id: 'score-pending', slug: 'acme.test', alertKey: 'score', eventId: 's1', email: EMAIL, status: 'pending' },
                ],
            }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never })
            const token = createWatchUnsubToken(EMAIL, 'acme.test', process.env.ADMIN_JWT_SECRET as string)
            const res = await router.request(`/sites/acme.test/watch-alerts/unsubscribe?email=${encodeURIComponent(EMAIL)}&token=${token}`)
            assert.strictEqual(res.status, 200)
            assert.strictEqual((state.watches[0].alerts as Row).reviews, false)
            assert.strictEqual((state.watches[0].alerts as Row).score, true)
            assert.strictEqual(state.watches[0].email, EMAIL)
            assert.strictEqual(state.watches[0].emailStatus, 'confirmed')
            assert.deepStrictEqual(state.sends.map((row) => row._id), ['score-pending'])
        })
    })

    it('flush endpoint requires admin auth', async () => {
        await withEnv(async () => {
            const state: FakeState = { watches: [], reviews: [], sends: [] }
            const router = createWatchesRouter({ db: async () => fakeDb(state) as never })
            const res = await router.request('/admin/watch-alerts/flush', { method: 'POST' })
            assert.strictEqual(res.status, 401)
        })
    })
})

describe('round-2 hardening: legacy reviews (F1)', () => {
    it('moderates a status-less legacy review (approve and reject) with no fan-out', async () => {
        await withEnv(async () => {
            const legacyApprove = reviewRow({ _id: '64b64c0000000000000000aa', status: undefined })
            const legacyReject = reviewRow({ _id: '64b64c0000000000000000bb', status: undefined })
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [legacyApprove, legacyReject],
                sends: [],
            }
            const db = fakeDb(state)
            const approved = await moderate(db, '64b64c0000000000000000aa', 'approved', new Date('2026-12-05T12:00:00.000Z'))
            assert.strictEqual(approved.status, 200)
            assert.strictEqual(state.reviews[0].status, 'approved')
            const rejected = await moderate(db, '64b64c0000000000000000bb', 'rejected', new Date('2026-12-05T12:00:00.000Z'))
            assert.strictEqual(rejected.status, 200)
            assert.strictEqual(state.reviews[1].status, 'rejected')
            assert.strictEqual(state.sends.length, 0)
        })
    })

    it('duplicate moderate on a pending-then-approved review still 404s (transition guard intact)', async () => {
        await withEnv(async () => {
            const state: FakeState = { watches: [], reviews: [reviewRow()], sends: [] }
            const db = fakeDb(state)
            const first = await moderate(db, '64b64c000000000000000001', 'approved', new Date('2026-12-05T12:00:00.000Z'))
            assert.strictEqual(first.status, 200)
            const dup = await moderate(db, '64b64c000000000000000001', 'approved', new Date('2026-12-05T13:00:00.000Z'))
            assert.strictEqual(dup.status, 404)
        })
    })
})

describe('round-2 hardening: hashed expiring confirm tokens (F2)', () => {
    const { createHash } = require('node:crypto') as typeof import('node:crypto')
    const sha256 = (t: string) => createHash('sha256').update(t).digest('hex')

    it('stores only the SHA-256 hash plus a 48h expiry, and clears both on confirm', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = { watches: [], reviews: [], sends: [] }
            const db = fakeDb(state)
            const now = new Date('2026-12-05T12:00:00.000Z')
            const router = createWatchesRouter({ db: async () => db as never, now: () => now, sendEmail: capturingSend(captured) })
            const put = await router.request('/sites/acme.test/watches', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A },
                body: JSON.stringify({ watching: true, email: EMAIL }),
            })
            assert.strictEqual(put.status, 200)
            const raw = /token=([0-9a-f]{64})/.exec(captured[0].text)?.[1]
            assert.ok(raw)
            const stored = state.watches[0]
            assert.strictEqual(stored.emailConfirmTokenHash, sha256(raw))
            assert.strictEqual(stored.emailConfirmToken, undefined)
            assert.ok(stored.emailConfirmExpiresAt instanceof Date)
            assert.strictEqual((stored.emailConfirmExpiresAt as Date).toISOString(), '2026-12-07T12:00:00.000Z')

            const confirm = await router.request(`/sites/acme.test/watch-alerts/confirm?token=${raw}`)
            assert.strictEqual(confirm.status, 200)
            assert.strictEqual(state.watches[0].emailStatus, 'confirmed')
            assert.strictEqual(state.watches[0].emailConfirmTokenHash, undefined)
            assert.strictEqual(state.watches[0].emailConfirmExpiresAt, undefined)

            const reuse = await router.request(`/sites/acme.test/watch-alerts/confirm?token=${raw}`)
            assert.strictEqual(reuse.status, 404)
        })
    })

    it('refuses an expired confirm token', async () => {
        await withEnv(async () => {
            const raw = 'e'.repeat(64)
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'pending', emailConfirmTokenHash: sha256(raw), emailConfirmExpiresAt: new Date('2026-12-01T00:00:00.000Z') })],
                reviews: [],
                sends: [],
            }
            const router = createWatchesRouter({ db: async () => fakeDb(state) as never, now: () => new Date('2026-12-05T12:00:00.000Z') })
            const res = await router.request(`/sites/acme.test/watch-alerts/confirm?token=${raw}`)
            assert.strictEqual(res.status, 400)
            assert.deepStrictEqual(await res.json(), { error: 'confirm_expired' })
            assert.strictEqual(state.watches[0].emailStatus, 'pending')
        })
    })

    it('an email change kills the old token', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const oldRaw = 'a'.repeat(64)
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'pending', emailConfirmTokenHash: sha256(oldRaw), emailConfirmExpiresAt: new Date('2026-12-09T00:00:00.000Z') })],
                reviews: [],
                sends: [],
            }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never, sendEmail: capturingSend(captured) })
            const res = await router.request('/sites/acme.test/watches', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A },
                body: JSON.stringify({ watching: true, email: 'other@example.com' }),
            })
            assert.strictEqual(res.status, 200)
            const old = await router.request(`/sites/acme.test/watch-alerts/confirm?token=${oldRaw}`)
            assert.strictEqual(old.status, 404)
        })
    })
})

describe('round-2 hardening: moderation does not await sends (F3)', () => {
    it('moderate responds after claiming rows while a send is still blocked; resolving + flush completes it', async () => {
        await withEnv(async () => {
            let release: (() => void) | null = null
            let sendCalls = 0
            const blockingSend = () => {
                sendCalls += 1
                return new Promise<{ ok: boolean }>((resolve) => {
                    release = () => resolve({ ok: true })
                })
            }
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [reviewRow()],
                sends: [],
            }
            const db = fakeDb(state)
            const router = createAdminReviewsRouter({ db: async () => db as never, now: () => new Date('2026-12-05T12:00:00.000Z'), watchAlertSend: blockingSend as never })
            const responsePromise = router.request(`/admin/reviews/64b64c000000000000000001/moderate`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ status: 'approved' }),
            })
            const raced = await Promise.race([
                Promise.resolve(responsePromise).then((r) => `responded:${r.status}`),
                new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 400)),
            ])
            assert.strictEqual(raced, 'responded:200')
            assert.strictEqual(state.reviews[0].status, 'approved')
            assert.strictEqual(state.sends.length, 1)
            assert.strictEqual(state.sends[0].status, 'pending')
            assert.ok(sendCalls >= 1, 'the drain kicked off its first send without blocking the response')
            ;(release as (() => void) | null)?.()
            const flushed = await flushPendingWatchAlerts(db, { send: async () => ({ ok: true }) })
            assert.ok(flushed.sent >= 1)
            assert.strictEqual(state.sends[0].status, 'sent')
        })
    })
})

// ---------- Gap-4 slices: score-change + verification-state delivery ----------
//
// Same outbox fence as reviews (unique slug+alertKey+eventId+email): pref-off queues
// nothing, a real transition queues one deduped row per address, flush sends once and
// a retry sends nothing. No real mail: capturing fake senders only.
describe('score-change watch alerts', () => {
    const args = {
        slug: 'acme.test',
        scanId: 'scan-1',
        previousScore: 61,
        score: 74,
        scannedAt: new Date('2026-12-12T10:00:00.000Z'),
    }

    it('pref off queues nothing and sends nothing', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed', alerts: { reviews: true, score: false, verification: true, digest: false } })],
                reviews: [], sends: [],
            }
            const res = await queueScoreChangedAlerts(fakeDb(state), args, { send: capturingSend(captured), now: () => args.scannedAt })
            assert.strictEqual(res.queued, 0)
            assert.strictEqual(state.sends.length, 0)
            assert.strictEqual(captured.length, 0)
        })
    })

    it('pref on + real change sends once; a repeat call dedupes and a flush retry sends nothing', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [], sends: [],
            }
            const db = fakeDb(state)
            const first = await queueScoreChangedAlerts(db, args, { send: capturingSend(captured), now: () => args.scannedAt })
            assert.strictEqual(first.queued, 1)
            assert.strictEqual(first.sent, 1)
            assert.strictEqual(captured.length, 1)
            assert.strictEqual(captured[0].subject, 'Score changed on acme.test')
            assert.strictEqual(state.sends.length, 1)
            assert.strictEqual(state.sends[0].alertKey, 'score')
            assert.strictEqual(state.sends[0].status, 'sent')

            const again = await queueScoreChangedAlerts(db, args, { send: capturingSend(captured), now: () => args.scannedAt })
            assert.strictEqual(again.queued, 0)
            assert.strictEqual(again.duplicates, 1)
            assert.strictEqual(captured.length, 1, 'the fence blocks a second send for the same scan')

            const flush = await flushPendingWatchAlerts(db, { send: capturingSend(captured) })
            assert.strictEqual(flush.attempted, 0)
            assert.strictEqual(captured.length, 1)
        })
    })

    it('unchanged score and first-ever scan queue nothing', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [], sends: [],
            }
            const db = fakeDb(state)
            const same = await queueScoreChangedAlerts(db, { ...args, previousScore: 74 }, { send: capturingSend(captured) })
            assert.strictEqual(same.queued, 0)
            const firstScan = await queueScoreChangedAlerts(db, { ...args, previousScore: undefined }, { send: capturingSend(captured) })
            assert.strictEqual(firstScan.queued, 0, 'no previous score means no change to report')
            assert.strictEqual(state.sends.length, 0)
        })
    })
})

describe('verification-state watch alerts', () => {
    const args = {
        slug: 'acme.test',
        claimId: 'claim-1',
        fromState: 'stale',
        toState: 'verified',
        at: new Date('2026-12-12T10:00:00.000Z'),
    }

    it('pref off queues nothing', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed', alerts: { reviews: true, score: true, verification: false, digest: false } })],
                reviews: [], sends: [],
            }
            const res = await queueVerificationStateAlerts(fakeDb(state), args, { send: capturingSend(captured), now: () => args.at })
            assert.strictEqual(res.queued, 0)
            assert.strictEqual(state.sends.length, 0)
        })
    })

    it('a real transition sends once and dedupes the repeat; no transition queues nothing', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [watchRow({ email: EMAIL, emailStatus: 'confirmed' })],
                reviews: [], sends: [],
            }
            const db = fakeDb(state)
            const first = await queueVerificationStateAlerts(db, args, { send: capturingSend(captured), now: () => args.at })
            assert.strictEqual(first.queued, 1)
            assert.strictEqual(first.sent, 1)
            assert.strictEqual(captured[0].subject, 'Verification changed on acme.test')
            assert.strictEqual(state.sends[0].alertKey, 'verification')

            const again = await queueVerificationStateAlerts(db, args, { send: capturingSend(captured), now: () => args.at })
            assert.strictEqual(again.duplicates, 1)
            assert.strictEqual(captured.length, 1)

            const noChange = await queueVerificationStateAlerts(db, { ...args, fromState: 'verified' }, { send: capturingSend(captured), now: () => args.at })
            assert.strictEqual(noChange.queued, 0)
        })
    })
})

describe('watch alert links on the API host and unsubscribing removes the address', () => {
    it('mails a confirm link on the API host and the mounted route accepts it', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = { watches: [], reviews: [], sends: [] }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never, sendEmail: capturingSend(captured) })
            const app = new Hono()
            // index.ts mounts the watches router under /api; mirror that so the tested link
            // must carry the same prefix the real server serves.
            app.route('/api', router)
            const put = await app.request('/api/sites/acme.test/watches', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A },
                body: JSON.stringify({ watching: true, email: EMAIL }),
            })
            assert.strictEqual(put.status, 200)
            const link = /https?:\/\/\S+\/watch-alerts\/confirm\?token=[0-9a-f]{64}/.exec(captured[0].text)?.[0] ?? ''
            assert.ok(
                link.startsWith('https://api.whyknot.live/api/sites/acme.test/watch-alerts/confirm?token='),
                `confirm link must point at the API route, got: ${link || '(no link)'}`,
            )
            const url = new URL(link)
            const confirm = await app.request(url.pathname + url.search)
            assert.strictEqual(confirm.status, 200)
            assert.strictEqual(state.watches[0].emailStatus, 'confirmed')
        })
    })

    it('mails an unsubscribe link on the API host and unsubscribing removes the address from watches and outbox', async () => {
        await withEnv(async () => {
            const captured: Array<{ to: string; subject: string; html: string; text: string }> = []
            const state: FakeState = {
                watches: [
                    watchRow({ email: EMAIL, emailStatus: 'confirmed', alerts: { reviews: true, score: false, verification: false, digest: false } }),
                    watchRow({ deviceKey: KEY_B, email: EMAIL, emailStatus: 'confirmed', alerts: { reviews: true, score: false, verification: false, digest: false } }),
                    watchRow({ slug: 'other.test', email: EMAIL, emailStatus: 'confirmed' }),
                ],
                reviews: [],
                sends: [{ _id: 'seed-pending', slug: 'acme.test', alertKey: 'reviews', eventId: 'e1', email: EMAIL, status: 'pending' }],
            }
            const db = fakeDb(state)
            const router = createWatchesRouter({ db: async () => db as never })
            const app = new Hono()
            app.route('/api', router)

            const sent = await queueReviewApprovedAlerts(db, {
                slug: 'acme.test',
                reviewId: 'r1',
                moderatedAt: new Date('2026-12-05T12:00:00.000Z'),
            }, { send: capturingSend(captured) })
            assert.strictEqual(sent.sent, 1)
            const link = /Unsubscribe from review alerts: (\S+)/.exec(captured[0].text)?.[1] ?? ''
            assert.ok(
                link.startsWith('https://api.whyknot.live/api/sites/acme.test/watch-alerts/unsubscribe?'),
                `unsubscribe link must point at the API route, got: ${link || '(no link)'}`,
            )
            const url = new URL(link)
            const res = await app.request(url.pathname + url.search)
            assert.strictEqual(res.status, 200)

            const acme = state.watches.filter((row) => row.slug === 'acme.test')
            assert.strictEqual(acme.length, 2, 'the watches themselves stay counted')
            assert.strictEqual(JSON.stringify(acme).includes(EMAIL), false, 'no watch row keeps the address')
            for (const row of acme) {
                assert.strictEqual(row.email, undefined)
                assert.strictEqual(row.emailStatus, undefined)
                assert.strictEqual((row.alerts as Row).reviews, false)
                assert.strictEqual((row.alerts as Row).score, false)
            }
            assert.strictEqual(state.watches[2].email, EMAIL, 'another site keeps its own address')
            assert.strictEqual(state.sends.some((row) => row.email === EMAIL), false, 'no outbox row keeps the address or can mail it')

            const capturedAgain: Array<{ to: string; subject: string; html: string; text: string }> = []
            const router2 = createWatchesRouter({ db: async () => db as never, sendEmail: capturingSend(capturedAgain) })
            const reAdd = await router2.request('/sites/acme.test/watches', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Watch-Key': KEY_A },
                body: JSON.stringify({ watching: true, email: EMAIL }),
            })
            assert.strictEqual(reAdd.status, 200)
            assert.strictEqual(state.watches[0].email, EMAIL, 're-adding goes through double opt-in')
            assert.strictEqual(state.watches[0].emailStatus, 'pending')
            assert.strictEqual(capturedAgain.length, 1)
        })
    })
})
