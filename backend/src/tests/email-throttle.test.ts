import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert'
import {
    EMAIL_COOLDOWN_WINDOW_SECONDS,
    EMAIL_DAILY_MAX_PER_WINDOW,
    EMAIL_DAILY_WINDOW_SECONDS,
    MAX_EMAIL_THROTTLE_KEYS,
    checkOutboundEmailThrottle,
    getOutboundEmailThrottleSize,
    normalizeEmailRecipient,
    resetOutboundEmailThrottle,
    sendNewsletterEmail,
    sendWaitlistWelcomeEmail,
} from '../utils/email'
import { createWatchesRouter, WATCHES_WRITE_MAX_PER_MINUTE, type WatchesDb } from '../routes/watches'
import { createClaimRouter, type ClaimDb, type ClaimDoc } from '../routes/claim'
import { resendPendingConfirmation, type NewsletterSubscriberDoc } from '../routes/newsletter'
import { WATCHES_COLLECTION } from '../utils/watches'
import { SITE_SCANS_COLLECTION } from '../utils/sites'

function fakeWatchesDb(knownHosts: string[] = ['test-site']): WatchesDb {
    const rows: Record<string, unknown>[] = []
    const matches = (row: Record<string, unknown>, filter: Record<string, unknown>) =>
        Object.entries(filter).every(([k, v]) => row[k] === v)
    return {
        collection: (name: string) => {
            if (name === SITE_SCANS_COLLECTION) {
                return {
                    find: () => ({ toArray: async () => [] }),
                    findOne: async (filter: Record<string, unknown>) =>
                        typeof filter.host === 'string' && knownHosts.includes(filter.host)
                            ? { host: filter.host }
                            : null,
                    updateOne: async () => ({ matchedCount: 0 }),
                    deleteOne: async () => ({ deletedCount: 0 }),
                }
            }
            if (name !== WATCHES_COLLECTION) throw new Error(`unexpected collection ${name}`)
            return {
                find: (filter: Record<string, unknown>) => ({
                    toArray: async () => rows.filter((r) => matches(r, filter)),
                }),
                findOne: async (filter: Record<string, unknown>) => rows.find((r) => matches(r, filter)) ?? null,
                updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, opts?: { upsert?: boolean }) => {
                    const existing = rows.find((r) => matches(r, filter))
                    if (!existing && opts?.upsert) {
                        rows.push({
                            ...filter,
                            ...((update.$setOnInsert as Record<string, unknown>) ?? {}),
                            ...((update.$set as Record<string, unknown>) ?? {}),
                        })
                        return { matchedCount: 0, upsertedCount: 1 }
                    }
                    if (!existing) return { matchedCount: 0, modifiedCount: 0 }
                    Object.assign(existing, (update.$set as Record<string, unknown>) ?? {})
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                deleteOne: async (filter: Record<string, unknown>) => {
                    const idx = rows.findIndex((r) => matches(r, filter))
                    if (idx === -1) return { deletedCount: 0 }
                    rows.splice(idx, 1)
                    return { deletedCount: 1 }
                },
                createIndex: async () => 'ok',
            }
        },
    }
}

