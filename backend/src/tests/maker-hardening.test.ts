import { after, before, describe, it } from 'node:test'
import assert from 'node:assert'
import { sign } from 'hono/jwt'
import { createMakerAuthRouter, type MakerAuthDeps } from '../routes/maker-auth'
import { createSubmitRouter } from '../routes/submit'
import { createVotesRouter } from '../routes/votes'
import { createClaimRouter } from '../routes/claim'
import { createAdminClaimsRouter } from '../routes/admin-claims'
import { MAKER_SESSION_AUDIENCE, signMakerAuthSession, signMakerSession } from '../utils/maker-session'
import { mayRegisterHandle } from '../utils/maker-handle'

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
        const val = row[key]
        if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
            if ('$gt' in cond) return val > cond.$gt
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

function world(seed: Record<string, Row[]> = {}, options: { brokenIndexes?: boolean } = {}) {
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
                sort: () => cursor(list),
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
                    if (options.brokenIndexes && name.startsWith('maker')) throw new Error('index build failed')
                    indexes.push({ name, keys, options: opts })
                },
                insertOne: async (doc: Row) => {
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
    const votes = createVotesRouter({ db: async () => db, secret: () => SECRET })
    const claim = createClaimRouter({
        db: async () => db,
        secret: () => SECRET,
        sendEmail: async () => ({ ok: true }) as never,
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
    return {
        db,
        stores,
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
        vote: (token: string) => post(votes, '/launches/first/vote', {}, token),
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

describe('a claim awaiting approval', () => {
    it('lets only its own email open the account', async () => {
        const w = world({ claims: [claimRow()] })
        await w.ask('mallory@example.com', 'bob')
        assert.strictEqual(w.mail[0].url, undefined)
        await w.ask('bob@example.com', 'bob')
        assert.ok(w.mail[1].url)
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

    it('treats a handle under claim as taken', async () => {
        for (const status of ['pending', 'verified']) {
            const w = world({ claims: [claimRow({ status })] })
            assert.strictEqual((await w.submit('bob')).body.editToken, undefined, status)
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

// Every cell of the ownership table: what the listings are, crossed with what the claim says.
describe('who may open the account for a handle', () => {
    const KEYLESS = { ...LISTING, slug: 'keyless', makerHandle: 'bob', handleUnproven: true }
    const KEYED = { ...LISTING, makerHandle: 'bob' }
    const listings = { none: [], keyless: [KEYLESS], keyed: [KEYED, KEYLESS] }
    const claims = ['none', 'pending', 'failed', 'rejected', 'verified', 'approved'] as const
    type Who = 'claimant' | 'stranger' | 'keyHolder'
    const everyone: Who[] = ['claimant', 'stranger', 'keyHolder']
    const expected = (held: keyof typeof listings, claim: (typeof claims)[number]): Who[] => {
        if (claim === 'approved') return ['claimant']
        if (held === 'keyed') return ['keyHolder']
        if (claim === 'verified') return ['claimant']
        return held === 'none' ? everyone : []
    }

    for (const held of Object.keys(listings) as Array<keyof typeof listings>) {
        for (const claim of claims) {
            it(`listings ${held}, claim ${claim}`, async () => {
                const w = world({
                    submissions: listings[held],
                    claims: claim === 'none' ? [] : [claimRow({ status: claim })],
                })
                // The key holder has the key of the first keyed listing; a keyless one has none to give.
                const proofs: Record<Who, Array<{ slug: string; makerHandle: string }>> = {
                    claimant: [],
                    stranger: [{ slug: 'keyless', makerHandle: 'bob' }],
                    keyHolder: [{ slug: 'first', makerHandle: 'bob' }],
                }
                const allowed: Who[] = []
                for (const who of everyone) {
                    const email = who === 'claimant' ? 'bob@example.com' : `${who}@example.com`
                    if (await mayRegisterHandle(w.db, { handle: 'bob', email, proofs: proofs[who] })) allowed.push(who)
                }
                assert.deepStrictEqual(allowed, expected(held, claim))
            })
        }
    }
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
