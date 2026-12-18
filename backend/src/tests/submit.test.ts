import { describe, it } from 'node:test'
import assert from 'node:assert'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import type { getDb } from '../utils/mongo'
import {
    slugify,
    normalizeUrl,
    isTaglineValid,
    TAGLINE_MAX_LENGTH,
    SLOT_CAPACITY,
    toSlotDateString,
    earliestSlotDate,
    buildAvailability,
    findNextFreeSlot,
    detectStackHints,
    isBlockedHostname,
    isPrivateIp,
    countWords,
    extractTitle,
    extractMetaDescription
} from '../utils/submit'
import { approvedSlotCounts } from '../utils/slots'
import { createSubmitRouter } from '../routes/submit'
import { createSlotsRouter } from '../routes/slots'
import { createAdminSubmissionsRouter } from '../routes/admin'

describe('slugify', () => {
    it('lowercases and hyphenates', () => {
        assert.strictEqual(slugify('Hello World!'), 'hello-world')
    })

    it('trims and collapses separators', () => {
        assert.strictEqual(slugify('  Astro   Rocks__Yeah '), 'astro-rocks-yeah')
    })

    it('matches the frontend content helper for a maker name', () => {
        assert.strictEqual(slugify('Acme 2.0 (Beta)'), 'acme-2-0-beta')
    })
})

describe('normalizeUrl', () => {
    it('prepends https when no scheme is present', () => {
        assert.strictEqual(normalizeUrl('example.com'), 'https://example.com')
    })

    it('lowercases the host and keeps the path', () => {
        assert.strictEqual(normalizeUrl('https://Example.COM/foo/'), 'https://example.com/foo/')
    })

    it('strips the trailing slash on bare origins', () => {
        assert.strictEqual(normalizeUrl('http://example.com/'), 'http://example.com')
    })

    it('strips fragments and default ports', () => {
        assert.strictEqual(normalizeUrl('https://example.com:443/a#section'), 'https://example.com/a')
    })

    it('rejects non-http schemes', () => {
        assert.throws(() => normalizeUrl('ftp://example.com'), /invalid_url/)
    })

    it('rejects blank and unparsable input', () => {
        assert.throws(() => normalizeUrl('   '), /invalid_url/)
        assert.throws(() => normalizeUrl('not a url'), /invalid_url/)
    })
})

describe('tagline length', () => {
    it('accepts exactly 60 chars', () => {
        assert.strictEqual(TAGLINE_MAX_LENGTH, 60)
        assert.strictEqual(isTaglineValid('a'.repeat(60)), true)
    })

    it('rejects 61 chars and empty input', () => {
        assert.strictEqual(isTaglineValid('a'.repeat(61)), false)
        assert.strictEqual(isTaglineValid('   '), false)
    })
})

describe('slot dates', () => {
    it('formats slot dates as YYYY-MM-DD', () => {
        assert.strictEqual(toSlotDateString(new Date('2026-09-10T12:00:00.000Z')), '2026-09-10')
    })

    it('builds availability with capacity 3', () => {
        assert.strictEqual(SLOT_CAPACITY, 3)
        const slots = buildAvailability({ '2026-09-10': 3 }, '2026-09-10', 2)
        assert.deepStrictEqual(slots[0], { date: '2026-09-10', capacity: 3, taken: 3, available: 0 })
        assert.deepStrictEqual(slots[1], { date: '2026-09-11', capacity: 3, taken: 0, available: 3 })
    })

    it('finds the next free day, skipping full ones', () => {
        const counts = { '2026-09-10': 3, '2026-09-11': 1 }
        assert.strictEqual(findNextFreeSlot(counts, '2026-09-10'), '2026-09-11')
    })

    it('returns null when the whole window is full', () => {
        const counts = { '2026-09-10': 3, '2026-09-11': 9 }
        assert.strictEqual(findNextFreeSlot(counts, '2026-09-10', 2), null)
    })
})

