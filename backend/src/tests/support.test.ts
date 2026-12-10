import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import {
    createSupportRouter,
    generateTicketId,
    normalizeSupportContext,
    SUPPORT_TOPICS,
    supportTicketSchema,
    type SupportTicketDocument
} from '../routes/support'

describe('support ticket schema and helpers', () => {
    it('accepts valid payloads for every supported topic', () => {
        for (const topic of SUPPORT_TOPICS) {
            const parsed = supportTicketSchema.safeParse({
                name: 'Asha Rao',
                email: 'asha@example.com',
                topic,
                subject: 'Need help with listing',
                message: 'Please check the status of my listing.'
            })
            assert.strictEqual(parsed.success, true, `topic ${topic} should pass validation`)
        }
    })

    it('rejects invalid email or missing required fields', () => {
        const missingName = supportTicketSchema.safeParse({
            name: '   ',
            email: 'asha@example.com',
            topic: 'general',
            subject: 'Hello',
            message: 'Details'
        })
        assert.strictEqual(missingName.success, false)

        const badEmail = supportTicketSchema.safeParse({
            name: 'Asha',
            email: 'not-an-email',
            topic: 'payment',
            subject: 'Payment check',
            message: 'Details'
        })
        assert.strictEqual(badEmail.success, false)

        const unknownTopic = supportTicketSchema.safeParse({
            name: 'Asha',
            email: 'asha@example.com',
            topic: 'unknown-topic',
            subject: 'Hello',
            message: 'Details'
        })
        assert.strictEqual(unknownTopic.success, false)
    })

    it('normalizes optional context from flat or nested fields', () => {
        assert.deepStrictEqual(
            normalizeSupportContext({ slug: ' demo-launch ', reason: 'verify', tier: '' }),
            { slug: 'demo-launch', reason: 'verify' }
        )
        assert.deepStrictEqual(
            normalizeSupportContext({ context: { tier: 'pinned-week' } }),
            { tier: 'pinned-week' }
        )
        assert.strictEqual(normalizeSupportContext({ slug: '   ' }), undefined)
    })

    it('generates a human-readable ticket reference ID', () => {
        const fixedDate = new Date('2026-12-10T05:00:00Z')
        const id = generateTicketId(fixedDate)
        assert.match(id, /^WK-20261210-[0-9A-F]{6}$/)
    })
})

describe('POST /support route', () => {
    it('persists a ticket, triggers optional email, and returns 201 with ticketId', async () => {
        const stored: SupportTicketDocument[] = []
        const notified: string[] = []
        const router = createSupportRouter({
            checkRateLimit: async () => ({ allowed: true, remaining: 4, resetAt: Date.now() + 60000 }),
            insertTicket: async (doc) => {
                stored.push(doc)
            },
            notifyEmail: (payload) => {
                notified.push(payload.ticketId)
            }
        })

        const res = await router.request('/support', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: 'Dev Maker',
                email: 'dev@example.com',
                topic: 'payment',
                subject: 'Verification failure on Razorpay checkout',
                message: 'Payment verification failed. Razorpay ID pay_123.',
                reason: 'verify'
            })
        })

        assert.strictEqual(res.status, 201)
        const json = (await res.json()) as {
            ok: boolean
            ticketId: string
            topic: string
            createdAt: string
        }
        assert.strictEqual(json.ok, true)
        assert.match(json.ticketId, /^WK-\d{8}-[0-9A-F]{6}$/)
        assert.strictEqual(json.topic, 'payment')
        assert.strictEqual(stored.length, 1)
        assert.strictEqual(stored[0].ticketId, json.ticketId)
        assert.strictEqual(stored[0].status, 'open')
        assert.deepStrictEqual(stored[0].context, { reason: 'verify' })
        assert.deepStrictEqual(notified, [json.ticketId])
    })

    it('returns 400 on malformed JSON or missing fields', async () => {
        const router = createSupportRouter({
            checkRateLimit: async () => ({ allowed: true, remaining: 4, resetAt: Date.now() + 60000 }),
            insertTicket: async () => undefined,
            notifyEmail: () => undefined
        })

        const res = await router.request('/support', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{bad json'
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(await res.json(), { error: 'invalid_request' })
    })

    it('enforces rate limiting with 429 and X-RateLimit headers', async () => {
        const resetAt = Date.now() + 60000
        const router = createSupportRouter({
            checkRateLimit: async () => ({ allowed: false, remaining: 0, resetAt }),
            insertTicket: async () => {
                throw new Error('should not insert when rate limited')
            },
            notifyEmail: () => undefined
        })

        const res = await router.request('/support', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: 'Dev Maker',
                email: 'dev@example.com',
                topic: 'edit-recovery',
                subject: 'Key recovery for demo-launch',
                message: 'Switched browsers and lost local key.',
                slug: 'demo-launch'
            })
        })

        assert.strictEqual(res.status, 429)
        assert.strictEqual(res.headers.get('X-RateLimit-Remaining'), '0')
        assert.deepStrictEqual(await res.json(), { error: 'rate_limited' })
    })

    it('returns 500 when persistence fails', async () => {
        const router = createSupportRouter({
            checkRateLimit: async () => ({ allowed: true, remaining: 4, resetAt: Date.now() + 60000 }),
            insertTicket: async () => {
                throw new Error('mongo unavailable')
            },
            notifyEmail: () => undefined
        })

        const res = await router.request('/support', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: 'Dev Maker',
                email: 'dev@example.com',
                topic: 'sponsor',
                subject: 'Pinned week inquiry',
                message: 'Interested in booking a 7-day pinned week.',
                tier: 'pinned-week'
            })
        })

        assert.strictEqual(res.status, 500)
        assert.deepStrictEqual(await res.json(), { error: 'server_error' })
    })

    it('is mounted under /api in backend/src/index.ts', () => {
        const indexSrc = readFileSync(new URL('../index.ts', import.meta.url), 'utf8')
        assert.ok(indexSrc.includes("import supportRouter from './routes/support'"))
        assert.ok(indexSrc.includes("app.route('/api', supportRouter)"))
    })
})
