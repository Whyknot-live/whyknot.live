import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { createVotesRouter, type VotesCollection, type VotesDb } from '../routes/votes'
import { signMakerAuthSession, signMakerSession } from '../utils/maker-session'
import {
    CLAIMS_COLLECTION,
    LAUNCH_VOTES_COLLECTION,
    VOTE_SOURCES,
    VOTE_WEIGHTS,
    isApprovedClaim,
} from '../utils/votes'

const SECRET = 'vote_test_secret_at_least_32_characters'
const NOW = new Date('2026-12-04T12:00:00.000Z')

type Row = Record<string, unknown>

/** Every method a route might call, with a loud default so an unexpected call is a failure. */
function makeCollection(overrides: Partial<VotesCollection> = {}): VotesCollection {
    const unused = async (): Promise<never> => {
        throw new Error('the route called a collection method this fake does not expect')
    }
    const collection: VotesCollection = {
        findOne: unused,
        insertOne: unused,
        updateOne: unused,
        deleteOne: unused,
    }
    return Object.assign(collection, overrides)
}

/**
 * The claims read as the store would answer it: an equality on `status`, and the anchored
 * case-insensitive handle match `approvedClaimFilter` builds. A fake that only compared strings
 * would hide a case bug the real store would show.
 */
function matchesRegexOrEq(value: unknown, condition: unknown): boolean {
    if (condition && typeof condition === 'object') {
        const { $regex, $options, $exists } = condition as {
            $regex?: string
            $options?: string
            $exists?: boolean
        }
        if (typeof $exists === 'boolean') {
            const present = value !== undefined
            return present === $exists
        }
        if (typeof $regex === 'string') {
            const pattern = new RegExp($regex, typeof $options === 'string' ? $options : '')
            return typeof value === 'string' && pattern.test(value)
        }
    }
    return value === condition
}

function matchesClaim(row: Row, filter: Row): boolean {
    if (filter.status !== undefined && row.status !== filter.status) return false

    if (filter.makerHandle !== undefined && !matchesRegexOrEq(row.makerHandle, filter.makerHandle)) {
        return false
    }

    if (Array.isArray(filter.$or)) {
        return (filter.$or as Row[]).some((branch) =>
            Object.entries(branch).every(([key, cond]) => matchesRegexOrEq(row[key], cond))
        )
    }

    return true
}

interface FakeOptions {
    launches?: Row[]
    claims?: Row[]
    /** The negative control: any database access throws. */
    throwOnUse?: boolean
    /** The claims store is down: the vote must still be accepted, at the unverified quarter. */
    throwOnClaims?: boolean
}

/**
 * A fake driver over plain rows. `launch_votes` enforces the unique (slug, voterHandle) fence by
 * throwing MongoDB's duplicate-key code, so the route's error path is exercised, not bypassed.
 */
function fakeDb(options: FakeOptions = {}) {
    const launches = options.launches ?? []
    const claims = options.claims ?? []
    const voteRows: Row[] = []

    function collection(name: string): VotesCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched')

        if (name === 'submissions') {
            return makeCollection({
                findOne: async (filter) =>
                    launches.find(
                        (row) =>
                            row.slug === filter.slug &&
                            (filter.status === undefined || row.status === filter.status)
                    ) ?? null,
                updateOne: async (filter, update) => {
                    const row = launches.find((candidate) => candidate.slug === filter.slug)
                    if (!row) return { matchedCount: 0 }
                    const inc = (update as { $inc?: Record<string, number> }).$inc ?? {}
                    for (const [path, amount] of Object.entries(inc)) {
                        if (path === 'votes') {
                            row.votes = Number(row.votes ?? 0) + amount
                        } else if (path.startsWith('votesBySource.')) {
                            const source = path.slice('votesBySource.'.length)
                            const bySource =
                                (row.votesBySource as Record<string, number> | undefined) ?? {}
                            bySource[source] = (bySource[source] ?? 0) + amount
                            row.votesBySource = bySource
                        }
                    }
                    return { matchedCount: 1 }
                },
            })
        }

        if (name === 'makers') return makeCollection({ findOne: async (filter) => ({ makerId: filter.makerId }), })

        if (name === CLAIMS_COLLECTION) {
            return makeCollection({
                findOne: async (filter) => {
                    if (options.throwOnClaims) throw new Error('the claims store is unreachable')
                    return claims.find((row) => matchesClaim(row, filter)) ?? null
                },
            })
        }

        if (name === LAUNCH_VOTES_COLLECTION) {
            return makeCollection({
                insertOne: async (doc) => {
                    const clash = voteRows.some(
                        (row) => row.slug === doc.slug && row.voterHandle === doc.voterHandle
                    )
                    if (clash) {
                        const err = new Error('E11000 duplicate key') as Error & { code?: number }
                        err.code = 11000
                        throw err
                    }
                    voteRows.push(doc)
                    return { acknowledged: true }
                },
                deleteOne: async (filter) => {
                    const index = voteRows.findIndex(
                        (row) => row.slug === filter.slug && row.voterHandle === filter.voterHandle
                    )
                    if (index >= 0) voteRows.splice(index, 1)
                    return { deletedCount: index >= 0 ? 1 : 0 }
                },
            })
        }

        throw new Error(`unexpected collection ${name}`)
    }

    return { db: { collection } as VotesDb, launches, claims, voteRows }
}

