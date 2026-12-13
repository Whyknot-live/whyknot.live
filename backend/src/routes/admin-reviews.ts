/**
 * The editor queue for reviews.
 *
 * Jay's pick, 5 Dec 2026: reviews are an **editor-checked queue** - any signed-in account writes,
 * an editor approves before it shows. The public route (`routes/reviews.ts`) publishes only
 * `approved` rows, so this is the one place a pending review becomes visible to a reader.
 *
 * The moderation write touches `status` and `moderatedAt` and nothing else: the words are the
 * author's, and an editor approving them is not editing them. A rejection hides the row without
 * destroying it, so the same author correcting their text is an edit, not a new row.
 *
 * Rows written before the queue existed carry no `status`; `reviewStatusOf` in `utils/reviews.ts`
 * reads those as approved, which is why the pending list filters in code rather than in the query.
 */
import { Hono } from 'hono';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { validateEnv } from '../utils/env';
import { connectMongo, getDb } from '../utils/mongo';
import { apiLogger } from '../utils/logger';
import {
    REVIEW_REPLIES_COLLECTION,
    REVIEWS_COLLECTION,
    replyStatusOf,
    reviewStatusOf,
    type ReviewStatus,
} from '../utils/reviews';
import {
    claimReviewApprovedAlerts,
    drainWatchAlertSends,
    type WatchAlertSend,
    type WatchAlertsDb,
} from '../jobs/send-watch-alerts';
import { verifyAdminToken } from './admin';

type Row = Record<string, unknown>;

/** The slice of the driver this route needs, so a test can pass a fake. */
export interface AdminReviewsCollection {
    find(filter: Record<string, unknown>): {
        sort(order: Record<string, 1 | -1>): { toArray(): Promise<Row[]> };
    };
    findOne?(filter: Record<string, unknown>): Promise<Row | null>;
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>;
}

export interface AdminReviewsDb {
    collection(name: string): AdminReviewsCollection;
}

export interface AdminReviewsDeps {
    db?: () => Promise<AdminReviewsDb>;
    now?: () => Date;
    /** Watch-alert sender override (tests); production sends via Resend in the drain. */
    watchAlertSend?: WatchAlertSend;
}

async function defaultDb(): Promise<AdminReviewsDb> {
    const env = validateEnv();
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
    return getDb() as unknown as AdminReviewsDb;
}

const moderateSchema = z.object({ status: z.enum(['approved', 'rejected']) });

/** One row as the queue prints it: enough to judge, and the id to act on. */
function toQueueItem(row: Row) {
    const created = row.createdAt instanceof Date ? row.createdAt.toISOString() : '';
    const updated = row.updatedAt instanceof Date ? row.updatedAt.toISOString() : null;
    return {
        id: row._id === undefined || row._id === null ? '' : String(row._id),
        slug: typeof row.slug === 'string' ? row.slug : '',
        author: typeof row.authorName === 'string' ? row.authorName : '',
        handle: typeof row.authorHandle === 'string' ? row.authorHandle : '',
        rating: typeof row.rating === 'number' ? row.rating : null,
        body: typeof row.body === 'string' ? row.body : '',
        status: reviewStatusOf(row),
        createdAt: created,
        updatedAt: updated,
    };
}

/** One reply row as the same queue prints it: the review it answers, its maker, and the words. */
function toReplyQueueItem(row: Row) {
    const created = row.createdAt instanceof Date ? row.createdAt.toISOString() : '';
    const updated = row.updatedAt instanceof Date ? row.updatedAt.toISOString() : null;
    return {
        id: row._id === undefined || row._id === null ? '' : String(row._id),
        reviewId: typeof row.reviewId === 'string' ? row.reviewId : '',
        slug: typeof row.slug === 'string' ? row.slug : '',
        author: typeof row.authorName === 'string' ? row.authorName : '',
        handle: typeof row.authorHandle === 'string' ? row.authorHandle : '',
        body: typeof row.body === 'string' ? row.body : '',
        status: replyStatusOf(row),
        createdAt: created,
        updatedAt: updated,
    };
}