describe('scrape helpers', () => {
    it('detects stack hints from raw html', () => {
        const html = '<html><head><title>T</title></head><body><script src="/_next/static/x.js"></script></body></html>'
        assert.ok(detectStackHints(html).includes('nextjs'))
    })

    it('detects Astro from generator meta tag and astro-island element', () => {
        assert.deepStrictEqual(
            detectStackHints('<html><head><meta name="generator" content="Astro v4.0"></head></html>'),
            ['astro']
        )
        assert.deepStrictEqual(
            detectStackHints('<html><head><META NAME="GENERATOR" CONTENT="Astro v5.0"></head></html>'),
            ['astro']
        )
        assert.deepStrictEqual(
            detectStackHints('<html><body><astro-island uid="abc"></astro-island></body></html>'),
            ['astro']
        )
    })

    it('does not falsely detect Astro when generator and astro appear in separate tags', () => {
        const html =
            '<html><head><meta name="generator" content="Hugo"><meta name="description" content="astro"></head></html>'
        assert.strictEqual(detectStackHints(html).includes('astro'), false)
    })

    it('scans repeated unclosed meta generator tokens in linear time', () => {
        const malicious = '<meta generator'.repeat(1500)
        const start = performance.now()
        const hints = detectStackHints(malicious)
        const elapsedMs = performance.now() - start
        assert.deepStrictEqual(hints, [])
        assert.ok(elapsedMs < 50, `Expected < 50ms, got ${elapsedMs.toFixed(2)}ms`)
    })

    it('extracts title and meta description', () => {
        const html =
            '<html><head><title>  My Tool </title><meta name="description" content="Does things fast."></head></html>'
        assert.strictEqual(extractTitle(html), 'My Tool')
        assert.strictEqual(extractMetaDescription(html), 'Does things fast.')
    })

    it('counts story words for the 80–150w guidance', () => {
        assert.strictEqual(countWords('  hello   world '), 2)
    })
})

describe('SSRF guard', () => {
    it('blocks loopback and internal hostnames', () => {
        assert.strictEqual(isBlockedHostname('localhost'), true)
        assert.strictEqual(isBlockedHostname('app.internal'), true)
        assert.strictEqual(isBlockedHostname('169.254.169.254'), true)
        assert.strictEqual(isBlockedHostname('[::ffff:127.0.0.1]'), true)
        assert.strictEqual(isBlockedHostname('[::ffff:7f00:1]'), true)
        assert.strictEqual(isBlockedHostname('fe81::1'), true)
        assert.strictEqual(isBlockedHostname('100.64.0.1'), true)
        assert.strictEqual(isBlockedHostname('example.com'), false)
    })

    it('blocks private IPs, allows public ones', () => {
        assert.strictEqual(isPrivateIp('10.0.0.1'), true)
        assert.strictEqual(isPrivateIp('192.168.1.1'), true)
        assert.strictEqual(isPrivateIp('127.0.0.1'), true)
        assert.strictEqual(isPrivateIp('100.64.0.1'), true)
        assert.strictEqual(isPrivateIp('::ffff:7f00:1'), true)
        assert.strictEqual(isPrivateIp('::ffff:a9fe:a9fe'), true)
        assert.strictEqual(isPrivateIp('0:0:0:0:0:0:0:1'), true)
        assert.strictEqual(isPrivateIp('fe81::1'), true)
        assert.strictEqual(isPrivateIp('::127.0.0.1'), true)
        assert.strictEqual(isPrivateIp('64:ff9b::7f00:1'), true)
        assert.strictEqual(isPrivateIp('8.8.8.8'), false)
        assert.strictEqual(isPrivateIp('1.1.1.1'), false)
        assert.strictEqual(isPrivateIp('93.184.216.34'), false)
        assert.strictEqual(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946'), false)
    })
})

interface StoredSubmission {
    url: string
    urlNormalized: string
    name: string
    slug: string
    tagline: string
    topics: string[]
    makerHandle: string
    story: string
    status: string
    slotDate?: string
    reviewReason?: string | null
    reviewedAt?: Date
    createdAt: Date
    updatedAt: Date
}

function createFakeSubmissionsDb(initial: StoredSubmission[] = []) {
    const docs: StoredSubmission[] = [...initial]
    const seenPipelines: Record<string, unknown>[][] = []

    const collection = {
        async findOne(filter: Record<string, unknown>) {
            return (
                docs.find((doc) =>
                    Object.entries(filter).every(([k, v]) => (doc as unknown as Record<string, unknown>)[k] === v)
                ) ?? null
            )
        },
        async insertOne(doc: StoredSubmission) {
            docs.push({ ...doc })
            return { insertedId: doc.slug }
        },
        async updateOne(
            filter: Record<string, unknown>,
            update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> }
        ) {
            const target = docs.find((doc) =>
                Object.entries(filter).every(([k, v]) => (doc as unknown as Record<string, unknown>)[k] === v)
            )
            if (!target) {
                return { matchedCount: 0, modifiedCount: 0 }
            }
            const record = target as unknown as Record<string, unknown>
            if (update.$set) {
                for (const [k, v] of Object.entries(update.$set)) {
                    record[k] = v
                }
            }
            if (update.$unset) {
                for (const k of Object.keys(update.$unset)) {
                    delete record[k]
                }
            }
            return { matchedCount: 1, modifiedCount: 1 }
        },
        aggregate(pipeline: Record<string, unknown>[]) {
            seenPipelines.push(pipeline)
            return {
                async toArray() {
                    const matchStage = pipeline.find((s) => '$match' in s) as
                        | { $match: { status?: string; slotDate?: { $gte?: string; $lt?: string } } }
                        | undefined
                    const match = matchStage?.$match ?? {}
                    const counts = new Map<string, number>()
                    for (const doc of docs) {
                        if (match.status !== undefined && doc.status !== match.status) {
                            continue
                        }
                        if (match.slotDate) {
                            if (typeof doc.slotDate !== 'string') {
                                continue
                            }
                            if (match.slotDate.$gte !== undefined && doc.slotDate < match.slotDate.$gte) {
                                continue
                            }
                            if (match.slotDate.$lt !== undefined && doc.slotDate >= match.slotDate.$lt) {
                                continue
                            }
                        }
                        if (typeof doc.slotDate === 'string') {
                            counts.set(doc.slotDate, (counts.get(doc.slotDate) ?? 0) + 1)
                        }
                    }
                    return Array.from(counts.entries()).map(([slotDate, count]) => ({
                        _id: slotDate,
                        count
                    }))
                }
            }
        }
    }

    const db = {
        collection(name: string) {
            if (name !== 'submissions') {
                throw new Error(`Unexpected collection: ${name}`)
            }
            return collection
        }
    } as unknown as ReturnType<typeof getDb>

    return { db, docs, seenPipelines }
}

