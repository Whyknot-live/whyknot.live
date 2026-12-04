/**
 * Public statistics: four counts, each of which is already visible somewhere in the product.
 *
 * This route exists because `GOAL.md` asks for `/stats` "over real numbers", and a page that
 * invents or hardcodes a figure is worse than no page: it makes a claim about the business that
 * is not true. So every number here is a `countDocuments` against the same filter the public page
 * beside it already uses, and nothing is a literal.
 *
 * What is deliberately NOT here, and why (each would be a disclosure decision, not an engineering
 * one):
 *
 * - the waitlist size, signup counts and interest split: gated behind `verifyAdminToken` at
 *   `routes/admin.ts:273`; publishing them is a business call.
 * - revenue, orders and refunds: money, and no public page has ever shown them.
 * - newsletter subscriber counts and address lists: the same call as the waitlist.
 * - page views: we count them (`routes/views.ts`), but publishing the site's own traffic is a
 *   different decision and the test at `tests/stats.test.ts` fails if this route grows that key.
 *
 * A store outage is an answer, not a throw: `{ ok: false }` with a 503, the same rule as
 * `routes/sites.ts`. It must never fall back to zeros, because zeros are a real reading (a fresh
 * database) and the page has to be able to tell "nothing yet" from "could not count".
 */
import { Hono } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { PUBLIC_SUBMISSION_STATUS } from '../utils/catalog'
import { SITE_SCANS_COLLECTION } from '../utils/sites'
import { CLAIMS_COLLECTION, LAUNCH_VOTES_COLLECTION } from '../utils/votes'
import { apiLogger } from '../utils/logger'

const SUBMISSIONS_COLLECTION = 'submissions'

/** The slice of the driver these reads need, so a test can pass a fake. */
export interface StatsCollection {
    countDocuments(filter?: Record<string, unknown>): Promise<number>
}

export interface StatsDb {
    collection(name: string): StatsCollection
}

export interface StatsDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db: () => Promise<StatsDb>
}

const defaultDeps: StatsDeps = {
    db: async () => {
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        return getDb() as unknown as StatsDb
    },
}

/** The four figures, each with the filter that makes it mean what its label says. */
export async function readStats(db: StatsDb): Promise<{
    launches: number
    sites: number
    votes: number
    claims: number
}> {
    // One round trip each, in parallel: the page is a snapshot, so a partly-read set is worse
    // than a slightly older one.
    const [launches, sites, votes, claims] = await Promise.all([
        db.collection(SUBMISSIONS_COLLECTION).countDocuments({ status: PUBLIC_SUBMISSION_STATUS }),
        db.collection(SITE_SCANS_COLLECTION).countDocuments({}),
        db.collection(LAUNCH_VOTES_COLLECTION).countDocuments({}),
        db.collection(CLAIMS_COLLECTION).countDocuments({ status: 'approved' }),
    ])
    return { launches, sites, votes, claims }
}

export function createStatsRouter(deps: StatsDeps = defaultDeps): Hono {
    const router = new Hono()

    router.get('/stats', async (c) => {
        try {
            const db = await deps.db()
            const stats = await readStats(db)

            // `readAt` lets the page show when it was counted, so a stale build is visible
            // rather than passed off as current.
            return c.json({ ok: true, readAt: new Date().toISOString(), stats })
        } catch (err) {
            apiLogger.error('public stats read failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            })
            return c.json({ ok: false }, 503)
        }
    })

    return router
}

// The wired instance: production resolves the store lazily, exactly as `routes/views.ts` does.
export default createStatsRouter(defaultDeps)
