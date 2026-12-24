/**
 * Public site reads: scanned listings only, whitelisted fields, clamped paging.
 *
 * The static site builds its `/sites/<slug>` pages from these two routes
 * (frontend/src/lib/site-merge.ts), which is why they are read-only, need no auth, and return
 * only what `toPublicSite` names (backend/src/utils/sites.ts). A stored document never leaves
 * the server as it sits.
 *
 * A store outage is an answer, not a throw: `{ ok: false, sites: [] }` with a 503, so the
 * builder's fetch sees `!response.ok` and falls back to the checked-in collection.
 */
import { Hono } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { pageWindow } from '../utils/catalog'
import { SITE_PICTURES_COLLECTION, SITE_SCANS_COLLECTION, toPublicSite, type StoredSiteScan } from '../utils/sites'
import { apiLogger } from '../utils/logger'

/** The slice of the driver the routes need, so a test can pass a fake. */
export interface SitesDb {
    collection(name: string): {
        find(filter: Record<string, unknown>): {
            sort(order: Record<string, 1 | -1>): {
                skip(count: number): {
                    limit(count: number): { toArray(): Promise<StoredSiteScan[]> }
                }
            }
        }
        findOne(filter: Record<string, unknown>): Promise<StoredSiteScan | null>
    }
}

export interface SitesDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db: () => Promise<SitesDb>
}

const defaultDeps: SitesDeps = {
    db: async () => {
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        return getDb() as unknown as SitesDb
    },
}

export function createSitesRouter(deps: SitesDeps = defaultDeps) {
    const router = new Hono()

    router.get('/sites', async (c) => {
        const { limit, offset } = pageWindow(c.req.query('limit') ?? null, c.req.query('offset') ?? null)
        try {
            const db = await deps.db()
            const collection = db.collection(SITE_SCANS_COLLECTION)
            // One pass: the caller pages until a short page, so no second count over every row.
            // `received` is the raw rows the store returned, before `toPublicSite` drops the ones
            // that cannot be a page. The caller ends paging on `received < limit`, never on the
            // filtered length, or a dropped row would look like the end of the library.
            const rows = await collection.find({}).sort({ scannedAt: -1 }).skip(offset).limit(limit).toArray()
            const sites = rows.map((row) => toPublicSite(row)).filter((site) => site !== null)
            return c.json({ ok: true, sites, received: rows.length, limit, offset })
        } catch (err) {
            apiLogger.error('Public sites error', { error: err instanceof Error ? err.message : 'Unknown error' })
            return c.json({ ok: false, sites: [] }, 503)
        }
    })

    router.get('/sites/:slug', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) {
            return c.json({ ok: false, sites: [] }, 404)
        }
        try {
            const db = await deps.db()
            // The unique index is on `host`, and the slug is the host (backend/src/utils/sites.ts),
            // so this is an index hit rather than a full collection scan on every profile request.
            const doc = await db.collection(SITE_SCANS_COLLECTION).findOne({ host: slug })
            const site = toPublicSite(doc)
            if (!site) {
                return c.json({ ok: false, sites: [] }, 404)
            }
            return c.json({ ok: true, site })
        } catch (err) {
            apiLogger.error('Public site error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ ok: false, sites: [] }, 503)
        }
    })

    // The build reads each picture once and ships it as a file of the site, so a page never waits
    // for this server and a removed picture is gone with the next build.
    router.get('/sites/:slug/picture', async (c) => {
        const host = (c.req.param('slug') ?? '').trim()
        try {
            const db = await deps.db()
            const site = toPublicSite(await db.collection(SITE_SCANS_COLLECTION).findOne({ host }))
            const picture = site?.reviewed && site.pictureTakenAt
                ? ((await db.collection(SITE_PICTURES_COLLECTION).findOne({ host })) as { jpeg?: unknown } | null)
                : null
            if (typeof picture?.jpeg !== 'string') return c.json({ ok: false }, 404)
            return c.body(Buffer.from(picture.jpeg, 'base64'), 200, { 'Content-Type': 'image/jpeg' })
        } catch (err) {
            apiLogger.error('Site picture error', { error: err instanceof Error ? err.message : 'Unknown error', host })
            return c.json({ ok: false }, 503)
        }
    })

    return router
}

export default createSitesRouter()
