import { describe, it } from 'node:test';
import assert from 'node:assert';
import { sign } from 'hono/jwt';
import { createAdminCommentsRouter } from '../routes/admin-comments';

const FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_admin_comments_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
};

const NOW = new Date('2026-12-11T12:00:00.000Z');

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

function matches(row: Row, filter: Row): boolean {
    for (const [key, condition] of Object.entries(filter)) {
        if (condition && typeof condition === 'object' && !(condition instanceof Date) && !Array.isArray(condition)) {
            const ops = condition as Row;
            if ('$ne' in ops && row[key] === ops.$ne) return false;
            if ('$gt' in ops && !(typeof row[key] === 'number' && row[key] > (ops.$gt as number))) return false;
            continue;
        }
        if (row[key] !== condition) return false;
    }
    return true;
}

function fakeDb(comments: Row[], submissions: Row[]) {
    const seen: Array<{ name: string; filter: Row; update: Row }> = [];
    const rowsOf = (name: string): Row[] => {
        if (name === 'comments') return comments;
        if (name === 'submissions') return submissions;
        throw new Error(`unexpected collection ${name}`);
    };
    return {
        comments,
        submissions,
        seen,
        db: {
            collection: (name: string) => {
                const rows = rowsOf(name);
                return {
                    find: (filter: Row) => ({
                        sort: () => ({ toArray: async () => rows.filter((row) => matches(row, filter)) }),
                    }),
                    findOne: async (filter: Row) => rows.find((row) => matches(row, filter)) ?? null,
                    updateOne: async (filter: Row, update: Row) => {
                        seen.push({ name, filter, update });
                        const row = rows.find((item) => matches(item, filter));
                        if (!row) return { matchedCount: 0, modifiedCount: 0 };
                        const inc = (update.$inc ?? {}) as Row;
                        for (const [key, value] of Object.entries(inc)) {
                            row[key] = (typeof row[key] === 'number' ? (row[key] as number) : 0) + (value as number);
                        }
                        const set = (update.$set ?? {}) as Row;
                        for (const [key, value] of Object.entries(set)) row[key] = value;
                        return { matchedCount: 1, modifiedCount: 1 };
                    },
                };
            },
        },
    };
}

function comment(overrides: Row = {}): Row {
    return {
        commentId: 'c1',
        slug: 'quiet-mail',
        authorName: 'Ada',
        authorHandle: 'ada',
        body: 'Reported words stay the author\u2019s.',
        parentId: null,
        createdAt: NOW,
        reportCount: 2,
        ...overrides,
    };
}

describe('GET /api/admin/comments', () => {
    it('lists reported published comments by default, including a legacy row with no status', async () => {
        await withFixtures(async () => {
            const { db } = fakeDb(
                [
                    comment({ commentId: 'c1', reportCount: 2 }),
                    // Negative control: no status means published, so a reported legacy row is in the queue.
                    comment({ commentId: 'c2', reportCount: 1 }),
                    comment({ commentId: 'c3', reportCount: 0 }),
                    comment({ commentId: 'c4', reportCount: 5, status: 'hidden' }),
                ],
                [{ slug: 'quiet-mail', comments: 4 }],
            );
            const router = createAdminCommentsRouter({ db: async () => db });
            const response = await router.request('/admin/comments', { headers: { cookie: await adminCookie() } });
            assert.strictEqual(response.status, 200);
            const body = (await response.json()) as Row;
            assert.strictEqual(body.status, 'reported');
            assert.strictEqual(body.count, 2);
            const comments = body.comments as Row[];
            assert.deepStrictEqual(
                comments.map((row) => row.id),
                ['c1', 'c2'],
            );
            assert.strictEqual(comments[0].status, 'published');
            assert.strictEqual(comments[0].reportCount, 2);
            assert.strictEqual(comments[0].body, 'Reported words stay the author\u2019s.');
        });
    });

    it('lists hidden comments on request, refuses an unknown status, and refuses no admin token', async () => {
        await withFixtures(async () => {
            const { db } = fakeDb(
                [comment({ commentId: 'c1' }), comment({ commentId: 'c4', status: 'hidden' })],
                [{ slug: 'quiet-mail', comments: 1 }],
            );
            const router = createAdminCommentsRouter({ db: async () => db });
            const cookie = await adminCookie();

            const hidden = await router.request('/admin/comments?status=hidden', { headers: { cookie } });
            assert.strictEqual(hidden.status, 200);
            const hiddenBody = (await hidden.json()) as Row;
            assert.deepStrictEqual(
                (hiddenBody.comments as Row[]).map((row) => row.id),
                ['c4'],
            );

            assert.strictEqual(
                (await router.request('/admin/comments?status=maybe', { headers: { cookie } })).status,
                400,
            );
            assert.strictEqual((await router.request('/admin/comments')).status, 401);
        });
    });
});

