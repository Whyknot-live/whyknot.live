import { describe, it } from 'node:test'
import assert from 'node:assert'
import { decode, sign } from 'hono/jwt'
import {
    MAKER_AUTH_AUDIENCE,
    MAKER_AUTH_SCOPE,
    SUBMISSION_EDIT_AUDIENCE,
    SUBMISSION_EDIT_SCOPE,
    signMakerAuthSession,
    signMakerSession,
    verifyMakerAuthSession,
    verifyMakerSession,
} from '../utils/maker-session'
import {
    MAKERS_COLLECTION,
    MAKER_CHALLENGES_COLLECTION,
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

function matchesFilter(row: Row, filter: Row): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(cond)) {
            const ok = (cond as Row[]).some((branch) => matchesFilter(row, branch))
            if (!ok) return false
            continue
        }
        const val = row[key]
        if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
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
                findOne: async (filter: Row) => rows.find((r) => matchesFilter(r, filter)) ?? null,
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
                updateOne: async (filter: Row, update: Row) => {
                    const row = rows.find((r) => matchesFilter(r, filter))
                    if (!row) return { matchedCount: 0, modifiedCount: 0 }
                    const set = (update as { $set?: Row }).$set
                    if (set) Object.assign(row, set)
                    const inc = (update as { $inc?: Record<string, number> }).$inc
                    if (inc) {
                        for (const [path, amount] of Object.entries(inc)) {
                            if (path.startsWith('votesBySource.')) {
                                const source = path.slice('votesBySource.'.length)
                                const bySource = (row.votesBySource as Record<string, number> | undefined) ?? {}
                                bySource[source] = (bySource[source] ?? 0) + amount
                                row.votesBySource = bySource
                            } else {
                                row[path] = Number(row[path] ?? 0) + amount
                            }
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
                    sort: () => ({
                        toArray: async () => rows.filter((r) => matchesFilter(r, filter)),
                        limit: (n: number) => ({
                            toArray: async () => rows.filter((r) => matchesFilter(r, filter)).slice(0, n),
                        }),
                    }),
                }),
                aggregate: () => ({
                    toArray: async () => [],
                }),
            }
        },
    }

    return { db, stores }
}

describe('token audience and scope separation', () => {
    it('mints listing edit tokens with submission_edit scope and rejects them as maker auth tokens', async () => {
        const editToken = await signMakerSession({ slug: 'acme', makerHandle: 'alice' }, SECRET)
        const decoded = decode(editToken)
        assert.strictEqual(decoded.payload.aud, SUBMISSION_EDIT_AUDIENCE)
        assert.strictEqual(decoded.payload.scope, SUBMISSION_EDIT_SCOPE)

        assert.deepStrictEqual(await verifyMakerSession(editToken, SECRET), {
            slug: 'acme',
            makerHandle: 'alice',
        })
        assert.strictEqual(await verifyMakerAuthSession(editToken, SECRET), null)
    })

    it('mints authenticated maker sessions with maker_auth scope and rejects them as listing edit tokens', async () => {
        const authToken = await signMakerAuthSession(
            { makerId: 'm1', makerHandle: 'alice', email: 'alice@example.com' },
            SECRET
        )
        const decoded = decode(authToken)
        assert.strictEqual(decoded.payload.aud, MAKER_AUTH_AUDIENCE)
        assert.strictEqual(decoded.payload.scope, MAKER_AUTH_SCOPE)

        assert.deepStrictEqual(await verifyMakerAuthSession(authToken, SECRET), {
            makerId: 'm1',
            makerHandle: 'alice',
            email: 'alice@example.com',
        })
        assert.strictEqual(await verifyMakerSession(authToken, SECRET), null)
    })

    it('fails closed when a token is missing its scope claim', async () => {
        const noScopeEdit = await sign(
            {
                aud: SUBMISSION_EDIT_AUDIENCE,
                slug: 'acme',
                makerHandle: 'alice',
                exp: Math.floor(Date.now() / 1000) + 3600,
            },
            SECRET
        )
        const noScopeAuth = await sign(
            {
                aud: MAKER_AUTH_AUDIENCE,
                makerId: 'm1',
                makerHandle: 'alice',
                email: 'alice@example.com',
                exp: Math.floor(Date.now() / 1000) + 3600,
            },
            SECRET
        )
        assert.strictEqual(await verifyMakerSession(noScopeEdit, SECRET), null)
        assert.strictEqual(await verifyMakerAuthSession(noScopeAuth, SECRET), null)
    })
})

describe('maker magic-link authentication and handle ownership', () => {
    it('registers a maker via single-use magic link without storing plaintext tokens, and blocks handle takeover', async () => {
        const { db, stores } = createSharedFakeDb()
        let currentTime = NOW
        const sentLinks: Array<{ email: string; verifyUrl: string; handle: string }> = []
        const authRouter = createMakerAuthRouter({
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

        const rawToken = new URL(sentLinks[0].verifyUrl).searchParams.get('token') ?? ''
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

        // /auth/maker/me accepts the verified token
        const meRes = await authRouter.request('/auth/maker/me', {
            headers: { Authorization: `Bearer ${verifyBody.token}` },
        })
        assert.strictEqual(meRes.status, 200)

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
        assert.strictEqual(hijackRes.status, 409)
        assert.deepStrictEqual(await hijackRes.json(), { ok: false, error: 'handle_taken' })

        // 5. Expired magic links are rejected with 401
        const loginReq = await authRouter.request('/auth/maker/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'alice@example.com' }),
        })
        assert.strictEqual(loginReq.status, 200)
        const secondToken = new URL(sentLinks[1].verifyUrl).searchParams.get('token') ?? ''
        currentTime = new Date(NOW.getTime() + MAGIC_LINK_TTL_MS + 1000)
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
            slotDate: '2026-12-12',
            votes: 0,
            votesBySource: {},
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

        // 1. Unauthenticated caller submits a launch claiming makerHandle "alice"
        const submitRes = await submitRouter.request('/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url: 'https://spoof-launch.test',
                name: 'Spoof Launch',
                tagline: 'Quick test pitch',
                topics: ['tools'],
                makerHandle: 'alice',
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

        // 3. Replaying editToken on reviews, votes, and comments MUST fail with 401
        const reviewReplay = await reviewsRouter.request('/sites/target.test/reviews', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${editToken}`,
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
            headers: { Authorization: `Bearer ${editToken}` },
        })
        assert.strictEqual(voteReplay.status, 401)
        assert.strictEqual(stores[LAUNCH_VOTES_COLLECTION].length, 0)

        const commentReplay = await commentsRouter.request('/launches/target-launch/comments', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${editToken}`,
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

        // 5. Alice's authenticated session gets verified (1.0) vote weight because her claim is linked
        const aliceToken = await signMakerAuthSession(
            { makerId: 'maker-alice', makerHandle: 'alice', email: 'alice@example.com' },
            SECRET
        )
        const aliceVote = await votesRouter.request('/launches/target-launch/vote', {
            method: 'POST',
            headers: { Authorization: `Bearer ${aliceToken}` },
        })
        assert.strictEqual(aliceVote.status, 200)
        assert.strictEqual(stores[LAUNCH_VOTES_COLLECTION][0].source, 'verified')
        assert.strictEqual(stores[LAUNCH_VOTES_COLLECTION][0].weight, 1)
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
            assert.deepStrictEqual(await hijackClaim.json(), { error: 'handle_owned' })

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
