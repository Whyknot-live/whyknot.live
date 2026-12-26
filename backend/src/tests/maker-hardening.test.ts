import { after, before, beforeEach, describe, it } from 'node:test'
import { resetLocalRateLimiter } from '../utils/rate-limit'
import { ObjectId } from 'mongodb'
import assert from 'node:assert'
import { saleWords } from '../utils/sale-words'
import { sign } from 'hono/jwt'
import { createMakerAuthRouter, type MakerAuthDeps } from '../routes/maker-auth'
import { createSubmitRouter } from '../routes/submit'
import { createVotesRouter } from '../routes/votes'
import { createReviewsRouter } from '../routes/reviews'
import { createCommentsRouter } from '../routes/comments'
import { createSponsorRouter } from '../routes/sponsor'
import { claimStartCaps, inboxMailCap, mailCaps } from '../utils/maker-limits'
import { createClaimRouter } from '../routes/claim'
import { createAdminClaimsRouter } from '../routes/admin-claims'
import { MAKER_SESSION_AUDIENCE, signMakerAuthSession, signMakerSession } from '../utils/maker-session'

const SECRET = 'maker_hardening_test_secret_at_least_32'
const START = new Date('2026-12-10T12:00:00.000Z')

type Row = Record<string, any>

// The claim route reads the environment for its rate limit.
const ENV = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_maker_hardening_test',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: SECRET,
    // So a test can say which visitor is asking.
    TRUST_PROXY_FORWARDED: '1',
}
const saved = new Map(Object.keys(ENV).map((key) => [key, process.env[key]]))
before(() => {
    Object.assign(process.env, ENV)
})
after(() => {
    for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
})

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, cond]) => {
        if (key === '$or') return (cond as Row[]).some((branch) => matches(row, branch))
        const val = row[key]
        if (cond instanceof ObjectId) return String(val) === String(cond)
        if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
            if ('$gt' in cond) return val > cond.$gt
            if ('$gte' in cond) return val >= cond.$gte
            if ('$lte' in cond) return val <= cond.$lte
            if ('$lt' in cond) return val < cond.$lt
            if ('$in' in cond) return cond.$in.includes(val)
            if ('$exists' in cond) return (val !== undefined) === cond.$exists
            if ('$regex' in cond) return typeof val === 'string' && new RegExp(cond.$regex, cond.$options ?? '').test(val)
        }
        return val === cond
    })
}

const UNIQUE: Record<string, string[]> = {
    makers: ['normalizedHandle', 'email'],
    maker_mail_slots: ['key'],
}

function duplicate(): Error {
    return Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
}

