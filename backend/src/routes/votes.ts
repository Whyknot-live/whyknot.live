/**
 * POST /api/launches/:slug/vote - a maker's backing for a launch.
 *
 * The only credential today is the maker session minted at submit
 * (`backend/src/utils/maker-session.ts`). What that session proves is WHO is voting - its maker
 * handle - and nothing more. It does not prove that the voter owns the launch being voted on:
 * backing someone else's launch is the ordinary case this board exists for, so a session minted
 * for one launch may vote on any launch that exists.
 *
 * The vote is keyed by (launch slug, voter handle), so a rotated token cannot vote twice on the
 * same launch, and one maker can still back as many launches as they like.
 *
 * The weight is never decided here: it comes from `utils/votes.ts`, the one backend place that
 * publishes the numbers, which the sync test fences against `frontend/src/lib/ranking.ts`. It is
 * the VOTER's weight - an approved domain claim on their handle is full, anything else a quarter.
 *
 * The fence is the unique index on {slug, voterHandle} in `launch_votes`. A duplicate is caught
 * from the duplicate-key error, never from a prior read, because two taps can race between any
 * read and the write.
 */
import { Hono } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { verifyMakerAuthSession } from '../utils/maker-session'
import { isSessionCurrent } from '../utils/maker-handle'
import { extractBearerToken, makerSessionSecret } from './submit'
import {
    CLAIMS_COLLECTION,
    LAUNCH_VOTES_COLLECTION,
    addVote,
    buildVoteDocument,
    ensureVoteUniqueness,
    isDuplicateVoteError,
    readVoteCounts,
    readVoterVerification,
    voterKey,
    type VoteCounts,
} from '../utils/votes'

/** The slice of the driver the routes need, so a test can pass a fake. */
export interface VotesCollection {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    insertOne(doc: Record<string, unknown>): Promise<unknown>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>
    ): Promise<{ matchedCount?: number }>
    deleteOne(filter: Record<string, unknown>): Promise<unknown>
    createIndex?(keys: Record<string, 1 | -1>, options?: Record<string, unknown>): Promise<unknown>
}

export interface VotesDb {
    /**
     * The claims collection is read through this same seam, so a test injects a fake claims store
     * and no test can reach a real database.
     */
    collection(name: string): VotesCollection
}

export interface VotesDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db?: () => Promise<VotesDb>
    /** The maker session key; a test signs its own tokens with a fixed secret. */
    secret?: () => string
    /** The clock, so a test can assert the stored `createdAt`. */
    now?: () => Date
}

async function defaultDb(): Promise<VotesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as VotesDb
}

function defaultSecret(): string {
    return makerSessionSecret(validateEnv())
}

/**
 * The fence is built once per database and the answer is cached only on success, so a transient
 * failure can be retried by the next vote. Its permanent home is the index list in
 * `utils/mongo.ts`; see the note beside `VOTE_UNIQUE_INDEX` in `utils/votes.ts`.
 */
const fenceReady = new WeakMap<object, true>()

function voteFenceReady(db: VotesDb): Promise<boolean> {
    if (fenceReady.get(db)) return Promise.resolve(true)
    return ensureVoteUniqueness(db.collection(LAUNCH_VOTES_COLLECTION)).then((ready) => {
        if (ready) fenceReady.set(db, true)
        return ready
    })
}

export function createVotesRouter(deps: VotesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? defaultSecret
    const now = deps.now ?? (() => new Date())

    router.post('/launches/:slug/vote', async (c) => {
        // Authenticate BEFORE the slug check and before any database work: an unauthenticated
        // caller (or a listing edit token from POST /api/submit) gets a 401 without reaching Mongo.
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Vote without a valid authenticated maker session', { slug: c.req.param('slug') })
            return c.json({ error: 'unauthorized' }, 401)
        }

        // The voter's key is the session's handle, and the session's own slug is not consulted:
        // it says which submission minted the token, not which launch the person may back.
        const voterHandle = voterKey(session.makerHandle)
        if (!voterHandle) {
            return c.json({ error: 'invalid_request' }, 400)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) {
            return c.json({ error: 'not_found' }, 404)
        }

        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ error: 'unauthorized' }, 401)
            }
            const submissions = db.collection('submissions')
            // Only a launch the public board can show may be backed. A queued or rejected
            // submission has no page, so a vote on it would be a count nobody could have given,
            // appearing out of nowhere the day it is approved. `PUBLIC_SUBMISSION_STATUS` in
            // `utils/catalog.ts` is the same string, repeated here to keep this module free of a
            // cycle through `utils/votes.ts`.
            const launchFilter = { slug, status: 'approved' }
            const launch = await submissions.findOne(launchFilter)
            if (!launch) {
                return c.json({ error: 'not_found' }, 404)
            }

            // Fail closed when the fence cannot be built: without it two racing taps can both
            // insert, and the count on the board would be a lie.
            if (!(await voteFenceReady(db))) {
                apiLogger.error('Vote refused: the unique fence is missing', { slug })
                return c.json({ error: 'voting_unavailable' }, 503)
            }

            // The weight belongs to the authenticated voter, not to the launch: an approved claim
            // bound to this maker account ID or verified email is full, everything else - including
            // a claims store we cannot read - is the unverified quarter.
            const claims = db.collection(CLAIMS_COLLECTION)
            const verification = await readVoterVerification(claims, {
                voterHandle,
                makerId: session.makerId,
                email: session.email,
            })
            if (verification.failed) {
                apiLogger.warn('Vote stored as unverified: the claims store could not be read', {
                    slug,
                })
            }

            const doc = buildVoteDocument({
                slug,
                makerHandle: session.makerHandle,
                voterVerified: verification.verified,
                now: now(),
            })
            if (!doc) {
                return c.json({ error: 'invalid_request' }, 400)
            }

            const votes = db.collection(LAUNCH_VOTES_COLLECTION)
            try {
                await votes.insertOne({ ...doc })
            } catch (err) {
                if (isDuplicateVoteError(err)) {
                    // A duplicate is refused as a WRITE, not as a request: the answer is the same
                    // board with created:false, so a double tap never shows an error for a vote
                    // that counted once. (409 would also be defensible; 200 is chosen because the
                    // client's job is to show the count, and the count is already right.)
                    const current = await submissions.findOne(launchFilter).catch(() => null)
                    const counts = readVoteCounts(current ?? launch)
                    return c.json({
                        ok: true,
                        votes: counts.votes,
                        bySource: counts.bySource,
                        created: false,
                    })
                }
                throw err
            }

            try {
                await submissions.updateOne(
                    launchFilter,
                    { $inc: { votes: 1, [`votesBySource.${doc.source}`]: 1 } }
                )
            } catch (err) {
                // Never count a vote we did not store, and never store a vote the board cannot
                // see: take the row back before the 500.
                await votes.deleteOne({ slug, voterHandle: doc.voterHandle }).catch(() => undefined)
                throw err
            }

            // `$inc` is unconditional, so read the board back for the true numbers. A failed read
            // falls back to the pre-vote count plus this vote rather than failing a vote that did
            // land and is already counted.
            const fresh = await submissions.findOne(launchFilter).catch(() => null)
            const counts: VoteCounts = fresh
                ? readVoteCounts(fresh)
                : addVote(readVoteCounts(launch), doc.source)

            // Never the voter's handle: a vote is a number on the board, not a face.
            return c.json({
                ok: true,
                votes: counts.votes,
                bySource: counts.bySource,
                created: true,
            })
        } catch (err) {
            apiLogger.error('Vote failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createVotesRouter()
