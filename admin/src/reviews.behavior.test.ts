import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

describe('reviews.astro behavioral tests', () => {
    it('loads pending reviews and maker replies by default, handles filter changes and empty state', async () => {
        const env = await mountAdminPage({
            page: 'reviews',
            fetch: (url) => {
                const parsed = new URL(url);
                if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
                const status = parsed.searchParams.get('status');
                if (status === 'approved') {
                    return jsonResponse({ ok: true, reviews: [], replies: [] });
                }
                return jsonResponse({
                    ok: true,
                    reviews: [
                        {
                            id: 'rev-1',
                            slug: 'alpha',
                            author: 'Sam',
                            handle: 'sam',
                            rating: 5,
                            body: 'Solid tool',
                            status: 'pending',
                            createdAt: '2026-12-10T10:00:00Z',
                            updatedAt: null,
                        },
                    ],
                    replies: [
                        {
                            id: 'rep-1',
                            reviewId: 'rev-1',
                            slug: 'alpha',
                            author: 'Founder',
                            handle: 'founder',
                            body: 'Thanks!',
                            status: 'pending',
                            createdAt: '2026-12-10T11:00:00Z',
                            updatedAt: null,
                        },
                    ],
                });
            },
        });
        await env.flush();

        const initialReq = env.requests.find((r) => r.url.includes('/admin/reviews?'));
        assert.ok(initialReq);
        assert.match(initialReq.url, /status=pending/);

        assert.equal(env.byId('resultCount').textContent, '1 review');
        assert.equal(env.document.querySelectorAll('#tableBody tr').length, 1);
        assert.equal(env.byId('replySection').style.display, 'block');
        assert.equal(env.document.querySelectorAll('#replyTableBody tr').length, 1);

        // Switch filter to approved -> empty state
        const statusFilter = env.byId('statusFilter') as unknown as {
            value: string;
            dispatchEvent(e: unknown): boolean;
        };
        statusFilter.value = 'approved';
        env.dispatch(statusFilter, 'change');
        await env.flush();

        assert.equal(env.byId('emptyState').style.display, 'block');
        assert.equal(env.byId('emptyBody').textContent, 'No approved reviews.');
        assert.equal(env.byId('replySection').style.display, 'none');

        await env.cleanup();
    });

    it('posts moderate payloads for reviews and maker replies', async () => {
        const env = await mountAdminPage({
            page: 'reviews',
            fetch: (url, init) => {
                const parsed = new URL(url);
                if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
                if (init?.method === 'POST') return jsonResponse({ ok: true });
                return jsonResponse({
                    ok: true,
                    reviews: [
                        {
                            id: 'rev-9',
                            slug: 'beta',
                            author: 'Jo',
                            handle: 'jo',
                            rating: 4,
                            body: 'Nice',
                            status: 'pending',
                            createdAt: '2026-12-10T10:00:00Z',
                            updatedAt: null,
                        },
                    ],
                    replies: [
                        {
                            id: 'rep-7',
                            reviewId: 'rev-9',
                            slug: 'beta',
                            author: 'Maker',
                            handle: 'maker',
                            body: 'Appreciate it',
                            status: 'pending',
                            createdAt: '2026-12-10T12:00:00Z',
                            updatedAt: null,
                        },
                    ],
                });
            },
        });
        await env.flush();

        const reviewButtons = Array.from(env.document.querySelectorAll('#tableBody button')) as unknown as Array<{
            textContent: string;
            click(): void;
        }>;
        reviewButtons.find((b) => b.textContent === 'Approve')!.click();
        await env.flush();

        const reviewPost = env.requests.find(
            (r) => r.method === 'POST' && r.url.includes('/admin/reviews/rev-9/moderate'),
        );
        assert.ok(reviewPost);
        assert.deepEqual(reviewPost.json, { status: 'approved' });

        const replyButtons = Array.from(env.document.querySelectorAll('#replyTableBody button')) as unknown as Array<{
            textContent: string;
            click(): void;
        }>;
        replyButtons.find((b) => b.textContent === 'Reject')!.click();
        await env.flush();

        const replyPost = env.requests.find(
            (r) => r.method === 'POST' && r.url.includes('/admin/review-replies/rep-7/moderate'),
        );
        assert.ok(replyPost);
        assert.deepEqual(replyPost.json, { status: 'rejected' });

        await env.cleanup();
    });
});