function world(seed: Record<string, Row[]> = {}, options: { brokenIndexes?: boolean | ((name: string, keys: Row) => boolean); failMakerInsert?: boolean; duringCheck?: () => void } = {}) {
    const stores: Record<string, Row[]> = {}
    for (const [name, rows] of Object.entries(seed)) stores[name] = rows.map((row) => ({ ...row }))
    const indexes: Array<{ name: string; keys: Row; options?: Row }> = []
    let clock = START
    const clash = (name: string, doc: Row) =>
        (UNIQUE[name] ?? []).some((key) => (stores[name] ?? []).some((row) => row[key] === doc[key]))

    const db: any = {
        collection(name: string) {
            const rows = (stores[name] ??= [])
            const found = (filter: Row) => rows.filter((row) => matches(row, filter))
            const cursor = (list: Row[]): any => ({
                sort: (order: Row = {}) => {
                    const [[field, direction] = ['createdAt', 0]] = Object.entries<number>(order)
                    return cursor([...list].sort((a, b) => (Number(a[field]) - Number(b[field])) * direction))
                },
                skip: (n: number) => cursor(list.slice(n)),
                limit: (n: number) => cursor(list.slice(0, n)),
                project: () => cursor(list),
                toArray: async () => list,
            })
            return {
                findOne: async (filter: Row) => found(filter)[0] ?? null,
                find: (filter: Row = {}) => cursor(found(filter)),
                countDocuments: async (filter: Row = {}) => found(filter).length,
                aggregate: () => ({ toArray: async () => [] }),
                createIndex: async (keys: Row, opts?: Row) => {
                    const broken = typeof options.brokenIndexes === 'function'
                        ? options.brokenIndexes(name, keys)
                        : options.brokenIndexes && name.startsWith('maker')
                    if (broken) throw new Error('index build failed')
                    indexes.push({ name, keys, options: opts })
                },
                insertOne: async (doc: Row) => {
                    if (options.failMakerInsert && name === 'makers') throw new Error('account store unavailable')
                    if (clash(name, doc)) throw duplicate()
                    rows.push({ ...doc })
                    return { acknowledged: true }
                },
                updateOne: async (filter: Row, update: Row, opts?: { upsert?: boolean }) => {
                    let row = found(filter)[0]
                    if (!row) {
                        if (!opts?.upsert) return { matchedCount: 0, modifiedCount: 0 }
                        const equal = Object.fromEntries(Object.entries(filter).filter(([, v]) => typeof v !== 'object'))
                        if (clash(name, equal)) throw duplicate()
                        rows.push((row = equal))
                    }
                    Object.assign(row, update.$set)
                    for (const [key, n] of Object.entries<number>(update.$inc ?? {})) row[key] = Number(row[key] ?? 0) + n
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                deleteOne: async () => ({ deletedCount: 0 }),
            }
        },
    }

    const mail: Array<{ to: string; url?: string; notice?: string }> = []
    const claimMail: string[] = []
    const authDeps = {
        db: async () => db,
        secret: () => SECRET,
        now: () => clock,
        sendMagicLink: async (to: string, url: string) => {
            mail.push({ to, url })
            return { ok: true }
        },
        sendNotice: async (to: string, notice: string) => {
            mail.push({ to, notice })
            return { ok: true }
        },
    }
    const auth = createMakerAuthRouter(authDeps as unknown as MakerAuthDeps)
    const submit = createSubmitRouter({ db: async () => db, secret: () => SECRET })
    const votes = createVotesRouter({ db: async () => db, secret: () => SECRET, now: () => clock })
    const claim = createClaimRouter({
        db: async () => db,
        secret: () => SECRET,
        sendEmail: async (to: string) => {
            claimMail.push(to)
            return { ok: true }
        },
        runCheck: async () => {
            options.duringCheck?.()
            return { ok: true, detail: 'found' }
        },
    })
    const reviews = createReviewsRouter({ db: async () => db, secret: () => SECRET, now: () => clock })
    const comments = createCommentsRouter({ db: async () => db, secret: () => SECRET })
    const sponsor = createSponsorRouter({
        db: async () => db,
        secret: () => SECRET,
        paymentsConfigured: () => true,
        createRazorpayOrder: async () => ({ id: 'order_1', amount: 1, currency: 'INR' }),
        now: () => clock,
        rateLimitKeyPrefix: `hardening-${Math.random()}`,
    })
    const admin = createAdminClaimsRouter({
        db: async () => db,
        verifyAdminToken: (async (_c: unknown, next: () => Promise<void>) => next()) as never,
    })

    const post = async (router: { request: (...a: any[]) => any }, path: string, body: unknown, token?: string, visitor?: string) => {
        const res = await router.request(path, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                ...(visitor ? { 'CF-Connecting-IP': visitor } : {}),
            },
            body: JSON.stringify(body),
        })
        return { status: res.status as number, body: (await res.json()) as Row }
    }
    let listing = 0
    // The real admin check, for the tests about who may write.
    const guardedAdmin = createAdminClaimsRouter({ db: async () => db })
    const send = async (router: { request: (...a: any[]) => any }, path: string, method: string, token: string, body?: unknown) => {
        const res = await router.request(path, {
            method,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            ...(body ? { body: JSON.stringify(body) } : {}),
        })
        return { status: res.status as number, body: (await res.json().catch(() => ({}))) as Row }
    }
    /** The whole sign-in: ask, then press the link if one was sent. The sign-in, or nothing. */
    const tokenFor = async (email: string, handle: string, listingKeys: string[] = []) => {
        const before = mail.length
        await post(auth, '/auth/maker/request', { email, makerHandle: handle, listingKeys })
        const url = mail[before]?.url
        if (!url) return ''
        const res = await post(auth, '/auth/maker/verify', { token: tokenIn(url) })
        return res.status === 200 ? String(res.body.token) : ''
    }
    return {
        db,
        stores,
        tokenFor,
        signIn: async (email: string, handle: string, listingKeys: string[] = []) =>
            Boolean(await tokenFor(email, handle, listingKeys)),
        claimFrom: (visitor: string, makerHandle: string, ownerEmail: string) =>
            post(claim, '/claim/start', { makerHandle, ownerEmail, domain: 'mine.example', method: 'dns' }, undefined, visitor),
        check: (claimId: string, claimToken: string) => post(claim, '/claim/check', { claimId, claimToken }),
        withdraw: (id: string) => post(admin, `/admin/claims/${id}/withdraw`, {}),
        rejectGroup: (id: string, claimIds: string[]) => post(admin, `/admin/claims/${id}/reject-group`, { claimIds }),
        adminClaims: async () => ((await (await admin.request('/admin/claims')).json()) as { data: Row[] }).data,
        view: (slug: string, key: string) => send(submit, `/submissions/${slug}`, 'GET', key),
        edit: (slug: string, key: string) => send(submit, `/submissions/${slug}`, 'PATCH', key, { name: 'Edited' }),
        sponsorOrder: (slug: string, key: string) =>
            send(sponsor, '/sponsor/order', 'POST', key, {
                slot: 'launch-boost',
                agreed: saleWords('launch-boost').boxes,
                date: '2026-12-20',
                email: 'ada@example.com',
                url: `https://whyknot.live/launches/${slug}`,
            }),
        review: (token: string, body = 'A review long enough to be accepted by the store.') =>
            send(reviews, '/sites/acme.test/reviews', 'POST', token, { rating: 4, body }),
        reply: (id: string, token: string, body = 'A reply long enough to be accepted by the store.') =>
            send(reviews, `/sites/acme.test/reviews/${id}/replies`, 'POST', token, { body }),
        comment: (token: string) =>
            send(comments, '/launches/first/comments', 'POST', token, { body: 'A comment on this launch.' }),
        guardedAssign: async (origin: string | null) => {
            const token = await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 }, SECRET)
            const res = await guardedAdmin.request('/admin/makers', {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain',
                    cookie: `adminToken=${token}`,
                    ...(origin ? { origin } : {}),
                },
                body: JSON.stringify({ handle: 'alice', email: 'mallory@example.com', replace: true }),
            })
            return res.status
        },
        askFrom: (visitor: string, email: string, makerHandle: string) =>
            post(auth, '/auth/maker/request', { email, makerHandle, listingKeys: [] }, undefined, visitor),
        indexes,
        mail,
        claimMail,
        admin,
        later(ms: number) {
            clock = new Date(clock.getTime() + ms)
        },
        ask: (email: string, makerHandle?: string, listingKeys: string[] = []) =>
            post(auth, '/auth/maker/request', { email, makerHandle, listingKeys }),
        verify: (token: string) => post(auth, '/auth/maker/verify', { token }),
        signOutAll: (token: string) => post(auth, '/auth/maker/signout-all', {}, token),
        submit: (makerHandle: string, token?: string) => {
            listing += 1
            return post(submit, '/submit', {
                url: `https://listing-${listing}.example`,
                name: `Listing ${listing}`,
                tagline: 'A listing',
                makerHandle,
            }, token)
        },
        // On somebody else's launch that is open today: a maker cannot vote for their own.
        vote: (token: string) => {
            const launches = (stores.submissions ??= [])
            if (!launches.some((row) => row.slug === 'neighbour')) {
                launches.push({ slug: 'neighbour', makerHandle: 'neighbour', status: 'approved', slotDate: clock.toISOString().slice(0, 10) })
            }
            return post(votes, '/launches/neighbour/vote', {}, token)
        },
        claim: (makerHandle: string, ownerEmail: string, token?: string) =>
            post(claim, '/claim/start', { makerHandle, ownerEmail, domain: 'mine.example', method: 'dns' }, token),
        decide: (id: string, body: unknown) => post(admin, `/admin/claims/${id}`, body),
        assign: (body: unknown) => post(admin, '/admin/makers', body),
    }
}

const tokenIn = (url?: string) => new URLSearchParams(new URL(url ?? 'http://x').hash.slice(1)).get('token') ?? ''

const ALICE = {
    makerId: 'maker-alice',
    handle: 'alice',
    normalizedHandle: 'alice',
    email: 'alice@example.com',
}
const LISTING = {
    slug: 'first',
    makerHandle: 'alice',
    status: 'approved',
    url: 'https://alice.example',
    urlNormalized: 'https://alice.example',
    createdAt: START,
}
const claimRow = (over: Row = {}): Row => ({
    claimId: 'c1',
    makerHandle: 'bob',
    domain: 'bob.example',
    status: 'verified',
    ownerEmail: 'bob@example.com',
    createdAt: START,
    ...over,
})
const session = (over: Partial<{ makerId: string; makerHandle: string; email: string }> = {}) =>
    signMakerAuthSession({ makerId: 'maker-alice', makerHandle: 'alice', email: 'alice@example.com', ...over }, SECRET)

// One limiter serves every route, so each case starts with no counted requests.
beforeEach(resetLocalRateLimiter)

