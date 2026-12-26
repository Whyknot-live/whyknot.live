import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { decode } from 'hono/jwt'
import {
    MAKER_AUTH_AUDIENCE,
    MAKER_SESSION_AUDIENCE,
    signMakerAuthSession,
    signMakerSession,
    verifyMakerAuthSession,
    verifyMakerSession,
} from '../utils/maker-session'
import { MAKERS_COLLECTION } from '../utils/maker-handle'
import {
    MAKER_CHALLENGES_COLLECTION,
    MAGIC_LINK_COOLDOWN_MS,
    MAGIC_LINK_TTL_MS,
    createMakerAuthRouter,
    hashMagicToken,
    type MakerAuthDb,
} from '../routes/maker-auth'
import { createSubmitRouter, type SubmitDb } from '../routes/submit'
import { createReviewsRouter, type ReviewsDb } from '../routes/reviews'
import { createVotesRouter, type VotesDb } from '../routes/votes'
import { createCommentsRouter, type CommentsDb } from '../routes/comments'
import { createClaimRouter, type ClaimDb } from '../routes/claim'
import { CLAIMS_COLLECTION, LAUNCH_VOTES_COLLECTION } from '../utils/votes'
import { REVIEWS_COLLECTION } from '../utils/reviews'
import { COMMENTS_COLLECTION } from '../utils/comments'

const SECRET = 'maker_auth_separation_test_secret_32_chars'
const NOW = new Date('2026-12-10T12:00:00.000Z')

type Row = Record<string, unknown>

/** The token travels in the fragment, so it never reaches a server log. */
function linkToken(verifyUrl: string): string {
    return new URLSearchParams(new URL(verifyUrl).hash.slice(1)).get('token') ?? ''
}

function matchesFilter(row: Row, filter: Row): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(cond)) {
            const ok = (cond as Row[]).some((branch) => matchesFilter(row, branch))
            if (!ok) return false
            continue
        }
        const val = row[key]
        if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
            const { $lte, $lt, $in } = cond as { $lte?: Date; $lt?: number; $in?: unknown[] }
            if ($lte) {
                if (!(val instanceof Date) || val.getTime() > $lte.getTime()) return false
                continue
            }
            if (typeof $lt === 'number') {
                if (!(typeof val === 'number' && val < $lt)) return false
                continue
            }
            if ($in) {
                if (!$in.includes(val)) return false
                continue
            }
            const { $gt } = cond as { $gt?: Date }
            if ($gt) {
                if (!(val instanceof Date) || val.getTime() <= $gt.getTime()) return false
                continue
            }
            const { $regex, $options, $exists } = cond as {
                $regex?: string
                $options?: string
                $exists?: boolean
            }
            if (typeof $exists === 'boolean') {
                if ((val !== undefined) !== $exists) return false
                continue
            }
            if (typeof $regex === 'string') {
                const re = new RegExp($regex, typeof $options === 'string' ? $options : '')
                if (typeof val !== 'string' || !re.test(val)) return false
                continue
            }
        }
        if (val !== cond) return false
    }
    return true
}

