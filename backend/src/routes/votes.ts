/**
 * Voting on a launch: cast it, take it back, and read which launches you voted for.
 *
 * Anyone signed in has one vote per inbox per launch and every vote counts the same. Makers cannot
 * vote for their own launch. The rules and the week they run in are in `utils/vote-rules.ts`.
 *
 * Unique indexes on {slug, voterHandle} and {slug, inboxHash}, not a read before the write, stop
 * two taps or two aliases from casting a second vote at the same moment.
 */
import { Hono, type Context } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { verifyMakerAuthSession } from '../utils/maker-session'
import { ensureMakerIndexes, isSessionCurrent } from '../utils/maker-handle'
import { withinDailyCaps } from '../utils/maker-limits'
import { VOTES_PER_DAY, voteState } from '../utils/vote-rules'
import { extractBearerToken, makerSessionSecret } from './submit'
import {
    CLAIMS_COLLECTION,
    COUNTED_VOTE,
    LAUNCH_VOTES_COLLECTION,
    ensureVoteFence,
    inboxHash,
    isDuplicateVoteError,
    isOwnLaunch,
    voteCount,
    voterKey,
} from '../utils/votes'

type Row = Record<string, unknown>

/** The slice of the driver the routes need, so a test can pass a fake. */
export interface VotesCollection {
    findOne(filter: Row): Promise<Row | null>
    find(filter: Row): { sort(order: Record<string, 1 | -1>): { limit(n: number): { toArray(): Promise<Row[]> } } }
    insertOne(doc: Row): Promise<unknown>
    updateOne(filter: Row, update: Row): Promise<unknown>
    deleteOne(filter: Row): Promise<{ deletedCount?: number }>
}

export interface VotesDb {
    collection(name: string): VotesCollection
}

export interface VotesDeps {
    db?: () => Promise<VotesDb>
    secret?: () => string
    now?: () => Date
}

async function defaultDb(): Promise<VotesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as VotesDb
}

/** The day a launch goes live, as the public board dates it (`launchFromPublic` in the frontend). */
function launchDayOf(launch: Row): Date {
    const slot = typeof launch.slotDate === 'string' && launch.slotDate ? `${launch.slotDate}T00:00:00Z` : null
    return new Date((slot ?? launch.createdAt) as string)
}