describe('a claim awaiting approval', () => {
    it('opens the account for nobody, its own email included', async () => {
        const w = world({ claims: [claimRow()] })
        assert.strictEqual(await w.signIn('mallory@example.com', 'bob'), false)
        assert.strictEqual(await w.signIn('bob@example.com', 'bob'), false)
    })

    it('cannot be approved over an account held by another email', async () => {
        const w = world({
            claims: [claimRow({ makerHandle: 'alice', domain: 'alice.example' })],
            makers: [{ ...ALICE, email: 'mallory@example.com' }],
        })
        const res = await w.decide('c1', { decision: 'approved', override: true })
        assert.strictEqual(res.status, 409)
        assert.strictEqual(w.stores.claims[0].status, 'verified')
    })
})

describe('a claim over a handle with listings on other domains', () => {
    const seed = () => ({
        claims: [claimRow({ makerHandle: 'alice', domain: 'mallory.example' })],
        submissions: [LISTING],
    })

    it('is shown to the admin and needs an explicit override', async () => {
        const w = world(seed())
        const list = (await (await w.admin.request('/admin/claims')).json()) as { data: Row[] }
        assert.deepStrictEqual(list.data[0].otherListings, ['alice.example'])
        const refused = await w.decide('c1', { decision: 'approved' })
        assert.strictEqual(refused.status, 409)
        assert.strictEqual(refused.body.error, 'handle_has_listings')
        assert.strictEqual(w.stores.claims[0].status, 'verified')
        assert.strictEqual((await w.decide('c1', { decision: 'approved', override: true })).status, 200)
    })

    // Negative control: the maker's own domain is not a warning.
    it('approves without a warning when the listings are on the claimed domain', async () => {
        const w = world({ claims: [claimRow({ makerHandle: 'alice', domain: 'alice.example' })], submissions: [LISTING] })
        assert.strictEqual((await w.decide('c1', { decision: 'approved' })).status, 200)
    })
})

describe('publishing under a handle', () => {
    it('is refused when the handle has an account and its owner is not signed in', async () => {
        const w = world({ makers: [ALICE] })
        const res = await w.submit('Alice')
        assert.strictEqual(res.status, 403)
        assert.strictEqual(w.stores.submissions?.length ?? 0, 0)
    })

    it('is flagged for the admin when the handle was not proven', async () => {
        const w = world({ submissions: [LISTING] })
        await w.submit('alice')
        assert.strictEqual(w.stores.submissions[1].handleUnproven, true)
        await w.submit('someone-new')
        assert.strictEqual(w.stores.submissions[2].handleUnproven, undefined)
    })

    it('gives the signed-in owner a key, and nobody else signed in', async () => {
        const w = world({
            makers: [ALICE, { ...ALICE, makerId: 'maker-eve', normalizedHandle: 'eve', email: 'eve@example.com' }],
            submissions: [{ ...LISTING, slug: 'z', makerHandle: 'carol', urlNormalized: 'https://z.example' }],
        })
        const owner = await w.submit('alice', await session())
        assert.ok(owner.body.editToken)
        const eve = await session({ makerId: 'maker-eve', makerHandle: 'eve', email: 'eve@example.com' })
        const other = await w.submit('carol', eve)
        assert.strictEqual(other.status, 201)
        assert.strictEqual(other.body.editToken, undefined)
    })

    it('saves nothing when a sign-in was sent and is not valid', async () => {
        const w = world()
        const res = await w.submit('alice', 'not-a-sign-in')
        assert.strictEqual(res.status, 401)
        assert.strictEqual(w.stores.submissions?.length ?? 0, 0)
    })

    it('uses the same handle rule as sign-in', async () => {
        const w = world()
        for (const handle of ['jane.doe', 'Jane Doe', 'аlice']) {
            assert.strictEqual((await w.submit(handle)).status, 400, handle)
        }
    })

})

describe('makers who were here before sign-in', () => {
    it('can prove a first listing with an expired key', async () => {
        const w = world({ submissions: [LISTING] })
        const expired = await sign(
            { aud: MAKER_SESSION_AUDIENCE, slug: 'first', makerHandle: 'alice', exp: 1_000_000_000 },
            SECRET,
        )
        await w.ask('alice@example.com', 'alice', [expired])
        assert.ok(w.mail[0].url)
    })

    it('can be given their handle by the admin, and the old owner is signed out', async () => {
        const w = world({
            makers: [{ ...ALICE, email: 'mallory@example.com' }],
            submissions: [LISTING],
        })
        const stolen = await session({ email: 'mallory@example.com' })
        assert.strictEqual((await w.assign({ handle: 'alice', email: 'alice@example.com' })).status, 409)
        const moved = await w.assign({ handle: 'alice', email: 'alice@example.com', replace: true })
        assert.strictEqual(moved.status, 200)
        assert.strictEqual((await w.vote(stolen)).status, 401)
        await w.ask('alice@example.com')
        assert.ok(w.mail[0].url)
        assert.strictEqual((await w.assign({ handle: 'jane.doe', email: 'jane@example.com' })).status, 200)
    })
})

describe('asking does not tell who has an account', () => {
    it('answers every address the same way', async () => {
        const answers = []
        for (const [email, handle] of [
            ['alice@example.com', undefined],
            ['nobody@example.com', undefined],
            ['mallory@example.com', 'alice'],
            ['new@example.com', 'fresh'],
        ] as const) {
            const w = world({ makers: [ALICE] })
            answers.push(await w.ask(email, handle))
            assert.strictEqual(w.mail.length, 1, email)
        }
        for (const answer of answers) assert.deepStrictEqual(answer, { status: 200, body: { ok: true, emailSent: true } })
    })

    it('asks for a sign-in before claiming a handle that has an account, right email or wrong', async () => {
        const w = world({ makers: [ALICE] })
        const right = await w.claim('alice', 'alice@example.com')
        const wrong = await w.claim('alice', 'guess@example.com')
        assert.deepStrictEqual(right, wrong)
        assert.strictEqual(right.status, 403)
        assert.strictEqual(right.body.error, 'sign_in_required')
    })

    it('refuses a signed-in claim made with a different email', async () => {
        const w = world({ makers: [ALICE] })
        const res = await w.claim('alice', 'other@example.com', await session())
        assert.strictEqual(res.status, 403)
        assert.strictEqual(w.stores.claims?.length ?? 0, 0)
    })
})

