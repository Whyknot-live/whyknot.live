import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import bcrypt from 'bcrypt'
import { sign } from 'hono/jwt'
import { resetLocalRateLimiter } from '../middleware/security'
import {
    createAdminRouter,
    type AdminDb,
    type AdminNewsletterEmailInput,
} from '../routes/admin'

type Row = Record<string, unknown>

const TEST_PASSWORD = 'super-secret-admin-pass'
const TEST_PEPPER = 'env-pepper-value'
const HASH_NO_PEPPER = bcrypt.hashSync(TEST_PASSWORD, 4)
const HASH_WITH_PEPPER = bcrypt.hashSync(`${TEST_PASSWORD}${TEST_PEPPER}`, 4)
const JWT_SECRET = 'fixture-only-secret-at-least-32-characters'
const FIXED_NOW = new Date('2026-12-15T12:00:00.000Z')

const BASE_ENV: Record<string, string | undefined> = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_admin_route_fixture',
    ADMIN_PASSWORD_HASH: HASH_NO_PEPPER,
    ADMIN_PASSWORD_PEPPER: undefined,
    ADMIN_JWT_SECRET: JWT_SECRET,
    USE_REDIS_RATE_LIMIT: undefined,
    REDIS_URL: undefined,
    NODE_ENV: 'test',
}

