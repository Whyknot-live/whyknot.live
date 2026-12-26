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
 * - page views were once in that list. Jay decided them on 5 Dec 2026: a **public total on
 *   `/stats`**, and nothing per launch. So this route now publishes one aggregate - the sum of
 *   every counter row - and still no per-page or per-launch number, which would turn a launch
 *   into a traffic contest.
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
import { CLAIMS_COLLECTION, COUNTED_VOTE, LAUNCH_VOTES_COLLECTION } from '../utils/votes'
import { PAGE_VIEWS_COLLECTION, viewsByDaySeries, viewsSeriesDays } from '../utils/page-views'
import { apiLogger } from '../utils/logger'

const SUBMISSIONS_COLLECTION = 'submissions'

/** The slice of the driver these reads need, so a test can pass a fake. */
export interface StatsCollection {
    countDocuments(filter?: Record<string, unknown>): Promise<number>
    /**
     * Only the page-view reads use this. Driver-shaped (AUDIT-1213 B0): the real driver
     * returns a Cursor synchronously, so rows arrive only through `toArray()`.
     */
    aggregate(pipeline: Record<string, unknown>[]): { toArray(): Promise<Array<Record<string, unknown>>> }
}

export interface StatsDb {
    collection(name: string): StatsCollection
}

export interface StatsDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db: () => Promise<StatsDb>
    /** The clock for the viewsByDay window; a test pins it so the 14 days are exact. */
    now?: () => Date
}

/** Days in the board-frame sparkline series (decider #10 pick A): daily, not hourly — no finer buckets exist. */
export const VIEWS_SERIES_DAYS = 14

const defaultDeps: StatsDeps = {
    db: async () => {
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        return getDb() as unknown as StatsDb
    },
}

/**
 * The site's whole traffic, as the one number Jay chose to publish (5 Dec 2026).
 *
 * It is a `$group` sum over the counter rows, not a capped read: the counter stores one row per
 * page per UTC day (`utils/page-views.ts`), so a capped read would publish a total that silently
 * stopped counting. An empty or missing result is a real zero, which the page says out loud.
 */
async function readViewTotal(db: StatsDb): Promise<number> {
    const rows = await db
        .collection(PAGE_VIEWS_COLLECTION)
        .aggregate([{ $group: { _id: null, total: { $sum: '$count' } } }])
        .toArray()
    const total = rows[0]?.total
    return typeof total === 'number' && Number.isFinite(total) ? total : 0
}

/** Daily view totals for the last `VIEWS_SERIES_DAYS` UTC days ending today, zero-filled. */
async function readViewsByDay(db: StatsDb, now: Date): Promise<number[]> {
    const days = viewsSeriesDays(now, VIEWS_SERIES_DAYS)
    const rows = await db
        .collection(PAGE_VIEWS_COLLECTION)
        .aggregate([
            { $match: { day: { $gte: days[0] } } },
            { $group: { _id: '$day', total: { $sum: '$count' } } },
        ])
        .toArray()
    return viewsByDaySeries(rows, days)
}

/** The five figures, each with the filter that makes it mean what its label says. */
export async function readStats(db: StatsDb, now: Date = new Date()): Promise<{
    launches: number
    sites: number
    votes: number
    claims: number
    views: number
    viewsByDay: number[]
}> {
    // One round trip each, in parallel: the page is a snapshot, so a partly-read set is worse
    // than a slightly older one.
    const [launches, sites, votes, claims, views, viewsByDay] = await Promise.all([
        db.collection(SUBMISSIONS_COLLECTION).countDocuments({ status: PUBLIC_SUBMISSION_STATUS }),
        db.collection(SITE_SCANS_COLLECTION).countDocuments({ removed: { $ne: true } }),
        db.collection(LAUNCH_VOTES_COLLECTION).countDocuments(COUNTED_VOTE),
        db.collection(CLAIMS_COLLECTION).countDocuments({ status: 'approved' }),
        readViewTotal(db),
        readViewsByDay(db, now),
    ])
    return { launches, sites, votes, claims, views, viewsByDay }
}

export function createStatsRouter(deps: StatsDeps = defaultDeps): Hono {
    const router = new Hono()

    router.get('/stats', async (c) => {
        try {
            const db = await deps.db()
            const stats = await readStats(db, deps.now?.() ?? new Date())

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
