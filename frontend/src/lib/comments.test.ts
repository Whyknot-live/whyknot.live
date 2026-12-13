import { describe, it } from 'node:test';
import assert from 'node:assert';

import { listComments, postComment, reportComment, commentsUrl } from './comments';

// GOAL row 05: comments are real, stored and shown, not a placeholder.
// These tests are the contract the page depends on: a list that can be empty, a post that can be
// refused honestly, and never an invented comment.

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });

/**
 * A fetch that answers with one JSON body. The cast is on the function, not on its result: casting
 * the response left the arrow typed as `Promise<typeof fetch>`, which is what the typecheck refused.
 */
const reply = (body: unknown, status = 200) => (async () => json(body, status)) as unknown as typeof fetch;

describe('commentsUrl', () => {
    it('builds one URL for both reading and writing', () => {
        assert.strictEqual(
            commentsUrl('https://api.example.com', 'quiet-mail'),
            'https://api.example.com/api/launches/quiet-mail/comments',
        );
    });

    it('survives a trailing slash on the base and a slug that needs encoding', () => {
        assert.strictEqual(
            commentsUrl('https://api.example.com/', 'my launch'),
            'https://api.example.com/api/launches/my%20launch/comments',
        );
    });
});

describe('listComments', () => {
    it('returns the thread the server sent, in the server order', async () => {
        const sent = [{ id: 'c1', author: 'Ada', handle: 'ada', time: '2026-12-05T10:00:00.000Z', body: 'First.' }];
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ comments: sent }),
        });
        assert.strictEqual(result.kind, 'ok');
        if (result.kind !== 'ok') return;
        assert.deepStrictEqual(result.comments, sent);
    });

    it('treats an empty thread as ok with no comments, not as an error', async () => {
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ comments: [] }),
        });
        assert.deepStrictEqual(result, { kind: 'ok', comments: [] });
    });

    it('refuses a body it cannot trust instead of printing a half-comment', async () => {
        // A comment without an author or a body would render as an empty box on the page.
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ comments: [{ id: 'c1' }] }),
        });
        assert.strictEqual(result.kind, 'failed');
    });

    it('says unavailable when the route is not deployed yet', async () => {
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ error: 'unavailable' }, 503),
        });
        assert.strictEqual(result.kind, 'unavailable');
    });

    it('does not call the network at all when no API base is configured', async () => {
        let called = false;
        const result = await listComments({
            apiBase: '',
            slug: 'quiet-mail',
            fetchImpl: (async () => {
                called = true;
                return json({ comments: [] });
            }) as unknown as typeof fetch,
        });
        assert.deepStrictEqual(result, { kind: 'unconfigured' });
        assert.strictEqual(called, false, 'a static build must not attempt a fetch it has no host for');
    });
});

