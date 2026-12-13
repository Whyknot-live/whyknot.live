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

const catalogRouter = new Hono();

catalogRouter.get('/launches', async (c) => {
    const { limit, offset } = pageWindow(c.req.query('limit') ?? null, c.req.query('offset') ?? null);
    try {
        const env = validateEnv();
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
        const db = getDb();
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
        const env = validateEnv();
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
        const db = getDb();
        const doc = await db.collection('submissions').findOne({ slug, status: 'approved' });
        const launch = toPublicLaunch(doc as SubmissionLike | null);
        if (!launch) {
            return c.json({ error: 'not_found' }, 404);
        }
        return c.json({ launch });
    } catch (err) {
        apiLogger.error('Public launch error', { error: err instanceof Error ? err.message : 'Unknown error', slug });
        return c.json({ error: 'server_error' }, 500);
    }
});

export default catalogRouter;
