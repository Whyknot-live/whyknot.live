/**
 * Watches on a site profile: `GET /api/sites/:slug/watches` and `PUT` on the same path.
 *
 * The subject is the profile slug, the page's own key (`routes/sites.ts:67-78`). The caller is a
 * device key in the `X-Watch-Key` header: a random id the browser mints once
 * (`frontend/src/lib/watches.ts`). There is no account and no cookie; the key is a preference
 * holder, not a person, and the privacy policy names it (`/privacy-policy`).
 *
 * GET is public because the count is public: a profile prints how many devices watch it. Only when
 * a valid key is offered does the answer also carry that device's own `watching` and `alerts`, so
 * one visitor can never read another's choices.
 *
 * PUT is the only write. The unique (slug, deviceKey) index is the fence, not a prior read, so two
 * clicks that race cannot become two watchers. The count in every answer is read back from the
 * store after the write: a number computed from one request would disagree with the next GET.
 *
 * An outage is an answer: `503 { ok: false }` with no count, because `0` would read as a real,
 * unwatched site.
 */
import { Hono } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import {
    WATCHES_COLLECTION,
    countWatchers,
    ensureWatchUniqueness,
    isDuplicateWatchError,
    normaliseDeviceKey,
    parseWatchInput,
    toWatchState,
} from '../utils/watches'

/** The slice of the driver the routes need, so a test can pass a fake. */
export interface WatchesCollection {
    find(filter: Record<string, unknown>): { toArray(): Promise<Record<string, unknown>[]> }
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: { upsert?: boolean }
    ): Promise<{ matchedCount?: number; modifiedCount?: number; upsertedCount?: number }>
    deleteOne(filter: Record<string, unknown>): Promise<{ deletedCount?: number }>
    createIndex?(
        keys: Record<string, 1 | -1>,
        options?: Record<string, unknown>,
        commandOptions?: Record<string, unknown>
    ): Promise<unknown>
}

export interface WatchesDb {
    collection(name: string): WatchesCollection
}

export interface WatchesDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db?: () => Promise<WatchesDb>
    /** The clock, so a test can assert the stored dates. */
    now?: () => Date
}

async function defaultDb(): Promise<WatchesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as WatchesDb
}

/**
 * The fence is built once per database and the answer is cached only on success, so a transient
 * failure can be retried by the next watch. Its permanent home is the index list in
 * `utils/mongo.ts`; see the note beside `WATCH_UNIQUE_INDEX`.
 */
const fenceReady = new WeakMap<object, true>()

function watchFenceReady(db: WatchesDb): Promise<boolean> {
    const collection = db.collection(WATCHES_COLLECTION)
    if (fenceReady.get(db)) return Promise.resolve(true)
    return ensureWatchUniqueness(collection).then((ready) => {
        if (ready) fenceReady.set(db, true)
        return ready
    })
}

/** The count after a write, from the rows themselves rather than from this request's own change. */
async function readCount(db: WatchesDb, slug: string): Promise<number> {
    const rows = await db.collection(WATCHES_COLLECTION).find({ slug }).toArray()
    return countWatchers(rows)
}

export function createWatchesRouter(deps: WatchesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb

    router.get('/sites/:slug/watches', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }
        // An absent header is the public read. A present but malformed one is refused: silently
        // treating it as absent would hide a client bug and hand back "not watching" instead.
        const offeredKey = c.req.header('X-Watch-Key')
        let deviceKey: string | null = null
        if (offeredKey !== undefined && offeredKey.trim() !== '') {
            deviceKey = normaliseDeviceKey(offeredKey)
            if (!deviceKey) {
                return c.json({ ok: false, error: 'invalid_key' }, 400)
            }
        }

        try {
            const db = await resolveDb()
            const collection = db.collection(WATCHES_COLLECTION)
            const count = await readCount(db, slug)
            if (!deviceKey) {
                return c.json({ ok: true, count })
            }
            const row = await collection.findOne({ slug, deviceKey })
            const state = toWatchState(row)
            return c.json({ ok: true, count, watching: state.watching, alerts: state.alerts })
        } catch (err) {
            apiLogger.error('Public watchers error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            // No `count`: an outage must not be readable as "nobody watches this".
            return c.json({ ok: false }, 503)
        }
    })

    router.put('/sites/:slug/watches', async (c) => {
        // The key is checked before the slug and before any database work: a caller without one
        // cannot write, and nothing reaches Mongo on their behalf.
        const deviceKey = normaliseDeviceKey(c.req.header('X-Watch-Key'))
        if (!deviceKey) {
            return c.json({ ok: false, error: 'invalid_key' }, 400)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }

        let payload: unknown
        try {
            payload = await c.req.json()
        } catch {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }
        const input = parseWatchInput(payload)
        if (!input.ok) {
            return c.json({ ok: false, error: 'invalid_request', reason: input.reason }, 400)
        }

        try {
            const db = await resolveDb()
            // A saved watch that cannot be counted is not saved: fail closed when the fence is
            // missing, because two racing clicks would otherwise become two watchers.
            if (input.watching && !(await watchFenceReady(db))) {
                apiLogger.error('Watch refused: the unique fence is missing', { slug })
                return c.json({ ok: false, error: 'watches_unavailable' }, 503)
            }

            const collection = db.collection(WATCHES_COLLECTION)
            const at = (deps.now ?? (() => new Date()))()
            if (input.watching) {
                try {
                    await collection.updateOne(
                        { slug, deviceKey },
                        {
                            $set: { alerts: input.alerts, updatedAt: at },
                            $setOnInsert: { createdAt: at },
                        },
                        { upsert: true }
                    )
                } catch (err) {
                    // Two racing first writes: one owns the row now, so this is a plain update.
                    if (!isDuplicateWatchError(err)) throw err
                    await collection.updateOne(
                        { slug, deviceKey },
                        { $set: { alerts: input.alerts, updatedAt: at } }
                    )
                }
            } else {
                // Unwatch is idempotent: a row that is already gone is the state the caller asked
                // for, not an error.
                await collection.deleteOne({ slug, deviceKey })
            }

            const count = await readCount(db, slug)
            return c.json({
                ok: true,
                count,
                watching: input.watching,
                alerts: input.alerts,
            })
        } catch (err) {
            apiLogger.error('Watch write failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ ok: false }, 503)
        }
    })

    return router
}

export default createWatchesRouter()