function createSharedFakeDb() {
    const stores: Record<string, Row[]> = {
        [MAKERS_COLLECTION]: [],
        [MAKER_CHALLENGES_COLLECTION]: [],
        submissions: [],
        [REVIEWS_COLLECTION]: [],
        [CLAIMS_COLLECTION]: [],
        [LAUNCH_VOTES_COLLECTION]: [],
        [COMMENTS_COLLECTION]: [],
    }

    const db = {
        collection(name: string) {
            const rows = stores[name] ?? (stores[name] = [])
            return {
                findOne: async (filter: Row, options?: { sort?: Record<string, number> }) => {
                    const found = rows.filter((r) => matchesFilter(r, filter))
                    if (options?.sort) {
                        found.sort((x, y) => Number(x.createdAt ?? 0) - Number(y.createdAt ?? 0))
                    }
                    return found[0] ?? null
                },
                insertOne: async (doc: Row) => {
                    if (name === MAKERS_COLLECTION) {
                        const dup = rows.some(
                            (r) =>
                                r.normalizedHandle === doc.normalizedHandle ||
                                r.email === doc.email
                        )
                        if (dup) {
                            const err = new Error('E11000 duplicate key') as Error & { code?: number }
                            err.code = 11000
                            throw err
                        }
                    }
                    if (name === LAUNCH_VOTES_COLLECTION) {
                        const dup = rows.some(
                            (r) => r.slug === doc.slug && r.voterHandle === doc.voterHandle
                        )
                        if (dup) {
                            const err = new Error('E11000 duplicate key') as Error & { code?: number }
                            err.code = 11000
                            throw err
                        }
                    }
                    if (name === REVIEWS_COLLECTION) {
                        const dup = rows.some(
                            (r) =>
                                r.slug === doc.slug &&
                                String(r.authorHandle).toLowerCase() === String(doc.authorHandle).toLowerCase()
                        )
                        if (dup) {
                            const err = new Error('E11000 duplicate key') as Error & { code?: number }
                            err.code = 11000
                            throw err
                        }
                    }
                    rows.push({ ...doc })
                    return { acknowledged: true, insertedId: doc.commentId ?? `id-${rows.length}` }
                },
                updateOne: async (filter: Row, update: Row, options?: { upsert: boolean }) => {
                    let row = rows.find((r) => matchesFilter(r, filter))
                    if (!row && options?.upsert) {
                        if (rows.some((r) => r.key === filter.key)) {
                            throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
                        }
                        rows.push((row = { key: filter.key }))
                    }
                    if (!row) return { matchedCount: 0, modifiedCount: 0 }
                    const set = (update as { $set?: Row }).$set
                    if (set) Object.assign(row, set)
                    const inc = (update as { $inc?: Record<string, number> }).$inc
                    if (inc) {
                        for (const [path, amount] of Object.entries(inc)) {
                            row[path] = Number(row[path] ?? 0) + amount
                        }
                    }
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                deleteOne: async (filter: Row) => {
                    const idx = rows.findIndex((r) => matchesFilter(r, filter))
                    if (idx >= 0) rows.splice(idx, 1)
                    return { deletedCount: idx >= 0 ? 1 : 0 }
                },
                find: (filter: Row) => ({
                    // Ordered as asked: which listing is oldest decides who may open a handle.
                    sort: (order: Record<string, number> = {}) => {
                        const direction = order.createdAt ?? 0
                        const found = () => rows
                            .filter((r) => matchesFilter(r, filter))
                            .sort((x, y) => (Number(x.createdAt ?? 0) - Number(y.createdAt ?? 0)) * direction)
                        return {
                            toArray: async () => found(),
                            limit: (n: number) => ({ toArray: async () => found().slice(0, n) }),
                        }
                    },
                }),
                aggregate: () => ({
                    toArray: async () => [],
                }),
            }
        },
    }

    return { db, stores }
}

describe('listing keys and maker sign-ins are not interchangeable', () => {
    it('accepts each only where it belongs', async () => {
        const listingKey = await signMakerSession({ slug: 'acme', makerHandle: 'alice' }, SECRET)
        assert.strictEqual(decode(listingKey).payload.aud, MAKER_SESSION_AUDIENCE)
        assert.strictEqual(await verifyMakerAuthSession(listingKey, SECRET), null)

        const signIn = await signMakerAuthSession(
            { makerId: 'm1', makerHandle: 'alice', email: 'alice@example.com' },
            SECRET
        )
        assert.strictEqual(decode(signIn).payload.aud, MAKER_AUTH_AUDIENCE)
        assert.strictEqual(await verifyMakerSession(signIn, SECRET), null)
        assert.deepStrictEqual(await verifyMakerAuthSession(signIn, SECRET), {
            makerId: 'm1',
            makerHandle: 'alice',
            email: 'alice@example.com',
        })
    })
})

describe('maker magic-link authentication and handle ownership', () => {
    it('registers a maker via single-use magic link without storing plaintext tokens, and blocks handle takeover', async () => {
        const { db, stores } = createSharedFakeDb()
        let currentTime = NOW
        const sentLinks: Array<{ email: string; verifyUrl: string; handle: string }> = []
        const notices: Array<{ email: string; notice: string }> = []
        const authRouter = createMakerAuthRouter({
            sendNotice: async (email, notice) => {
                notices.push({ email, notice })
                return { ok: true }
            },
            db: async () => db as unknown as MakerAuthDb,
            secret: () => SECRET,
            now: () => currentTime,
            sendMagicLink: async (email, verifyUrl, handle) => {
                sentLinks.push({ email, verifyUrl, handle })
                return { ok: true }
            },
        })

        // 1. Alice requests a magic link for handle "Alice"
        const reqRes = await authRouter.request('/auth/maker/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'Alice@Example.com', makerHandle: 'Alice' }),
        })
        assert.strictEqual(reqRes.status, 200)
        const reqBody = (await reqRes.json()) as Record<string, unknown>
        assert.strictEqual(reqBody.ok, true)
        assert.strictEqual('token' in reqBody, false, 'response must never expose plaintext magic token')
        assert.strictEqual(sentLinks.length, 1)

        const rawToken = linkToken(sentLinks[0].verifyUrl)
        assert.match(rawToken, /^[0-9a-f]{64}$/)

        // Verify plaintext token is NOT stored in DB; only its SHA-256 hash is stored
        const storedChallenges = stores[MAKER_CHALLENGES_COLLECTION]
        assert.strictEqual(storedChallenges.length, 1)
        assert.strictEqual(storedChallenges[0].tokenHash, hashMagicToken(rawToken))
        assert.strictEqual(JSON.stringify(storedChallenges).includes(rawToken), false)

        // 2. Alice verifies the magic link and receives a whyknot-maker-auth token
        const verifyRes = await authRouter.request('/auth/maker/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: rawToken }),
        })
        assert.strictEqual(verifyRes.status, 200)
        const verifyBody = (await verifyRes.json()) as {
            ok: boolean
            token: string
            maker: { makerId: string; makerHandle: string; email: string }
        }
        assert.strictEqual(verifyBody.ok, true)
        assert.strictEqual(verifyBody.maker.makerHandle, 'Alice')
        assert.strictEqual(verifyBody.maker.email, 'alice@example.com')

        // 3. Replaying the same magic-link token fails with 401
        const replayRes = await authRouter.request('/auth/maker/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: rawToken }),
        })
        assert.strictEqual(replayRes.status, 401)

        // 4. An attacker cannot register or sign into "alice" (case-insensitive) with another email
        const hijackRes = await authRouter.request('/auth/maker/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'attacker@evil.test', makerHandle: 'alice' }),
        })
        assert.strictEqual(hijackRes.status, 200)
        assert.deepStrictEqual(notices, [{ email: 'attacker@evil.test', notice: 'handle_taken' }])
        assert.strictEqual(sentLinks.length, 1)

        // 5. Expired magic links are rejected with 401
        currentTime = new Date(NOW.getTime() + MAGIC_LINK_COOLDOWN_MS + 1000)
        const loginReq = await authRouter.request('/auth/maker/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'alice@example.com' }),
        })
        assert.strictEqual(loginReq.status, 200)
        const secondToken = linkToken(sentLinks[1].verifyUrl)
        currentTime = new Date(currentTime.getTime() + MAGIC_LINK_TTL_MS + 1000)
        const expiredRes = await authRouter.request('/auth/maker/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: secondToken }),
        })
        assert.strictEqual(expiredRes.status, 401)
    })
})

