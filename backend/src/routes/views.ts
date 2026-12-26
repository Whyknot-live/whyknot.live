/**
 * Page counters: an aggregate number of views per page per UTC day, held in our own database
 * and nothing else. This is the server-truth half of Jay's pick (`DECISIONS.md` R3, 30 Nov 2026:
 * "visitor counters: server-truth database counters now, plus self-hosted analytics later").
 *
 * It stores no cookie, no visit id, no IP and no user agent - only `{ path, day, count }` - so the
 * request is not a person and there is nothing to consent to. That is why the site's existing
 * cookie notice can keep its promise ("No analytics or advertising tracking is enabled").
 *
 * Abuse is bounded by the `/api/*` limiter every route already passes through (100 requests a
 * minute per address, `middleware/security.ts`). The sponsor beacon keeps its own budget because
 * an impression endpoint is hit many times per page; this one fires once per page view, so the
 * shared budget is the right size and a second limiter would be a second thing to get wrong.
 *
 * A store outage is an answer, not a throw: `{ ok: false }` with a 503, the same rule as
 * `routes/sites.ts`, so the caller can fall back without an exception.
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import {
    PAGE_VIEWS_COLLECTION,
    buildViewKey,
    normalizePagePath,
    sumViewCounts,
    viewDay,
} from '../utils/page-views'

/** The slice of the store these routes need, so a test can pass a fake. */
export interface ViewsStore {
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: Record<string, unknown>
    ): Promise<unknown>
    find(filter: Record<string, unknown>): {
        sort(order: Record<string, 1 | -1>): {
            limit(count: number): {
                toArray(): Promise<Array<{ count?: unknown }>>
            }
        }
    }
}

export interface ViewsDb {
    collection(name: string): ViewsStore
}

export interface ViewsDeps {
    db: () => Promise<ViewsDb>
}

/**
 * The most day rows one total will read: 3,650 days - ten years of daily rows for one page.
 *
 * This is a guard on one read, not a retention policy. The read sums the newest rows for a page,
 * so a cap a page could reach would publish a total that silently stopped counting: a number that
 * is wrong, not just old. Ten years sits beyond any page's plausible life on this site, so the
 * guard can only ever stop a runaway read. If it ever binds, the read is the thing to fix.
 */
export const VIEW_SUM_MAX_DAYS = 3650

export function createViewsRouter(deps: ViewsDeps): Hono {
    const router = new Hono()

    // A view names a path; an unbounded request body would make a free counter an abuse vector.
    router.use('/views', bodyLimit({ maxSize: 2 * 1024 }))

    // POST /views - record one view. Validated before any write, so a bad path is a 400 that
    // stores nothing rather than a row with a key a stranger chose.
    router.post('/views', async (c: Context) => {
        const body = await c.req.json().catch(() => null)
        const path = normalizePagePath((body as { path?: unknown } | null)?.path)
        if (!path) {
            return c.json({ error: 'invalid_request' }, 400)
        }
        try {
            const db = await deps.db()
            const key = buildViewKey(path, viewDay())
            await db
                .collection(PAGE_VIEWS_COLLECTION)
                .updateOne(key, { $inc: { count: 1 } }, { upsert: true })
            return c.json({ ok: true })
        } catch (err) {
            apiLogger.error('page view ingest failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            })
            return c.json({ ok: false }, 503)
        }
    })

    // GET /views?path=/launches/foo - the total for one page, summed across its day rows.
    router.get('/views', async (c: Context) => {
        const path = normalizePagePath(c.req.query('path'))
        if (!path) {
            return c.json({ error: 'invalid_request' }, 400)
        }
        try {
            const db = await deps.db()
            const rows = await db
                .collection(PAGE_VIEWS_COLLECTION)
                .find({ path })
                .sort({ day: -1 })
                // A cap so one read cannot scan a runaway collection; it is far beyond any
                // real page's daily-row history.
                .limit(VIEW_SUM_MAX_DAYS)
                .toArray()
            return c.json({ ok: true, path, count: sumViewCounts(rows) })
        } catch (err) {
            apiLogger.error('page view read failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                path,
            })
            return c.json({ ok: false, path, count: 0 }, 503)
        }
    })

    return router
}

async function defaultDb(): Promise<ViewsDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as ViewsDb
}

export default createViewsRouter({ db: defaultDb })
