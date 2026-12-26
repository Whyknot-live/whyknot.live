import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, pageWindow, sortPublicLaunches, toPublicLaunch } from '../utils/catalog'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createCatalogRouter, type CatalogDb } from '../routes/catalog'

type Row = Record<string, unknown>

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, value]) => row[key] === value)
}

interface FakeCatalogDb extends CatalogDb {
    seenFilters: Row[]
    lastPagination: { skip?: number; limit?: number }
}

function fakeDb(rows: Row[]): FakeCatalogDb {
    const seenFilters: Row[] = []
    const lastPagination: { skip?: number; limit?: number } = {}
    return {
        seenFilters,
        lastPagination,
        collection: () => ({
            countDocuments: async (filter) => {
                seenFilters.push(filter)
                return rows.filter((row) => matches(row, filter)).length
            },
            find: (filter) => {
                seenFilters.push(filter)
                const filtered = rows.filter((row) => matches(row, filter))
                return {
                    sort: () => ({
                        skip: (n: number) => {
                            lastPagination.skip = n
                            return {
                                limit: (m: number) => {
                                    lastPagination.limit = m
                                    return {
                                        toArray: async () => filtered.slice(n, n + m),
                                    }
                                },
                            }
                        },
                    }),
                }
            },
            findOne: async (filter) => {
                seenFilters.push(filter)
                return rows.find((row) => matches(row, filter)) ?? null
            },
        }),
    }
}

function submission(over: Row = {}): Row {
    return {
        slug: 'alpha-tool',
        name: 'Alpha Tool',
        tagline: 'Fast local dev tool',
        url: 'https://alpha.example',
        topics: ['dev', 'cli'],
        makerHandle: 'alpha-maker',
        status: 'approved',
        slotDate: '2026-12-10',
        createdAt: new Date('2026-12-09T10:00:00.000Z'),
        votes: 12,
        comments: 3,
        reviewReason: 'Internal editorial note',
        reviewedAt: new Date('2026-12-09T11:00:00.000Z'),
        ...over,
    }
}

describe('GET /launches', () => {
    it('returns only approved submissions, strips internal review fields, and sorts deterministically', async () => {
        const db = fakeDb([
            submission({ slug: 'queued-one', name: 'Queued One', status: 'queued', slotDate: '2026-12-15' }),
            submission({ slug: 'rejected-one', name: 'Rejected One', status: 'rejected', slotDate: '2026-12-15' }),
            submission({ slug: 'changes-one', name: 'Changes One', status: 'changes_requested', slotDate: '2026-12-15' }),
            submission({ slug: 'beta', name: 'Beta', status: 'approved', slotDate: '2026-12-12' }),
            submission({ slug: 'alpha', name: 'Alpha', status: 'approved', slotDate: '2026-12-12' }),
            submission({ slug: 'older', name: 'Older', status: 'approved', slotDate: '2026-12-08' }),
        ])
        const router = createCatalogRouter({ db: async () => db })

        const res = await router.request('/launches')
        assert.equal(res.status, 200)

        const body = (await res.json()) as {
            launches: Row[]
            total: number
            limit: number
            offset: number
        }
        assert.equal(body.total, 3)
        assert.equal(body.limit, 24)
        assert.equal(body.offset, 0)
        assert.deepEqual(
            body.launches.map((l) => l.slug),
            ['alpha', 'beta', 'older']
        )

        // Approval filter was explicitly passed to Mongo queries
        assert.deepEqual(db.seenFilters, [{ status: 'approved' }, { status: 'approved' }])

        // Internal review fields must never leak to public catalog responses
        for (const launch of body.launches) {
            assert.equal('reviewReason' in launch, false)
            assert.equal('reviewedAt' in launch, false)
            assert.equal('status' in launch, false)
        }
    })

    it('clamps limit and offset pagination parameters', async () => {
        const db = fakeDb([submission()])
        const router = createCatalogRouter({ db: async () => db })

        const high = await router.request('/launches?limit=999&offset=999999')
        assert.equal(high.status, 200)
        const highBody = (await high.json()) as { limit: number; offset: number }
        assert.equal(highBody.limit, 60)
        assert.equal(highBody.offset, 10_000)
        assert.deepEqual(db.lastPagination, { skip: 10_000, limit: 60 })

        const low = await router.request('/launches?limit=-5&offset=-10')
        assert.equal(low.status, 200)
        const lowBody = (await low.json()) as { limit: number; offset: number }
        assert.equal(lowBody.limit, 24)
        assert.equal(lowBody.offset, 0)
        assert.deepEqual(db.lastPagination, { skip: 0, limit: 24 })
    })

    it('returns 500 when the database fails', async () => {
        const router = createCatalogRouter({
            db: async () => {
                throw new Error('Mongo disconnected')
            },
        })

        const res = await router.request('/launches')
        assert.equal(res.status, 500)
        assert.deepEqual(await res.json(), { error: 'server_error' })
    })
})