async function withEnv(
    overrides: Record<string, string | undefined>,
    run: () => Promise<void>
): Promise<void> {
    const merged: Record<string, string | undefined> = { ...BASE_ENV, ...overrides }
    const saved = new Map(Object.keys(merged).map((key) => [key, process.env[key]]))
    for (const [key, value] of Object.entries(merged)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
    try {
        await run()
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

async function makeCookie(options: {
    sub?: string
    expOffsetSeconds?: number
    secret?: string
} = {}): Promise<string> {
    const token = await sign(
        {
            sub: options.sub ?? 'admin',
            exp: Math.floor(Date.now() / 1000) + (options.expOffsetSeconds ?? 600),
        },
        options.secret ?? JWT_SECRET
    )
    return `adminToken=${token}`
}

function matches(row: Row, filter: Row = {}): boolean {
    return Object.entries(filter).every(([key, cond]) => {
        if (key === '$or') {
            return Array.isArray(cond) && cond.some((part) => matches(row, part as Row))
        }
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
            const c = cond as Row
            if ('$regex' in c) {
                return new RegExp(
                    String(c.$regex),
                    typeof c.$options === 'string' ? c.$options : ''
                ).test(String(row[key] ?? ''))
            }
            if ('$gte' in c || '$gt' in c || '$lt' in c) {
                const rv = row[key] instanceof Date ? (row[key] as Date).getTime() : Number(row[key])
                if ('$gte' in c) {
                    const cv = c.$gte instanceof Date ? (c.$gte as Date).getTime() : Number(c.$gte)
                    if (rv < cv) return false
                }
                if ('$gt' in c) {
                    const cv = c.$gt instanceof Date ? (c.$gt as Date).getTime() : Number(c.$gt)
                    if (rv <= cv) return false
                }
                if ('$lt' in c) {
                    const cv = c.$lt instanceof Date ? (c.$lt as Date).getTime() : Number(c.$lt)
                    if (rv >= cv) return false
                }
                return true
            }
            return false
        }
        if (Array.isArray(row[key])) {
            return (row[key] as unknown[]).includes(cond)
        }
        return row[key] === cond
    })
}

function sortRows(rows: Row[], order: Record<string, 1 | -1>): Row[] {
    const entries = Object.entries(order)
    return rows.slice().sort((a, b) => {
        for (const [field, dir] of entries) {
            const av = a[field] instanceof Date ? (a[field] as Date).getTime() : String(a[field] ?? '')
            const bv = b[field] instanceof Date ? (b[field] as Date).getTime() : String(b[field] ?? '')
            if (av < bv) return -1 * dir
            if (av > bv) return 1 * dir
        }
        return 0
    })
}

interface FakeAdminDb extends AdminDb {
    collections: Record<string, Row[]>
    seenFilters: Array<{ collection: string; filter?: Row }>
    insertedMany: Array<{ collection: string; docs: Row[] }>
    updates: Array<{ collection: string; filter: Row; update: Row; options?: Row }>
}

function createFakeDb(options: {
    collections?: Record<string, Row[]>
    interestAggregation?: Array<{ _id: string; count: number }>
    failCollection?: string
} = {}): FakeAdminDb {
    const collections: Record<string, Row[]> = {
        waitlist: [],
        submissions: [],
        newsletter_subscribers: [],
        newsletter_sends: [],
        newsletter_unsubscribes: [],
        newsletter_issues: [],
        ...(options.collections ?? {}),
    }
    const seenFilters: FakeAdminDb['seenFilters'] = []
    const insertedMany: FakeAdminDb['insertedMany'] = []
    const updates: FakeAdminDb['updates'] = []

    return {
        collections,
        seenFilters,
        insertedMany,
        updates,
        collection: (name: string) => {
            const ensureNotFailing = () => {
                if (options.failCollection === name) {
                    throw new Error(`Forced error on ${name}`)
                }
            }
            const getRows = () => {
                if (!collections[name]) collections[name] = []
                return collections[name]
            }
            return {
                findOne: async (filter) => {
                    ensureNotFailing()
                    seenFilters.push({ collection: name, filter })
                    return getRows().find((row) => matches(row, filter)) ?? null
                },
                countDocuments: async (filter) => {
                    ensureNotFailing()
                    seenFilters.push({ collection: name, filter })
                    return getRows().filter((row) => matches(row, filter)).length
                },
                find: (filter) => {
                    ensureNotFailing()
                    seenFilters.push({ collection: name, filter })
                    const filtered = getRows().filter((row) => matches(row, filter))
                    return {
                        sort: (order) => {
                            const sorted = sortRows(filtered, order)
                            return {
                                skip: (n: number) => ({
                                    limit: (m: number) => ({
                                        toArray: async () => sorted.slice(n, n + m),
                                    }),
                                }),
                                limit: (m: number) => ({
                                    toArray: async () => sorted.slice(0, m),
                                }),
                            }
                        },
                        toArray: async () => filtered.slice(),
                    }
                },
                aggregate: <T,>() => ({
                    toArray: async () => {
                        ensureNotFailing()
                        return (options.interestAggregation ?? []) as unknown as T[]
                    },
                }),
                updateOne: async (filter, update, updateOptions) => {
                    ensureNotFailing()
                    updates.push({ collection: name, filter, update, options: updateOptions })
                    const rows = getRows()
                    const existing = rows.find((r) => matches(r, filter))
                    if (!existing) {
                        if (updateOptions?.upsert) {
                            // The real store's unique index: one record per issue and reader.
                            if (name === 'newsletter_sends' && rows.some((r) => r.issueSlug === filter.issueSlug && r.email === filter.email)) {
                                throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
                            }
                            rows.push({
                                ...Object.fromEntries(Object.entries(filter).filter(([key]) => !key.startsWith('$'))),
                                ...((update.$set as Row | undefined) ?? {}),
                            })
                            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
                        }
                        return { matchedCount: 0, modifiedCount: 0 }
                    }
                    Object.assign(existing, (update.$set as Row | undefined) ?? {})
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                createIndex: async () => 'ok',
                insertMany: async (docs) => {
                    ensureNotFailing()
                    insertedMany.push({ collection: name, docs })
                    getRows().push(...docs)
                    return { insertedCount: docs.length }
                },
            }
        },
    }
}

function validNewsletterPayload() {
    return {
        rising: [
            { name: 'R1', tagline: 'Tag 1', url: 'https://r1.example' },
            { name: 'R2', tagline: 'Tag 2', url: 'https://r2.example' },
            { name: 'R3', tagline: 'Tag 3', url: 'https://r3.example' },
            { name: 'R4', tagline: 'Tag 4', url: 'https://r4.example' },
            { name: 'R5', tagline: 'Tag 5', url: 'https://r5.example' },
        ],
        deals: [
            { name: 'D1', tagline: 'Deal 1', url: 'https://d1.example' },
            { name: 'D2', tagline: 'Deal 2', url: 'https://d2.example' },
            { name: 'D3', tagline: 'Deal 3', url: 'https://d3.example' },
        ],
        underdog: { name: 'U1', tagline: 'Underdog 1', url: 'https://u1.example' },
    }
}

async function postNewsletter(
    router: ReturnType<typeof createAdminRouter>,
    path: 'preview' | 'send',
    cookie: string,
    body: unknown,
): Promise<Response> {
    return router.request(`/admin/newsletter/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
        body: JSON.stringify(body),
    })
}

describe('Admin auth guards (verifyAdminToken negative controls)', () => {
    it('rejects missing, malformed, expired, wrong-secret, and non-admin cookies with 401 across protected routes', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb()
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })

            const expired = await makeCookie({ expOffsetSeconds: -60 })
            const wrongSub = await makeCookie({ sub: 'maker' })
            const wrongSecret = await makeCookie({ secret: 'other-secret-at-least-32-characters-long' })

            const badCases: Array<{ label: string; cookie?: string; expectedError: string }> = [
                { label: 'missing cookie', cookie: undefined, expectedError: 'unauthorized' },
                { label: 'malformed token', cookie: 'adminToken=not-a-jwt', expectedError: 'invalid_token' },
                { label: 'expired token', cookie: expired, expectedError: 'token_expired' },
                { label: 'wrong subject', cookie: wrongSub, expectedError: 'unauthorized' },
                { label: 'wrong secret', cookie: wrongSecret, expectedError: 'invalid_token' },
            ]

            for (const { label, cookie, expectedError } of badCases) {
                const headers: Record<string, string> = cookie ? { cookie } : {}
                const res = await router.request('/admin/verify', { headers })
                assert.equal(res.status, 401, `expected 401 for ${label}`)
                assert.deepEqual(await res.json(), { error: expectedError })
            }

            // Spot-check every protected endpoint rejects unauthenticated requests with 401
            const protectedRequests: Array<[string, RequestInit?]> = [
                ['/admin/waitlist'],
                ['/admin/stats'],
                ['/admin/verify'],
                ['/admin/logout', { method: 'POST' }],
                ['/admin/submissions'],
                ['/admin/submissions/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approved' }) }],
                ['/admin/newsletter/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(validNewsletterPayload()) }],
                ['/admin/newsletter/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(validNewsletterPayload()) }],
            ]
            for (const [path, init] of protectedRequests) {
                const res = await router.request(path, init)
                assert.equal(res.status, 401, `${path} must reject unauthenticated requests`)
            }
        })
    })
})

describe('POST /admin/login', () => {
    it('validates input, checks bcrypt password (with and without pepper), and sets HttpOnly cookie attributes', async () => {
        await withEnv({}, async () => {
            const router = createAdminRouter({ db: async () => createFakeDb(), now: () => FIXED_NOW })

            const badReq = await router.request('/admin/login', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ password: '' }),
            })
            assert.equal(badReq.status, 400)
            assert.deepEqual(await badReq.json(), { error: 'invalid_request' })

            const wrongPass = await router.request('/admin/login', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ password: 'wrong-password' }),
            })
            assert.equal(wrongPass.status, 401)
            assert.deepEqual(await wrongPass.json(), { error: 'invalid_credentials' })

            const okRes = await router.request('/admin/login', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ password: TEST_PASSWORD }),
            })
            assert.equal(okRes.status, 200)
            assert.deepEqual(await okRes.json(), { ok: true, expiresIn: 86400 })

            const setCookieHeader = okRes.headers.get('set-cookie') ?? ''
            assert.match(setCookieHeader, /^adminToken=[^;]+/)
            assert.match(setCookieHeader, /HttpOnly/i)
            assert.match(setCookieHeader, /Path=\//i)
            assert.match(setCookieHeader, /Max-Age=86400/i)
            assert.match(setCookieHeader, /SameSite=Strict/i)
            assert.doesNotMatch(setCookieHeader, /;\s*Secure/i)
        })

        // Production mode with pepper: SameSite=None and Secure
        await withEnv(
            {
                NODE_ENV: 'production',
                ADMIN_PASSWORD_HASH: HASH_WITH_PEPPER,
                ADMIN_PASSWORD_PEPPER: TEST_PEPPER,
            },
            async () => {
                const router = createAdminRouter({ db: async () => createFakeDb() })
                const res = await router.request('/admin/login', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ password: TEST_PASSWORD }),
                })
                assert.equal(res.status, 200)
                const setCookieHeader = res.headers.get('set-cookie') ?? ''
                assert.match(setCookieHeader, /SameSite=None/i)
                assert.match(setCookieHeader, /;\s*Secure/i)

                // Issued cookie must pass verifyAdminToken on /admin/verify
                const cookiePair = setCookieHeader.split(';')[0]
                const verifyRes = await router.request('/admin/verify', {
                    headers: { cookie: cookiePair },
                })
                assert.equal(verifyRes.status, 200)
                assert.deepEqual(await verifyRes.json(), { ok: true, valid: true })
            }
        )
    })

    it('enforces Redis login rate limiting with 429 and X-RateLimit headers (negative control)', async () => {
        await withEnv(
            { USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://127.0.0.1:6379' },
            async () => {
                const resetAt = FIXED_NOW.getTime() + 120_000
                const router = createAdminRouter({
                    db: async () => createFakeDb(),
                    now: () => FIXED_NOW,
                    redisRateLimit: async () => ({
                        allowed: false,
                        remaining: 0,
                        resetAt,
                    }),
                })

                const res = await router.request('/admin/login', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ password: TEST_PASSWORD }),
                })
                assert.equal(res.status, 429)
                assert.equal(res.headers.get('X-RateLimit-Limit'), '5')
                assert.equal(res.headers.get('X-RateLimit-Remaining'), '0')
                assert.equal(res.headers.get('X-RateLimit-Reset'), String(resetAt))
                const body = (await res.json()) as { error: string; retryAfter: number }
                assert.equal(body.error, 'rate_limited')
                assert.equal(body.retryAfter, 120)
            }
        )
    })

    for (const [label, env] of [
        ['Redis is off', {}],
        ['Redis is failing', { USE_REDIS_RATE_LIMIT: '1', REDIS_URL: 'redis://127.0.0.1:6379' }],
    ] as const) {
        it(`refuses the sixth password guess when ${label}, and opens again after 15 minutes`, async () => {
            await withEnv(env, async () => {
                resetLocalRateLimiter()
                let clock = FIXED_NOW.getTime()
                const router = createAdminRouter({
                    db: async () => createFakeDb(),
                    now: () => new Date(clock),
                    redisRateLimit: async () => { throw new Error('redis down') },
                })
                const guess = (password: string) => router.request('/admin/login', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ password }),
                })
                try {
                    for (let n = 0; n < 5; n += 1) assert.equal((await guess('wrong-password')).status, 401)
                    const refused = await guess(TEST_PASSWORD)
                    assert.equal(refused.status, 429)
                    assert.equal(((await refused.json()) as { retryAfter: number }).retryAfter, 900)

                    clock += 900_001
                    assert.equal((await guess(TEST_PASSWORD)).status, 200)
                } finally {
                    resetLocalRateLimiter()
                }
            })
        })
    }
})

describe('GET /admin/waitlist', () => {
    it('supports JSON paging, regex-escaped search, interest filtering, and CSV export', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({
                collections: {
                    waitlist: [
                        {
                            email: 'a+b.c@example.com',
                            interests: ['launches', 'deals'],
                            createdAt: new Date('2026-12-14T10:00:00.000Z'),
                        },
                        {
                            email: 'zoe@example.com',
                            interests: ['launches'],
                            createdAt: new Date('2026-12-15T10:00:00.000Z'),
                        },
                        {
                            email: 'quoted"user@example.com',
                            interests: ['deals'],
                            createdAt: new Date('2026-12-13T10:00:00.000Z'),
                        },
                    ],
                },
            })
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })
            const cookie = await makeCookie()

            // JSON paging + sort
            const pageRes = await router.request('/admin/waitlist?page=1&limit=2&sort=email&order=asc', {
                headers: { cookie },
            })
            assert.equal(pageRes.status, 200)
            const pageBody = (await pageRes.json()) as {
                ok: boolean
                data: Row[]
                pagination: { page: number; limit: number; total: number; pages: number }
                filters: { sort: string; order: string }
            }
            assert.equal(pageBody.ok, true)
            assert.equal(pageBody.data.length, 2)
            assert.deepEqual(pageBody.pagination, { page: 1, limit: 2, total: 3, pages: 2 })
            assert.equal(pageBody.filters.sort, 'email')
            assert.equal(pageBody.filters.order, 'asc')

            // Regex metacharacters in search are escaped safely
            const searchRes = await router.request(
                `/admin/waitlist?search=${encodeURIComponent('a+b.c')}&interest=deals`,
                { headers: { cookie } }
            )
            assert.equal(searchRes.status, 200)
            const searchBody = (await searchRes.json()) as { data: Row[]; pagination: { total: number } }
            assert.equal(searchBody.pagination.total, 1)
            assert.equal(searchBody.data[0].email, 'a+b.c@example.com')

            const lastFilter = db.seenFilters[db.seenFilters.length - 1]?.filter
            assert.deepEqual(lastFilter, {
                email: { $regex: 'a\\+b\\.c', $options: 'i' },
                interests: 'deals',
            })

            // CSV export with BOM, Content-Disposition, and escaped quotes
            const csvRes = await router.request('/admin/waitlist?format=csv', {
                headers: { cookie },
            })
            assert.equal(csvRes.status, 200)
            assert.equal(csvRes.headers.get('content-type'), 'text/csv; charset=utf-8')
            assert.equal(
                csvRes.headers.get('content-disposition'),
                'attachment; filename="waitlist-2026-12-15.csv"'
            )
            // The mark is checked in the bytes: text() drops it, as the Fetch standard says.
            const bytes = new Uint8Array(await csvRes.arrayBuffer())
            assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf])
            const csv = new TextDecoder().decode(bytes)
            assert.ok(csv.startsWith('"Position","Email","Interests","Joined"'))
            assert.ok(csv.includes('"quoted""user@example.com"'))
            assert.ok(csv.includes('"launches; deals"'))
        })
    })
})

describe('GET /admin/stats', () => {
    it('returns total, 24h, 7d counts and interest distribution', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({
                collections: {
                    waitlist: [
                        { email: 'recent@example.com', createdAt: new Date('2026-12-15T06:00:00.000Z') },
                        { email: 'week@example.com', createdAt: new Date('2026-12-11T06:00:00.000Z') },
                        { email: 'old@example.com', createdAt: new Date('2026-11-01T06:00:00.000Z') },
                    ],
                },
                interestAggregation: [
                    { _id: 'launches', count: 2 },
                    { _id: 'deals', count: 1 },
                ],
            })
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })

            const res = await router.request('/admin/stats', {
                headers: { origin: 'https://whyknot.live', cookie: await makeCookie() },
            })
            assert.equal(res.status, 200)
            assert.deepEqual(await res.json(), {
                ok: true,
                stats: {
                    total: 3,
                    last24h: 1,
                    last7days: 2,
                    interests: [
                        { name: 'launches', count: 2 },
                        { name: 'deals', count: 1 },
                    ],
                },
            })
        })
    })
})

describe('GET /admin/check, GET /admin/verify, POST /admin/logout', () => {
    it('reports authentication status gracefully on /admin/check without returning 401', async () => {
        await withEnv({}, async () => {
            const router = createAdminRouter({ db: async () => createFakeDb(), now: () => FIXED_NOW })

            const unauth = await router.request('/admin/check')
            assert.equal(unauth.status, 200)
            assert.deepEqual(await unauth.json(), { ok: true, authenticated: false })

            const wrongSub = await router.request('/admin/check', {
                headers: { cookie: await makeCookie({ sub: 'user' }) },
            })
            assert.equal(wrongSub.status, 200)
            assert.deepEqual(await wrongSub.json(), { ok: true, authenticated: false })

            const expired = await router.request('/admin/check', {
                headers: { cookie: await makeCookie({ expOffsetSeconds: -120 }) },
            })
            assert.equal(expired.status, 200)
            assert.deepEqual(await expired.json(), { ok: true, authenticated: false })

            const valid = await router.request('/admin/check', {
                headers: { origin: 'https://whyknot.live', cookie: await makeCookie() },
            })
            assert.equal(valid.status, 200)
            assert.deepEqual(await valid.json(), { ok: true, authenticated: true })
        })
    })

    it('verifies token on /admin/verify and clears cookie on /admin/logout', async () => {
        await withEnv({}, async () => {
            const router = createAdminRouter({ db: async () => createFakeDb(), now: () => FIXED_NOW })
            const cookie = await makeCookie()

            const verifyRes = await router.request('/admin/verify', { headers: { cookie } })
            assert.equal(verifyRes.status, 200)
            assert.deepEqual(await verifyRes.json(), { ok: true, valid: true })

            const logoutRes = await router.request('/admin/logout', {
                method: 'POST',
                headers: { origin: 'https://whyknot.live', cookie },
            })
            assert.equal(logoutRes.status, 200)
            assert.deepEqual(await logoutRes.json(), { ok: true })
            const setCookieHeader = logoutRes.headers.get('set-cookie') ?? ''
            assert.match(setCookieHeader, /adminToken=;/i)
            assert.match(setCookieHeader, /Max-Age=0/i)
        })
    })
})

describe('GET /admin/submissions and POST /admin/submissions/:slug', () => {
    it('lists paged submissions with optional status filter and queued count', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({
                collections: {
                    submissions: [
                        { slug: 's1', name: 'S1', url: 'https://s1.example', status: 'queued', createdAt: new Date('2026-12-15T01:00:00Z') },
                        { slug: 's2', name: 'S2', url: 'https://s2.example', status: 'approved', createdAt: new Date('2026-12-14T01:00:00Z') },
                        { slug: 's3', name: 'S3', url: 'https://s3.example', status: 'queued', createdAt: new Date('2026-12-13T01:00:00Z') },
                    ],
                },
            })
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })

            const res = await router.request('/admin/submissions?status=queued&page=1&limit=1', {
                headers: { origin: 'https://whyknot.live', cookie: await makeCookie() },
            })
            assert.equal(res.status, 200)
            const body = (await res.json()) as {
                ok: boolean
                data: Row[]
                pagination: { page: number; limit: number; total: number; pages: number }
                queued: number
            }
            assert.equal(body.ok, true)
            assert.equal(body.data.length, 1)
            assert.equal(body.data[0].slug, 's1')
            assert.deepEqual(body.pagination, { page: 1, limit: 1, total: 2, pages: 2 })
            assert.equal(body.queued, 2)
            const stats = await router.request('/admin/submissions?stats=1', {
                headers: { origin: 'https://whyknot.live', cookie: await makeCookie() },
            })
            assert.deepEqual(await stats.json(), { ok: true, statusCounts: { queued: 2, approved: 1, changes_requested: 0, rejected: 0 } })

        })
    })

    it('gives unvoted approvals a future Monday and keeps votes or an existing approval put', async () => {
        await withEnv({}, async () => {
            const today = FIXED_NOW.toISOString().slice(0, 10)
            const rows: Row[] = [
                { slug: 'late', status: 'queued', slotDate: '2020-01-01' },
                { slug: 'today', status: 'queued', slotDate: today },
                { slug: 'off-monday', status: 'queued', slotDate: '2099-01-01' },
                { slug: 'future-monday', status: 'queued', slotDate: '2099-01-05' },
                { slug: 'voted', status: 'changes_requested', slotDate: '2020-01-01', votes: 3 },
                { slug: 'live', status: 'approved', slotDate: '2020-01-01' },
            ]
            const db = createFakeDb({ collections: { submissions: rows } })
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })
            for (const { slug } of rows) {
                const res = await router.request(`/admin/submissions/${slug}`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await makeCookie() },
                    body: JSON.stringify({ decision: 'approved' }),
                })
                assert.equal(res.status, 200)
            }
            const { nextMonday } = await import('../utils/vote-rules')
            const next = nextMonday(FIXED_NOW).toISOString().slice(0, 10)
            assert.deepEqual(
                db.collections.submissions.map((row) => row.slotDate),
                [next, next, '2099-01-05', '2099-01-05', '2020-01-01', '2020-01-01'],
            )
        })
    })

    it('a rejected pitch takes its address back when approved, unless somebody else has it by now', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({ collections: { submissions: [
                { slug: 'first', status: 'rejected', urlNormalized: 'https://one.example#released:first', releasedUrl: 'https://one.example', slotDate: '2099-01-05' },
            ] } })
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })
            const cookie = await makeCookie()
            const approve = () => router.request('/admin/submissions/first', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
                body: JSON.stringify({ decision: 'approved' }),
            })
            const collection = db.collection
            db.collection = ((name: string) => ({ ...collection(name), updateOne: async () => { throw Object.assign(new Error('E11000'), { code: 11000 }) } })) as typeof collection
            const taken = await approve()
            assert.deepEqual([taken.status, await taken.json(), db.collections.submissions[0].status], [409, { error: 'address_taken' }, 'rejected'])
            db.collection = collection
            assert.equal((await approve()).status, 200)
            assert.deepEqual([db.collections.submissions[0].status, db.collections.submissions[0].urlNormalized], ['approved', 'https://one.example'])
        })
    })

    it('updates submission status on review, rejects invalid decisions, and returns 404 for unknown slug', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({
                collections: {
                    submissions: [
                        { slug: 'launch-one', name: 'Launch One', url: 'https://one.example', status: 'queued' },
                    ],
                },
            })
            const router = createAdminRouter({ db: async () => db, now: () => FIXED_NOW })
            const cookie = await makeCookie()

            const badDecision = await router.request('/admin/submissions/launch-one', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
                body: JSON.stringify({ decision: 'maybe' }),
            })
            assert.equal(badDecision.status, 400)
            assert.deepEqual(await badDecision.json(), { error: 'invalid_request' })

            const changes = await router.request('/admin/submissions/launch-one', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
                body: JSON.stringify({ decision: 'changes_requested', reason: 'Add screenshots' }),
            })
            assert.equal(changes.status, 200)
            assert.deepEqual(await changes.json(), { ok: true, status: 'changes_requested' })
            assert.equal(db.collections.submissions[0].status, 'changes_requested')
            assert.equal(db.collections.submissions[0].reviewReason, 'Add screenshots')
            assert.deepEqual(db.collections.submissions[0].reviewedAt, FIXED_NOW)

            const missing = await router.request('/admin/submissions/no-such-slug', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
                body: JSON.stringify({ decision: 'approved' }),
            })
            assert.equal(missing.status, 404)
            assert.deepEqual(await missing.json(), { error: 'not_found' })
        })
    })
})

describe('POST /admin/newsletter/preview and POST /admin/newsletter/send', () => {
    it('renders HTML and text preview for valid 5-3-1 content and rejects malformed payloads', async () => {
        await withEnv({}, async () => {
            const router = createAdminRouter({ db: async () => createFakeDb(), now: () => FIXED_NOW })
            const cookie = await makeCookie()

            const bad = await router.request('/admin/newsletter/preview', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
                body: JSON.stringify({ rising: [], deals: [], underdog: {} }),
            })
            assert.equal(bad.status, 400)
            assert.deepEqual(await bad.json(), { error: 'invalid_request' })

            const ok = await router.request('/admin/newsletter/preview', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie },
                body: JSON.stringify(validNewsletterPayload()),
            })
            assert.equal(ok.status, 200)
            const body = (await ok.json()) as { ok: boolean; html: string; text: string }
            assert.equal(body.ok, true)
            assert.ok(body.html.includes('R1'))
            assert.ok(body.text.includes('U1'))
        })
    })

    it('sends only to confirmed subscribers, logs attempts, and publishes issue archive', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({
                collections: {
                    newsletter_subscribers: [
                        { email: 'confirmed1@example.com', status: 'confirmed', unsubscribeToken: 'tok-1' },
                        { email: 'confirmed2@example.com', status: 'confirmed', unsubscribeToken: 'tok-2' },
                        { email: 'pending@example.com', status: 'pending', unsubscribeToken: 'tok-p' },
                        { email: 'unsub@example.com', status: 'unsubscribed', unsubscribeToken: 'tok-u' },
                    ],
                },
            })
            const sentEmails: AdminNewsletterEmailInput[] = []
            const router = createAdminRouter({
                db: async () => db,
                now: () => FIXED_NOW,
                siteBase: () => 'https://www.whyknot.live',
                sendNewsletterEmail: async (input) => {
                    sentEmails.push(input)
                    return { ok: input.to !== 'confirmed2@example.com' }
                },
            })

            const res = await router.request('/admin/newsletter/send', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await makeCookie() },
                body: JSON.stringify({
                    ...validNewsletterPayload(),
                    meta: { number: 7, slug: 'issue-7', date: '2026-12-15' },
                }),
            })
            assert.equal(res.status, 200)
            assert.deepEqual(await res.json(), {
                ok: true,
                recipients: 2,
                sent: 1,
                failed: 1,
                skipped: 0,
                unsure: 0,
                sponsor: false,
            })

            // Only confirmed subscribers received emails
            assert.deepEqual(
                sentEmails.map((m) => m.to),
                ['confirmed1@example.com', 'confirmed2@example.com']
            )
            // Attempts recorded in newsletter_sends
            assert.equal(db.collections.newsletter_sends.length, 2)
            assert.equal(db.collections.newsletter_sends[0].status, 'sent')
            assert.equal(db.collections.newsletter_sends[1].status, 'failed')
            // Archive published to newsletter_issues
            assert.equal(db.collections.newsletter_issues.length, 1)
            assert.equal(db.collections.newsletter_issues[0].slug, 'issue-7')

            // The same issue again: only the reader whose letter failed is tried again.
            const again = await router.request('/admin/newsletter/send', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await makeCookie() },
                body: JSON.stringify({ ...validNewsletterPayload(), meta: { number: 7, slug: 'issue-7', date: '2026-12-15' } }),
            })
            assert.equal(again.status, 200)
            assert.deepEqual(sentEmails.slice(2).map((m) => m.to), ['confirmed2@example.com'])
            assert.equal(db.collections.newsletter_sends.length, 2)
        })
    })

    it('refuses script schemes and credentials in every newsletter link position', async () => {
        await withEnv({}, async () => {
            const router = createAdminRouter({ db: async () => createFakeDb(), now: () => FIXED_NOW })
            const cookie = await makeCookie()
            type Payload = ReturnType<typeof validNewsletterPayload>
            const poison: Array<(body: Payload) => void> = [
                (body) => { body.rising[0].url = 'javascript:alert(1)' },
                (body) => { body.deals[0].url = 'https://editor:secret@example.com/' },
                (body) => { body.underdog.url = 'https://editor@example.com/' },
            ]
            for (const path of ['preview', 'send'] as const) {
                for (const change of poison) {
                    const body = validNewsletterPayload()
                    change(body)
                    const response = await postNewsletter(router, path, cookie, body)
                    assert.equal(response.status, 400, `${path} accepted a dangerous newsletter URL`)
                }
            }
            const sponsored = await postNewsletter(router, 'send', cookie, {
                ...validNewsletterPayload(),
                sponsor: { name: 'Sponsor', tagline: 'A paid slot', url: 'javascript:alert(1)', sponsored: true },
            })
            assert.equal(sponsored.status, 400)
        })
    })

    it('reuses tomorrow\'s slug by content fingerprint so the hundred first readers are not mailed twice', async () => {
        await withEnv({}, async () => {
            const subscribers = Array.from({ length: 101 }, (_, index) => ({
                email: `reader-${index + 1}@example.com`,
                status: 'confirmed',
                unsubscribeToken: `token-${index + 1}`,
            }))
            const db = createFakeDb({ collections: { newsletter_subscribers: subscribers } })
            let clock = FIXED_NOW
            const sent: AdminNewsletterEmailInput[] = []
            const router = createAdminRouter({
                db: async () => db,
                now: () => clock,
                sendNewsletterEmail: async (input) => { sent.push(input); return { ok: true } },
            })
            const cookie = await makeCookie()
            const first = await postNewsletter(router, 'send', cookie, {
                ...validNewsletterPayload(),
                meta: { date: '2026-12-15' },
            })
            assert.deepEqual(await first.json(), { ok: true, recipients: 101, sent: 100, failed: 0, skipped: 1, unsure: 0, sponsor: false })
            const slug = String(db.collections.newsletter_sends[0].issueSlug)
            const fingerprint = String(db.collections.newsletter_sends[0].fingerprint)
            assert.match(fingerprint, /^[a-f0-9]{64}$/)

            clock = new Date(FIXED_NOW.getTime() + 24 * 60 * 60 * 1000)
            const second = await postNewsletter(router, 'send', cookie, {
                ...validNewsletterPayload(),
                meta: { date: '2026-12-16' },
            })
            assert.deepEqual(await second.json(), { ok: true, recipients: 101, sent: 1, failed: 0, skipped: 0, unsure: 0, sponsor: false })
            assert.deepEqual(sent.slice(100).map((input) => input.to), ['reader-101@example.com'])
            assert.equal(new Set(sent.map((input) => input.to)).size, 101, 'no reader received the continued issue twice')
            assert.equal(db.collections.newsletter_sends.length, 101)
            assert.ok(db.collections.newsletter_sends.every((row) => row.issueSlug === slug && row.fingerprint === fingerprint))
        })
    })

    it('retries a recent crashed letter with the same Resend key but reports an old crash unsure', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({ collections: {
                newsletter_subscribers: [
                    { email: 'stale@example.com', status: 'confirmed', unsubscribeToken: 'tok-stale' },
                    { email: 'fresh@example.com', status: 'confirmed', unsubscribeToken: 'tok-fresh' },
                    { email: 'ancient@example.com', status: 'confirmed', unsubscribeToken: 'tok-ancient' },
                ],
                newsletter_sends: [
                    { issueSlug: 'issue-crash', email: 'stale@example.com', status: 'sending', sentAt: new Date(FIXED_NOW.getTime() - 11 * 60_000) },
                    { issueSlug: 'issue-crash', email: 'ancient@example.com', status: 'sending', sentAt: new Date(FIXED_NOW.getTime() - 23 * 60 * 60_000 - 1) },
                ],
            } })
            const sent: AdminNewsletterEmailInput[] = []
            const router = createAdminRouter({
                db: async () => db,
                now: () => FIXED_NOW,
                sendNewsletterEmail: async (input) => { sent.push(input); return { ok: true } },
            })
            const response = await postNewsletter(router, 'send', await makeCookie(), {
                ...validNewsletterPayload(),
                meta: { slug: 'issue-crash', number: 9, date: '2026-12-15' },
            })
            assert.deepEqual(await response.json(), { ok: true, recipients: 3, sent: 2, failed: 0, skipped: 0, unsure: 1, sponsor: false })
            assert.deepEqual(sent.map((input) => input.to), ['fresh@example.com', 'stale@example.com'])
            assert.equal(sent.find((input) => input.to === 'stale@example.com')?.idempotencyKey, 'issue-crash:tok-stale')
            assert.equal(db.collections.newsletter_sends.find((row) => row.email === 'ancient@example.com')?.status, 'sending')
            const fingerprint = db.collections.newsletter_sends.find((row) => row.email === 'fresh@example.com')?.fingerprint
            assert.match(String(fingerprint), /^[a-f0-9]{64}$/)
            assert.equal(db.collections.newsletter_sends.find((row) => row.email === 'stale@example.com')?.fingerprint, fingerprint)
        })
    })

    it('tries every never-mailed reader before an earlier failure can spend the daily cap', async () => {
        await withEnv({}, async () => {
            const subscribers = [
                { email: 'failed@example.com', status: 'confirmed', unsubscribeToken: 'tok-failed' },
                ...Array.from({ length: 100 }, (_, index) => ({ email: `new-${index}@example.com`, status: 'confirmed', unsubscribeToken: `tok-new-${index}` })),
            ]
            const db = createFakeDb({ collections: {
                newsletter_subscribers: subscribers,
                newsletter_sends: [{ issueSlug: 'issue-order', email: 'failed@example.com', status: 'failed', sentAt: new Date(FIXED_NOW.getTime() - 60_000) }],
            } })
            const sent: string[] = []
            const router = createAdminRouter({
                db: async () => db,
                now: () => FIXED_NOW,
                sendNewsletterEmail: async (input) => { sent.push(input.to); return { ok: true } },
            })
            const response = await postNewsletter(router, 'send', await makeCookie(), {
                ...validNewsletterPayload(),
                meta: { slug: 'issue-order', number: 10, date: '2026-12-15' },
            })
            const body = await response.json() as { sent: number; skipped: number; unsure: number }
            assert.equal(body.sent, 100)
            assert.equal(body.skipped, 1)
            assert.equal(body.unsure, 0)
            assert.equal(sent.length, 100)
            assert.ok(!sent.includes('failed@example.com'))
            assert.equal(new Set(sent).size, 100)
            assert.ok(sent.every((email) => email.startsWith('new-')))
        })
    })

    it('skips a reader who has a suppression mark even when their stale row still says confirmed', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({ collections: {
                newsletter_subscribers: [{ email: 'left@example.com', status: 'confirmed', unsubscribeToken: 'tok-left' }],
                newsletter_unsubscribes: [{ emailHash: 'tok-left' }],
            } })
            let providerCalls = 0
            const router = createAdminRouter({
                db: async () => db,
                now: () => FIXED_NOW,
                sendNewsletterEmail: async () => { providerCalls += 1; return { ok: true } },
            })
            const response = await postNewsletter(router, 'send', await makeCookie(), {
                ...validNewsletterPayload(),
                meta: { slug: 'issue-suppression', number: 11, date: '2026-12-15' },
            })
            assert.deepEqual(await response.json(), { ok: true, recipients: 1, sent: 0, failed: 0, skipped: 1, unsure: 0, sponsor: false })
            assert.equal(providerCalls, 0)
            assert.equal(db.collections.newsletter_sends[0].status, 'skipped')
        })
    })

    it('skips writing newsletter_sends and newsletter_issues when there are zero confirmed recipients', async () => {
        await withEnv({}, async () => {
            const db = createFakeDb({
                collections: {
                    newsletter_subscribers: [
                        { email: 'pending@example.com', status: 'pending', unsubscribeToken: 'tok-p' },
                        { email: 'unsub@example.com', status: 'unsubscribed', unsubscribeToken: 'tok-u' },
                    ],
                },
            })
            const sentEmails: AdminNewsletterEmailInput[] = []
            const router = createAdminRouter({
                db: async () => db,
                now: () => FIXED_NOW,
                sendNewsletterEmail: async (input) => {
                    sentEmails.push(input)
                    return { ok: true }
                },
            })

            const res = await router.request('/admin/newsletter/send', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await makeCookie() },
                body: JSON.stringify({
                    ...validNewsletterPayload(),
                    meta: { number: 8, slug: 'issue-8', date: '2026-12-15' },
                }),
            })
            assert.equal(res.status, 200)
            assert.deepEqual(await res.json(), {
                ok: true,
                recipients: 0,
                sent: 0,
                failed: 0,
                skipped: 0,
                unsure: 0,
                sponsor: false,
            })
            assert.equal(sentEmails.length, 0)
            assert.equal(db.insertedMany.length, 0)
            assert.equal(db.updates.length, 0)
            assert.equal(db.collections.newsletter_issues.length, 0)
        })
    })
})
