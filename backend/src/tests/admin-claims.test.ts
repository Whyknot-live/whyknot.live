import { describe, it } from 'node:test'
import assert from 'node:assert'
import { sign } from 'hono/jwt'
import { createAdminClaimsRouter, type AdminClaimsDb } from '../routes/admin-claims'

const FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_admin_claims_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
}

type Row = Record<string, unknown>

async function withFixtures(run: () => Promise<void>): Promise<void> {
    const saved = new Map(Object.keys(FIXTURES).map((key) => [key, process.env[key]]))
    Object.assign(process.env, FIXTURES)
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
    const token = await sign(
        { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
        process.env.ADMIN_JWT_SECRET as string,
    )
    return `adminToken=${token}`
}

/** Equality / $in / $exists / $regex matching, enough for the claims routes' filters. */
function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, cond]) => {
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

function fakeDb(rows: Row[], createIndex = async (_keys: Row, _options: Row): Promise<unknown> => undefined): AdminClaimsDb {
    return {
        // Claims hold the rows; this maker has no listing and no account.
        collection: (name: string) => name !== 'claims' ? {
            createIndex,
            countDocuments: async () => 0,
            find: () => ({
                project: () => ({ toArray: async () => [] }),
                sort: () => ({ skip: () => ({ limit: () => ({ toArray: async () => [] }) }) }),
            }),
            updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 }),
            findOne: async () => null,
            insertOne: async () => ({}),
        } : {
            createIndex,
            findOne: async (filter: Row) => rows.find((r) => matches(r, filter)) ?? null,
            insertOne: async (doc: Row) => rows.push(doc),
            countDocuments: async (filter) => rows.filter((row) => matches(row, filter)).length,
            find: (filter) => ({
                project: () => ({ toArray: async () => rows.filter((row) => matches(row, filter)) }),
                sort: () => ({
                    skip: (n: number) => ({
                        limit: (m: number) => ({
                            toArray: async () => rows.filter((row) => matches(row, filter)).slice(n, n + m),
                        }),
                    }),
                }),
            }),
            updateOne: async (filter, update) => {
                const row = rows.find((r) => matches(r, filter))
                if (!row) return { matchedCount: 0, modifiedCount: 0 }
                Object.assign(row, (update as { $set?: Row }).$set ?? {})
                return { matchedCount: 1, modifiedCount: 1 }
            },
        },
    }
}

function claim(over: Row): Row {
    return {
        claimId: 'c1',
        makerHandle: 'maker-one',
        domain: 'maker-one.example',
        method: 'dns',
        status: 'pending',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        ...over,
    }
}

