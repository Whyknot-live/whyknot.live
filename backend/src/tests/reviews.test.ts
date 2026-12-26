import { readSource as readEditorialSource } from './guard-helpers'
import { EDITORIAL_SITES, bareSiteHost, editorialHostForSlug, replyTargetHost, type EditorialSiteRegistry } from '../utils/editorial-sites'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { ObjectId } from 'mongodb'
import { createReviewsRouter, type ReviewsCollection, type ReviewsDb, type ReviewsDeps } from '../routes/reviews'
import { signMakerAuthSession, signMakerSession } from '../utils/maker-session'
import {
    MAX_BODY,
    MAX_REVIEWS,
    MIN_BODY,
    REVIEWS_COLLECTION,
    REVIEW_UNIQUE_INDEX,
} from '../utils/reviews'

const SECRET = 'review_test_secret_at_least_32_characters'
const NOW = new Date('2026-12-04T12:00:00.000Z')

type Row = Record<string, unknown>

function makeCollection(overrides: Partial<ReviewsCollection> = {}): ReviewsCollection {
    const unused = async (): Promise<never> => {
        throw new Error('the route called a collection method this fake does not expect')
    }
    const collection: ReviewsCollection = {
        find: unused as unknown as ReviewsCollection['find'],
        findOne: unused,
        insertOne: unused,
        updateOne: unused,
        deleteOne: unused,
    }
    return Object.assign(collection, overrides)
}

interface FakeOptions {
    reviews?: Row[]
    /** Helpful-vote rows (FSA-03), a second collection sharing this fake store. */
    helpfulRows?: Row[]
    /** Maker-reply rows, a third collection sharing this fake store. */
    replyRows?: Row[]
    /** Approved-claim rows the verified-owner reply gate reads. */
    claims?: Row[]
    /** The claims read throws: the outage path for the reply gate. */
    throwOnClaims?: boolean
    /** Any database access throws: the outage path. */
    throwOnUse?: boolean
    /** The store refuses to build the unique fence. */
    refuseIndex?: boolean
    /** The store answers "no row" to a read, then refuses the insert as a duplicate (a race). */
    raceOnInsert?: boolean
    /** The store throws on any $inc update (the insert→$inc window, FSA-03 round 2). */
    incThrows?: boolean
}

/**
 * A fake driver over plain rows. `reviews` enforces the unique (slug, authorHandle) fence by
 * throwing MongoDB's duplicate-key code, so the route's race path is exercised, not bypassed.
 */
