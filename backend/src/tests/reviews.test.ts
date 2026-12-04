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

    it('accepts a first review and answers with the store average and count', async () => {
        const fake = fakeDb()
        const response = await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as Row
        assert.strictEqual(body.created, true)
        assert.strictEqual(body.average, 5)
        assert.strictEqual(body.count, 1)
        assert.strictEqual(fake.rows.length, 1)
        assert.strictEqual(fake.rows[0].authorHandle, 'jay')
    })

    it('replaces the same handle second review instead of adding one', async () => {
        const fake = fakeDb()
        const session = { slug: 'acme', makerHandle: 'jay' }
        await write(routerFor(fake.db), 'acme.test', session, { rating: 5, body: GOOD_BODY })
        const second = await write(routerFor(fake.db), 'acme.test', session, {
            rating: 2,
            body: 'I was wrong about the audit: three pages were never crawled.',
        })
        const body = (await second.json()) as Row
        assert.strictEqual(body.created, false)
        assert.strictEqual(body.count, 1)
        assert.strictEqual(body.average, 2)
        assert.strictEqual(fake.rows.length, 1)
        assert.match(String(fake.rows[0].body), /three pages/)
    })

    it('claims the handle case-insensitively, so two sessions are one reviewer', async () => {
        const fake = fakeDb()
        await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'Jay' }, {
            rating: 4,
            body: GOOD_BODY,
        })
        const second = await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        assert.strictEqual(((await second.json()) as Row).count, 1)
        assert.strictEqual(fake.rows.length, 1)
    })

    it('counts two handles as two reviews', async () => {
        const fake = fakeDb()
        await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 5,
            body: GOOD_BODY,
        })
        const second = await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'sam' }, {
            rating: 3,
            body: GOOD_BODY,
        })
        const body = (await second.json()) as Row
        assert.strictEqual(body.count, 2)
        assert.strictEqual(body.average, 4)
        assert.strictEqual(fake.rows.length, 2)
    })

    it('turns a lost first-write race into an edit, never a second row', async () => {
        const fake = fakeDb({
            reviews: [{ slug: 'acme.test', authorHandle: 'jay', rating: 4, body: GOOD_BODY, createdAt: NOW }],
            raceOnInsert: true,
        })
        const response = await write(routerFor(fake.db), 'acme.test', { slug: 'acme', makerHandle: 'jay' }, {
            rating: 1,
            body: 'On a second look the report missed the redirect chain entirely.',
        })
        const body = (await response.json()) as Row
        assert.strictEqual(response.status, 200)
        assert.strictEqual(body.created, false)
        assert.strictEqual(body.count, 1)
        assert.strictEqual(fake.rows.length, 1)
        assert.strictEqual(fake.rows[0].rating, 1)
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