describe('sending limits', () => {
    it('sends one mail when several requests arrive at once', async () => {
        const w = world()
        await Promise.all([1, 2, 3, 4].map(() => w.ask('a@example.com', 'fresh')))
        assert.strictEqual(w.mail.length, 1)
    })

    it('caps one inbox at five mails a day', async () => {
        const w = world()
        for (let i = 0; i < 5; i += 1) {
            assert.strictEqual((await w.ask('a@example.com', 'fresh')).status, 200, String(i))
            w.later(61_000)
        }
        assert.strictEqual((await w.ask('a@example.com', 'fresh')).status, 429)
        assert.strictEqual(w.mail.length, 5)
    })

    it('caps all sign-in mail at sixty a day', async () => {
        const w = world()
        for (let i = 0; i < 61; i += 1) {
            await w.ask(`a${i}@example.com`, `fresh${i}`)
            w.later(61_000)
        }
        assert.strictEqual(w.mail.length, 60)
    })

    it('refuses the eleventh request a minute from one address, without blocking link use', async () => {
        const w = world()
        for (let i = 0; i < 10; i += 1) await w.ask(`b${i}@example.com`, `fresh${i}`)
        assert.strictEqual((await w.ask('b10@example.com', 'fresh10')).status, 429)
        assert.strictEqual((await w.verify(tokenIn(w.mail[0].url))).status, 200)
    })
})

describe('the account and the link', () => {
    it('refuses sign-in when the unique indexes cannot be built', async () => {
        const w = world({}, { brokenIndexes: true })
        assert.strictEqual((await w.ask('a@example.com', 'fresh')).status, 503)
        assert.strictEqual((await w.verify('a'.repeat(64))).status, 503)
        assert.strictEqual(w.mail.length, 0)
    })

    it('still builds the mail-cap fences when a sign-in index fails', async () => {
        const w = world({}, { brokenIndexes: (name, keys) => name === 'maker_login_challenges' && keys.tokenHash === 1 })
        assert.strictEqual((await w.ask('a@example.com', 'fresh')).status, 503)
        assert.ok(w.indexes.some((index) => index.name === 'maker_mail_slots' && index.keys.key === 1))
        assert.strictEqual(w.mail.length, 0)
    })

    it('asks for unique handles, emails and mail slots', async () => {
        const w = world()
        await w.ask('a@example.com', 'fresh')
        const unique = w.indexes.filter((i) => i.options?.unique).map((i) => `${i.name}:${Object.keys(i.keys)}`)
        for (const wanted of ['makers:normalizedHandle', 'makers:email', 'maker_mail_slots:key']) {
            assert.ok(unique.includes(wanted), wanted)
        }
        const expiring = w.indexes.filter((i) => i.options?.expireAfterSeconds === 0).map((i) => i.name)
        assert.ok(expiring.includes('maker_mail_slots'), 'mail slots must expire')
    })

    it('checks ownership again when the link is used', async () => {
        const w = world()
        await w.ask('mallory@example.com', 'bob')
        w.stores.claims = [claimRow({ status: 'approved' })]
        assert.strictEqual((await w.verify(tokenIn(w.mail[0].url))).status, 409)
        assert.strictEqual(w.stores.makers?.length ?? 0, 0)
    })

    it('spends a link once even when it is used twice at the same moment', async () => {
        const w = world({ makers: [ALICE] })
        await w.ask('alice@example.com')
        const token = tokenIn(w.mail[0].url)
        const results = await Promise.all([w.verify(token), w.verify(token)])
        assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 401])
    })

    it('can be signed out on every device', async () => {
        const w = world({ makers: [ALICE], submissions: [LISTING] })
        const held = await session()
        assert.strictEqual((await w.vote(held)).status, 200)
        assert.strictEqual((await w.signOutAll(held)).status, 200)
        assert.strictEqual((await w.vote(held)).status, 401)
        await w.ask('alice@example.com')
        const fresh = await w.verify(tokenIn(w.mail[0].url))
        assert.strictEqual((await w.vote(fresh.body.token)).status, 200)
    })

    // Negative control: a listing key is still not a sign-in.
    it('does not accept a listing key to sign out', async () => {
        const w = world({ makers: [ALICE] })
        const key = await signMakerSession({ slug: 'first', makerHandle: 'alice' }, SECRET)
        assert.strictEqual((await w.signOutAll(key)).status, 401)
    })
})

describe('a stranger claiming a handle that has listings', () => {
    const seed = () => ({
        claims: [claimRow({ makerHandle: 'alice', domain: 'mallory.example', ownerEmail: 'mallory@example.com' })],
        submissions: [LISTING],
    })

    it('does not stop the maker who holds the first listing key', async () => {
        const w = world(seed())
        const key = await signMakerSession({ slug: 'first', makerHandle: 'alice' }, SECRET)
        await w.ask('alice@example.com', 'alice', [key])
        assert.ok(w.mail[0].url)
    })

    // The claim alone still opens nothing.
    it('does not open the account for the claimant without the key', async () => {
        const w = world(seed())
        await w.ask('mallory@example.com', 'alice')
        assert.strictEqual(w.mail[0].url, undefined)
    })
})

describe('a listing saved without a key', () => {
    it('is not the proof a later sign-in asks for', async () => {
        const w = world({
            submissions: [
                { ...LISTING, slug: 'planted', handleUnproven: true, createdAt: new Date('2026-01-01') },
                LISTING,
            ],
        })
        const key = await signMakerSession({ slug: 'first', makerHandle: 'alice' }, SECRET)
        await w.ask('alice@example.com', 'alice', [key])
        assert.ok(w.mail[0].url)
    })
})

describe('an admin write', () => {
    it('is refused from another website or with no origin', async () => {
        const w = world({ makers: [ALICE] })
        assert.strictEqual(await w.guardedAssign('https://evil.example'), 403)
        assert.strictEqual(await w.guardedAssign(null), 403)
        assert.strictEqual(w.stores.makers[0].email, 'alice@example.com')
    })

    it('is accepted from the site itself', async () => {
        const w = world({ makers: [ALICE] })
        assert.strictEqual(await w.guardedAssign('https://whyknot.live'), 200)
    })

    it('keeps the replaced email and the date', async () => {
        const w = world({ makers: [ALICE] })
        await w.assign({ handle: 'alice', email: 'new@example.com', replace: true })
        await w.assign({ handle: 'alice', email: 'newer@example.com', replace: true })
        const history = w.stores.makers[0].previousOwners as Row[]
        assert.deepStrictEqual(history.map((owner) => owner.email), ['alice@example.com', 'new@example.com'])
        assert.ok(history.every((owner) => owner.replacedAt instanceof Date))
    })
})

describe('one visitor', () => {
    it('cannot use up a maker’s sign-in mails for the day', async () => {
        const w = world()
        for (let i = 0; i < 5; i += 1) {
            await w.askFrom('203.0.113.9', 'victim@example.com', 'fresh')
            w.later(61_000)
        }
        assert.strictEqual((await w.askFrom('198.51.100.4', 'victim@example.com', 'fresh')).status, 200)
    })

    it('cannot use up the day’s sign-in mail for everyone', async () => {
        const w = world()
        for (let i = 0; i < 20; i += 1) {
            await w.askFrom('203.0.113.9', `v${i}@example.com`, `fresh${i}`)
            w.later(61_000)
        }
        assert.strictEqual(w.mail.length, 10)
        assert.strictEqual((await w.askFrom('198.51.100.4', 'someone@example.com', 'other')).status, 200)
        // The visitor's address is never stored as written.
        assert.ok(!JSON.stringify(w.stores.maker_mail_slots).includes('203.0.113.9'))
    })
})