function fakeDb(options: FakeOptions = {}) {
    const rows = options.reviews ?? []
    const helpfulRows = options.helpfulRows ?? []
    const replyRows = options.replyRows ?? []
    const claims = options.claims ?? []
    let insertCalls = 0
    let indexCalls = 0

    function matches(row: Row, filter: Row): boolean {
        return Object.entries(filter).every(([key, value]) => {
            if (key === '$or') return (value as Row[]).some((branch) => matches(row, branch))
            if (value !== null && typeof value === 'object') {
                const cond = value as Row
                if (typeof cond.$exists === 'boolean') return (row[key] !== undefined) === cond.$exists
                if (typeof cond.$regex === 'string') {
                    const flags = typeof cond.$options === 'string' && cond.$options.includes('i') ? 'i' : ''
                    return typeof row[key] === 'string' && new RegExp(cond.$regex, flags).test(row[key] as string)
                }
                return String(row[key]) === String(value)
            }
            return row[key] === value
        })
    }

    function sortedDesc(list: Row[]) {
        return list.sort((a, b) => {
            const left = a.createdAt instanceof Date ? a.createdAt.getTime() : 0
            const right = b.createdAt instanceof Date ? b.createdAt.getTime() : 0
            return right - left
        })
    }

    function collection(name: string): ReviewsCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched')
        if (name === 'makers') return makeCollection({ findOne: async (filter) => ({ makerId: filter.makerId }), })
        if (name === 'review_helpful_votes') {
            return makeCollection({
                findOne: async (filter) => helpfulRows.find((row) => matches(row, filter)) ?? null,
                insertOne: async (doc) => {
                    const duplicate = helpfulRows.some(
                        (row) => String(row.reviewId) === String(doc.reviewId) && String(row.voterHandle).toLowerCase() === String(doc.voterHandle).toLowerCase(),
                    )
                    if (duplicate) {
                        const err = new Error('E11000 duplicate key error')
                        ;(err as unknown as { code: number }).code = 11000
                        throw err
                    }
                    helpfulRows.push({ ...doc })
                    return { acknowledged: true }
                },
                deleteOne: async (filter) => {
                    const at = helpfulRows.findIndex((row) => matches(row, filter))
                    if (at < 0) return { deletedCount: 0 }
                    helpfulRows.splice(at, 1)
                    return { deletedCount: 1 }
                },
                createIndex: async () => {
                    indexCalls += 1
                    if (options.refuseIndex) throw new Error('index refused')
                    return 'ok'
                },
            })
        }
        if (name === 'review_replies') {
            return makeCollection({
                find: ((filter: Row) => ({
                    sort: () => ({
                        toArray: async () => sortedDesc(replyRows.filter((row) => matches(row, filter))),
                    }),
                })) as unknown as ReviewsCollection['find'],
                findOne: async (filter) => replyRows.find((row) => matches(row, filter)) ?? null,
                insertOne: async (doc) => {
                    const duplicate = replyRows.some(
                        (row) =>
                            String(row.reviewId) === String(doc.reviewId) &&
                            String(row.authorHandle).toLowerCase() === String(doc.authorHandle).toLowerCase(),
                    )
                    if (duplicate) {
                        const err = new Error('E11000 duplicate key error')
                        ;(err as unknown as { code: number }).code = 11000
                        throw err
                    }
                    replyRows.push({ ...doc })
                    return { acknowledged: true }
                },
                updateOne: async (filter, update) => {
                    const row = replyRows.find((candidate) => matches(candidate, filter))
                    if (!row) return { matchedCount: 0, modifiedCount: 0 }
                    Object.assign(row, (update as { $set?: Row }).$set ?? {})
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                deleteOne: async () => ({ deletedCount: 0 }),
                createIndex: async (keys) => {
                    assert.deepStrictEqual(keys, { reviewId: 1, authorHandle: 1 })
                    return 'ok'
                },
            })
        }
        if (name === 'claims') {
            if (options.throwOnClaims) {
                return makeCollection({
                    find: (() => {
                        throw new Error('claims store down')
                    }) as unknown as ReviewsCollection['find'],
                    findOne: async () => {
                        throw new Error('claims store down')
                    },
                })
            }
            return makeCollection({
                find: ((filter: Row) => ({
                    sort: () => ({
                        toArray: async () => claims.filter((row) => matches(row, filter)),
                    }),
                })) as unknown as ReviewsCollection['find'],
                findOne: async (filter) => claims.find((row) => matches(row, filter)) ?? null,
            })
        }
        if (name !== REVIEWS_COLLECTION) throw new Error(`unexpected collection ${name}`)

        return makeCollection({
            find: ((filter: Row) => ({
                sort: () => ({
                    toArray: async () =>
                        rows
                            .filter((row) => matches(row, filter))
                            .sort((a, b) => {
                                const left = a.createdAt instanceof Date ? a.createdAt.getTime() : 0
                                const right = b.createdAt instanceof Date ? b.createdAt.getTime() : 0
                                return right - left
                            }),
                }),
            })) as unknown as ReviewsCollection['find'],
            findOne: async (filter) => {
                if (options.raceOnInsert) return null
                return rows.find((row) => matches(row, filter)) ?? null
            },
            insertOne: async (doc) => {
                insertCalls += 1
                const duplicate = rows.some(
                    (row) =>
                        row.slug === doc.slug &&
                        String(row.authorHandle).toLowerCase() === String(doc.authorHandle).toLowerCase()
                )
                if (duplicate) {
                    const err = new Error('E11000 duplicate key error')
                    ;(err as unknown as { code: number }).code = 11000
                    throw err
                }
                rows.push({ ...doc })
                return { acknowledged: true }
            },
            updateOne: async (filter, update) => {
                if (options.incThrows && (update as { $inc?: unknown }).$inc) throw new Error('store hiccup on $inc')
                const row = rows.find((candidate) => matches(candidate, filter))
                if (!row) return { matchedCount: 0, modifiedCount: 0 }
                const set = (update as { $set?: Row }).$set ?? {}
                Object.assign(row, set)
                const inc = (update as { $inc?: Record<string, number> }).$inc ?? {}
                for (const [key, delta] of Object.entries(inc)) {
                    row[key] = (typeof row[key] === 'number' ? row[key] as number : 0) + delta
                }
                return { matchedCount: 1, modifiedCount: 1 }
            },
            deleteOne: async () => ({ deletedCount: 0 }),
            createIndex: async (keys) => {
                indexCalls += 1
                if (options.refuseIndex) throw new Error('index refused')
                assert.deepStrictEqual(keys, REVIEW_UNIQUE_INDEX)
                return 'ok'
            },
        })
    }

    return {
        db: { collection } as ReviewsDb,
        rows,
        helpfulRows,
        replyRows,
        claims,
        inserts: () => insertCalls,
        indexes: () => indexCalls,
    }
}

function routerFor(db: ReviewsDb, editorialSites?: ReviewsDeps['editorialSites']) {
    return createReviewsRouter({ db: async () => db, secret: () => SECRET, now: () => NOW, editorialSites })
}

async function headersFor(session: { slug?: string; makerHandle: string; makerId?: string; email?: string } | null) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (session) {
        const normalized = session.makerHandle.trim().toLowerCase()
        headers.Authorization = `Bearer ${await signMakerAuthSession(
            {
                makerId: session.makerId ?? `maker-${normalized}`,
                makerHandle: session.makerHandle,
                email: session.email ?? `${normalized}@example.com`,
            },
            SECRET
        )}`
    }
    return headers
}

/**
 * An editor approving a row, written straight into the fake store. The tests below that use it are
 * about the arithmetic, the fence and the edit path - they are not about the queue, which has its
 * own block at the end. A test that is about publication never calls this.
 */
function publishAll(rows: Row[]) {
    for (const row of rows) row.status = 'approved'
}

async function write(
    router: ReturnType<typeof routerFor>,
    slug: string,
    session: { slug: string; makerHandle: string } | null,
    payload: unknown
) {
    return router.request(`/sites/${slug}/reviews`, {
        method: 'POST',
        headers: await headersFor(session),
        body: JSON.stringify(payload),
    })
}

async function read(router: ReturnType<typeof routerFor>, slug: string) {
    return router.request(`/sites/${slug}/reviews`)
}

const GOOD_BODY = 'A careful audit with a report I could act on the same afternoon.'