function fakeClaimDb(): ClaimDb {
    const rows: ClaimDoc[] = []
    return {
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
}

describe('shared outbound email throttle', () => {
    const savedEnv = new Map<string, string | undefined>()
    const envKeys = [
        'USE_REDIS_RATE_LIMIT',
        'REDIS_URL',
        'ENABLE_EMAIL',
        'RESEND_API_KEY',
        'MONGODB_URI',
        'MONGODB_DB',
        'ADMIN_PASSWORD_HASH',
        'ADMIN_JWT_SECRET',
    ]

    beforeEach(() => {
        for (const key of envKeys) savedEnv.set(key, process.env[key])
        delete process.env.USE_REDIS_RATE_LIMIT
        delete process.env.REDIS_URL
        process.env.MONGODB_URI = 'mongodb://127.0.0.1:1'
        process.env.MONGODB_DB = 'whyknot_throttle_test'
        process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
        process.env.ADMIN_JWT_SECRET = 'fixture-only-secret-at-least-32-characters'
        resetOutboundEmailThrottle()
    })

    afterEach(() => {
        resetOutboundEmailThrottle()
        for (const [key, val] of savedEnv) {
            if (val === undefined) delete process.env[key]
            else process.env[key] = val
        }
    })

    it('normalizes recipient addresses so mixed-case and whitespace variants share one cooldown', async () => {
        assert.strictEqual(normalizeEmailRecipient('  Canary@Example.Invalid  '), 'canary@example.invalid')
        const t0 = 1_700_000_000_000
        const first = await checkOutboundEmailThrottle('canary@example.invalid', { now: t0 })
        const second = await checkOutboundEmailThrottle('  CANARY@Example.Invalid ', { now: t0 + 1_000 })
        assert.strictEqual(first.allowed, true)
        assert.strictEqual(second.allowed, false)
        assert.ok((second.retryAfter ?? 0) > 0)
    })

    it('allows retry after cooldown expires and enforces the daily cap of 3 per 24h', async () => {
        const t0 = 1_700_000_000_000
        const stepMs = (EMAIL_COOLDOWN_WINDOW_SECONDS + 1) * 1000

        // Cooldown-blocked retries do not burn the daily quota.
        assert.strictEqual((await checkOutboundEmailThrottle('user@example.invalid', { now: t0 })).allowed, true)
        assert.strictEqual((await checkOutboundEmailThrottle('user@example.invalid', { now: t0 + 1_000 })).allowed, false)
        assert.strictEqual((await checkOutboundEmailThrottle('user@example.invalid', { now: t0 + 2_000 })).allowed, false)

        // 2nd and 3rd sends after cooldown expire succeed.
        for (let i = 1; i < EMAIL_DAILY_MAX_PER_WINDOW; i += 1) {
            const res = await checkOutboundEmailThrottle('user@example.invalid', { now: t0 + i * stepMs })
            assert.strictEqual(res.allowed, true, `send ${i + 1} should be allowed after cooldown`)
        }

        // 4th send within 24h is blocked by daily cap even after cooldown expires.
        const fourth = await checkOutboundEmailThrottle('user@example.invalid', {
            now: t0 + EMAIL_DAILY_MAX_PER_WINDOW * stepMs,
        })
        assert.strictEqual(fourth.allowed, false)

        // After 24h window expires, recipient can receive again.
        const nextDay = await checkOutboundEmailThrottle('user@example.invalid', {
            now: t0 + (EMAIL_DAILY_WINDOW_SECONDS + 1) * 1000,
        })
        assert.strictEqual(nextDay.allowed, true)
    })

    it('keeps the in-memory throttle map bounded at MAX_EMAIL_THROTTLE_KEYS', async () => {
        const t0 = 1_700_000_000_000
        const totalRecipients = Math.ceil(MAX_EMAIL_THROTTLE_KEYS / 2) + 50
        for (let i = 0; i < totalRecipients; i += 1) {
            await checkOutboundEmailThrottle(`u${i}@example.invalid`, { now: t0 + i })
        }
        assert.ok(
            getOutboundEmailThrottleSize() <= MAX_EMAIL_THROTTLE_KEYS + 1,
            `expected bounded map size, got ${getOutboundEmailThrottleSize()}`,
        )
    })

    it('returns { ok: false, reason: "rate_limited" } from sendNewsletterEmail and throttles sendWaitlistWelcomeEmail', async () => {
        process.env.ENABLE_EMAIL = '1'
        process.env.RESEND_API_KEY = 're_fixture_only'
        let sendCalls = 0
        const spy = async () => {
            sendCalls += 1
            return { data: { id: `msg-${sendCalls}` }, error: null }
        }
        const payload = {
            to: 'Canary@Example.Invalid',
            subject: 'Test',
            html: '<p>Test</p>',
            text: 'Test',
            tags: [{ name: 'category', value: 'newsletter' }],
        }
        const first = await sendNewsletterEmail(payload, { send: spy })
        const second = await sendNewsletterEmail({ ...payload, to: 'canary@example.invalid' }, { send: spy })
        assert.deepStrictEqual(first, { ok: true })
        assert.deepStrictEqual(second, { ok: false, reason: 'rate_limited' })
        assert.strictEqual(sendCalls, 1)

        // Waitlist welcome email shares the same per-recipient throttle and makes no fetch call.
        const originalFetch = globalThis.fetch
        let fetchCalled = false
        globalThis.fetch = async () => {
            fetchCalled = true
            return new Response(JSON.stringify({ id: 'should-not-send' }))
        }
        try {
            await sendWaitlistWelcomeEmail('canary@example.invalid', 1)
            assert.strictEqual(fetchCalled, false)
        } finally {
            globalThis.fetch = originalFetch
        }
    })

    it('dispatches at most 1 email per route to canary@example.invalid across 5 consecutive requests', async () => {
        const target = 'canary@example.invalid'

        // 1. PUT /api/sites/test-site/watches x5 with rotating X-Watch-Key
        let watchEmails = 0
        const watchesRouter = createWatchesRouter({
            db: async () => fakeWatchesDb(),
            sendEmail: async () => {
                watchEmails += 1
                return { ok: true }
            },
        })
        for (let i = 1; i <= 5; i += 1) {
            const res = await watchesRouter.request('/sites/test-site/watches', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Watch-Key': `test-device-key-000${i}`,
                },
                body: JSON.stringify({ watching: true, email: target }),
            })
            assert.strictEqual(res.status, 200)
            const body = (await res.json()) as { ok: boolean; emailSent?: boolean }
            assert.strictEqual(body.ok, true)
            assert.strictEqual(body.emailSent, i === 1)
        }
        assert.strictEqual(watchEmails, 1, 'watches must dispatch at most 1 email across 5 rotating device keys')

        // 2. POST /api/claim/start x5 with same ownerEmail (reset between route checks to verify each route independently)
        resetOutboundEmailThrottle()
        let claimEmails = 0
        const claimRouter = createClaimRouter({
            db: async () => fakeClaimDb(),
            sendEmail: async () => {
                claimEmails += 1
                return { ok: true }
            },
        })
        for (let i = 1; i <= 5; i += 1) {
            const res = await claimRouter.request('/claim/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    makerHandle: 'test-maker',
                    domain: 'example.com',
                    method: 'dns',
                    ownerEmail: target,
                }),
            })
            assert.strictEqual(res.status, 201)
            const body = (await res.json()) as { ok: boolean; emailSent: boolean }
            assert.strictEqual(body.ok, true)
            assert.strictEqual(body.emailSent, i === 1)
        }
        assert.strictEqual(claimEmails, 1, 'claim must dispatch at most 1 email across 5 requests')

        // 3. resendPendingConfirmation x5 for canary@example.invalid
        resetOutboundEmailThrottle()
        let resendEmails = 0
        const pendingSubscriber: NewsletterSubscriberDoc = {
            email: target,
            status: 'pending',
            source: 'footer',
            confirmToken: 'tok-canary-123',
            unsubscribeToken: 'unsub-canary-123',
            consentAt: new Date(),
            ip: '203.0.113.10',
            createdAt: new Date(),
        }
        for (let i = 1; i <= 5; i += 1) {
            const outcome = await resendPendingConfirmation(pendingSubscriber, async () => {
                resendEmails += 1
                return { ok: true }
            })
            assert.strictEqual(outcome.resent, true)
            assert.strictEqual(outcome.emailSent, i === 1)
        }
        assert.strictEqual(resendEmails, 1, 'newsletter resend must dispatch at most 1 email across 5 requests')

        // 4. Cross-route shared cooldown: a watch send blocks subsequent claim & newsletter sends to the same recipient.
        resetOutboundEmailThrottle()
        let crossEmails = 0
        const sharedWatches = createWatchesRouter({
            db: async () => fakeWatchesDb(),
            sendEmail: async () => {
                crossEmails += 1
                return { ok: true }
            },
        })
        const sharedClaim = createClaimRouter({
            db: async () => fakeClaimDb(),
            sendEmail: async () => {
                crossEmails += 1
                return { ok: true }
            },
        })
        await sharedWatches.request('/sites/test-site/watches', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Watch-Key': 'test-device-key-9001' },
            body: JSON.stringify({ watching: true, email: target }),
        })
        await sharedClaim.request('/claim/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                makerHandle: 'test-maker',
                domain: 'example.com',
                method: 'dns',
                ownerEmail: target.toUpperCase(),
            }),
        })
        await resendPendingConfirmation(pendingSubscriber, async () => {
            crossEmails += 1
            return { ok: true }
        })
        assert.strictEqual(crossEmails, 1, 'shared cooldown must block sends across all three routes')
    })

    it('enforces a route-specific per-IP rate limit on PUT /sites/:slug/watches without limiting GET', async () => {
        const router = createWatchesRouter({ db: async () => fakeWatchesDb() })

        for (let i = 1; i <= WATCHES_WRITE_MAX_PER_MINUTE; i += 1) {
            const res = await router.request('/sites/test-site/watches', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Watch-Key': `device-rate-limit-${String(i).padStart(4, '0')}`,
                },
                body: JSON.stringify({ watching: true }),
            })
            assert.strictEqual(res.status, 200, `request ${i} should succeed`)
            assert.strictEqual(res.headers.get('X-RateLimit-Limit'), String(WATCHES_WRITE_MAX_PER_MINUTE))
        }

        const blocked = await router.request('/sites/test-site/watches', {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'X-Watch-Key': 'device-rate-limit-0099',
            },
            body: JSON.stringify({ watching: true }),
        })
        assert.strictEqual(blocked.status, 429)
        const blockedBody = (await blocked.json()) as { error: string }
        assert.strictEqual(blockedBody.error, 'rate_limited')

        // GET /sites/:slug/watches is not blocked by the PUT write limiter.
        const getRes = await router.request('/sites/test-site/watches')
        assert.strictEqual(getRes.status, 200)
    })
})