describe('the admin origin list', () => {
    it('never lets a write through without an origin, however the setting is typed', async () => {
        const saved = process.env.CORS_ORIGIN
        try {
            for (const value of ['', ',https://whyknot.live', 'https://whyknot.live, ']) {
                process.env.CORS_ORIGIN = value
                const w = world({ makers: [ALICE] })
                assert.strictEqual(await w.guardedAssign(null), 403, JSON.stringify(value))
            }
        } finally {
            if (saved === undefined) delete process.env.CORS_ORIGIN
            else process.env.CORS_ORIGIN = saved
        }
    })
})

describe('visitor limits', () => {
    it('counts an IPv6 network as one visitor', async () => {
        const w = world()
        for (const last of ['1', '2', '3']) {
            await w.askFrom(`2001:db8:1:2::${last}`, 'victim@example.com', 'fresh')
            w.later(61_000)
        }
        assert.strictEqual((await w.askFrom('2001:0db8:0001:0002:ffff::9', 'victim@example.com', 'fresh')).status, 429)
        assert.strictEqual((await w.askFrom('2001:db8:1:3::1', 'victim@example.com', 'fresh')).status, 200)
    })

    it('does not count a request the one-minute wait refused', async () => {
        const w = world()
        const ask = () => w.askFrom('203.0.113.9', 'a@example.com', 'fresh')
        assert.strictEqual((await ask()).status, 200)
        assert.strictEqual((await ask()).status, 429)
        assert.strictEqual((await ask()).status, 429)
        for (const attempt of [2, 3]) {
            w.later(61_000)
            assert.strictEqual((await ask()).status, 200, String(attempt))
        }
        w.later(61_000)
        assert.strictEqual((await ask()).status, 429)
    })
})

// The signed table. Numbers in the names are the reviewer's list of tests that must exist.
const SECOND = { ...LISTING, slug: 'second', url: 'https://other.example', urlNormalized: 'https://other.example', createdAt: new Date(START.getTime() + 1000) }
const keyFor = (slug: string, makerHandle = 'alice') => signMakerSession({ slug, makerHandle }, SECRET)
const approved = (over: Row = {}): Row =>
    claimRow({ status: 'approved', reviewedAt: START, lastPassAt: START, ...over })

describe('1. every cell of the table', () => {
    type Who = 'claimant' | 'stranger' | 'keyHolder' | 'allKeys'
    const everyone: Who[] = ['claimant', 'stranger', 'keyHolder', 'allKeys']
    const first = (status: string) => ({ ...LISTING, status })
    const listings: Record<string, Row[]> = {
        none: [],
        keyless: [{ ...LISTING, slug: 'keyless', handleUnproven: true }],
        queued: [first('queued')],
        'changes requested': [first('changes_requested')],
        approved: [first('approved')],
        rejected: [first('rejected')],
        disputed: [first('approved'), SECOND],
    }
    const claims = ['none', 'pending', 'failed', 'rejected', 'verified', 'approved']
    const expected = (held: string, claim: string): Who[] => {
        if (claim === 'approved') return ['claimant']
        if (held === 'none') return claim === 'verified' ? [] : everyone
        if (held === 'keyless' || held === 'rejected') return []
        return held === 'disputed' ? ['allKeys'] : ['keyHolder', 'allKeys']
    }

    for (const held of Object.keys(listings)) {
        for (const claim of claims) {
            it(`listings ${held}, claim ${claim}`, async () => {
                const keys: Record<Who, string[]> = {
                    claimant: [],
                    stranger: [await keyFor('keyless')],
                    keyHolder: [await keyFor('first')],
                    allKeys: [await keyFor('first'), await keyFor('second')],
                }
                const opened: Who[] = []
                for (const who of everyone) {
                    const w = world({
                        submissions: listings[held],
                        claims: claim === 'none' ? [] : [claimRow({ makerHandle: 'alice', ownerEmail: 'claimant@example.com', status: claim })],
                    })
                    const done = await w.signIn(`${who}@example.com`, 'alice', keys[who])
                    assert.strictEqual(w.stores.makers?.length ?? 0, done ? 1 : 0, who)
                    if (done) opened.push(who)
                }
                assert.deepStrictEqual(opened, expected(held, claim))
            })
        }
    }
})

describe('2. two verified claimants', () => {
    for (const order of [['ann', 'mal'], ['mal', 'ann']]) {
        it(`neither opens, and approving one rejects the other (${order.join(' then ')})`, async () => {
            const w = world({
                claims: order.map((name) => claimRow({ claimId: name, ownerEmail: `${name}@example.com`, domain: `${name}.example` })),
            })
            for (const name of order) assert.strictEqual(await w.signIn(`${name}@example.com`, 'bob'), false)
            const listed = (await w.adminClaims()).find((row) => row.claimId === 'ann')
            assert.deepStrictEqual(listed?.rivals.map((rival: Row) => rival.ownerEmail), ['mal@example.com'])
            w.later(61_000)
            assert.strictEqual((await w.decide('ann', { decision: 'approved' })).status, 200)
            assert.strictEqual(w.stores.claims.find((row) => row.claimId === 'mal')?.status, 'rejected')
            assert.strictEqual(await w.signIn('mal@example.com', 'bob'), false)
            w.later(61_000)
            assert.strictEqual(await w.signIn('ann@example.com', 'bob'), true)
        })
    }
})

describe('3. rejected, then claimed and verified again', () => {
    it('stays closed and is shown as rejected before', async () => {
        const w = world({ claims: [claimRow({ claimId: 'old', status: 'rejected' })] })
        const started = await w.claim('bob', 'bob@example.com')
        await w.check(started.body.claimId, started.body.token)
        assert.strictEqual(await w.signIn('bob@example.com', 'bob'), false)
        const listed = (await w.adminClaims()).find((row) => row.claimId === started.body.claimId)
        assert.strictEqual(listed?.rejectedBefore, true)
    })
})

describe('4. a claim that lands between the request and the link press', () => {
    for (const status of ['verified', 'approved']) {
        it(`refuses the stranger once it is ${status}`, async () => {
            const w = world()
            await w.ask('mallory@example.com', 'bob')
            w.stores.claims = [claimRow({ status })]
            assert.strictEqual((await w.verify(tokenIn(w.mail[0].url))).status, 409)
            assert.strictEqual(w.stores.makers?.length ?? 0, 0)
        })
    }
})

