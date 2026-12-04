/**
 * The editorial review gate on a stored scan.
 *
 * `site_scans` is filled by the screener, which reads whatever a visitor asks it to read: a store
 * row is anonymous input, not an editorial decision. The public library therefore treats a scanned
 * row as unreviewed, keeps it out of the sitemap and marks its profile noindex, and this route is
 * the only way that changes. An editor flips the gate here, on one host at a time.
 *
 * The route writes `reviewed` and `reviewedAt` and nothing else. The scan fields belong to the
 * screener (`utils/sites.ts`), and a review is a judgement about the row, not a copy edit.
 */
import { Hono } from 'hono'
import { z } from 'zod'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { SITE_SCANS_COLLECTION } from '../utils/sites'
import { verifyAdminToken } from './admin'

/** The slice of the driver this route needs, so a test can pass a fake. */
export interface AdminSitesDb {
    collection(name: string): {
        updateOne(
            filter: Record<string, unknown>,
            update: Record<string, unknown>,
        ): Promise<{ matchedCount: number }>
    }
}

export interface AdminSitesDeps {
    /** Resolve the database per request; production connects lazily. */
    db?: () => Promise<AdminSitesDb>
}

async function defaultDb(): Promise<AdminSitesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as AdminSitesDb
}

const reviewSchema = z.object({ reviewed: z.boolean() })

export function createAdminSitesRouter(deps: AdminSitesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb

    router.post('/admin/sites/:host/review', verifyAdminToken, async (c) => {
        const host = (c.req.param('host') ?? '').trim().toLowerCase()
        if (!host) return c.json({ error: 'invalid_host' }, 400)

        const body = await c.req.json().catch(() => null)
        const parsed = reviewSchema.safeParse(body)
        if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)

        const reviewed = parsed.data.reviewed
        try {
            const db = await resolveDb()
            const result = await db.collection(SITE_SCANS_COLLECTION).updateOne(
                { host },
                { $set: { reviewed, reviewedAt: reviewed ? new Date() : null } },
            )
            if (result.matchedCount === 0) {
                return c.json({ error: 'not_found' }, 404)
            }
            apiLogger.info('Site review updated', { host, reviewed })
            return c.json({ ok: true, host, reviewed })
        } catch (err) {
            apiLogger.error('Site review error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                host,
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createAdminSitesRouter()