describe('GET /launches/:slug', () => {
    it('returns an approved launch without internal review fields', async () => {
        const db = fakeDb([submission({ slug: 'approved-app' })])
        const router = createCatalogRouter({ db: async () => db })

        const res = await router.request('/launches/approved-app')
        assert.equal(res.status, 200)

        const body = (await res.json()) as { launch: Row }
        assert.equal(body.launch.slug, 'approved-app')
        assert.equal(body.launch.name, 'Alpha Tool')
        assert.equal('reviewReason' in body.launch, false)
        assert.equal('reviewedAt' in body.launch, false)
        assert.deepEqual(db.seenFilters, [{ slug: 'approved-app', status: 'approved' }])
    })

    it('returns 404 for unapproved submissions (negative control) and missing slugs', async () => {
        const db = fakeDb([
            submission({ slug: 'pending-app', status: 'queued' }),
            submission({ slug: 'rejected-app', status: 'rejected' }),
        ])
        const router = createCatalogRouter({ db: async () => db })

        const unapproved = await router.request('/launches/pending-app')
        assert.equal(unapproved.status, 404)
        assert.deepEqual(await unapproved.json(), { error: 'not_found' })

        const rejected = await router.request('/launches/rejected-app')
        assert.equal(rejected.status, 404)
        assert.deepEqual(await rejected.json(), { error: 'not_found' })

        const missing = await router.request('/launches/does-not-exist')
        assert.equal(missing.status, 404)
        assert.deepEqual(await missing.json(), { error: 'not_found' })
    })

    it('returns 500 when the database fails', async () => {
        const router = createCatalogRouter({
            db: async () => {
                throw new Error('Mongo read timeout')
            },
        })

        const res = await router.request('/launches/approved-app')
        assert.equal(res.status, 500)
        assert.deepEqual(await res.json(), { error: 'server_error' })
    })
})

// Joined from catalog.test.ts
// Read at run time so the clamp test names the value it is proving, and a missing export is one
// named failure rather than a load error that hides the rest of this file.
const catalogModule = await import('../utils/catalog')
const MAX_OFFSET = (catalogModule as unknown as { MAX_OFFSET?: number }).MAX_OFFSET ?? 10_000

const approved = {
    slug: 'arcade-atlas',
    name: 'Arcade Atlas',
    tagline: 'A map of every arcade still standing',
    url: 'https://arcade.example',
    topics: ['maps', 'games'],
    makerHandle: 'jo',
    status: 'approved',
    slotDate: '2026-12-01',
    createdAt: new Date('2026-11-30T10:00:00Z'),
    reviewReason: 'internal note that must never leave the admin surface',
    reviewedAt: new Date('2026-11-30T11:00:00Z'),
}