describe('end-to-end separation: POST /api/submit editToken vs community routes', () => {
    it('allows editToken on GET/PATCH /api/submissions/:slug but rejects it with 401 on reviews, votes, and comments', async () => {
        const { db, stores } = createSharedFakeDb()

        // Seed verified maker "alice", her approved domain claim, an approved launch, and her approved review
        stores[MAKERS_COLLECTION].push({
            makerId: 'maker-alice',
            handle: 'alice',
            normalizedHandle: 'alice',
            email: 'alice@example.com',
            verifiedAt: NOW,
            createdAt: NOW,
            updatedAt: NOW,
        })
        stores[CLAIMS_COLLECTION].push({
            claimId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
            makerHandle: 'alice',
            makerId: 'maker-alice',
            ownerEmail: 'alice@example.com',
            domain: 'alice.test',
            method: 'dns',
            status: 'approved',
            reviewedAt: NOW,
        })
        stores[MAKERS_COLLECTION].push({ makerId: 'maker-bob', handle: 'bob', normalizedHandle: 'bob', email: 'bob@example.com' })
        stores.submissions.push({
            slug: 'target-launch',
            url: 'https://target.test/',
            urlNormalized: 'https://target.test/',
            name: 'Target Launch',
            tagline: 'An approved launch',
            topics: [],
            makerHandle: 'bob',
            story: '',
            status: 'approved',
            slotDate: '2026-12-10',
            votes: 0,
        })
        stores[REVIEWS_COLLECTION].push({
            slug: 'target.test',
            authorHandle: 'alice',
            authorMakerId: 'maker-alice',
            authorName: 'alice',
            rating: 5,
            body: 'Genuine review written by the verified Alice account.',
            status: 'approved',
            createdAt: NOW,
        })

        const submitRouter = createSubmitRouter({
            db: async () => db as unknown as SubmitDb,
            secret: () => SECRET,
        })
        const reviewsRouter = createReviewsRouter({
            db: async () => db as unknown as ReviewsDb,
            secret: () => SECRET,
            now: () => NOW,
        })
        const votesRouter = createVotesRouter({
            db: async () => db as unknown as VotesDb,
            secret: () => SECRET,
            now: () => NOW,
        })
        const commentsRouter = createCommentsRouter({
            db: async () => db as unknown as CommentsDb,
            secret: () => SECRET,
            now: () => NOW,
        })

        // 1. A visitor without a sign-in submits under a handle nobody holds, and gets its key
        const submitRes = await submitRouter.request('/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url: 'https://spoof-launch.test',
                name: 'Spoof Launch',
                tagline: 'Quick test pitch',
                topics: ['tools'],
                makerHandle: 'newcomer',
                story: 'Original draft story',
            }),
        })
        assert.strictEqual(submitRes.status, 201)
        const { slug, editToken } = (await submitRes.json()) as { slug: string; editToken: string }
        assert.ok(slug && editToken)

        // 2. editToken STILL works on GET and PATCH /api/submissions/:slug for its own slug
        const getOwn = await submitRouter.request(`/submissions/${slug}`, {
            headers: { Authorization: `Bearer ${editToken}` },
        })
        assert.strictEqual(getOwn.status, 200)
        const getBody = (await getOwn.json()) as Record<string, unknown>
        assert.strictEqual(getBody.story, 'Original draft story')

        const patchOwn = await submitRouter.request(`/submissions/${slug}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${editToken}`,
            },
            body: JSON.stringify({ tagline: 'Refined draft pitch' }),
        })
        assert.strictEqual(patchOwn.status, 200)
        assert.strictEqual(((await patchOwn.json()) as Record<string, unknown>).tagline, 'Refined draft pitch')

        // 3. A listing key, even one carrying Alice's handle, is refused on reviews, votes and comments
        const aliceListingKey = await signMakerSession({ slug, makerHandle: 'alice' }, SECRET)
        const reviewReplay = await reviewsRouter.request('/sites/target.test/reviews', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${aliceListingKey}`,
            },
            body: JSON.stringify({
                rating: 1,
                body: 'Malicious overwrite trying to demote Alice review to pending.',
            }),
        })
        assert.strictEqual(reviewReplay.status, 401)
        // Alice's approved review is untouched and still approved!
        assert.strictEqual(stores[REVIEWS_COLLECTION][0].status, 'approved')
        assert.strictEqual(stores[REVIEWS_COLLECTION][0].rating, 5)

        const voteReplay = await votesRouter.request('/launches/target-launch/vote', {
            method: 'POST',
            headers: { Authorization: `Bearer ${aliceListingKey}` },
        })
        assert.strictEqual(voteReplay.status, 401)
        assert.strictEqual(stores[LAUNCH_VOTES_COLLECTION].length, 0)

        const commentReplay = await commentsRouter.request('/launches/target-launch/comments', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${aliceListingKey}`,
            },
            body: JSON.stringify({ body: 'Impersonated comment as Alice' }),
        })
        assert.strictEqual(commentReplay.status, 401)
        assert.strictEqual(stores[COMMENTS_COLLECTION].length, 0)

        // 4. Another authenticated maker (bob) also cannot overwrite Alice's approved review
        const bobToken = await signMakerAuthSession(
            { makerId: 'maker-bob', makerHandle: 'bob', email: 'bob@example.com' },
            SECRET
        )
        const bobReview = await reviewsRouter.request('/sites/target.test/reviews', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${bobToken}`,
            },
            body: JSON.stringify({ rating: 4, body: 'Bob writes his own separate review here.' }),
        })
        assert.strictEqual(bobReview.status, 200)
        assert.strictEqual(stores[REVIEWS_COLLECTION].length, 2)
        assert.strictEqual(stores[REVIEWS_COLLECTION][0].status, 'approved')
        assert.strictEqual(stores[REVIEWS_COLLECTION][0].authorHandle, 'alice')

        // 5. Alice's sign-in casts a vote
        const aliceToken = await signMakerAuthSession(
            { makerId: 'maker-alice', makerHandle: 'alice', email: 'alice@example.com' },
            SECRET
        )
        const aliceVote = await votesRouter.request('/launches/target-launch/vote', {
            method: 'POST',
            headers: { Authorization: `Bearer ${aliceToken}` },
        })
        assert.strictEqual(aliceVote.status, 200)
        assert.strictEqual(stores[LAUNCH_VOTES_COLLECTION][0].makerId, 'maker-alice')
    })

    it('binds domain claims to authenticated makerId and blocks unauthenticated claims on owned handles', async () => {
        const fixtures = {
            MONGODB_URI: 'mongodb://127.0.0.1:1',
            MONGODB_DB: 'whyknot_claim_auth_test',
            ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
            ADMIN_JWT_SECRET: SECRET,
        }
        const saved = new Map(Object.keys(fixtures).map((key) => [key, process.env[key]]))
        Object.assign(process.env, fixtures)
        try {
            const { db, stores } = createSharedFakeDb()
            stores[MAKERS_COLLECTION].push({
                makerId: 'maker-alice',
                handle: 'alice',
                normalizedHandle: 'alice',
                email: 'alice@example.com',
                verifiedAt: NOW,
                createdAt: NOW,
                updatedAt: NOW,
            })

            const claimRouter = createClaimRouter({
                db: async () => db as unknown as ClaimDb,
                secret: () => SECRET,
                sendEmail: async () => ({ ok: true }),
            })

            // Unauthenticated caller cannot start a claim for Alice's owned handle with a different email
            const hijackClaim = await claimRouter.request('/claim/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    makerHandle: 'alice',
                    domain: 'evil.example',
                    method: 'dns',
                    ownerEmail: 'attacker@evil.example',
                }),
            })
            assert.strictEqual(hijackClaim.status, 403)
            assert.deepStrictEqual(await hijackClaim.json(), { error: 'sign_in_required' })

            // Authenticated Alice binds makerId to her claim
            const aliceToken = await signMakerAuthSession(
                { makerId: 'maker-alice', makerHandle: 'alice', email: 'alice@example.com' },
                SECRET
            )
            const validClaim = await claimRouter.request('/claim/start', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${aliceToken}`,
                },
                body: JSON.stringify({
                    makerHandle: 'alice',
                    domain: 'alice.example',
                    method: 'dns',
                    ownerEmail: 'alice@example.com',
                }),
            })
            assert.strictEqual(validClaim.status, 201)
            assert.strictEqual(stores[CLAIMS_COLLECTION].length, 1)
            assert.strictEqual(stores[CLAIMS_COLLECTION][0].makerId, 'maker-alice')
            assert.strictEqual(stores[CLAIMS_COLLECTION][0].ownerEmail, 'alice@example.com')

            // A listing editToken is rejected with 401 if passed as Authorization on /claim/start
            const editToken = await signMakerSession({ slug: 'acme', makerHandle: 'alice' }, SECRET)
            const editTokenClaim = await claimRouter.request('/claim/start', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${editToken}`,
                },
                body: JSON.stringify({
                    makerHandle: 'alice',
                    domain: 'alice2.example',
                    method: 'dns',
                    ownerEmail: 'alice@example.com',
                }),
            })
            assert.strictEqual(editTokenClaim.status, 401)
        } finally {
            for (const [key, value] of saved) {
                if (value === undefined) delete process.env[key]
                else process.env[key] = value
            }
        }
    })
})

describe('opening the account for a handle that already has listings', () => {
    const listing = (slug: string, status: string, createdAt: string): Row => ({
        slug,
        makerHandle: 'Jane',
        status,
        createdAt: new Date(createdAt),
    })

    function signIn(seed: { submissions?: Row[]; claims?: Row[] }) {
        const { db, stores } = createSharedFakeDb()
        stores.submissions.push(...(seed.submissions ?? []))
        stores[CLAIMS_COLLECTION].push(...(seed.claims ?? []))
        let clock = NOW
        let links = 0
        const router = createMakerAuthRouter({
            db: async () => db as unknown as MakerAuthDb,
            secret: () => SECRET,
            now: () => clock,
            sendMagicLink: async () => {
                links += 1
                return { ok: true }
            },
            sendNotice: async () => ({ ok: true }),
        })
        return async (email: string, keys: Array<{ slug: string; makerHandle: string }> = []) => {
            const listingKeys = await Promise.all(keys.map((key) => signMakerSession(key, SECRET)))
            const res = await router.request('/auth/maker/request', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, makerHandle: 'jane', listingKeys }),
            })
            clock = NOW
            // The answer is the same either way; only a link or a notice tells them apart.
            if (res.status !== 200) return res.status
            const linked = links > 0
            links = 0
            return linked ? 200 : 409
        }
    }

    const listings = [listing('second', 'approved', '2026-02-01'), listing('first', 'approved', '2026-01-01')]

    it('needs the key of the first approved listing', async () => {
        assert.strictEqual(await signIn({ submissions: listings })('a@example.com'), 409)
        assert.strictEqual(
            await signIn({ submissions: listings })('a@example.com', [{ slug: 'second', makerHandle: 'jane' }]),
            409
        )
        assert.strictEqual(
            await signIn({ submissions: listings })('a@example.com', [{ slug: 'first', makerHandle: 'Jane' }]),
            200
        )
    })

    it('gives an approved claim the last word', async () => {
        const claims = [{ makerHandle: 'jane', status: 'approved', ownerEmail: 'Jane@Example.com' }]
        const key = [{ slug: 'first', makerHandle: 'jane' }]
        assert.strictEqual(await signIn({ submissions: listings, claims })('other@example.com', key), 409)
        assert.strictEqual(await signIn({ submissions: listings, claims })('jane@example.com'), 200)
    })

    // Negative control: a handle nobody has used must still be open.
    it('opens a free handle without any key', async () => {
        assert.strictEqual(await signIn({})('new@example.com'), 200)
    })

    it('sends one link per address per minute', async () => {
        const send = signIn({})
        assert.strictEqual(await send('new@example.com'), 200)
        assert.strictEqual(await send('new@example.com'), 429)
    })
})

// Joined from handle-ownership.test.ts
;(() => {

const SECRET = 'handle_ownership_test_secret_at_least_32'

type Row = Record<string, unknown>

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, cond]) => {
        if (key === '$or') return (cond as Row[]).some((branch) => matches(row, branch))
        if (cond && typeof cond === 'object' && '$regex' in cond) {
            const { $regex, $options } = cond as { $regex: string; $options: string }
            return typeof row[key] === 'string' && new RegExp($regex, $options).test(row[key])
        }
        if (cond && typeof cond === 'object' && '$exists' in cond) {
            return (row[key] !== undefined) === cond.$exists
        }
        if (cond && typeof cond === 'object' && '$in' in cond) return (cond.$in as unknown[]).includes(row[key])
        return row[key] === cond
    })
}

function submitApp(seed: { submissions?: Row[]; claims?: Row[]; makers?: Row[] }) {
    const stores: Record<string, Row[]> = {
        submissions: [...(seed.submissions ?? [])],
        claims: [...(seed.claims ?? [])],
        makers: [...(seed.makers ?? [])],
    }
    const db: SubmitDb = {
        collection(name) {
            const rows = stores[name] ?? (stores[name] = [])
            return {
                findOne: async (filter) => rows.find((row) => matches(row, filter)) ?? null,
                insertOne: async (doc) => {
                    await Promise.resolve()
                    const duplicate = doc.status !== 'rejected' && rows.some((row) =>
                        ['queued', 'changes_requested', 'approved'].includes(String(row.status)) &&
                        row.urlNormalized === doc.urlNormalized
                    )
                    if (duplicate) throw Object.assign(new Error('duplicate key'), { code: 11000 })
                    rows.push({ ...doc })
                },
                updateOne: async (filter, update) => {
                    const row = rows.find((one) => matches(one, filter))
                    if (!row) return { matchedCount: 0 }
                    Object.assign(row, (update.$set ?? {}) as Row)
                    return { matchedCount: 1 }
                },
            }
        },
    }
    const router = createSubmitRouter({ db: async () => db, secret: () => SECRET })
    let caller = 0
    const submit = async (
        makerHandle: string,
        options: { url?: string; token?: string; ip?: string } = {}
    ) => {
        caller += 1
        const res = await router.request('/submit', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'CF-Connecting-IP': options.ip ?? `203.0.113.${caller}`,
                ...(options.token ? { Authorization: `Bearer ${options.token}` } : {})
            },
            body: JSON.stringify({
                url: options.url ?? `https://listing-${caller}-${stores.submissions.length}.example`,
                name: `Listing ${caller}`,
                tagline: 'A listing',
                makerHandle,
            }),
        })
        return {
            status: res.status,
            body: (await res.json()) as { slug?: string; editToken?: string; error?: string }
        }
    }
    return Object.assign(submit, { stores })
}