async function decide(router: ReturnType<typeof createAdminClaimsRouter>, id: string, decision: string) {
    return router.request(`/admin/claims/${id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
        body: JSON.stringify({ decision }),
    })
}

describe('POST /api/admin/claims/:id', () => {
    it('approves a claim whose token passed the auto-check (status verified)', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-verified', status: 'verified' })]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await decide(router, 'c-verified', 'approved')
            assert.strictEqual(response.status, 200)
            assert.deepStrictEqual(await response.json(), { ok: true })
            assert.strictEqual(rows[0].status, 'approved')
            assert.ok(rows[0].reviewedAt instanceof Date)
            // GOAL-14 recheck: approval is the initial pass — lastPassAt is the reviewedAt instant.
            assert.ok(rows[0].lastPassAt instanceof Date)
            assert.strictEqual(
                (rows[0].lastPassAt as Date).valueOf(),
                (rows[0].reviewedAt as Date).valueOf(),
            )
            assert.strictEqual(rows[0].reviewerNote, null)
        })
    })

    it('writes one canonical approval key under the verified unique index', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-one', makerHandle: 'Example', status: 'verified' })]
            const calls: Row[] = []
            const db = fakeDb(rows, async (keys, options) => { calls.push({ keys, options }) })
            const router = createAdminClaimsRouter({ db: async () => db })
            assert.strictEqual((await decide(router, 'c-one', 'approved')).status, 200)
            assert.strictEqual(rows[0].approvalHandleKey, 'example')
            assert.strictEqual(calls.length, 1)
            assert.deepStrictEqual(calls[0].keys, { approvalHandleKey: 1 })
            const opts = calls[0].options as Row
            assert.strictEqual(opts.unique, true)
            assert.deepStrictEqual(opts.partialFilterExpression, { status: 'approved', approvalHandleKey: { $type: 'string' } })
        })
    })

    it('leaves review open if the unique approval index cannot be confirmed', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-one', makerHandle: 'Example', status: 'verified' })]
            const db = fakeDb(rows, async () => { throw new Error('index unavailable') })
            const router = createAdminClaimsRouter({ db: async () => db })
            assert.strictEqual((await decide(router, 'c-one', 'approved')).status, 503)
            assert.strictEqual(rows[0].status, 'verified')
        })
    })

    it('refuses to approve a claim that has not passed its domain check', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-pending', status: 'pending' })]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await decide(router, 'c-pending', 'approved')
            assert.strictEqual(response.status, 409)
            assert.strictEqual(rows[0].status, 'pending')
        })
    })

    it('rejects a verified-status claim', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-verified', status: 'verified' })]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await decide(router, 'c-verified', 'rejected')
            assert.strictEqual(response.status, 200)
            assert.strictEqual(rows[0].status, 'rejected')
        })
    })

    it('404s an already-approved claim (terminal states stay immutable)', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-done', status: 'approved' })]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await decide(router, 'c-done', 'approved')
            assert.strictEqual(response.status, 404)
            assert.strictEqual(rows[0].status, 'approved')
        })
    })

    it('refuses a decision that is not approved or rejected', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-pending', status: 'pending' })]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await decide(router, 'c-pending', 'maybe')
            assert.strictEqual(response.status, 400)
            assert.strictEqual(rows[0].status, 'pending')
        })
    })

    it('refuses an unauthenticated write', async () => {
        await withFixtures(async () => {
            const rows = [claim({ claimId: 'c-pending', status: 'pending' })]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await router.request('/admin/claims/c-pending', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ decision: 'approved' }),
            })
            assert.strictEqual(response.status, 401)
            assert.strictEqual(rows[0].status, 'pending')
        })
    })
})

describe('GET /api/admin/claims?status=awaiting (R2-67 scope fix)', () => {
    it('returns pending + verified only, totalling exactly the stats pending count', async () => {
        await withFixtures(async () => {
            const rows = [
                claim({ claimId: 'p1', status: 'pending' }),
                claim({ claimId: 'v1', status: 'verified' }),
                claim({ claimId: 'v2', status: 'verified' }),
                claim({ claimId: 'a1', status: 'approved', reviewedAt: new Date('2026-12-02T00:00:00.000Z') }),
                claim({ claimId: 'r1', status: 'rejected' }),
            ]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const headers = { origin: 'https://whyknot.live', cookie: await adminCookie() }

            const statsRes = await router.request('/admin/claims?stats=1', { headers })
            const stats = ((await statsRes.json()) as { stats: Row }).stats

            const awaitingRes = await router.request('/admin/claims?status=awaiting&page=1&limit=50', { headers })
            assert.strictEqual(awaitingRes.status, 200)
            const awaiting = (await awaitingRes.json()) as { ok: boolean; data: Row[]; pagination: Row }
            assert.strictEqual(awaiting.ok, true)
            // Default-view total must equal the "All awaiting review" stat:
            // the same CLAIM_REVIEWABLE_STATUSES set drives both counts.
            assert.strictEqual(awaiting.pagination.total, stats.pending, 'awaiting total == stats.pending (no contradiction on one screen)')
            assert.deepStrictEqual(awaiting.data.map((d) => d.claimId).sort(), ['p1', 'v1', 'v2'])
        })
    })

    it('keeps exact status scopes exact (status=pending excludes verified)', async () => {
        await withFixtures(async () => {
            const rows = [
                claim({ claimId: 'p1', status: 'pending' }),
                claim({ claimId: 'v1', status: 'verified' }),
            ]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await router.request('/admin/claims?status=pending&page=1&limit=50', {
                headers: { origin: 'https://whyknot.live', cookie: await adminCookie() },
            })
            const body = (await response.json()) as { data: Row[]; pagination: Row }
            assert.strictEqual(body.pagination.total, 1)
            assert.deepStrictEqual(body.data.map((d) => d.claimId), ['p1'])
        })
    })
})

describe('GET /api/admin/claims?stats=1', () => {
    it('counts verified-status claims in the awaiting-review pending field', async () => {
        await withFixtures(async () => {
            const rows = [
                claim({ claimId: 'p1', status: 'pending' }),
                claim({ claimId: 'v1', status: 'verified' }),
                claim({ claimId: 'v2', status: 'verified' }),
                claim({ claimId: 'a1', status: 'approved', reviewedAt: new Date('2026-12-02T00:00:00.000Z') }),
            ]
            const router = createAdminClaimsRouter({ db: async () => fakeDb(rows) })
            const response = await router.request('/admin/claims?stats=1', {
                headers: { origin: 'https://whyknot.live', cookie: await adminCookie() },
            })
            assert.strictEqual(response.status, 200)
            const body = (await response.json()) as { ok: boolean; stats: Row }
            assert.strictEqual(body.ok, true)
            // `pending` is JSON-compat naming for awaiting-review: pending + token-verified.
            assert.strictEqual(body.stats.pending, 3)
            assert.strictEqual(body.stats.approved, 1)
            assert.strictEqual(body.stats.medianReviewTimeMs, 86400000)
        })
    })
})