describe('5. which claims make a first listing keyless', () => {
    it('not a pending or failed one, but a verified or approved one', async () => {
        for (const [status, keyed] of [['pending', true], ['failed', true], ['verified', false], ['approved', false]] as const) {
            const w = world({ claims: [claimRow({ status })] })
            assert.strictEqual(Boolean((await w.submit('bob')).body.editToken), keyed, status)
        }
    })
})

describe('6. listings on two websites', () => {
    it('need a key for both, until the planted one is rejected', async () => {
        const seed = () => ({ submissions: [LISTING, SECOND] })
        const one = world(seed())
        assert.strictEqual(await one.signIn('alice@example.com', 'alice', [await keyFor('first')]), false)
        const both = world(seed())
        assert.strictEqual(await both.signIn('alice@example.com', 'alice', [await keyFor('first'), await keyFor('second')]), true)
        const cleared = world({ submissions: [LISTING, { ...SECOND, status: 'rejected' }] })
        assert.strictEqual(await cleared.signIn('alice@example.com', 'alice', [await keyFor('first')]), true)
    })
})

describe('7. the oldest listing decides, not the order of approval', () => {
    const later = { ...SECOND, url: LISTING.url, urlNormalized: 'https://alice.example/second' }

    it('keeps a later listing approved first from opening the account', async () => {
        const seed = () => ({ submissions: [{ ...LISTING, status: 'queued' }, later] })
        assert.strictEqual(await world(seed()).signIn('m@example.com', 'alice', [await keyFor('second')]), false)
        assert.strictEqual(await world(seed()).signIn('alice@example.com', 'alice', [await keyFor('first')]), true)
    })
})

describe('8. a listing nobody holds a key for', () => {
    it('is opened only by the admin', async () => {
        const w = world({ submissions: [LISTING] })
        assert.strictEqual(await w.signIn('alice@example.com', 'alice'), false)
        assert.strictEqual((await w.assign({ handle: 'alice', email: 'alice@example.com' })).status, 200)
        w.later(61_000)
        assert.strictEqual(await w.signIn('alice@example.com', 'alice'), true)
    })
})

describe('9. spellings of one handle', () => {
    it('are one handle to submit, claim, approval and sign-in', async () => {
        const w = world({ makers: [ALICE] })
        for (const spelling of ['Alice', '@alice']) assert.strictEqual((await w.submit(spelling)).status, 403, spelling)
        assert.strictEqual((await w.claim('Alice', 'guess@example.com')).body.error, 'sign_in_required')
    })

    it('refuses a second approval under another spelling', async () => {
        const w = world({
            claims: [approved({ claimId: 'a', makerHandle: 'Alice', ownerEmail: 'a@example.com' }),
                claimRow({ claimId: 'b', makerHandle: 'alice', ownerEmail: 'b@example.com' })],
        })
        assert.strictEqual((await w.decide('b', { decision: 'approved' })).status, 409)
    })

    it('opens nothing when two approvals carry different emails', async () => {
        const seed = () => ({
            claims: [approved({ claimId: 'a', makerHandle: 'Alice', ownerEmail: 'a@example.com' }),
                approved({ claimId: 'b', makerHandle: 'alice', ownerEmail: 'b@example.com' })],
        })
        for (const email of ['a@example.com', 'b@example.com']) {
            assert.strictEqual(await world(seed()).signIn(email, 'alice'), false, email)
        }
    })
})

describe('10. approval and finished claims', () => {
    it('refuses to approve a claim that is not verified', async () => {
        const w = world({ claims: [claimRow({ status: 'pending' })] })
        assert.strictEqual((await w.decide('c1', { decision: 'approved' })).status, 409)
        assert.strictEqual(w.stores.claims[0].status, 'pending')
    })

    for (const decided of ['approved', 'rejected']) {
        it(`does not let a slow check undo a claim that was ${decided}`, async () => {
            const claimId = 'a'.repeat(24)
            const w: ReturnType<typeof world> = world(
                { claims: [claimRow({ claimId, status: 'pending', token: 'tok', method: 'dns' })] },
                { duringCheck: () => { w.stores.claims[0].status = decided } },
            )
            const res = await w.check(claimId, 'tok')
            assert.strictEqual(w.stores.claims[0].status, decided)
            assert.strictEqual(res.body.status, decided)
        })
    }
})

describe('11. a handle that moved', () => {
    const queued = { ...LISTING, status: 'queued', createdAt: new Date('2026-12-01') }
    const seed = () => ({
        makers: [ALICE],
        submissions: [queued],
        claims: [approved({ claimId: 'old', makerHandle: 'alice', ownerEmail: 'alice@example.com', makerId: 'maker-alice' })],
    })
    const move = (w: ReturnType<typeof world>) => w.assign({ handle: 'alice', email: 'new@example.com', replace: true })

    it('ends the old sign-in everywhere', async () => {
        const w = world(seed())
        const held = await session()
        assert.strictEqual((await move(w)).status, 200)
        const id = String(new ObjectId())
        for (const [name, answer] of [
            ['vote', await w.vote(held)],
            ['comment', await w.comment(held)],
            ['review', await w.review(held)],
            ['reply', await w.reply(id, held)],
            ['claim', await w.claim('alice', 'alice@example.com', held)],
            ['submit', await w.submit('alice', held)],
        ] as const) {
            assert.strictEqual(answer.status, 401, name)
        }
    })

    it('ends the old listing keys in all four places', async () => {
        const w = world(seed())
        const key = await keyFor('first')
        assert.strictEqual((await w.view('first', key)).status, 200)
        assert.strictEqual((await w.sponsorOrder('first', key)).body.error, 'not_eligible')
        await move(w)
        assert.strictEqual((await w.view('first', key)).status, 404, 'view')
        assert.strictEqual((await w.edit('first', key)).status, 403, 'edit')
        assert.strictEqual((await w.sponsorOrder('first', key)).body.error, 'forbidden', 'sponsor')
        assert.strictEqual(await w.signIn('alice@example.com', 'alice', [key]), false, 'proof')
    })

    it('withdraws the other email’s approval and lets the new owner in', async () => {
        const w = world(seed())
        await move(w)
        assert.strictEqual(w.stores.claims[0].status, 'rejected')
        assert.ok(w.stores.claims[0].withdrawnAt instanceof Date)
        assert.notStrictEqual(w.stores.makers[0].makerId, 'maker-alice')
        assert.strictEqual(await w.signIn('new@example.com', 'alice'), true)
    })
})