function launch(overrides: Row = {}): Row {
    return {
        slug: 'acme',
        url: 'https://acme.test/',
        status: 'approved',
        votes: 0,
        votesBySource: {},
        ...overrides,
    }
}

/** An approved domain claim, the row `routes/admin.ts:376-385` serves once an editor decides. */
function approvedClaim(overrides: Row = {}): Row {
    return {
        claimId: 'a1b2c3d4e5f60718293a4b5c',
        makerHandle: 'jay',
        makerId: 'maker-jay',
        ownerEmail: 'jay@example.com',
        domain: 'jay.test',
        method: 'dns',
        status: 'approved',
        ...overrides,
    }
}

function routerFor(db: VotesDb) {
    return createVotesRouter({ db: async () => db, secret: () => SECRET, now: () => NOW })
}

async function vote(
    router: ReturnType<typeof routerFor>,
    slug: string,
    session: { slug?: string; makerHandle: string; makerId?: string; email?: string } | null
) {
    const headers: Record<string, string> = {}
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
    return router.request(`/launches/${slug}/vote`, { method: 'POST', headers })
}

type VoteBody = {
    ok: boolean
    votes: number
    bySource: Record<string, number>
    created: boolean
}

describe('the vote weight constant', () => {
    it('publishes exactly the two numbers the site prints in frontend/src/lib/ranking.ts', () => {
        const source = readFileSync(
            new URL('../../../frontend/src/lib/ranking.ts', import.meta.url),
            'utf8'
        )
        const start = source.indexOf('export const VOTE_WEIGHTS = {')
        assert.ok(start > -1, 'the frontend must still publish VOTE_WEIGHTS')
        const end = source.indexOf('} as const', start)
        assert.ok(end > start, 'VOTE_WEIGHTS must still end with `} as const`')

        // Comments can carry numbers for other reasons (the discarded 0.1 tier); they are not
        // weights, so only the declarations themselves are read.
        const block = source
            .slice(start, end)
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/[^\n]*/g, '')

        const published: Record<string, number> = {}
        for (const match of block.matchAll(/([A-Za-z_][\w]*)\s*:\s*(-?\d+(?:\.\d+)?)/g)) {
            published[match[1]] = Number(match[2])
        }

        assert.deepStrictEqual(
            published,
            { ...VOTE_WEIGHTS },
            'the backend copy and the published methodology table must agree'
        )
        assert.deepStrictEqual(
            Object.keys(published).sort(),
            [...VOTE_SOURCES].sort(),
            'two weight keys, never a third'
        )
    })
})