const APPROVED = { slug: 'first', makerHandle: 'Alice', status: 'approved', urlNormalized: 'https://first.example' }

describe('listing keys and handle ownership', () => {
    it('queues the listing but issues no key when the handle belongs to an approved listing', async () => {
        const submit = submitApp({ submissions: [APPROVED] })
        for (const handle of ['Alice', 'alice', '@ALICE', '  alice  ']) {
            const res = await submit(handle)
            assert.strictEqual(res.status, 201, handle)
            assert.ok(res.body.slug, handle)
            assert.strictEqual(res.body.editToken, undefined, handle)
        }
    })

    it('issues no key when the handle is held by an approved claim', async () => {
        const submit = submitApp({ claims: [{ makerHandle: 'carol', status: 'approved' }] })
        assert.strictEqual((await submit('Carol')).body.editToken, undefined)
    })

    // Negative control: the check must not refuse everyone.
    it('issues a key for a free handle, including one that only resembles a taken one', async () => {
        const submit = submitApp({ submissions: [APPROVED], claims: [{ makerHandle: 'bob', status: 'rejected' }] })
        for (const handle of ['alice2', 'al', 'bob']) {
            assert.ok((await submit(handle)).body.editToken, handle)
        }
    })

    it('issues one key for a new handle and none the second time', async () => {
        const submit = submitApp({})
        assert.ok((await submit('dana')).body.editToken)
        assert.strictEqual((await submit('dana')).body.editToken, undefined)
    })
})