describe('toPublicLaunch', () => {
    it('projects an approved submission', () => {
        const launch = toPublicLaunch(approved)
        assert.ok(launch)
        assert.strictEqual(launch.slug, 'arcade-atlas')
        assert.strictEqual(launch.slotDate, '2026-12-01')
        assert.deepStrictEqual(launch.topics, ['maps', 'games'])
        assert.strictEqual(launch.publishedAt, '2026-11-30T10:00:00.000Z')
    })

    // Negative control: the catalog is the public boundary, so admin-only fields must not survive.
    it('never carries a review reason or a reviewer date', () => {
        const launch = toPublicLaunch(approved)
        assert.ok(launch)
        const keys = Object.keys(launch)
        assert.deepStrictEqual(keys.sort(), [
            'comments',
            'makerHandle',
            'name',
            'publishedAt',
            'slotDate',
            'slug',
            'tagline',
            'topics',
            'url',
            'votes',
        ])
        assert.strictEqual((launch as unknown as Record<string, unknown>).reviewReason, undefined)
    })

    // The counts are the vote route's own record, so they travel with the launch; the board ranks
    // on them. A submitter's copy is not a count, and neither is a negative one.
    it('carries the recorded counts and the per-source tally', () => {
        const launch = toPublicLaunch({
            ...approved,
            votes: 7,
            comments: 2,
        })
        assert.ok(launch)
        assert.strictEqual(launch.votes, 7)
        assert.strictEqual(launch.comments, 2)
    })

    it('reads no count from a row that has none, and drops a source it cannot price', () => {
        const launch = toPublicLaunch({
            ...approved,
            votes: -3,
            comments: '12',
        })
        assert.ok(launch)
        assert.strictEqual(launch.votes, 0)
        assert.strictEqual(launch.comments, 0)
    })

    // Negative controls: every other review state stays off the public catalog.
    it('refuses a queued, rejected or changes-requested submission', () => {
        for (const status of ['queued', 'rejected', 'changes_requested', 'published', '']) {
            assert.strictEqual(toPublicLaunch({ ...approved, status }), null, status)
        }
        assert.strictEqual(toPublicLaunch({ ...approved, status: undefined }), null)
    })

    it('refuses a half-written submission instead of rendering it', () => {
        assert.strictEqual(toPublicLaunch({ ...approved, slug: '' }), null)
        assert.strictEqual(toPublicLaunch({ ...approved, name: '   ' }), null)
        assert.strictEqual(toPublicLaunch({ ...approved, tagline: undefined }), null)
        assert.strictEqual(toPublicLaunch(null), null)
    })

    it('drops non-string topics and an absent maker handle', () => {
        const launch = toPublicLaunch({ ...approved, topics: ['maps', 7, null, 'games'], makerHandle: undefined })
        assert.ok(launch)
        assert.deepStrictEqual(launch.topics, ['maps', 'games'])
        assert.strictEqual(launch.makerHandle, null)
    })

    it('survives an unreadable createdAt', () => {
        const launch = toPublicLaunch({ ...approved, createdAt: 'not a date' })
        assert.ok(launch)
        assert.strictEqual(launch.publishedAt, null)
    })
})

describe('sortPublicLaunches', () => {
    it('puts the newest launch day first and breaks ties by name', () => {
        const sorted = sortPublicLaunches([
            { ...approved, slug: 'b', name: 'Beta', slotDate: '2026-11-01' },
            { ...approved, slug: 'a', name: 'Alpha', slotDate: '2026-12-01' },
            { ...approved, slug: 'c', name: 'Aardvark', slotDate: '2026-11-01' },
        ].map((doc) => toPublicLaunch(doc)!))
        assert.deepStrictEqual(sorted.map((launch) => launch.slug), ['a', 'c', 'b'])
    })

    it('does not mutate its input', () => {
        const input = [toPublicLaunch({ ...approved, slug: 'x' })!, toPublicLaunch({ ...approved, slug: 'y', slotDate: '2026-12-09' })!]
        const before = input.map((launch) => launch.slug)
        sortPublicLaunches(input)
        assert.deepStrictEqual(input.map((launch) => launch.slug), before)
    })
})

describe('pageWindow', () => {
    it('defaults to one page', () => {
        assert.deepStrictEqual(pageWindow(null, null), { limit: DEFAULT_PAGE_SIZE, offset: 0 })
    })

    it('clamps a page size the client asks for', () => {
        assert.deepStrictEqual(pageWindow('500', null), { limit: MAX_PAGE_SIZE, offset: 0 })
        assert.deepStrictEqual(pageWindow('0', null), { limit: DEFAULT_PAGE_SIZE, offset: 0 })
        assert.deepStrictEqual(pageWindow('-4', null), { limit: DEFAULT_PAGE_SIZE, offset: 0 })
        assert.deepStrictEqual(pageWindow('abc', null), { limit: DEFAULT_PAGE_SIZE, offset: 0 })
    })

    it('refuses a negative offset', () => {
        assert.deepStrictEqual(pageWindow('10', '-5'), { limit: 10, offset: 0 })
        assert.deepStrictEqual(pageWindow('10', '20'), { limit: 10, offset: 20 })
    })

    // The offset is untrusted too: a huge one forces a near-full scan on the server.
    it('clamps an offset the client asks for', () => {
        assert.deepStrictEqual(pageWindow('10', '999999999'), { limit: 10, offset: MAX_OFFSET })
        assert.deepStrictEqual(pageWindow('10', 'abc'), { limit: 10, offset: 0 })
    })
})
