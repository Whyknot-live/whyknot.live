/**
 * Public catalog reads: approved submissions only, whitelisted fields, clamped paging.
 *
 * These two routes are what the static site builds from. They are read-only and need no auth,
 * so the projection in `utils/catalog.ts` is the boundary: nothing here returns a stored
 * document as it sits in Mongo.
 */
import { Hono } from 'hono';
import { validateEnv } from '../utils/env';
import { connectMongo, getDb } from '../utils/mongo';
import { pageWindow, sortPublicLaunches, toPublicLaunch, type SubmissionLike } from '../utils/catalog';
import { apiLogger } from '../utils/logger';

export interface CatalogCollection {
    countDocuments(filter: Record<string, unknown>): Promise<number>;
    find(filter: Record<string, unknown>): {
        sort(order: Record<string, 1 | -1>): {
            skip(n: number): {
                limit(n: number): {
                    toArray(): Promise<Record<string, unknown>[]>;
                };
            };
        };
    };
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
}

export interface CatalogDb {
    collection(name: string): CatalogCollection;
}

export interface CatalogDeps {
    db?: () => Promise<CatalogDb>;
}

async function defaultDb(): Promise<CatalogDb> {
    const env = validateEnv();
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
    return getDb() as unknown as CatalogDb;
}

export function createCatalogRouter(deps: CatalogDeps = {}): Hono {
    const catalogRouter = new Hono();
    const resolveDb = deps.db ?? defaultDb;

    catalogRouter.get('/launches', async (c) => {
        const { limit, offset } = pageWindow(c.req.query('limit') ?? null, c.req.query('offset') ?? null);
        try {
            const db = await resolveDb();
            const filter = { status: 'approved' };
            const [total, rows] = await Promise.all([
                db.collection('submissions').countDocuments(filter),
                db
                    .collection('submissions')
                    .find(filter)
                    .sort({ slotDate: -1, createdAt: -1 })
                    .skip(offset)
                    .limit(limit)
                    .toArray(),
            ]);
            const launches = sortPublicLaunches(
                rows.map((row) => toPublicLaunch(row as SubmissionLike)).filter((launch) => launch !== null),
            );
            return c.json({ launches, total, limit, offset });
        } catch (err) {
            apiLogger.error('Public launches error', { error: err instanceof Error ? err.message : 'Unknown error' });
            return c.json({ error: 'server_error' }, 500);
        }
    });

    catalogRouter.get('/launches/:slug', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim();
        if (!slug) {
            return c.json({ error: 'not_found' }, 404);
        }
        try {
            const db = await resolveDb();
            const doc = await db.collection('submissions').findOne({ slug, status: 'approved' });
            const launch = toPublicLaunch(doc as SubmissionLike | null);
            if (!launch) {
                return c.json({ error: 'not_found' }, 404);
            }
            return c.json({ launch });
        } catch (err) {
            apiLogger.error('Public launch error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            });
            return c.json({ error: 'server_error' }, 500);
        }
    });

    return catalogRouter;
}

export default createCatalogRouter();