export function createVotesRouter(deps: VotesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? (() => makerSessionSecret(validateEnv()))
    const now = deps.now ?? (() => new Date())

    /** The signed-in account and its keyed inbox, checked before any database work. */
    async function signedIn(c: Context) {
        const token = extractBearerToken(c.req.header('Authorization'))
        if (!token) return null
        const secret = resolveSecret()
        const session = await verifyMakerAuthSession(token, secret)
        const voterHandle = session ? voterKey(session.makerHandle) : null
        if (!session || !voterHandle) return null
        return { session, voterHandle, inboxHash: inboxHash(session.email, secret) }
    }

    function failed(c: Context, err: unknown) {
        apiLogger.error('Vote failed', { error: err instanceof Error ? err.message : 'Unknown error', slug: c.req.param('slug') })
        return c.json({ error: 'server_error' }, 500)
    }

    /** Everything casting and taking back have in common, up to the open week. */
    async function openLaunch(c: Context) {
        const voter = await signedIn(c)
        if (!voter) return { refused: c.json({ error: 'unauthorized' }, 401) }
        const db = await resolveDb()
        if (!(await isSessionCurrent(db, voter.session))) return { refused: c.json({ error: 'unauthorized' }, 401) }

        // Only a launch the public board shows can be voted on.
        const launchFilter = { slug: (c.req.param('slug') ?? '').trim(), status: 'approved' }
        const launch = await db.collection('submissions').findOne(launchFilter)
        if (!launch) return { refused: c.json({ error: 'not_found' }, 404) }
        const votesNow = async () => voteCount((await db.collection('submissions').findOne(launchFilter))?.votes)
        const addToCount = (by: 1 | -1) => db.collection('submissions').updateOne(launchFilter, { $inc: { votes: by } })
        const slug = launchFilter.slug
        const row = { slug, voterHandle: voter.voterHandle, inboxHash: voter.inboxHash }
        // The handle also finds legacy rows, which have no inbox hash to match.
        const identity = { $or: [{ slug, voterHandle: voter.voterHandle }, { slug, inboxHash: voter.inboxHash }] }
        return { ...voter, db, launch, votesNow, addToCount, row, identity }
    }

    router.post('/launches/:slug/vote', async (c) => {
        try {
            const open = await openLaunch(c)
            if (open.refused) return open.refused
            const { db, launch, session, row, identity, votesNow, addToCount } = open
            const votes = db.collection(LAUNCH_VOTES_COLLECTION)

            if (await isOwnLaunch(db.collection(CLAIMS_COLLECTION), launch, session)) {
                return c.json({ error: 'own_launch' }, 403)
            }
            if (!(await ensureVoteFence(db)) || !(await ensureMakerIndexes(db))) {
                return c.json({ error: 'voting_unavailable' }, 503)
            }

            const at = now()
            const state = voteState(launchDayOf(launch), at)
            if (state !== 'open') return c.json({ error: `voting_${state}` }, 409)

            const already = async () => {
                const held = await votes.findOne(identity)
                if (held?.removedAt) return c.json({ error: 'vote_removed' }, 403)
                return held ? c.json({ ok: true, votes: await votesNow(), created: false }) : null
            }
            const held = await already()
            if (held) return held

            try {
                await votes.insertOne({ ...row, makerId: session.makerId, createdAt: at })
            } catch (err) {
                if (!isDuplicateVoteError(err)) throw err
                return (await already()) ?? c.json({ ok: true, votes: await votesNow(), created: false })
            }
            /** Drops a vote that did not reach the count. If a take-back got to the row first, it
             *  already lowered the count for it, and that is put right instead. */
            const drop = async () => {
                if ((await votes.deleteOne(row)).deletedCount !== 1) await addToCount(1)
            }
            // The row comes first, so pressing twice at once uses one of the day's votes, not two.
            let counted = false
            try {
                counted = await withinDailyCaps(db, at, [[`vote:${session.makerId}`, VOTES_PER_DAY]])
                if (counted) await addToCount(1)
            } catch (err) {
                await drop()
                throw err
            }
            if (!counted) {
                await drop()
                return c.json({ error: 'daily_limit' }, 429)
            }
            // The voter's name and address never leave the server: a vote is a number on the board.
            return c.json({ ok: true, votes: await votesNow(), created: true })
        } catch (err) {
            return failed(c, err)
        }
    })

    router.delete('/launches/:slug/vote', async (c) => {
        try {
            const open = await openLaunch(c)
            if (open.refused) return open.refused
            const { db, launch, identity, votesNow, addToCount } = open
            const votes = db.collection(LAUNCH_VOTES_COLLECTION)

            // A closed week keeps its result, so a vote cannot leave it either.
            const state = voteState(launchDayOf(launch), now())
            if (state !== 'open') return c.json({ error: `voting_${state}` }, 409)

            const held = await votes.findOne({ ...identity, ...COUNTED_VOTE })
            // Use the stored handle as an alias may be taking back another account's row.
            const heldRow = held ? { slug: held.slug, voterHandle: held.voterHandle } : null
            // Of two take-backs at once only one deletes the row, and only that one moves the count.
            const taken = heldRow
                ? (await votes.deleteOne({ ...heldRow, ...COUNTED_VOTE })).deletedCount === 1
                : false
            if (taken) {
                try {
                    await addToCount(-1)
                } catch (err) {
                    await votes.insertOne(held!)
                    throw err
                }
            }
            return c.json({ ok: true, votes: await votesNow(), takenBack: taken })
        } catch (err) {
            return failed(c, err)
        }
    })

    /** The launches this inbox has a vote on, newest first, including legacy rows for this handle. */
    router.get('/votes/mine', async (c) => {
        try {
            const voter = await signedIn(c)
            if (!voter) return c.json({ error: 'unauthorized' }, 401)
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, voter.session))) return c.json({ error: 'unauthorized' }, 401)
            const rows = await db.collection(LAUNCH_VOTES_COLLECTION)
                .find({
                    $or: [{ voterHandle: voter.voterHandle }, { inboxHash: voter.inboxHash }],
                    ...COUNTED_VOTE,
                })
                .sort({ createdAt: -1 })
                .limit(500)
                .toArray()
            return c.json({ slugs: rows.map((row) => row.slug) })
        } catch (err) {
            return failed(c, err)
        }
    })

    return router
}

export default createVotesRouter()
