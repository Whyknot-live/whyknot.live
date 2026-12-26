/**
 * Where an editor looks at the votes on a launch and removes the fake ones.
 *
 * A removed vote is not deleted: its row stays with when and why, and it stops counting. This is
 * the one thing that can change a closed week, and the methodology page says so.
 */
import { Hono } from 'hono'
import { z } from 'zod'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { MAKERS_COLLECTION } from '../utils/maker-handle'
import { COUNTED_VOTE, LAUNCH_VOTES_COLLECTION, recountLaunchVotes } from '../utils/votes'
import { verifyAdminToken } from './admin'

type Row = Record<string, unknown>

export interface AdminVotesDb {
    collection(name: string): {
        find(filter: Row): {
            toArray(): Promise<Row[]>
            sort(order: Record<string, 1 | -1>): { limit(n: number): { toArray(): Promise<Row[]> } }
        }
        findOne(filter: Row): Promise<Row | null>
        countDocuments(filter: Row): Promise<number>
        updateOne(filter: Row, update: Row): Promise<{ matchedCount?: number; modifiedCount?: number }>
    }
}

export interface AdminVotesDeps {
    db?: () => Promise<AdminVotesDb>
    now?: () => Date
}

const removal = z.object({
    slug: z.string().trim().min(1).max(200),
    voterHandle: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(3).max(500),
})

const LIMIT = 200
const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : null)

export function createAdminVotesRouter(deps: AdminVotesDeps = {}): Hono {
    const router = new Hono()
    const now = deps.now ?? (() => new Date())
    const resolveDb = deps.db ?? (async () => {
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        return getDb() as unknown as AdminVotesDb
    })

    router.get('/admin/votes', verifyAdminToken, async (c) => {
        const slug = (c.req.query('slug') ?? '').trim()
        const removed = c.req.query('show') === 'removed'
        try {
            const db = await resolveDb()
            const rows = await db.collection(LAUNCH_VOTES_COLLECTION)
                .find({ ...(slug ? { slug } : {}), removedAt: { $exists: removed } })
                .sort({ createdAt: -1 })
                .limit(LIMIT)
                .toArray()
            const voterHandles = [...new Set(rows.map((row) => row.voterHandle))]
            // Every matching maker is needed: duplicate or historical maker rows must not consume
            // a separate cap and leave a voter on this page without an account age.
            const makers = await db.collection(MAKERS_COLLECTION)
                .find({ normalizedHandle: { $in: voterHandles } })
                .toArray()
            const joined = new Map(makers.map((maker) => [maker.normalizedHandle, iso(maker.createdAt)]))
            return c.json({
                ok: true,
                votes: rows.map((row) => ({
                    slug: row.slug,
                    voterHandle: row.voterHandle,
                    votedAt: iso(row.createdAt),
                    /** An account opened minutes before its vote is worth a second look. */
                    joinedAt: joined.get(row.voterHandle) ?? null,
                    removedAt: iso(row.removedAt),
                    reason: row.removedReason ?? null,
                })),
            })
        } catch (err) {
            apiLogger.error('Admin vote list failed', { error: err instanceof Error ? err.message : 'Unknown error' })
            return c.json({ error: 'server_error' }, 503)
        }
    })

    router.post('/admin/votes/remove', verifyAdminToken, async (c) => {
        const parsed = removal.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
        const { slug, voterHandle, reason } = parsed.data
        try {
            const db = await resolveDb()
            const votes = db.collection(LAUNCH_VOTES_COLLECTION)
            const launches = db.collection('submissions')
            const total = async () => recountLaunchVotes(launches, votes, slug)
            // Establish a launch's historical base before this removal changes its rows.
            await total()
            // Marked in one write, so the record and the reason cannot come apart, and a second
            // press finds nothing left to remove.
            const { modifiedCount } = await votes.updateOne(
                { slug, voterHandle, ...COUNTED_VOTE },
                { $set: { removedAt: now(), removedReason: reason } }
            )
            if (!modifiedCount) {
                await total()
                return c.json({ error: 'not_found' }, 404)
            }
            return c.json({ ok: true, votes: await total() })
        } catch (err) {
            apiLogger.error('Admin vote removal failed', { error: err instanceof Error ? err.message : 'Unknown error' })
            return c.json({ error: 'server_error' }, 503)
        }
    })

    return router
}

export default createAdminVotesRouter()