describe('the sponsor orders shown when a handle moves', () => {
    it('lists the open ones for that handle and no others', async () => {
        const order = (orderId: string, over: Row = {}): Row =>
            ({ orderId, makerHandle: 'Alice', slot: 'launch-boost', date: '2999-01-01', status: 'paid', ...over })
        const w = world({
            makers: [ALICE],
            slot_orders: [
                order('open'),
                order('unpaid', { status: 'created' }),
                order('past', { date: '2000-01-01' }),
                order('cancelled', { status: 'cancelled' }),
                order('other', { makerHandle: 'alicia' }),
            ],
        })
        const moved = await w.assign({ handle: 'alice', email: 'new@example.com', replace: true })
        assert.deepStrictEqual(moved.body.openSponsorOrders.map((row: Row) => row.orderId), ['open', 'unpaid'])
    })
})

describe('12. giving a handle that has no account', () => {
    it('keeps the old owner’s approval when the new account cannot be stored', async () => {
        const w = world({ claims: [approved({ ownerEmail: 'rival@example.com' })] }, { failMakerInsert: true })
        assert.strictEqual((await w.assign({ handle: 'bob', email: 'bob@example.com' })).status, 500)
        assert.strictEqual(w.stores.claims[0].status, 'approved')
        assert.strictEqual(w.stores.makers?.length ?? 0, 0)
    })
})

describe('13. reviews and replies of a previous owner', () => {
    const mine = (over: Row = {}): Row => ({
        _id: new ObjectId(), slug: 'acme.test', authorHandle: 'alice', authorName: 'alice', authorMakerId: 'maker-alice',
        rating: 5, body: 'The words the first owner wrote here.', status: 'approved', createdAt: START, updatedAt: null, ...over,
    })
    const newOwner = async (w: ReturnType<typeof world>) => {
        await w.assign({ handle: 'alice', email: 'new@example.com', replace: true })
        const token = await w.tokenFor('new@example.com', 'alice')
        assert.ok(token, 'the new owner signs in')
        return token
    }

    it('cannot be overwritten, even by two writes at once', async () => {
        const w = world({ makers: [ALICE], reviews: [mine()] })
        const token = await newOwner(w)
        const results = await Promise.all([w.review(token), w.review(token)])
        assert.deepStrictEqual(results.map((r) => r.status), [403, 403])
        assert.strictEqual(w.stores.reviews[0].body, 'The words the first owner wrote here.')
    })

    it('includes a review with no account id written before the move', async () => {
        const w = world({ makers: [ALICE], reviews: [mine({ authorMakerId: undefined })] })
        const token = await newOwner(w)
        assert.strictEqual((await w.review(token)).status, 403)
    })

    it('keeps a previous owner’s maker reply', async () => {
        const id = new ObjectId()
        const w = world({
            makers: [ALICE],
            reviews: [mine({ _id: id, authorHandle: 'sam' })],
            review_replies: [mine({ reviewId: String(id), body: 'The reply the first owner wrote.' })],
        })
        const token = await newOwner(w)
        w.stores.claims = [approved({ makerHandle: 'alice', domain: 'acme.test', ownerEmail: 'new@example.com', makerId: w.stores.makers[0].makerId })]
        assert.strictEqual((await w.reply(String(id), token)).status, 403)
        assert.strictEqual(w.stores.review_replies[0].body, 'The reply the first owner wrote.')
    })

    // Negative controls: the same two writes by their own author go through.
    it('still lets the owner edit their own', async () => {
        const w = world({ makers: [ALICE], reviews: [mine()] })
        assert.strictEqual((await w.review(await session())).status, 200)
        assert.notStrictEqual(w.stores.reviews[0].body, 'The words the first owner wrote here.')
    })

    it('still lets the owner edit their own maker reply', async () => {
        const id = new ObjectId()
        const w = world({
            makers: [ALICE],
            reviews: [mine({ _id: id, authorHandle: 'sam' })],
            review_replies: [mine({ reviewId: String(id), body: 'The reply the first owner wrote.' })],
            claims: [approved({ makerHandle: 'alice', domain: 'acme.test', ownerEmail: 'alice@example.com', makerId: 'maker-alice' })],
        })
        assert.strictEqual((await w.reply(String(id), await session())).status, 200)
        assert.notStrictEqual(w.stores.review_replies[0].body, 'The reply the first owner wrote.')
    })
})

describe('14. undoing a move', () => {
    it('gives the old owner their account id and reviews back, and revives no sign-in', async () => {
        const words = 'The words the first owner wrote here.'
        const w = world({
            makers: [ALICE],
            submissions: [LISTING],
            reviews: [{ _id: new ObjectId(), slug: 'acme.test', authorHandle: 'alice', authorName: 'alice', authorMakerId: 'maker-alice',
                rating: 5, body: words, status: 'approved', createdAt: START, updatedAt: null }],
        })
        const first = await session()
        await w.assign({ handle: 'alice', email: 'new@example.com', replace: true })
        const between = await w.tokenFor('new@example.com', 'alice')
        assert.strictEqual((await w.vote(between)).status, 200, 'works before the undo')
        await w.assign({ handle: 'alice', email: 'alice@example.com', replace: true })
        assert.strictEqual(w.stores.makers[0].makerId, 'maker-alice')
        assert.strictEqual((await w.vote(first)).status, 401)
        assert.strictEqual((await w.vote(between)).status, 401)
        const returned = await w.tokenFor('alice@example.com', 'alice')
        assert.strictEqual((await w.review(returned)).status, 200)
        assert.notStrictEqual(w.stores.reviews[0].body, words)
    })
})

describe('15. asking for another handle on an open account', () => {
    it('names the held handle only in the mail', async () => {
        const w = world({ makers: [ALICE] })
        const answer = await w.ask('alice@example.com', 'someone-else')
        assert.deepStrictEqual(answer.body, { ok: true, emailSent: true })
        assert.ok(w.mail[0].url?.includes('handle=alice'))
    })
})

describe('16. claim starts', () => {
    it('are capped per visitor without blocking another visitor', async () => {
        const w = world()
        for (let i = 0; i < claimStartCaps().perVisitorPerDay; i += 1) {
            assert.strictEqual((await w.claimFrom('203.0.113.9', `h${i}`, 'a@example.com')).status, 201, String(i))
        }
        assert.strictEqual((await w.claimFrom('203.0.113.9', 'more', 'a@example.com')).status, 429)
        assert.strictEqual((await w.claimFrom('198.51.100.4', 'other', 'b@example.com')).status, 201)
    })

    it('are capped overall', async () => {
        const w = world()
        for (let i = 0; i < claimStartCaps().overallPerDay; i += 1) {
            await w.claimFrom(`198.51.100.${i}`, `h${i}`, 'a@example.com')
        }
        assert.strictEqual((await w.claimFrom('203.0.113.9', 'late', 'a@example.com')).status, 429)
        assert.strictEqual(w.stores.claims.length, claimStartCaps().overallPerDay)
    })
})

