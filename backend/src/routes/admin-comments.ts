/**
 * The moderator queue for launch comments (Q6).
 *
 * Jay's pick, 5 Dec 2026 (DECISIONS.md:19): comments stay live-on-post, a maker session
 * can report one, and a person can hide or restore it from a queue screen. This is the
 * copy of `routes/admin-reviews.ts` for comments: same `verifyAdminToken` gate, same
 * shape, and the same rule that the moderation write touches `status` and `moderatedAt`
 * and nothing else - the words are the author's, and hiding them is not editing them.
 *
 * A comment carries its public `commentId`, so that id is the queue id here (reviews
 * needed their Mongo `_id` because a review has no public id of its own).
 *
 * The count stays honest by the visible-delta invariant (`visibleDeltaOfModeration` in
 * `utils/comments.ts`): `submissions.comments` - the number the write route increments -
 * moves by how many comments readers can actually see before and after the change.
 * Hiding a root therefore moves `-(1 + its currently-published replies)`, restoring
 * recomputes at restore time, acting on a reply under a hidden parent moves 0, and a
 * reply under a published parent moves ±1. A hide/restore that finds the comment already
 * in the target state changes nothing, so a double click cannot move the count twice,
 * and the aggregate move floors at zero.
 */
import { Hono } from 'hono';
import { validateEnv } from '../utils/env';
import { connectMongo, getDb } from '../utils/mongo';
import { apiLogger } from '../utils/logger';
import { COMMENTS_COLLECTION, commentStatusOf, visibleDeltaOfModeration } from '../utils/comments';
import { verifyAdminToken } from './admin';

type Row = Record<string, unknown>;

/** The slice of the driver this route needs, so a test can pass a fake. */
export interface AdminCommentsCollection {
    find(filter: Row): {
        sort(order: Record<string, 1 | -1>): { toArray(): Promise<Row[]> };
    };
    findOne?(filter: Row): Promise<Row | null>;
    updateOne(filter: Row, update: Row): Promise<{ matchedCount?: number; modifiedCount?: number }>;
}

export interface AdminCommentsDb {
    collection(name: string): AdminCommentsCollection;
}

export interface AdminCommentsDeps {
    db?: () => Promise<AdminCommentsDb>;
    now?: () => Date;
}

async function defaultDb(): Promise<AdminCommentsDb> {
    const env = validateEnv();
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
    return getDb() as unknown as AdminCommentsDb;
}

function reportCountOf(row: Row): number {
    return typeof row.reportCount === 'number' && Number.isFinite(row.reportCount) ? row.reportCount : 0;
}

/** One row as the queue prints it: enough to judge, and the id to act on. */
function toQueueItem(row: Row) {
    const created = row.createdAt instanceof Date ? row.createdAt.toISOString() : '';
    const moderated = row.moderatedAt instanceof Date ? row.moderatedAt.toISOString() : null;
    return {
        id: typeof row.commentId === 'string' ? row.commentId : '',
        slug: typeof row.slug === 'string' ? row.slug : '',
        author: typeof row.authorName === 'string' ? row.authorName : '',
        handle: typeof row.authorHandle === 'string' ? row.authorHandle : '',
        body: typeof row.body === 'string' ? row.body : '',
        status: commentStatusOf(row),
        reportCount: reportCountOf(row),
        createdAt: created,
        moderatedAt: moderated,
    };
}

export function createAdminCommentsRouter(deps: AdminCommentsDeps = {}): Hono {
    const router = new Hono();
    const resolveDb = deps.db ?? defaultDb;
    const now = deps.now ?? (() => new Date());

    router.get('/admin/comments', verifyAdminToken, async (c) => {
        const requested = (c.req.query('status') ?? 'reported').trim().toLowerCase();
        if (requested !== 'reported' && requested !== 'hidden') {
            return c.json({ error: 'invalid_status' }, 400);
        }
        try {
            const db = await resolveDb();
            const rows = await db.collection(COMMENTS_COLLECTION).find({}).sort({ createdAt: -1 }).toArray();
            const comments = rows
                .filter((row) =>
                    requested === 'hidden'
                        ? commentStatusOf(row) === 'hidden'
                        : commentStatusOf(row) === 'published' && reportCountOf(row) > 0,
                )
                .map(toQueueItem);
            return c.json({ ok: true, status: requested, count: comments.length, comments });
        } catch (err) {
            apiLogger.error('Admin comment list failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            });
            return c.json({ error: 'server_error' }, 503);
        }
    });

    async function moderate(id: string, target: 'hidden' | 'published', slugHint = '') {
        const db = await resolveDb();
        const collection = db.collection(COMMENTS_COLLECTION);
        const existing = await collection.findOne?.({ commentId: id });
        if (!existing) return { found: false as const };
        const slug = typeof existing.slug === 'string' && existing.slug ? existing.slug : slugHint;
        const current = commentStatusOf(existing);
        if (current === target) return { found: true as const, already: true as const, slug };

        // The visible delta, from this launch's rows as they stand before the change.
        const rows = await collection.find({ slug }).sort({ createdAt: -1 }).toArray();
        const delta = visibleDeltaOfModeration(rows, id, target);

        // The transition guard: only a row not already in the target state can be moved,
        // so a raced duplicate cannot move the board count a second time. A legacy row
        // with no status matches `$ne: 'hidden'`, which is published under the legacy rule.
        const filter: Row =
            target === 'hidden' ? { commentId: id, status: { $ne: 'hidden' } } : { commentId: id, status: 'hidden' };
        const result = await collection.updateOne(filter, { $set: { status: target, moderatedAt: now() } });
        if (!result.matchedCount) return { found: true as const, already: true as const, slug };

        // Keep the board count honest by the visible delta (see the header): the move is
        // computed from this launch's rows as they stood before the transition above, and
        // a negative move is capped at the stored count so the aggregate floors at zero
        // instead of going negative on a row nothing counted.
        const submissions = db.collection('submissions');
        if (delta > 0) {
            await submissions.updateOne({ slug }, { $inc: { comments: delta } });
        } else if (delta < 0) {
            const submission = await submissions.findOne?.({ slug });
            const stored =
                typeof submission?.comments === 'number' && Number.isFinite(submission.comments)
                    ? submission.comments
                    : 0;
            const move = Math.max(delta, -stored);
            if (move !== 0) await submissions.updateOne({ slug }, { $inc: { comments: move } });
        }
        return { found: true as const, already: false as const, slug };
    }

    for (const [action, target] of [
        ['hide', 'hidden'],
        ['restore', 'published'],
    ] as const) {
        router.post(`/admin/comments/:id/${action}`, verifyAdminToken, async (c) => {
            const id = (c.req.param('id') ?? '').trim();
            if (!id) return c.json({ error: 'invalid_id' }, 400);
            try {
                const outcome = await moderate(id, target);
                if (!outcome.found) return c.json({ ok: false, error: 'not_found' }, 404);
                return c.json({ ok: true, status: target, ...(outcome.already ? { already: true } : {}) });
            } catch (err) {
                apiLogger.error('Admin comment moderation failed', {
                    error: err instanceof Error ? err.message : 'Unknown error',
                });
                return c.json({ error: 'server_error' }, 503);
            }
        });
    }

    return router;
}

export default createAdminCommentsRouter();