describe('GET /api/sites/:slug/reviews', () => {
    it('answers an empty site with no average, not zero', async () => {
        const { db } = fakeDb()
        const response = await read(routerFor(db), 'acme.test')
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as Row
        assert.deepStrictEqual(body, { ok: true, average: null, count: 0, reviews: [] })
    })

    it('averages one decimal and skips a row whose rating is not a whole star', async () => {
        const { db } = fakeDb({
            reviews: [
                { slug: 'acme.test', authorHandle: 'jay', rating: 5, body: GOOD_BODY, createdAt: NOW },
                { slug: 'acme.test', authorHandle: 'sam', rating: 4, body: GOOD_BODY, createdAt: NOW },
                { slug: 'acme.test', authorHandle: 'broken', rating: 4.5, body: GOOD_BODY, createdAt: NOW },
                { slug: 'other.test', authorHandle: 'jay', rating: 1, body: GOOD_BODY, createdAt: NOW },
            ],
        })
        const response = await read(routerFor(db), 'acme.test')
        const body = (await response.json()) as Row
        assert.strictEqual(body.average, 4.5)
        assert.strictEqual(body.count, 2)
        assert.strictEqual((body.reviews as Row[]).length, 2)
    })

    it('serves the newest first and never more than the cap', async () => {
        const reviews = Array.from({ length: MAX_REVIEWS + 3 }, (_, i) => ({
            slug: 'acme.test',
            authorHandle: `maker${i}`,
            rating: 5,
            body: GOOD_BODY,
            createdAt: new Date(NOW.getTime() + i * 1000),
        }))
        const body = (await (await read(routerFor(fakeDb({ reviews }).db), 'acme.test')).json()) as Row
        assert.strictEqual(body.count, MAX_REVIEWS + 3)
        assert.strictEqual((body.reviews as Row[]).length, MAX_REVIEWS)
        assert.strictEqual((body.reviews as Row[])[0].handle, `maker${MAX_REVIEWS + 2}`)
    })

    it('answers an outage with 503 and no numbers at all', async () => {
        const response = await read(routerFor(fakeDb({ throwOnUse: true }).db), 'acme.test')
        assert.strictEqual(response.status, 503)
        const body = (await response.json()) as Row
        assert.deepStrictEqual(body, { ok: false })
        assert.ok(!('average' in body) && !('count' in body) && !('reviews' in body))
    })
})