const TEST_ADMIN_SECRET = 'slot_capacity_test_admin_secret_32chars'

async function withTestEnv<T>(fn: () => Promise<T>): Promise<T> {
    const saved = {
        MONGODB_URI: process.env.MONGODB_URI,
        MONGODB_DB: process.env.MONGODB_DB,
        ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET,
        ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
        MAKER_SESSION_SECRET: process.env.MAKER_SESSION_SECRET,
        TRUST_PROXY_FORWARDED: process.env.TRUST_PROXY_FORWARDED
    }
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_JWT_SECRET = TEST_ADMIN_SECRET
    process.env.ADMIN_PASSWORD_HASH = `$2b$12$${'a'.repeat(53)}`
    process.env.TRUST_PROXY_FORWARDED = '1'
    delete process.env.MAKER_SESSION_SECRET
    try {
        return await fn()
    } finally {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

async function makeAdminCookie(): Promise<string> {
    const token = await sign(
        { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 },
        TEST_ADMIN_SECRET
    )
    return `adminToken=${token}`
}

function createSlotTestApp(db: ReturnType<typeof getDb>) {
    const app = new Hono()
    app.route('/api', createSubmitRouter({ db: async () => db }))
    app.route('/api', createSlotsRouter({ db: async () => db }))
    app.route('/api', createAdminSubmissionsRouter({ db: async () => db }))
    return app
}

describe('approved-only slot capacity', () => {
    it('approvedSlotCounts filters strictly on status: approved and date bounds', async () => {
        const fake = createFakeSubmissionsDb([
            {
                url: 'https://a.example',
                urlNormalized: 'https://a.example',
                name: 'A',
                slug: 'a',
                tagline: 'A',
                topics: [],
                makerHandle: 'm',
                story: '',
                status: 'approved',
                slotDate: '2026-09-10',
                createdAt: new Date(),
                updatedAt: new Date()
            },
            {
                url: 'https://b.example',
                urlNormalized: 'https://b.example',
                name: 'B',
                slug: 'b',
                tagline: 'B',
                topics: [],
                makerHandle: 'm',
                story: '',
                status: 'queued',
                slotDate: '2026-09-10',
                createdAt: new Date(),
                updatedAt: new Date()
            },
            {
                url: 'https://c.example',
                urlNormalized: 'https://c.example',
                name: 'C',
                slug: 'c',
                tagline: 'C',
                topics: [],
                makerHandle: 'm',
                story: '',
                status: 'rejected',
                slotDate: '2026-09-10',
                createdAt: new Date(),
                updatedAt: new Date()
            },
            {
                url: 'https://d.example',
                urlNormalized: 'https://d.example',
                name: 'D',
                slug: 'd',
                tagline: 'D',
                topics: [],
                makerHandle: 'm',
                story: '',
                status: 'approved',
                slotDate: '2026-09-15',
                createdAt: new Date(),
                updatedAt: new Date()
            }
        ])

        const counts = await approvedSlotCounts(fake.db, '2026-09-10', '2026-09-12')
        assert.deepStrictEqual(counts, { '2026-09-10': 1 })
        assert.deepStrictEqual(fake.seenPipelines[0][0], {
            $match: { status: 'approved', slotDate: { $gte: '2026-09-10', $lt: '2026-09-12' } }
        })
    })

    it('270 unauthenticated queued and 270 admin-rejected submissions never exhaust slots', async () => {
        await withTestEnv(async () => {
            const fake = createFakeSubmissionsDb()
            const app = createSlotTestApp(fake.db)
            const adminCookie = await makeAdminCookie()
            const slugs: string[] = []

            // 1. Submit 270 unauthenticated queued entries via POST /api/submit
            for (let i = 0; i < 270; i++) {
                const res = await app.request('/api/submit', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Forwarded-For': `198.51.100.${Math.floor(i / 5) + 1}`
                    },
                    body: JSON.stringify({
                        url: `https://spam-${i}.example.com`,
                        name: `Spam Tool ${i}`,
                        tagline: 'Unreviewed queued submission',
                        makerHandle: `spammer${i}`
                    })
                })
                assert.strictEqual(res.status, 201, `queued submission ${i} should succeed`)
                const body = (await res.json()) as { slug: string; slotDate: string }
                slugs.push(body.slug)
            }

            // 2. Legitimate POST /api/submit must NOT return 503 { error: 'no_slots' }
            const legitBefore = await app.request('/api/submit', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Forwarded-For': '203.0.113.10'
                },
                body: JSON.stringify({
                    url: 'https://legit-before.example.com',
                    name: 'Legit Before',
                    tagline: 'Real maker product before rejections',
                    makerHandle: 'realmaker1'
                })
            })
            assert.strictEqual(legitBefore.status, 201)

            const availBefore = (await (
                await app.request('/api/slots/availability?days=60')
            ).json()) as Array<{ date: string; capacity: number; taken: number; available: number }>
            assert.strictEqual(availBefore.length, 60)
            assert.ok(
                availBefore.every((slot) => slot.taken === 0 && slot.available === SLOT_CAPACITY),
                'queued submissions must not reduce slot availability'
            )

            // 3. Admin rejects all 270 via POST /api/admin/submissions/:slug { decision: 'rejected' }
            for (const slug of slugs) {
                const rejectRes = await app.request(`/api/admin/submissions/${slug}`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Cookie: adminCookie
                    },
                    body: JSON.stringify({ decision: 'rejected', reason: 'spam' })
                })
                assert.strictEqual(rejectRes.status, 200)
                const stored = fake.docs.find((d) => d.slug === slug)
                assert.strictEqual(stored?.status, 'rejected')
                assert.strictEqual(stored?.slotDate, undefined, 'rejected submission must unset slotDate')
            }

            // 4. Legitimate POST /api/submit must return 201 and GET /api/slots/availability?days=60 must report available > 0
            const legitAfter = await app.request('/api/submit', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Forwarded-For': '203.0.113.11'
                },
                body: JSON.stringify({
                    url: 'https://legit-after.example.com',
                    name: 'Legit After',
                    tagline: 'Real maker product after rejections',
                    makerHandle: 'realmaker2'
                })
            })
            assert.strictEqual(legitAfter.status, 201)

            const availAfter = (await (
                await app.request('/api/slots/availability?days=60')
            ).json()) as Array<{ date: string; capacity: number; taken: number; available: number }>
            assert.strictEqual(availAfter.length, 60)
            assert.ok(
                availAfter.every((slot) => slot.available > 0 && slot.taken === 0),
                'rejected submissions must not reduce slot availability'
            )
        })
    })

    it('admin approval confirms capacity, overflows full days via findNextFreeSlot, and handles concurrent approvals', async () => {
        await withTestEnv(async () => {
            const fake = createFakeSubmissionsDb()
            const app = createSlotTestApp(fake.db)
            const adminCookie = await makeAdminCookie()
            const firstDay = earliestSlotDate()
            const secondDay = toSlotDateString(
                new Date(new Date(`${firstDay}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000)
            )

            // Queue 5 submissions — all receive the same tentative slotDate (firstDay).
            const slugs: string[] = []
            for (let i = 0; i < 5; i++) {
                const res = await app.request('/api/submit', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Forwarded-For': `203.0.113.${20 + i}`
                    },
                    body: JSON.stringify({
                        url: `https://approved-${i}.example.com`,
                        name: `Approved App ${i}`,
                        tagline: 'Good launch',
                        makerHandle: `maker${i}`
                    })
                })
                assert.strictEqual(res.status, 201)
                const body = (await res.json()) as { slug: string; slotDate: string }
                assert.strictEqual(body.slotDate, firstDay)
                slugs.push(body.slug)
            }

            // Approve all 5 concurrently — capacity per day is 3, so 3 land on firstDay and 2 overflow to secondDay.
            const results = await Promise.all(
                slugs.map(async (slug) => {
                    const res = await app.request(`/api/admin/submissions/${slug}`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Cookie: adminCookie
                        },
                        body: JSON.stringify({ decision: 'approved' })
                    })
                    assert.strictEqual(res.status, 200)
                    return (await res.json()) as { ok: boolean; status: string; slotDate: string }
                })
            )

            const byDay = new Map<string, number>()
            for (const r of results) {
                assert.strictEqual(r.ok, true)
                assert.strictEqual(r.status, 'approved')
                byDay.set(r.slotDate, (byDay.get(r.slotDate) ?? 0) + 1)
            }
            assert.strictEqual(byDay.get(firstDay), SLOT_CAPACITY)
            assert.strictEqual(byDay.get(secondDay), 2)

            // Availability reflects only approved counts: firstDay full, secondDay has 1 left.
            const avail = (await (
                await app.request('/api/slots/availability?days=5')
            ).json()) as Array<{ date: string; capacity: number; taken: number; available: number }>
            const day1Slot = avail.find((s) => s.date === firstDay)
            const day2Slot = avail.find((s) => s.date === secondDay)
            assert.deepStrictEqual(day1Slot, { date: firstDay, capacity: 3, taken: 3, available: 0 })
            assert.deepStrictEqual(day2Slot, { date: secondDay, capacity: 3, taken: 2, available: 1 })

            // Re-approving an already-approved submission on the full firstDay must NOT bump it.
            const firstDaySlug = slugs.find((s) => fake.docs.find((d) => d.slug === s)?.slotDate === firstDay)!
            const reApproveRes = await app.request(`/api/admin/submissions/${firstDaySlug}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Cookie: adminCookie
                },
                body: JSON.stringify({ decision: 'approved' })
            })
            assert.strictEqual(reApproveRes.status, 200)
            const reApproved = (await reApproveRes.json()) as { slotDate: string }
            assert.strictEqual(reApproved.slotDate, firstDay)

            // Rejecting one from firstDay frees a slot, and re-approving it assigns a valid slotDate.
            const rejectRes = await app.request(`/api/admin/submissions/${firstDaySlug}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Cookie: adminCookie
                },
                body: JSON.stringify({ decision: 'rejected' })
            })
            assert.strictEqual(rejectRes.status, 200)
            assert.strictEqual(fake.docs.find((d) => d.slug === firstDaySlug)?.slotDate, undefined)

            const reApproveRejected = await app.request(`/api/admin/submissions/${firstDaySlug}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Cookie: adminCookie
                },
                body: JSON.stringify({ decision: 'approved' })
            })
            assert.strictEqual(reApproveRejected.status, 200)
            const reassigned = (await reApproveRejected.json()) as { slotDate: string }
            assert.strictEqual(reassigned.slotDate, firstDay)
        })
    })
})