describe('postComment', () => {
    const base = 'https://api.example.com';

    it('sends the body as JSON with the token in the Authorization header only', async () => {
        let seen: { url: string; init: RequestInit } | null = null;
        const result = await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: 'session-token',
            body: 'How does the digest work?',
            fetchImpl: (async (url: string, init: RequestInit) => {
                seen = { url, init };
                return json({
                    comment: {
                        id: 'c9',
                        author: 'Jay',
                        time: '2026-12-05T10:00:00.000Z',
                        body: 'How does the digest work?',
                    },
                });
            }) as unknown as typeof fetch,
        });

        assert.strictEqual(result.kind, 'ok');
        assert.ok(seen);
        const { url, init } = seen as { url: string; init: RequestInit };
        assert.strictEqual(url, `${base}/api/launches/quiet-mail/comments`);
        assert.strictEqual(init.method, 'POST');
        assert.strictEqual((init.headers as Record<string, string>).Authorization, 'Bearer session-token');
        assert.strictEqual(
            url.includes('session-token'),
            false,
            'the token must never ride in the URL, where a log or referrer would keep it',
        );
        assert.deepStrictEqual(JSON.parse(String(init.body)), { body: 'How does the digest work?' });
    });

    it('carries a parentId only when the comment is a reply', async () => {
        let body = '';
        await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: 't',
            body: 'Agreed.',
            parentId: 'c1',
            fetchImpl: (async (_url: string, init: RequestInit) => {
                body = String(init.body);
                return json({ comment: { id: 'c2', author: 'A', time: '2026-12-05T10:00:00.000Z', body: 'Agreed.' } });
            }) as unknown as typeof fetch,
        });
        assert.deepStrictEqual(JSON.parse(body), { body: 'Agreed.', parentId: 'c1' });
    });

    it('answers unauthorized when the session has expired', async () => {
        const result = await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: 'stale',
            body: 'Hello there',
            fetchImpl: reply({ error: 'unauthorized' }, 401),
        });
        assert.strictEqual(result.kind, 'unauthorized');
    });

    it('answers too_short and too_long before touching the network', async () => {
        let called = false;
        const fetchImpl = (async () => {
            called = true;
            return json({});
        }) as unknown as typeof fetch;

        const short = await postComment({ apiBase: base, slug: 's', token: 't', body: ' a ', fetchImpl });
        const long = await postComment({
            apiBase: base,
            slug: 's',
            token: 't',
            body: 'x'.repeat(2001),
            fetchImpl,
        });

        assert.strictEqual(short.kind, 'too_short');
        assert.strictEqual(long.kind, 'too_long');
        assert.strictEqual(called, false, 'the page knows these limits and must not spend a round trip');
    });

    it('refuses an anonymous post without a token', async () => {
        const result = await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: '',
            body: 'Hello there',
            fetchImpl: reply({ comment: {} }),
        });
        assert.strictEqual(result.kind, 'unauthorized');
    });

    it('answers not_found for a launch that is not on the board', async () => {
        const result = await postComment({
            apiBase: base,
            slug: 'ghost',
            token: 't',
            body: 'Hello there',
            fetchImpl: reply({ error: 'not_found' }, 404),
        });
        assert.strictEqual(result.kind, 'not_found');
    });
});

describe('reportComment', () => {
    const base = 'https://api.example.com';

    it('posts to the comment report URL with the token in the Authorization header only', async () => {
        let seen: { url: string; init: RequestInit } | null = null;
        const result = await reportComment({
            apiBase: base,
            slug: 'quiet-mail',
            commentId: 'c1',
            token: 'session-token',
            fetchImpl: (async (url: string, init: RequestInit) => {
                seen = { url, init };
                return json({ ok: true, reported: true, reportCount: 1 });
            }) as unknown as typeof fetch,
        });
        assert.strictEqual(result.kind, 'ok');
        assert.ok(seen);
        const { url, init } = seen as { url: string; init: RequestInit };
        assert.strictEqual(url, `${base}/api/launches/quiet-mail/comments/c1/report`);
        assert.strictEqual(init.method, 'POST');
        assert.strictEqual((init.headers as Record<string, string>).Authorization, 'Bearer session-token');
        assert.strictEqual(url.includes('session-token'), false);
    });

    it('refuses an anonymous report and an unconfigured build without touching the network', async () => {
        let called = false;
        const fetchImpl = (async () => {
            called = true;
            return json({ ok: true });
        }) as unknown as typeof fetch;
        assert.strictEqual(
            (await reportComment({ apiBase: base, slug: 's', commentId: 'c1', token: '', fetchImpl })).kind,
            'unauthorized',
        );
        assert.strictEqual(
            (await reportComment({ apiBase: '', slug: 's', commentId: 'c1', token: 't', fetchImpl })).kind,
            'unconfigured',
        );
        assert.strictEqual(called, false);
    });

    it('maps 401, 404 and 503 to their honest kinds', async () => {
        const attempt = (status: number) =>
            reportComment({
                apiBase: base,
                slug: 's',
                commentId: 'c1',
                token: 't',
                fetchImpl: reply({ error: 'x' }, status),
            });
        assert.strictEqual((await attempt(401)).kind, 'unauthorized');
        assert.strictEqual((await attempt(404)).kind, 'not_found');
        assert.strictEqual((await attempt(503)).kind, 'unavailable');
        assert.deepStrictEqual(await attempt(500), { kind: 'failed', status: 500 });
    });
});