describe('POST /api/sites/:slug/reviews', () => {
    it('refuses a write without a maker session and stores nothing', async () => {
        const fake = fakeDb()
        const response = await write(routerFor(fake.db), 'acme.test', null, {
            rating: 5,
            body: GOOD_BODY,
        })
        assert.strictEqual(response.status, 401)
        assert.strictEqual(fake.inserts(), 0)
        assert.strictEqual(fake.rows.length, 0)
    })

    it('refuses a listing edit token from POST /api/submit with 401 without touching the database', async () => {
        const fake = fakeDb({ throwOnUse: true })
        const editToken = await signMakerSession({ slug: 'acme', makerHandle: 'jay' }, SECRET)
        const response = await routerFor(fake.db).request('/sites/acme.test/reviews', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${editToken}`,
            },
            body: JSON.stringify({ rating: 5, body: GOOD_BODY }),
        })
        assert.strictEqual(response.status, 401)
        assert.deepStrictEqual(await response.json(), { ok: false, error: 'unauthorized' })
    })

    it('refuses a rating that is not a whole star from 1 to 5', async () => {
        for (const rating of [0, 6, 4.5, '5', null, undefined]) {
            const fake = fakeDb()
            const response = await write(
                routerFor(fake.db),
                'acme.test',
                { slug: 'acme', makerHandle: 'jay' },
                { rating, body: GOOD_BODY }
            )
            assert.strictEqual(response.status, 400, `rating ${String(rating)} must be refused`)
            assert.strictEqual(fake.inserts(), 0)
        }
    })

    it('measures the body at the boundaries: 19 and 601 refused, 20 and 600 accepted', async () => {
        for (const [length, expected] of [
            [MIN_BODY - 1, 400],
            [MIN_BODY, 200],
            [MAX_BODY, 200],
            [MAX_BODY + 1, 400],
        ] as const) {
            const fake = fakeDb()
            const response = await write(
                routerFor(fake.db),
                'acme.test',
                { slug: 'acme', makerHandle: 'jay' },
                { rating: 5, body: 'x'.repeat(length) }
            )
            assert.strictEqual(response.status, expected, `body of ${length} answered ${response.status}`)
        }
    })

    it('accepts a first review as pending, and publishes it only after an editor approves', async () => {
        const fake = fakeDb()
        const router = routerFor(fake.db)
        const response = await write(router, 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as Row
        assert.strictEqual(body.created, true)
        assert.strictEqual(body.status, 'pending')
        assert.strictEqual(fake.rows.length, 1)
        assert.strictEqual(fake.rows[0].authorHandle, 'jay')
        assert.strictEqual(fake.rows[0].status, 'pending')

        // Nothing a reader can see, and no number either: the count beside the cards must be the
        // cards' own count.
        const before = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(before.count, 0)
        assert.strictEqual(before.average, null)
        assert.deepStrictEqual(before.reviews, [])

        publishAll(fake.rows)
        const after = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(after.average, 5)
        assert.strictEqual(after.count, 1)
        assert.strictEqual((after.reviews as Row[]).length, 1)
    })

    it('carries the published list in the answer, so the page need not clear its cards (FSA-04b)', async () => {
        // The profile paints the POST answer directly; without `reviews` in it the page
        // replaced every published card with an empty list until reload (walk frame 03).
        const fake = fakeDb({
            reviews: [
                { slug: 'acme.test', authorName: 'Ada Byron', authorHandle: 'ada-byron', rating: 5, body: GOOD_BODY, status: 'approved', createdAt: NOW, updatedAt: null },
            ],
        })
        const router = routerFor(fake.db)
        const response = await write(router, 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 4,
            body: 'Four quiet weeks of use: the digest lands once, early, and reads like a letter.',
        })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as Row
        assert.strictEqual(body.status, 'pending')
        // Numbers unchanged by the pending row, and the list is exactly what GET serves.
        assert.strictEqual(body.average, 5)
        assert.strictEqual(body.count, 1)
        const listed = body.reviews as Row[]
        assert.strictEqual(listed.length, 1)
        assert.strictEqual(listed[0].handle, 'ada-byron')
        assert.strictEqual(listed[0].rating, 5)
        assert.ok(!JSON.stringify(listed).includes('Four quiet weeks'), 'the pending review itself never appears in the returned list')
        const served = (await (await read(router, 'acme.test')).json()) as Row
        assert.deepStrictEqual(listed, served.reviews)
    })

    it('carries published maker replies in the POST answer, and never a pending one (must-fix 1)', async () => {
        // The page paints the POST answer as-is, so its published cards must carry the
        // same replies GET serves — a missing reply read here cleared every reply
        // block until reload (GET≠POST shape, FSA-04b class).
        const publishedId = new ObjectId()
        const fake = fakeDb({
            reviews: [
                { _id: publishedId, slug: 'acme.test', authorName: 'Ada Byron', authorHandle: 'ada-byron', rating: 5, body: GOOD_BODY, status: 'approved', createdAt: NOW, updatedAt: null },
            ],
            replyRows: [
                { _id: new ObjectId(), reviewId: String(publishedId), slug: 'acme.test', authorHandle: 'jay', authorName: 'jay', body: 'Published maker reply: the chain is fixed now.', status: 'approved', createdAt: NOW, updatedAt: null },
                { _id: new ObjectId(), reviewId: String(publishedId), slug: 'acme.test', authorHandle: 'sam', authorName: 'sam', body: 'Pending reply must stay hidden from readers.', status: 'pending', createdAt: NOW, updatedAt: null },
            ],
        })
        const router = routerFor(fake.db)
        const response = await write(router, 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 4,
            body: 'Four quiet weeks of use: the digest lands once, early, and reads like a letter.',
        })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as Row
        const listed = body.reviews as Row[]
        assert.strictEqual(listed.length, 1)
        const replies = listed[0].replies as Row[]
        assert.strictEqual(replies.length, 1, 'the published reply rides on its card in the POST answer')
        assert.strictEqual(replies[0].handle, 'jay')
        assert.strictEqual(replies[0].body, 'Published maker reply: the chain is fixed now.')
        assert.ok(!JSON.stringify(listed).includes('Pending reply must stay hidden'), 'a pending reply never appears in the POST answer')
        const served = (await (await read(router, 'acme.test')).json()) as Row
        assert.deepStrictEqual(listed, served.reviews, 'POST reviews match GET exactly')
    })

    it('answers an honest empty list when nothing is published yet (FSA-04b NC)', async () => {
        const fake = fakeDb()
        const router = routerFor(fake.db)
        const response = await write(router, 'acme.test', { slug: 'acme', makerHandle: 'jay' }, { rating: 5, body: GOOD_BODY })
        const body = (await response.json()) as Row
        assert.strictEqual(body.status, 'pending')
        assert.strictEqual(body.average, null)
        assert.strictEqual(body.count, 0)
        assert.deepStrictEqual(body.reviews, [])
    })

    it('replaces the same handle second review instead of adding one, and re-queues it', async () => {
        const fake = fakeDb()
        const router = routerFor(fake.db)
        const session = { slug: 'acme', makerHandle: 'jay' }
        await write(router, 'acme.test', session, { rating: 5, body: GOOD_BODY })
        publishAll(fake.rows)
        const second = await write(router, 'acme.test', session, {
            rating: 2,
            body: 'I was wrong about the audit: three pages were never crawled.',
        })
        const body = (await second.json()) as Row
        assert.strictEqual(body.created, false)
        assert.strictEqual(fake.rows.length, 1)
        assert.match(String(fake.rows[0].body), /three pages/)
        // Approved words swapped for new ones are text nobody has checked, so the edit waits too.
        assert.strictEqual(fake.rows[0].status, 'pending')
        const hidden = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(hidden.count, 0)
        publishAll(fake.rows)
        const after = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(after.count, 1)
        assert.strictEqual(after.average, 2)
    })

    it('claims the handle case-insensitively, so two sessions are one reviewer', async () => {
        const fake = fakeDb()
        const router = routerFor(fake.db)
        await write(router, 'acme.test', { slug: 'acme', makerHandle: 'Jay' }, {
            rating: 4,
            body: GOOD_BODY,
        })
        await write(router, 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        assert.strictEqual(fake.rows.length, 1)
        publishAll(fake.rows)
        assert.strictEqual(((await (await read(router, 'acme.test')).json()) as Row).count, 1)
    })

    it('counts two handles as two reviews', async () => {
        const fake = fakeDb()
        const router = routerFor(fake.db)
        await write(router, 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        await write(router, 'acme.test', { slug: 'acme', makerHandle: 'sam' }, {
            rating: 3,
            body: GOOD_BODY,
        })
        assert.strictEqual(fake.rows.length, 2)
        publishAll(fake.rows)
        const body = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(body.count, 2)
        assert.strictEqual(body.average, 4)
    })

    it('turns a lost first-write race into an edit, never a second row, and re-queues it', async () => {
        const fake = fakeDb({
            reviews: [
                { slug: 'acme.test', authorHandle: 'jay', rating: 4, body: GOOD_BODY, createdAt: NOW, status: 'approved' },
            ],
            raceOnInsert: true,
        })
        const response = await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 1,
            body: 'On a second look the report missed the redirect chain entirely.',
        })
        const body = (await response.json()) as Row
        assert.strictEqual(response.status, 200)
        assert.strictEqual(body.created, false)
        assert.strictEqual(fake.rows.length, 1)
        assert.strictEqual(fake.rows[0].rating, 1)
        assert.strictEqual(fake.rows[0].status, 'pending')
    })

    it('fails closed with 503 when the unique fence cannot be built', async () => {
        const fake = fakeDb({ refuseIndex: true })
        const response = await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        assert.strictEqual(response.status, 503)
        assert.strictEqual(fake.inserts(), 0)
    })

    it('builds the fence once per database, not once per write', async () => {
        const fake = fakeDb()
        const router = routerFor(fake.db)
        const session = { slug: 'acme', makerHandle: 'jay' }
        await write(router, 'acme.test', session, { rating: 5, body: GOOD_BODY })
        await write(router, 'acme.test', session, { rating: 4, body: GOOD_BODY })
        assert.strictEqual(fake.indexes(), 1)
    })

    it('answers an outage with 503, not a stored review', async () => {
        const response = await write(
            routerFor(fakeDb({ throwOnUse: true }).db),
            'acme.test',
            { slug: 'acme', makerHandle: 'jay' },
            { rating: 5, body: GOOD_BODY }
        )
        assert.strictEqual(response.status, 503)
        assert.deepStrictEqual(await response.json(), { ok: false, error: 'server_error' })
    })
})

describe('the editor queue (Jay, 5 Dec 2026: any signed-in account writes, an editor approves)', () => {
    it('publishes an approved review', async () => {
        const fake = fakeDb({
            reviews: [
                { slug: 'acme.test', authorHandle: 'jay', rating: 4, body: GOOD_BODY, createdAt: NOW, status: 'approved' },
            ],
        })
        const body = (await (await read(routerFor(fake.db), 'acme.test')).json()) as Row
        assert.strictEqual(body.count, 1)
        assert.strictEqual(body.average, 4)
        assert.strictEqual((body.reviews as Row[]).length, 1)
    })

    it('keeps a pending row out of the page and out of the numbers', async () => {
        const fake = fakeDb({
            reviews: [
                { slug: 'acme.test', authorHandle: 'jay', rating: 1, body: GOOD_BODY, createdAt: NOW, status: 'pending' },
            ],
        })
        const body = (await (await read(routerFor(fake.db), 'acme.test')).json()) as Row
        assert.strictEqual(body.count, 0)
        assert.strictEqual(body.average, null)
        assert.deepStrictEqual(body.reviews, [])
    })

    it('keeps a rejected row out too, so a rejection is not a deletion and not a card', async () => {
        const fake = fakeDb({
            reviews: [
                { slug: 'acme.test', authorHandle: 'jay', rating: 5, body: GOOD_BODY, createdAt: NOW, status: 'rejected' },
            ],
        })
        const body = (await (await read(routerFor(fake.db), 'acme.test')).json()) as Row
        assert.strictEqual(body.count, 0)
        assert.deepStrictEqual(body.reviews, [])
        assert.strictEqual(fake.rows.length, 1, 'the row is hidden, not destroyed')
    })

    it('still publishes a review written before the queue existed', async () => {
        const fake = fakeDb({
            reviews: [{ slug: 'acme.test', authorHandle: 'jay', rating: 5, body: GOOD_BODY, createdAt: NOW }],
        })
        const body = (await (await read(routerFor(fake.db), 'acme.test')).json()) as Row
        assert.strictEqual(body.count, 1, 'a row with no status predates the queue and stays visible')
        assert.strictEqual(body.average, 5)
    })

    it('averages only what a reader can see: a pending 1 star cannot pull down a published 5', async () => {
        const fake = fakeDb({
            reviews: [
                { slug: 'acme.test', authorHandle: 'jay', rating: 5, body: GOOD_BODY, createdAt: NOW, status: 'approved' },
                { slug: 'acme.test', authorHandle: 'sam', rating: 1, body: GOOD_BODY, createdAt: NOW, status: 'pending' },
            ],
        })
        const body = (await (await read(routerFor(fake.db), 'acme.test')).json()) as Row
        assert.strictEqual(body.count, 1)
        assert.strictEqual(body.average, 5)
    })
})

// FSA-03 helpful votes (docs/roadmap/features/reviews.md:19): one per
// (review, maker-session voter), stored count on the row, never editorial.
describe('POST helpful votes (FSA-03)', () => {
    const publishedRow = (over: Row = {}): Row => ({
        _id: new ObjectId(),
        slug: 'acme.test',
        authorName: 'Ada Byron',
        authorHandle: 'ada-byron',
        rating: 5,
        body: GOOD_BODY,
        status: 'approved',
        createdAt: NOW,
        updatedAt: null,
        ...over,
    })

    async function vote(router: ReturnType<typeof routerFor>, slug: string, id: string, session: { slug: string; makerHandle: string } | null) {
        return router.request(`/sites/${slug}/reviews/${id}/helpful`, {
            method: 'POST',
            headers: await headersFor(session),
        })
    }

    it('refuses a vote without a maker session and touches nothing', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row] })
        const response = await vote(routerFor(fake.db), 'acme.test', String(row._id), null)
        assert.strictEqual(response.status, 401)
        assert.strictEqual(fake.helpfulRows.length, 0)
        assert.strictEqual(row.helpfulCount, undefined)
    })

    it('counts one voter once: first vote increments, the duplicate answers created:false', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row] })
        const router = routerFor(fake.db)
        const first = await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'jay' })
        assert.strictEqual(first.status, 200)
        const firstBody = (await first.json()) as Row
        assert.deepStrictEqual(firstBody, { ok: true, helpfulCount: 1, created: true })

        const dupe = await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'jay' })
        assert.strictEqual(dupe.status, 200)
        assert.deepStrictEqual(await dupe.json(), { ok: true, helpfulCount: 1, created: false })
        assert.strictEqual(fake.helpfulRows.length, 1)

        const listed = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual((listed.reviews as Row[])[0].helpfulCount, 1)
        assert.strictEqual(listed.average, 5, 'helpful votes never move the average')
        assert.strictEqual(listed.count, 1)
    })

    it('a second voter moves the count once more', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row] })
        const router = routerFor(fake.db)
        await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'jay' })
        const second = await vote(router, 'acme.test', String(row._id), { slug: 'y', makerHandle: 'sam' })
        assert.deepStrictEqual(await second.json(), { ok: true, helpfulCount: 2, created: true })
    })

    it('a pending, rejected, missing, or wrong-site review answers 404 and stores nothing', async () => {
        const pending = publishedRow({ status: 'pending' })
        const rejected = publishedRow({ status: 'rejected' })
        const fake = fakeDb({ reviews: [pending, rejected] })
        const router = routerFor(fake.db)
        for (const [slug, id] of [
            ['acme.test', String(pending._id)],
            ['acme.test', String(rejected._id)],
            ['acme.test', String(new ObjectId())],
            ['other.test', String(pending._id)],
            ['acme.test', 'not-an-id'],
        ] as const) {
            const response = await vote(router, slug, id, { slug: 'x', makerHandle: 'jay' })
            assert.strictEqual(response.status, 404, `${slug}/${id}`)
        }
        assert.strictEqual(fake.helpfulRows.length, 0)
    })

    it('a throwing $inc rolls the vote row back, and the retry counts once (round-2 must-fix)', async () => {
        const row = publishedRow()
        const options: FakeOptions = { reviews: [row], incThrows: true }
        const fake = fakeDb(options)
        const router = routerFor(fake.db)
        const failed = await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'jay' })
        assert.strictEqual(failed.status, 503)
        assert.strictEqual(fake.helpfulRows.length, 0, 'the fence row must not outlive a failed count bump')
        assert.strictEqual(row.helpfulCount, undefined)

        options.incThrows = false
        const retry = await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'jay' })
        assert.deepStrictEqual(await retry.json(), { ok: true, helpfulCount: 1, created: true })
        assert.strictEqual(fake.helpfulRows.length, 1)
    })

    it('stores the normalized voter handle, so case variants dedupe to one vote', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row] })
        const router = routerFor(fake.db)
        const first = await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'Jay' })
        assert.strictEqual(first.status, 200)
        assert.strictEqual(fake.helpfulRows[0].voterHandle, 'jay', 'stored under the reviewAuthorKey-normalized handle')
        const dupe = await vote(router, 'acme.test', String(row._id), { slug: 'y', makerHandle: 'JAY' })
        assert.deepStrictEqual(await dupe.json(), { ok: true, helpfulCount: 1, created: false })
    })

    it('a legacy status-less review is votable and starts at zero', async () => {
        const row = publishedRow()
        delete row.status
        const fake = fakeDb({ reviews: [row] })
        const router = routerFor(fake.db)
        const before = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual((before.reviews as Row[])[0].helpfulCount, 0)
        const response = await vote(router, 'acme.test', String(row._id), { slug: 'x', makerHandle: 'jay' })
        assert.deepStrictEqual(await response.json(), { ok: true, helpfulCount: 1, created: true })
    })
})

// Maker replies (FSA-03 remainder, decider ruling 12 Dec): a verified maker —
// valid maker session AND an editor-approved claim in badgeState 'verified'
// for THIS site's host, under the session's own handle — replies on their
// product. No anonymous replies, no new auth. Replies enter the editor queue
// exactly like reviews do (pending -> approved), and help nothing editorial.
describe('POST maker replies (FSA-03 remainder)', () => {
    const REPLY_BODY = 'Thanks for the careful read — the redirect chain is fixed now.'

    const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000)

    const publishedRow = (over: Row = {}): Row => ({
        _id: new ObjectId(),
        slug: 'acme.test',
        authorName: 'Ada Byron',
        authorHandle: 'ada-byron',
        rating: 5,
        body: GOOD_BODY,
        status: 'approved',
        createdAt: NOW,
        updatedAt: null,
        ...over,
    })

    /** An approved claim whose badge derives 'verified' at NOW. */
    const verifiedClaim = (over: Row = {}): Row => ({
        makerHandle: 'Jay',
        ownerEmail: 'Jay@Example.com',
        domain: 'acme.test',
        method: 'dns',
        status: 'approved',
        reviewedAt: NOW,
        lastPassAt: NOW,
        lastCheckedAt: NOW,
        lastCheckOk: true,
        ...over,
    })

    const ownerSession = { slug: 'acme', makerHandle: 'jay' }

    async function reply(
        router: ReturnType<typeof routerFor>,
        slug: string,
        id: string,
        session: { slug: string; makerHandle: string } | null,
        payload: unknown,
    ) {
        return router.request(`/sites/${slug}/reviews/${id}/replies`, {
            method: 'POST',
            headers: await headersFor(session),
            body: JSON.stringify(payload),
        })
    }

    it('refuses an anonymous reply with 401 and stores nothing', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim()] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), null, { body: REPLY_BODY })
        assert.strictEqual(response.status, 401)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses a session with no approved claim at all with 403', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it("refuses a token-passed but not yet editor-approved claim (status 'verified' is not approved)", async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ status: 'verified', reviewedAt: undefined })] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses an expired approved claim (last pass over 90 days ago) with 403', async () => {
        const row = publishedRow()
        const claim = verifiedClaim({ reviewedAt: daysAgo(120), lastPassAt: daysAgo(120), lastCheckedAt: daysAgo(120) })
        const fake = fakeDb({ reviews: [row], claims: [claim] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses a stale approved claim (latest recheck failed after the last pass) with 403', async () => {
        const row = publishedRow()
        const claim = verifiedClaim({ reviewedAt: daysAgo(3), lastPassAt: daysAgo(3), lastCheckedAt: daysAgo(1), lastCheckOk: false })
        const fake = fakeDb({ reviews: [row], claims: [claim] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses the verified owner of another site with 403', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ domain: 'other.test' })] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses a reply when the claim under this handle belongs to another account', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ ownerEmail: 'someone-else@example.com' })] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
    })

    it('refuses a verified claim held under a different handle with 403', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ makerHandle: 'sam' })] })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('accepts a verified owner (www and handle-case variants of the same claim) as pending, unseen by readers', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ domain: 'www.acme.test' })] })
        const router = routerFor(fake.db)
        const response = await reply(router, 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(await response.json(), { ok: true, created: true, status: 'pending' })
        assert.strictEqual(fake.replyRows.length, 1)
        assert.strictEqual(fake.replyRows[0].status, 'pending')
        assert.strictEqual(fake.replyRows[0].authorHandle, 'jay')
        assert.strictEqual(fake.replyRows[0].slug, 'acme.test')
        assert.strictEqual(String(fake.replyRows[0].reviewId), String(row._id))

        // Pending is not public: the card shows no reply, and the numbers are unmoved.
        const before = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(before.count, 1)
        assert.strictEqual(before.average, 5)
        assert.deepStrictEqual((before.reviews as Row[])[0].replies, [])

        // An editor approves: now the card carries the reply, labelled with the maker handle.
        fake.replyRows[0].status = 'approved'
        const after = (await (await read(router, 'acme.test')).json()) as Row
        assert.strictEqual(after.count, 1, 'a reply never moves the review numbers')
        assert.strictEqual(after.average, 5)
        const replies = (after.reviews as Row[])[0].replies as Row[]
        assert.strictEqual(replies.length, 1)
        assert.strictEqual(replies[0].handle, 'jay')
        assert.strictEqual(replies[0].body, REPLY_BODY)
    })

    it('answers 404 for an unknown, pending, rejected, or wrong-site review and stores nothing', async () => {
        const pending = publishedRow({ status: 'pending' })
        const rejected = publishedRow({ status: 'rejected' })
        const fake = fakeDb({ reviews: [pending, rejected], claims: [verifiedClaim()] })
        const router = routerFor(fake.db)
        for (const [slug, id] of [
            ['acme.test', String(pending._id)],
            ['acme.test', String(rejected._id)],
            ['acme.test', String(new ObjectId())],
            ['other.test', String(pending._id)],
            ['acme.test', 'not-an-id'],
        ] as const) {
            const response = await reply(router, slug, id, ownerSession, { body: REPLY_BODY })
            assert.strictEqual(response.status, 404, `${slug}/${id}`)
        }
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses an out-of-bounds reply body with 400 and stores nothing', async () => {
        for (const body of ['x', 'x'.repeat(601), 42, null, undefined]) {
            const row = publishedRow()
            const fake = fakeDb({ reviews: [row], claims: [verifiedClaim()] })
            const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body })
            assert.strictEqual(response.status, 400, `body ${String(body).slice(0, 20)}`)
            assert.strictEqual(fake.replyRows.length, 0)
        }
    })

    it('dedupes a double-submit: one row, created:false, body replaced, re-queued pending', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim()] })
        const router = routerFor(fake.db)
        const id = String(row._id)
        const first = await reply(router, 'acme.test', id, ownerSession, { body: REPLY_BODY })
        assert.deepStrictEqual(await first.json(), { ok: true, created: true, status: 'pending' })
        fake.replyRows[0].status = 'approved'
        const second = await reply(router, 'acme.test', id, ownerSession, {
            body: 'Corrected reply: the chain is fixed and the crawl now covers it.',
        })
        assert.deepStrictEqual(await second.json(), { ok: true, created: false, status: 'pending' })
        assert.strictEqual(fake.replyRows.length, 1)
        assert.match(String(fake.replyRows[0].body), /Corrected reply/)
        assert.strictEqual(fake.replyRows[0].status, 'pending', 'new words wait for an editor again')
        const listed = (await (await read(router, 'acme.test')).json()) as Row
        assert.deepStrictEqual((listed.reviews as Row[])[0].replies, [], 'the re-queued reply leaves the card until approved')
    })

    it('answers 503, not 403, when the claims store cannot be read — and stores nothing', async () => {
        const row = publishedRow()
        const fake = fakeDb({ reviews: [row], throwOnClaims: true })
        const response = await reply(routerFor(fake.db), 'acme.test', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 503)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    // FSA-03 follow-up: editorial entry-id slugs resolve to the host of the
    // entry's checked-in URL (the injected registry stands in for the default
    // frontend `sites.json` import, pinned in editorial-sites.test.ts), so a
    // verified claim for that host admits the reply. Unknown slugs and
    // unresolvable entries stay fail-closed 403.
    const EDITORIAL = { 'arcade-atlas': { url: 'https://arcade-atlas.example' } }
    const editorialRow = (over: Row = {}): Row => publishedRow({ slug: 'arcade-atlas', ...over })

    it('accepts a verified owner on an editorial entry-id profile (claim host = canonical URL host)', async () => {
        const row = editorialRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ domain: 'www.arcade-atlas.example' })] })
        const router = routerFor(fake.db, EDITORIAL)
        const response = await reply(router, 'arcade-atlas', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(await response.json(), { ok: true, created: true, status: 'pending' })
        assert.strictEqual(fake.replyRows.length, 1)
        assert.strictEqual(fake.replyRows[0].slug, 'arcade-atlas')

        fake.replyRows[0].status = 'approved'
        const after = (await (await read(router, 'arcade-atlas')).json()) as Row
        assert.strictEqual(after.count, 1, 'a reply never moves the review numbers')
        assert.strictEqual(after.average, 5)
        const replies = (after.reviews as Row[])[0].replies as Row[]
        assert.strictEqual(replies.length, 1)
        assert.strictEqual(replies[0].handle, 'jay')
        assert.strictEqual(replies[0].body, REPLY_BODY)
    })

    it('refuses an editorial reply when the claim host is not the canonical URL host, slug-as-host included', async () => {
        for (const domain of ['other.example', 'arcade-atlas']) {
            const row = editorialRow()
            const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ domain })] })
            const response = await reply(routerFor(fake.db, EDITORIAL), 'arcade-atlas', String(row._id), ownerSession, { body: REPLY_BODY })
            assert.strictEqual(response.status, 403, domain)
            assert.strictEqual(fake.replyRows.length, 0)
        }
    })

    it('refuses an editorial reply whose verified claim is held under a different handle', async () => {
        const row = editorialRow()
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ makerHandle: 'sam', domain: 'arcade-atlas.example' })] })
        const response = await reply(routerFor(fake.db, EDITORIAL), 'arcade-atlas', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses an unknown entry-id slug with 403 (fail closed, no invented binding)', async () => {
        const row = publishedRow({ slug: 'ghost-site' })
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ domain: 'ghost.example' })] })
        const response = await reply(routerFor(fake.db, EDITORIAL), 'ghost-site', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })

    it('refuses an editorial entry with no resolvable URL host with 403', async () => {
        const row = publishedRow({ slug: 'broken-site' })
        const fake = fakeDb({ reviews: [row], claims: [verifiedClaim({ domain: 'broken.example' })] })
        const response = await reply(routerFor(fake.db, { 'broken-site': { url: '' } }), 'broken-site', String(row._id), ownerSession, { body: REPLY_BODY })
        assert.strictEqual(response.status, 403)
        assert.strictEqual(fake.replyRows.length, 0)
    })
})

// Joined from editorial-sites.test.ts
;(() => {
const readSource = readEditorialSource

// FSA-03 follow-up: the maker-reply gate resolves an editorial entry-id slug
// to the host of the entry's checked-in URL. The registry shape below is the
// frontend collection's own shape (`frontend/src/content/sites.json`, loaded
// by `frontend/src/content.config.ts:101`): entry id -> { url, ... }.

const REGISTRY: EditorialSiteRegistry = {
    'arcade-atlas': { url: 'https://arcade-atlas.example' },
    'www-shop': { url: 'https://www.Shop.Example.com/some/path?q=1' },
    'broken-site': { url: '' },
    'no-url-site': {},
}

describe('editorial slug resolution (FSA-03 follow-up)', () => {
    it('resolves an editorial entry-id slug to its canonical URL host', () => {
        assert.strictEqual(editorialHostForSlug('arcade-atlas', REGISTRY), 'arcade-atlas.example')
        assert.strictEqual(replyTargetHost('arcade-atlas', REGISTRY), 'arcade-atlas.example')
    })

    it('strips www, case, path and query from the canonical URL host', () => {
        assert.strictEqual(editorialHostForSlug('www-shop', REGISTRY), 'shop.example.com')
    })

    it('answers null for a slug with no editorial entry (the host-slug fallback owns it)', () => {
        assert.strictEqual(editorialHostForSlug('ghost-site', REGISTRY), null)
        assert.strictEqual(editorialHostForSlug('acme.test', REGISTRY), null)
    })

    it('fails closed for a schemeless entry URL instead of targeting its bare string (catch hardening)', () => {
        const schemeless: EditorialSiteRegistry = { 'schemeless-site': { url: 'shop.example/some/path' } }
        assert.strictEqual(editorialHostForSlug('schemeless-site', schemeless), '')
        assert.strictEqual(replyTargetHost('schemeless-site', schemeless), '')
    })

    it('fails closed for an editorial entry whose URL yields no host — never falls back to the slug', () => {
        assert.strictEqual(editorialHostForSlug('broken-site', REGISTRY), '')
        assert.strictEqual(editorialHostForSlug('no-url-site', REGISTRY), '')
        assert.strictEqual(replyTargetHost('broken-site', REGISTRY), '')
        assert.strictEqual(replyTargetHost('no-url-site', REGISTRY), '')
    })

    it('leaves host-slug profiles on the slug-as-host rule, www included', () => {
        assert.strictEqual(replyTargetHost('acme.test', REGISTRY), 'acme.test')
        assert.strictEqual(replyTargetHost('WWW.Acme.Test', REGISTRY), 'acme.test')
        assert.strictEqual(bareSiteHost('https://WWW.Acme.Test:8443/path'), 'acme.test')
    })

    const isRegistryInSync = (
        registry: EditorialSiteRegistry,
        onDisk: Record<string, { url?: unknown }>,
    ): boolean => {
        const regKeys = Object.keys(registry).sort()
        const diskKeys = Object.keys(onDisk).sort()
        if (regKeys.length !== diskKeys.length) return false
        for (let i = 0; i < regKeys.length; i++) {
            const key = regKeys[i]
            if (key !== diskKeys[i]) return false
            if (JSON.stringify(registry[key]) !== JSON.stringify(onDisk[key])) return false
        }
        return true
    }

    it('the default registry IS the checked-in frontend sites collection (single source, no copy)', () => {
        // Read the file the frontend loads, by an independent path (fs, not the
        // module import), and pin the backend default to exactly its contents:
        // if the backend ever resolves from a divergent copy, this fails.
        const onDisk = JSON.parse(
            readSource(import.meta.url, '../../../frontend/src/content/sites.json'),
        ) as Record<string, { url?: unknown }>
        assert.deepStrictEqual(EDITORIAL_SITES, onDisk)
        assert.strictEqual(isRegistryInSync(EDITORIAL_SITES, onDisk), true)
        for (const [slug, entry] of Object.entries(onDisk)) {
            let expected = ''
            try {
                expected = new URL(String(entry.url)).hostname.toLowerCase().replace(/^www\./, '')
            } catch {
                expected = ''
            }
            assert.strictEqual(editorialHostForSlug(slug), expected, slug)
            assert.strictEqual(replyTargetHost(slug), expected, slug)
        }
    })

    it('negative control: a divergent or missing entry fails the registry sync guard', () => {
        const onDisk = { 'arcade-atlas': { url: 'https://arcade-atlas.example' } }
        assert.strictEqual(isRegistryInSync({ 'arcade-atlas': { url: 'https://other.example' } }, onDisk), false)
        assert.strictEqual(isRegistryInSync({}, onDisk), false)
    })
})
})()
