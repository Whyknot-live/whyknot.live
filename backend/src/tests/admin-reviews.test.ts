import { describe, it } from 'node:test';
import assert from 'node:assert';
import { sign } from 'hono/jwt';
import { createAdminReviewsRouter, type AdminReviewsDb } from '../routes/admin-reviews';

const FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_admin_reviews_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
};

const NOW = new Date('2026-12-05T12:00:00.000Z');

type Row = Record<string, unknown>;

async function withFixtures(run: () => Promise<void>): Promise<void> {
    const saved = new Map(Object.keys(FIXTURES).map((key) => [key, process.env[key]]));
    Object.assign(process.env, FIXTURES);
    try {
        await run();
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

async function adminCookie(): Promise<string> {
    const token = await sign(
        { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
        process.env.ADMIN_JWT_SECRET as string,
    );
    return `adminToken=${token}`;
}

function fakeDb(rows: Row[], matchedCount?: number): AdminReviewsDb {
    return {
        collection: () => ({
            find: () => ({
                sort: () => ({ toArray: async () => rows.slice() }),
            }),
            updateOne: async () => ({
                matchedCount: matchedCount ?? rows.length,
                modifiedCount: matchedCount ?? rows.length,
            }),
        }),
    };
}

describe('GET /api/admin/reviews', () => {
    it('shows the pending queue by default, newest first, with the words an editor judges', async () => {
        await withFixtures(async () => {
            const rows: Row[] = [
                {
                    _id: 'a1',
                    slug: 'acme.test',
                    authorName: 'Jay',
                    authorHandle: 'jay',
                    rating: 4,
                    body: 'A solid audit but the crawler skipped two redirects.',
                    status: 'pending',
                    createdAt: NOW,
                    updatedAt: null,
                },
                {
                    _id: 'a2',
                    slug: 'acme.test',
                    authorName: 'Sam',
                    authorHandle: 'sam',
                    rating: 5,
                    body: 'Approved already, so not in the pending queue.',
                    status: 'approved',
                    createdAt: NOW,
                    updatedAt: null,
                },
            ];
            const router = createAdminReviewsRouter({ db: async () => fakeDb(rows) });
            const response = await router.request('/admin/reviews', {
                headers: { cookie: await adminCookie() },
            });
            assert.strictEqual(response.status, 200);
            const body = (await response.json()) as Row;
            assert.strictEqual(body.status, 'pending');
            assert.strictEqual(body.count, 1);
            const reviews = body.reviews as Row[];
            assert.deepStrictEqual(
                reviews.map((row) => row.id),
                ['a1'],
            );
            assert.strictEqual(reviews[0].body, 'A solid audit but the crawler skipped two redirects.');
            assert.strictEqual(reviews[0].rating, 4);
        });
    });

    it('lists a legacy row with no status as approved, not pending', async () => {
        await withFixtures(async () => {
            const rows: Row[] = [
                {
                    _id: 'b1',
                    slug: 'acme.test',
                    authorName: 'Jay',
                    authorHandle: 'jay',
                    rating: 5,
                    body: 'Written before the queue existed.',
                    createdAt: NOW,
                    updatedAt: null,
                },
            ];
            const router = createAdminReviewsRouter({ db: async () => fakeDb(rows) });
            const pending = (await (
                await router.request('/admin/reviews', { headers: { cookie: await adminCookie() } })
            ).json()) as Row;
            assert.strictEqual(pending.count, 0);
            const approved = (await (
                await router.request('/admin/reviews?status=approved', {
                    headers: { cookie: await adminCookie() },
                })
            ).json()) as Row;
            assert.strictEqual(approved.count, 1);
        });
    });

    it('refuses an unknown status rather than answering with a guess', async () => {
        await withFixtures(async () => {
            const router = createAdminReviewsRouter({ db: async () => fakeDb([]) });
            const response = await router.request('/admin/reviews?status=maybe', {
                headers: { cookie: await adminCookie() },
            });
            assert.strictEqual(response.status, 400);
        });
    });

    it('refuses an unauthenticated read', async () => {
        await withFixtures(async () => {
            const router = createAdminReviewsRouter({ db: async () => fakeDb([]) });
            const response = await router.request('/admin/reviews');
            assert.strictEqual(response.status, 401);
        });
    });
});

describe('POST /api/admin/reviews/:id/moderate', () => {
    it('sets a status and the moderation day, and touches nothing else', async () => {
        await withFixtures(async () => {
            const seen: Array<{ filter: unknown; update: unknown }> = [];
            const db: AdminReviewsDb = {
                collection: () => ({
                    find: () => ({ sort: () => ({ toArray: async () => [] }) }),
                    updateOne: async (filter, update) => {
                        seen.push({ filter, update });
                        return { matchedCount: 1, modifiedCount: 1 };
                    },
                }),
            };
            const router = createAdminReviewsRouter({ db: async () => db, now: () => NOW });
            const response = await router.request('/admin/reviews/507f1f77bcf86cd799439011/moderate', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: await adminCookie() },
                body: JSON.stringify({ status: 'approved' }),
            });
            assert.strictEqual(response.status, 200);
            assert.deepStrictEqual(await response.json(), { ok: true, status: 'approved' });
            const set = (seen[0].update as { $set: Record<string, unknown> }).$set;
            // An editor approves words; the editor never edits them.
            assert.deepStrictEqual(Object.keys(set).sort(), ['moderatedAt', 'status']);
            assert.strictEqual(set.status, 'approved');
            assert.deepStrictEqual(set.moderatedAt, NOW);
        });
    });

    it('rejects without destroying the row', async () => {
        await withFixtures(async () => {
            const seen: Array<{ filter: unknown; update: unknown }> = [];
            const db: AdminReviewsDb = {
                collection: () => ({
                    find: () => ({ sort: () => ({ toArray: async () => [] }) }),
                    updateOne: async (filter, update) => {
                        seen.push({ filter, update });
                        return { matchedCount: 1, modifiedCount: 1 };
                    },
                }),
            };
            const router = createAdminReviewsRouter({ db: async () => db });
            const response = await router.request('/admin/reviews/507f1f77bcf86cd799439011/moderate', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: await adminCookie() },
                body: JSON.stringify({ status: 'rejected' }),
            });
            assert.strictEqual(response.status, 200);
            const set = (seen[0].update as { $set: Record<string, unknown> }).$set;
            assert.strictEqual(set.status, 'rejected');
            assert.strictEqual(seen[0].filter !== undefined, true);
        });
    });

    it('refuses a body that is not approved or rejected, and an id that is not an ObjectId', async () => {
        await withFixtures(async () => {
            const router = createAdminReviewsRouter({ db: async () => fakeDb([], 1) });
            const badStatus = await router.request('/admin/reviews/507f1f77bcf86cd799439011/moderate', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: await adminCookie() },
                body: JSON.stringify({ status: 'pending' }),
            });
            assert.strictEqual(badStatus.status, 400);

            const badId = await router.request('/admin/reviews/not-an-id/moderate', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: await adminCookie() },
                body: JSON.stringify({ status: 'approved' }),
            });
            assert.strictEqual(badId.status, 400);
        });
    });

    it('404s a row that is not in the store, and refuses an unauthenticated write', async () => {
        await withFixtures(async () => {
            const router = createAdminReviewsRouter({ db: async () => fakeDb([], 0) });
            const missing = await router.request('/admin/reviews/507f1f77bcf86cd799439011/moderate', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: await adminCookie() },
                body: JSON.stringify({ status: 'approved' }),
            });
            assert.strictEqual(missing.status, 404);

            const unauthorised = await router.request('/admin/reviews/507f1f77bcf86cd799439011/moderate', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ status: 'approved' }),
            });
            assert.strictEqual(unauthorised.status, 401);
        });
    });
});