describe('claim emails to one inbox', () => {
    it('stop at the daily cap whoever asks, while the claims still start', async () => {
        const w = world()
        for (let i = 0; i < 5; i += 1) {
            const res = await w.claimFrom(`203.0.113.${20 + i}`, `flood${i}`, 'Victim@example.com')
            assert.deepStrictEqual([res.status, res.body.emailSent], [201, i < 3], String(i))
        }
        assert.deepStrictEqual(w.claimMail, Array(3).fill('victim@example.com'))
        const other = await w.claimFrom('203.0.113.40', 'calm', 'other@example.com')
        assert.strictEqual(other.body.emailSent, true)
    })
})

describe('claims from one email on one domain', () => {
    const one = (claimId: string, over: Row = {}): Row =>
        claimRow({ claimId, makerHandle: claimId, ownerEmail: 'x@example.com', domain: 'spam.example', status: 'pending', ...over })
    const seed = () => ({
        claims: [
            one('unchecked'),
            one('unchecked2', { ownerEmail: 'X@example.com' }),
            one('checked', { status: 'verified' }),
            one('approved', { status: 'approved' }),
            one('failed', { status: 'failed' }),
            one('other-email', { ownerEmail: 'y@example.com' }),
            one('other-domain', { domain: 'else.example' }),
        ],
    })
    const statuses = (w: ReturnType<typeof world>) =>
        Object.fromEntries(w.stores.claims.map((row) => [row.claimId, row.status]))
    const before = statuses(world(seed()))

    it('are listed as one group of the unchecked claims, with every handle', async () => {
        const rows = await world(seed()).adminClaims()
        const group = (id: string) =>
            [...(rows.find((row) => row.claimId === id)?.group ?? [])].map((member: Row) => `${member.claimId}:${member.makerHandle}`).sort()
        assert.deepStrictEqual(group('unchecked'), ['unchecked2:unchecked2', 'unchecked:unchecked'])
        assert.deepStrictEqual(group('unchecked2'), group('unchecked'))
        assert.deepStrictEqual(group('other-email'), ['other-email:other-email'])
        assert.deepStrictEqual(group('other-domain'), ['other-domain:other-domain'])
        // A checked claim proved its domain, so it is never one of a group.
        assert.deepStrictEqual(group('checked'), [])
    })

    it('are rejected together, and nothing else is touched, checked claims included', async () => {
        const w = world(seed())
        const res = await w.rejectGroup('unchecked', Object.keys(before))
        assert.deepStrictEqual([res.status, res.body.rejected], [200, 2])
        assert.deepStrictEqual(statuses(w), { ...before, unchecked: 'rejected', unchecked2: 'rejected' })
    })

    it('leave the real owner’s checked claim when a stranger types their email and domain', async () => {
        const w = world()
        const real = await w.claim('bob', 'bob@example.com')
        await w.check(real.body.claimId, real.body.token)
        for (const handle of ['junk1', 'junk2']) await w.claim(handle, 'bob@example.com')
        const [mine, ...junk] = w.stores.claims
        assert.strictEqual(mine.status, 'verified')
        const res = await w.rejectGroup(junk[0].claimId, w.stores.claims.map((row) => row.claimId))
        assert.strictEqual(res.body.rejected, 2)
        assert.deepStrictEqual(w.stores.claims.map((row) => row.status), ['verified', 'rejected', 'rejected'])
    })

    it('are never more than the screen counted', async () => {
        const w = world(seed())
        assert.strictEqual((await w.rejectGroup('unchecked', ['unchecked'])).body.rejected, 1)
        assert.deepStrictEqual(statuses(w), { ...before, unchecked: 'rejected' })
    })

    it('do not include one that passes its check at the same moment', async () => {
        const w = world(seed())
        const real = w.db.collection.bind(w.db)
        w.db.collection = (name: string) => {
            const collection = real(name)
            if (name !== 'claims') return collection
            return {
                ...collection,
                updateOne: async (filter: Row, update: Row) => {
                    w.stores.claims[1].status = 'verified'
                    return collection.updateOne(filter, update)
                },
            }
        }
        assert.strictEqual((await w.rejectGroup('unchecked', ['unchecked', 'unchecked2'])).body.rejected, 1)
        assert.strictEqual(w.stores.claims[1].status, 'verified')
    })
})

describe('the limits as server settings', () => {
    const settings = {
        MAKER_MAIL_PER_ADDRESS_PER_DAY: () => mailCaps().perAddressPerDay,
        MAKER_MAIL_OVERALL_PER_DAY: () => mailCaps().overallPerDay,
        MAKER_MAIL_PER_VISITOR_ADDRESS_PER_DAY: () => mailCaps().perVisitorAddressPerDay,
        MAKER_MAIL_PER_VISITOR_PER_DAY: () => mailCaps().perVisitorPerDay,
        MAKER_CLAIM_PER_VISITOR_PER_DAY: () => claimStartCaps().perVisitorPerDay,
        MAKER_CLAIM_OVERALL_PER_DAY: () => claimStartCaps().overallPerDay,
        MAIL_PER_INBOX_PER_DAY: inboxMailCap,
    }
    const withSetting = async (name: string, value: string | undefined, run: () => unknown) => {
        const before = process.env[name]
        try {
            if (value === undefined) delete process.env[name]
            else process.env[name] = value
            await run()
        } finally {
            if (before === undefined) delete process.env[name]
            else process.env[name] = before
        }
    }

    it('keeps the default when unset or badly typed, and takes a good number', async () => {
        const defaults = [5, 60, 3, 10, 5, 30, 3]
        for (const [i, [name, read]] of Object.entries(settings).entries()) {
            for (const bad of [undefined, '', '0', '-1', '1.5', '1e3', 'ten', '1000000']) {
                await withSetting(name, bad, () => assert.strictEqual(read(), defaults[i], `${name}=${bad}`))
            }
            await withSetting(name, ' 7 ', () => assert.strictEqual(read(), 7, name))
        }
    })

    it('is what the route counts against', async () => {
        await withSetting('MAKER_CLAIM_PER_VISITOR_PER_DAY', '1', async () => {
            const w = world()
            assert.strictEqual((await w.claimFrom('203.0.113.9', 'h0', 'a@example.com')).status, 201)
            assert.strictEqual((await w.claimFrom('203.0.113.9', 'h1', 'a@example.com')).status, 429)
        })
    })
})

describe('withdrawing an approval', () => {
    it('turns the claim into a rejected one and only that', async () => {
        const w = world({ claims: [approved(), claimRow({ claimId: 'c2' })] })
        assert.strictEqual((await w.withdraw('c2')).status, 409)
        assert.strictEqual((await w.withdraw('c1')).status, 200)
        assert.strictEqual(w.stores.claims[0].status, 'rejected')
        assert.ok(w.stores.claims[0].withdrawnAt instanceof Date)
    })
})