describe('POST /api/admin/comments/:id/hide and /restore', () => {
    it('hide touches status and moderatedAt only, and moves submissions.comments down by one', async () => {
        await withFixtures(async () => {
            const row = comment({ commentId: 'c1', body: 'Original words.' });
            const submission = { slug: 'quiet-mail', comments: 3 };
            const { db, seen } = fakeDb([row], [submission]);
            const router = createAdminCommentsRouter({ db: async () => db, now: () => NOW });
            const response = await router.request('/admin/comments/c1/hide', {
                method: 'POST',
                headers: { cookie: await adminCookie() },
            });
            assert.strictEqual(response.status, 200);
            assert.deepStrictEqual(await response.json(), { ok: true, status: 'hidden' });
            assert.strictEqual(row.status, 'hidden');
            assert.deepStrictEqual(row.moderatedAt, NOW);
            // The editor hides words; the editor never edits them.
            assert.strictEqual(row.body, 'Original words.');
            assert.strictEqual(row.authorName, 'Ada');
            const moderation = seen.find((entry) => entry.name === 'comments');
            assert.ok(moderation);
            assert.deepStrictEqual(Object.keys((moderation.update.$set ?? {}) as Row).sort(), [
                'moderatedAt',
                'status',
            ]);
            assert.strictEqual(submission.comments, 2);
        });
    });

    it('a second hide does not move the count again, and restore moves it back exactly once', async () => {
        await withFixtures(async () => {
            const row = comment({ commentId: 'c1' });
            const submission = { slug: 'quiet-mail', comments: 1 };
            const { db } = fakeDb([row], [submission]);
            const router = createAdminCommentsRouter({ db: async () => db, now: () => NOW });
            const cookie = await adminCookie();

            assert.strictEqual(
                (
                    (await (
                        await router.request('/admin/comments/c1/hide', { method: 'POST', headers: { cookie } })
                    ).json()) as Row
                ).status,
                'hidden',
            );
            assert.strictEqual(submission.comments, 0);

            const secondHide = await router.request('/admin/comments/c1/hide', { method: 'POST', headers: { cookie } });
            assert.strictEqual(secondHide.status, 200);
            assert.strictEqual(submission.comments, 0, 'hiding an already hidden comment must not decrement twice');

            const restored = await router.request('/admin/comments/c1/restore', {
                method: 'POST',
                headers: { cookie },
            });
            assert.strictEqual(restored.status, 200);
            assert.deepStrictEqual(await restored.json(), { ok: true, status: 'published' });
            assert.strictEqual(row.status, 'published');
            assert.strictEqual(submission.comments, 1);

            const secondRestore = await router.request('/admin/comments/c1/restore', {
                method: 'POST',
                headers: { cookie },
            });
            assert.strictEqual(secondRestore.status, 200);
            assert.strictEqual(submission.comments, 1, 'restoring a published comment must not increment twice');
        });
    });

    it('hide never drives submissions.comments below zero', async () => {
        await withFixtures(async () => {
            const row = comment({ commentId: 'c1' });
            const submission = { slug: 'quiet-mail', comments: 0 };
            const { db } = fakeDb([row], [submission]);
            const router = createAdminCommentsRouter({ db: async () => db, now: () => NOW });
            const response = await router.request('/admin/comments/c1/hide', {
                method: 'POST',
                headers: { cookie: await adminCookie() },
            });
            assert.strictEqual(response.status, 200);
            assert.strictEqual(row.status, 'hidden');
            assert.strictEqual(submission.comments, 0);
        });
    });

    // Review §3 (REQUEST-CHANGES): the count move must equal the *visible* delta.
    // Hiding a root orphans its replies in readThread, so the count must move by
    // 1 + its currently-published replies; acting on a reply under a hidden parent
    // changes no visibility and must move 0. All fixtures above are reply-less.
    describe('visible-delta count for a parent with replies', () => {
        function family(count = 3) {
            const submission = { slug: 'quiet-mail', comments: count };
            const rows = [
                comment({ commentId: 'c1' }),
                comment({ commentId: 'r1', parentId: 'c1', authorName: 'Bo', authorHandle: 'bo' }),
                comment({ commentId: 'r2', parentId: 'c1', authorName: 'Cy', authorHandle: 'cy' }),
            ];
            const { db } = fakeDb(rows, [submission]);
            const router = createAdminCommentsRouter({ db: async () => db, now: () => NOW });
            return { router, rows, submission };
        }

        async function act(
            router: ReturnType<typeof createAdminCommentsRouter>,
            id: string,
            action: 'hide' | 'restore',
        ) {
            const response = await router.request(`/admin/comments/${id}/${action}`, {
                method: 'POST',
                headers: { cookie: await adminCookie() },
            });
            assert.strictEqual(response.status, 200, `${action} ${id}`);
            return response;
        }

        it('hiding a root with two replies moves the count by -3, restoring by +3; a second hide moves 0', async () => {
            await withFixtures(async () => {
                const { router, rows, submission } = family(3);
                await act(router, 'c1', 'hide');
                assert.strictEqual(rows[0].status, 'hidden');
                // The replies keep their own published status; they are invisible as orphans.
                assert.strictEqual(rows[1].status, undefined);
                assert.strictEqual(submission.comments, 0, 'parent + 2 replies visible before, 0 visible after');

                await act(router, 'c1', 'hide');
                assert.strictEqual(submission.comments, 0, 'already hidden: no second move');

                await act(router, 'c1', 'restore');
                assert.strictEqual(rows[0].status, 'published');
                assert.strictEqual(submission.comments, 3, 'restore recomputes the family at restore time');
            });
        });

        it('a reply hidden first leaves only itself out of the parent-hide delta: -(1 + remaining published replies)', async () => {
            await withFixtures(async () => {
                const { router, rows, submission } = family(3);
                await act(router, 'r1', 'hide');
                assert.strictEqual(submission.comments, 2, 'reply under a published parent: -1');

                await act(router, 'c1', 'hide');
                assert.strictEqual(
                    submission.comments,
                    0,
                    'parent + r2 were visible; r1 was already out: -2 lands on 0',
                );
                assert.strictEqual(rows[1].status, 'hidden');

                await act(router, 'c1', 'restore');
                assert.strictEqual(submission.comments, 2, 'restore counts the root + the still-published reply only');
            });
        });

        it('hiding/restoring a reply while its parent is hidden moves the count 0 both ways, status still changes', async () => {
            await withFixtures(async () => {
                const { router, rows, submission } = family(3);
                await act(router, 'c1', 'hide');
                assert.strictEqual(submission.comments, 0);

                await act(router, 'r1', 'hide');
                assert.strictEqual(rows[1].status, 'hidden');
                assert.strictEqual(submission.comments, 0, 'invisible either way under a hidden parent: 0');

                await act(router, 'r1', 'restore');
                assert.strictEqual(rows[1].status, 'published');
                assert.strictEqual(submission.comments, 0, 'still invisible under the hidden parent: 0');

                await act(router, 'r1', 'hide');
                assert.strictEqual(submission.comments, 0);

                await act(router, 'c1', 'restore');
                assert.strictEqual(
                    submission.comments,
                    2,
                    'parent restore counts only currently-published replies (r2)',
                );
            });
        });

        it('a reply under a published parent moves -1 on hide and +1 on restore', async () => {
            await withFixtures(async () => {
                const { router, rows, submission } = family(3);
                await act(router, 'r2', 'hide');
                assert.strictEqual(rows[2].status, 'hidden');
                assert.strictEqual(submission.comments, 2);
                await act(router, 'r2', 'restore');
                assert.strictEqual(rows[2].status, 'published');
                assert.strictEqual(submission.comments, 3);
            });
        });

        it('floors the aggregate move at zero: a delta larger than the stored count ends at 0, never negative', async () => {
            await withFixtures(async () => {
                const { router, submission } = family(1);
                await act(router, 'c1', 'hide');
                assert.strictEqual(submission.comments, 0, 'visible delta -3 against a stored count of 1 floors at 0');
            });
        });
    });

    it('404s an unknown comment and refuses hide/restore without an admin token', async () => {
        await withFixtures(async () => {
            const { db, comments } = fakeDb([comment({ commentId: 'c1' })], [{ slug: 'quiet-mail', comments: 1 }]);
            const router = createAdminCommentsRouter({ db: async () => db });
            const cookie = await adminCookie();
            assert.strictEqual(
                (await router.request('/admin/comments/nope/hide', { method: 'POST', headers: { cookie } })).status,
                404,
            );
            assert.strictEqual((await router.request('/admin/comments/c1/hide', { method: 'POST' })).status, 401);
            assert.strictEqual((await router.request('/admin/comments/c1/restore', { method: 'POST' })).status, 401);
            // Negative control for the 401s: nothing was moderated on the way out.
            assert.strictEqual(comments[0].status, undefined);
        });
    });
});