export function createAdminReviewsRouter(deps: AdminReviewsDeps = {}): Hono {
    const router = new Hono();
    const resolveDb = deps.db ?? defaultDb;
    const now = deps.now ?? (() => new Date());

    router.get('/admin/reviews', verifyAdminToken, async (c) => {
        const requested = (c.req.query('status') ?? 'pending').trim().toLowerCase();
        const wanted: ReviewStatus[] = ['pending', 'approved', 'rejected'];
        if (!wanted.includes(requested as ReviewStatus)) {
            return c.json({ error: 'invalid_status' }, 400);
        }
        try {
            const db = await resolveDb();
            const rows = await db.collection(REVIEWS_COLLECTION).find({}).sort({ createdAt: -1 }).toArray();
            const reviews = rows.filter((row) => reviewStatusOf(row) === requested).map(toQueueItem);
            // Maker replies (FSA-03 remainder) ride in this same queue: the
            // pending list an editor already reads now also carries the words
            // a verified maker sent back, decided by the same act below.
            const replyRows = await db.collection(REVIEW_REPLIES_COLLECTION).find({}).sort({ createdAt: -1 }).toArray();
            const replies = replyRows.filter((row) => replyStatusOf(row) === requested).map(toReplyQueueItem);
            return c.json({ ok: true, status: requested, count: reviews.length, reviews, replies });
        } catch (err) {
            apiLogger.error('Admin review list failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            });
            return c.json({ error: 'server_error' }, 503);
        }
    });

    router.post('/admin/reviews/:id/moderate', verifyAdminToken, async (c) => {
        const id = (c.req.param('id') ?? '').trim();
        if (!ObjectId.isValid(id)) return c.json({ error: 'invalid_id' }, 400);

        const body = await c.req
            .json()
            .then((value) => moderateSchema.safeParse(value))
            .catch(() => null);
        if (!body || !body.success) return c.json({ error: 'invalid_request' }, 400);

        try {
            const db = await resolveDb();
            const moderatedAt = now();
            const collection = db.collection(REVIEWS_COLLECTION);
            // Read the row first: fan-out fires only when the pre-write status was
            // explicitly 'pending'. Legacy rows written before the queue existed carry
            // no status at all (read as approved); they stay moderatable below but
            // never claimed a watch-alert event.
            const preRow = await collection.findOne?.({ _id: new ObjectId(id) });
            const preStatus = preRow?.status;
            // Transition guard: only a still-pending (or legacy status-less) row can be
            // decided, so a duplicate moderate call cannot re-fire the fan-out below.
            const result = await collection.updateOne(
                { _id: new ObjectId(id), $or: [{ status: 'pending' }, { status: { $exists: false } }] },
                { $set: { status: body.data.status, moderatedAt } },
            );
            if (!result.matchedCount) return c.json({ ok: false, error: 'not_found' }, 404);
            if (body.data.status === 'approved' && preStatus === 'pending') {
                // Best-effort fan-out: the approval is already committed, so a mail-side
                // failure is logged loudly and never fails the moderation. Only the
                // outbox claims (inserts) are awaited; sends drain unawaited (F3) and
                // leftovers stay pending for the admin flush.
                try {
                    const slug = typeof preRow?.slug === 'string' ? preRow.slug : '';
                    if (slug) {
                        const alertsDb = db as unknown as WatchAlertsDb;
                        const claim = await claimReviewApprovedAlerts(
                            alertsDb,
                            {
                                slug,
                                reviewId: id,
                                moderatedAt,
                            },
                            { now: () => moderatedAt },
                        );
                        void drainWatchAlertSends(alertsDb, claim.rows, {
                            now: () => moderatedAt,
                            send: deps.watchAlertSend,
                        }).catch((drainErr) => {
                            apiLogger.error('Watch alert drain failed after approval', {
                                error: drainErr instanceof Error ? drainErr.message : 'Unknown error',
                                reviewId: id,
                            });
                        });
                    }
                } catch (fanErr) {
                    apiLogger.error('Watch alert fan-out failed after approval', {
                        error: fanErr instanceof Error ? fanErr.message : 'Unknown error',
                        reviewId: id,
                    });
                }
            }
            return c.json({ ok: true, status: body.data.status });
        } catch (err) {
            apiLogger.error('Admin review moderation failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            });
            return c.json({ error: 'server_error' }, 503);
        }
    });

    // The reply half of the same queue act: approve/reject touches `status`
    // and `moderatedAt` only, and only a still-pending reply can be decided —
    // replies are always born with a status, so there is no legacy clause and
    // a duplicate moderate cannot re-decide a row.
    router.post('/admin/review-replies/:id/moderate', verifyAdminToken, async (c) => {
        const id = (c.req.param('id') ?? '').trim();
        if (!ObjectId.isValid(id)) return c.json({ error: 'invalid_id' }, 400);

        const body = await c.req
            .json()
            .then((value) => moderateSchema.safeParse(value))
            .catch(() => null);
        if (!body || !body.success) return c.json({ error: 'invalid_request' }, 400);

        try {
            const db = await resolveDb();
            const result = await db
                .collection(REVIEW_REPLIES_COLLECTION)
                .updateOne(
                    { _id: new ObjectId(id), status: 'pending' },
                    { $set: { status: body.data.status, moderatedAt: now() } },
                );
            if (!result.matchedCount) return c.json({ ok: false, error: 'not_found' }, 404);
            return c.json({ ok: true, status: body.data.status });
        } catch (err) {
            apiLogger.error('Admin reply moderation failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            });
            return c.json({ error: 'server_error' }, 503);
        }
    });

    return router;
}

export default createAdminReviewsRouter();
