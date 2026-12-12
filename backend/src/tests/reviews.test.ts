import { describe, it } from 'node:test'
import assert from 'node:assert'
import { createReviewsRouter, type ReviewsCollection, type ReviewsDb } from '../routes/reviews'
import { signMakerSession } from '../utils/maker-session'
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
    }
    return Object.assign(collection, overrides)
}

interface FakeOptions {
    reviews?: Row[]
    /** Any database access throws: the outage path. */
    throwOnUse?: boolean
    /** The store refuses to build the unique fence. */
    refuseIndex?: boolean
    /** The store answers "no row" to a read, then refuses the insert as a duplicate (a race). */
    raceOnInsert?: boolean
}

/**
 * A fake driver over plain rows. `reviews` enforces the unique (slug, authorHandle) fence by
 * throwing MongoDB's duplicate-key code, so the route's race path is exercised, not bypassed.
 */
function fakeDb(options: FakeOptions = {}) {
    const rows = options.reviews ?? []
    let insertCalls = 0
    let indexCalls = 0

    function matches(row: Row, filter: Row): boolean {
        return Object.entries(filter).every(([key, value]) => row[key] === value)
    }

    function collection(name: string): ReviewsCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched')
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
                const row = rows.find((candidate) => matches(candidate, filter))
                if (!row) return { matchedCount: 0, modifiedCount: 0 }
                const set = (update as { $set?: Row }).$set ?? {}
                Object.assign(row, set)
                return { matchedCount: 1, modifiedCount: 1 }
            },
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
        inserts: () => insertCalls,
        indexes: () => indexCalls,
    }
}

function routerFor(db: ReviewsDb) {
    return createReviewsRouter({ db: async () => db, secret: () => SECRET, now: () => NOW })
}

async function headersFor(session: { slug: string; makerHandle: string } | null) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (session) {
        headers.Authorization = `Bearer ${await signMakerSession(session, SECRET)}`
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