function storedSubmission(status: string): Row {
    return {
        slug: 'squatted',
        url: 'https://claimed.example/path?x=1',
        urlNormalized: 'https://claimed.example/path?x=1',
        name: 'Squatted launch',
        tagline: 'The older pitch',
        topics: [],
        makerHandle: 'squatter',
        story: '',
        status,
        slotDate: '2027-01-04',
        createdAt: new Date('2026-12-01T00:00:00.000Z')
    }
}

const CLAIM_URL = 'https://claimed.example/path?x=1'
const OWNER = {
    makerId: 'maker-alice',
    normalizedHandle: 'alice',
    email: 'alice@example.com',
    sessionVersion: 0
}

function ownerClaim() {
    return {
        claimId: 'claim-alice',
        status: 'approved',
        makerHandle: 'alice',
        makerId: OWNER.makerId,
        ownerEmail: OWNER.email,
        domain: 'claimed.example'
    }
}

function ownerToken() {
    return signMakerAuthSession(
        { makerId: OWNER.makerId, makerHandle: 'alice', email: OWNER.email },
        SECRET
    )
}

describe('submission URL ownership and reuse', () => {
    it('lets a rejected URL be submitted again', async () => {
        const submit = submitApp({ submissions: [storedSubmission('rejected')] })
        const res = await submit('fresh-maker', { url: CLAIM_URL })
        assert.strictEqual(res.status, 201)
        assert.strictEqual(submit.stores.submissions.length, 2)
        assert.strictEqual(submit.stores.submissions[1].status, 'queued')
    })

    it('lets the signed-in approved domain owner replace a squatting pitch', async () => {
        const submit = submitApp({
            submissions: [storedSubmission('queued')],
            claims: [ownerClaim()],
            makers: [OWNER]
        })
        assert.strictEqual((await submit('fresh-maker', { url: CLAIM_URL })).status, 409)
        const res = await submit('alice', { url: CLAIM_URL, token: await ownerToken() })
        assert.strictEqual(res.status, 201)
        assert.strictEqual(submit.stores.submissions[0].status, 'rejected')
        assert.strictEqual(submit.stores.submissions[0].reviewReason, 'replaced by the verified owner')
        assert.strictEqual(submit.stores.submissions[1].status, 'queued')
        assert.strictEqual(submit.stores.submissions[1].submittedBy, OWNER.makerId)
    })

    it('keeps queued and changes_requested URLs blocked without their approved owner', async () => {
        for (const status of ['queued', 'changes_requested']) {
            const submit = submitApp({ submissions: [storedSubmission(status)] })
            const res = await submit('fresh-maker', { url: CLAIM_URL })
            assert.strictEqual(res.status, 409, status)
            assert.deepStrictEqual(res.body, { error: 'already_submitted' })
        }
    })

    it('keeps an approved URL blocked even for the approved domain owner', async () => {
        const submit = submitApp({
            submissions: [storedSubmission('approved')],
            claims: [ownerClaim()],
            makers: [OWNER]
        })
        const res = await submit('alice', { url: CLAIM_URL, token: await ownerToken() })
        assert.strictEqual(res.status, 409)
        assert.deepStrictEqual(res.body, { error: 'already_submitted' })
    })

    it('lets only one of two simultaneous live submissions win the unique URL fence', async () => {
        const submit = submitApp({})
        const answers = await Promise.all([
            submit('first', { url: CLAIM_URL, ip: '203.0.113.91' }),
            submit('second', { url: CLAIM_URL, ip: '203.0.113.92' })
        ])
        assert.deepStrictEqual(answers.map((answer) => answer.status).sort(), [201, 409])
        assert.strictEqual(submit.stores.submissions.length, 1)
    })

    it('replaces the all-status URL index with the active-only unique fence', () => {
        const src = readFileSync(new URL('../utils/mongo.ts', import.meta.url), 'utf8')
        const start = src.indexOf("const submissions = db.collection('submissions')")
        const end = src.indexOf("submissions address index not swapped", start)
        assert.ok(start >= 0 && end > start)
        const block = src.slice(start, end)
        assert.match(block, /dropIndex\('urlNormalized_1'\)/)
        assert.ok(block.indexOf('createIndex(') < block.indexOf('dropIndex('), 'the new fence stands before the old one goes')
        assert.match(block, /unique: true/)
        assert.match(
            block,
            /partialFilterExpression: \{ status: \{ \$in: \['queued', 'changes_requested', 'approved'\] \} \}/
        )
    })
})
})()