describe('POST /api/launches/:slug/vote', () => {
    it('refuses a duplicate vote as a write and keeps the count at one', async () => {
        const { db, voteRows } = fakeDb({ launches: [launch()] })
        const router = routerFor(db)

        const first = await vote(router, 'acme', { slug: 'acme', makerHandle: 'Jay' })
        assert.strictEqual(first.status, 200)
        const firstBody = (await first.json()) as VoteBody
        assert.deepStrictEqual(firstBody, {
            ok: true,
            votes: 1,
            bySource: { unverified: 1 },
            created: true,
        })

        // A second session for the same handle on the same launch - what a rotated token looks
        // like - is the same vote, even with the handle's case changed.
        const second = await vote(router, 'acme', { slug: 'acme', makerHandle: 'JAY' })
        assert.strictEqual(second.status, 200)
        const secondBody = (await second.json()) as VoteBody
        assert.deepStrictEqual(secondBody, {
            ok: true,
            votes: 1,
            bySource: { unverified: 1 },
            created: false,
        })

        assert.strictEqual(voteRows.length, 1, 'one stored vote for one person on one launch')
        assert.strictEqual(
            JSON.stringify(secondBody).toLowerCase().includes('jay'),
            false,
            'the response never carries a voter handle'
        )
    })

    it('applies the unverified weight when the voter holds no approved claim', async () => {
        const { db, voteRows } = fakeDb({
            launches: [launch()],
            // Pending and rejected claims prove nothing, whatever domain they name.
            claims: [
                approvedClaim({ status: 'pending' }),
                approvedClaim({ claimId: 'f'.repeat(24), status: 'rejected', domain: 'x.test' }),
            ],
        })
        const router = routerFor(db)

        const response = await vote(router, 'acme', { slug: 'acme', makerHandle: 'jay' })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as VoteBody
        assert.deepStrictEqual(body, {
            ok: true,
            votes: 1,
            bySource: { unverified: 1 },
            created: true,
        })
        assert.deepStrictEqual(voteRows[0], {
            slug: 'acme',
            voterHandle: 'jay',
            weight: 0.25,
            source: 'unverified',
            createdAt: NOW,
        })
    })

    it('applies full weight when an approved claim exists for the voter, whatever its case', async () => {
        const { db, voteRows } = fakeDb({
            launches: [launch()],
            claims: [approvedClaim({ makerHandle: 'Jay' })],
        })
        const router = routerFor(db)

        const response = await vote(router, 'acme', { slug: 'acme', makerHandle: 'jay' })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as VoteBody
        assert.deepStrictEqual(body, {
            ok: true,
            votes: 1,
            bySource: { verified: 1 },
            created: true,
        })
        assert.deepStrictEqual(voteRows[0], {
            slug: 'acme',
            voterHandle: 'jay',
            weight: 1,
            source: 'verified',
            createdAt: NOW,
        })
    })

    it('accepts the vote at a quarter when there are no claims at all (negative control)', async () => {
        const { db, voteRows } = fakeDb({ launches: [launch()] })
        const router = routerFor(db)

        const response = await vote(router, 'acme', { slug: 'acme', makerHandle: 'jay' })
        assert.strictEqual(response.status, 200)
        assert.strictEqual(voteRows[0].source, 'unverified')
        assert.strictEqual(voteRows[0].weight, 0.25)
    })

    it('accepts the vote as unverified when the claims store is down, never as verified', async () => {
        const { db, voteRows } = fakeDb({ launches: [launch()], throwOnClaims: true })
        const router = routerFor(db)

        const response = await vote(router, 'acme', { slug: 'acme', makerHandle: 'jay' })
        assert.strictEqual(response.status, 200, 'a broken claims store must not block voting')
        const body = (await response.json()) as VoteBody
        assert.deepStrictEqual(body, {
            ok: true,
            votes: 1,
            bySource: { unverified: 1 },
            created: true,
        })
        assert.strictEqual(
            voteRows[0].source,
            'unverified',
            'an unreadable store must not be read as trust'
        )
    })

    it('401s an unauthenticated vote without touching the database (negative control)', async () => {
        const { db } = fakeDb({ launches: [launch()], throwOnUse: true })
        const router = routerFor(db)

        const anonymous = await vote(router, 'acme', null)
        assert.strictEqual(anonymous.status, 401)
        assert.deepStrictEqual(await anonymous.json(), { error: 'unauthorized' })

        const garbage = await router.request('/launches/acme/vote', {
            method: 'POST',
            headers: { Authorization: 'Bearer not-a-real-token' },
        })
        assert.strictEqual(garbage.status, 401)
        assert.deepStrictEqual(await garbage.json(), { error: 'unauthorized' })

        const editToken = await signMakerSession({ slug: 'acme', makerHandle: 'jay' }, SECRET)
        const listingTokenRes = await router.request('/launches/acme/vote', {
            method: 'POST',
            headers: { Authorization: `Bearer ${editToken}` },
        })
        assert.strictEqual(listingTokenRes.status, 401)
        assert.deepStrictEqual(await listingTokenRes.json(), { error: 'unauthorized' })
    })

    it('404s a launch that does not exist, whatever launch the session was minted for', async () => {
        const { db, voteRows } = fakeDb({ launches: [] })
        const router = routerFor(db)

        const response = await vote(router, 'missing', { slug: 'another-launch', makerHandle: 'jay' })
        assert.strictEqual(response.status, 404)
        assert.deepStrictEqual(await response.json(), { error: 'not_found' })
        assert.strictEqual(voteRows.length, 0)
    })

    it('lets a session minted for launch A vote on launch B, under the voter handle', async () => {
        const { db, voteRows } = fakeDb({
            launches: [
                launch({ slug: 'acme' }),
                launch({ slug: 'beta', url: 'https://beta.test/' }),
            ],
            claims: [approvedClaim({ makerHandle: 'jay' })],
        })
        const router = routerFor(db)

        const response = await vote(router, 'beta', { slug: 'acme', makerHandle: 'jay' })
        assert.strictEqual(response.status, 200, 'backing another launch is the point')
        const body = (await response.json()) as VoteBody
        assert.deepStrictEqual(body, {
            ok: true,
            votes: 1,
            bySource: { verified: 1 },
            created: true,
        })

        // Stored against the launch voted on and the VOTER's handle, weighted by the voter's own
        // claim - not by the launch the token was minted for.
        assert.deepStrictEqual(voteRows, [
            {
                slug: 'beta',
                voterHandle: 'jay',
                weight: 1,
                source: 'verified',
                createdAt: NOW,
            },
        ])
        // No second source key: the vote was full weight and nothing else was written.
        assert.deepStrictEqual(Object.keys(body.bySource), ['verified'])
        assert.strictEqual(
            JSON.stringify(body).toLowerCase().includes('jay'),
            false,
            'the response never carries a voter handle'
        )
    })

    it('refuses a second vote from the same handle on launch B, even from a session for launch C', async () => {
        const { db, voteRows } = fakeDb({
            launches: [launch({ slug: 'beta' }), launch({ slug: 'gamma' })],
        })
        const router = routerFor(db)

        const first = await vote(router, 'beta', { slug: 'beta', makerHandle: 'jay' })
        assert.strictEqual(first.status, 200)
        assert.strictEqual(((await first.json()) as VoteBody).created, true)

        // A different session (minted for launch C) and a different case is still the same voter
        // on the same launch: the (slug, voterHandle) fence holds across sessions.
        const second = await vote(router, 'beta', { slug: 'gamma', makerHandle: 'JAY' })
        assert.strictEqual(second.status, 200)
        const secondBody = (await second.json()) as VoteBody
        assert.deepStrictEqual(secondBody, {
            ok: true,
            votes: 1,
            bySource: { unverified: 1 },
            created: false,
        })
        assert.strictEqual(voteRows.length, 1, 'one person, one launch, one vote')
    })

    it('reads the maker session before any database call and never gates on the launch it names (source guard)', () => {
        const src = readFileSync(new URL('../routes/votes.ts', import.meta.url), 'utf8')
        const start = src.indexOf("router.post('/launches/:slug/vote'")
        assert.ok(start > -1, 'the vote route must exist')
        const body = src.slice(start)
        const authAt = body.indexOf('extractBearerToken(')
        const denyAt = body.indexOf("error: 'unauthorized'")
        const dbAt = body.indexOf('await resolveDb()')
        assert.ok(authAt > -1 && denyAt > -1 && dbAt > -1, 'auth, the 401 and the db call must exist')
        assert.ok(authAt < denyAt, 'the maker session must be read before the 401 is returned')
        assert.ok(denyAt < dbAt, 'the 401 must be returned before the database is resolved')

        // The session proves WHO is voting; it says nothing about which launch they may back, and
        // a session-slug comparison here would hold every launch to one vote.
        assert.strictEqual(
            body.includes('session.slug'),
            false,
            'the vote route must not compare the session slug with the launch slug'
        )
        assert.strictEqual(body.includes('forbidden'), false, 'no launch-ownership 403')

        // The badge flag was never written, so it can never be read: the claims store is truth.
        assert.strictEqual(body.includes('site_scans'), false, 'the vote path reads no scan row')
        const utils = readFileSync(new URL('../utils/votes.ts', import.meta.url), 'utf8')
        assert.strictEqual(utils.includes('site_scans'), false, 'the weight reads no scan row')
    })
})

describe('the vote boundary', () => {
    // A vote on a submission nobody can see yet would surface later as a count nobody could have
    // given. The public catalog serves approved rows only, so the vote route does too.
    it('refuses a launch that is not approved, without writing a row', async () => {
        const { db, voteRows } = fakeDb({ launches: [launch({ status: 'queued' })] })
        const router = routerFor(db)
        const res = await vote(router, 'acme', { slug: 'acme', makerHandle: 'jay' })
        assert.strictEqual(res.status, 404)
        assert.strictEqual(voteRows.length, 0)
    })

    // Belt and braces on the weight: a row for somebody else or an unlinked handle string must
    // never confer the full vote, even if a driver or a fake ever answers a filter with one.
    it('never takes full weight from an approved claim for another handle or another maker account', () => {
        const jay = { voterHandle: 'jay', makerId: 'maker-jay', email: 'jay@example.com' }
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jo', makerId: 'maker-jay', ownerEmail: 'jay@example.com' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'Jay', makerId: 'maker-jay' }, jay),
            true
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'Jay', ownerEmail: 'JAY@example.com' }, jay),
            true
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jay', makerId: 'other-maker', ownerEmail: 'jay@example.com' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jay', ownerEmail: 'someone-else@example.com' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jay' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'pending', makerHandle: 'jay', makerId: 'maker-jay' }, jay),
            false
        )
        assert.strictEqual(isApprovedClaim(null, jay), false)
    })
})
