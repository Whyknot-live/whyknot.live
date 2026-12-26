import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

describe('comments.astro behavioral tests', () => {
  it('defaults to status=reported, handles filter changes, empty states, and hide/restore POSTs', async () => {
    let emptyHidden = false;
    const env = await mountAdminPage({
      page: 'comments',
      fetch: (url, init) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
        if (init?.method === 'POST') return jsonResponse({ ok: true });
        const status = parsed.searchParams.get('status');
        if (status === 'hidden') {
          if (emptyHidden) return jsonResponse({ ok: true, comments: [] });
          return jsonResponse({
            ok: true,
            comments: [
              {
                id: 'cmt-2',
                slug: 'gamma',
                author: 'Eve',
                handle: 'eve',
                body: 'Hidden comment',
                status: 'hidden',
                reportCount: 3,
                createdAt: '2026-12-10T10:00:00Z',
                moderatedAt: '2026-12-11T10:00:00Z',
              },
            ],
          });
        }
        return jsonResponse({
          ok: true,
          comments: [
            {
              id: 'cmt-1',
              slug: 'gamma',
              author: 'Dan',
              handle: 'dan',
              body: 'Reported comment',
              status: 'live',
              reportCount: 2,
              createdAt: '2026-12-10T09:00:00Z',
              moderatedAt: null,
            },
          ],
        });
      },
    });
    await env.flush();

    const initialReq = env.requests.find((r) => r.url.includes('/admin/comments?'));
    assert.ok(initialReq);
    assert.match(initialReq.url, /status=reported/);
    assert.equal(env.byId('resultCount').textContent, '1 comment');

    // Hide action
    const hideBtn = env.document.querySelector('#tableBody button') as unknown as {
      textContent: string;
      click(): void;
    };
    assert.equal(hideBtn.textContent, 'Hide');
    hideBtn.click();
    await env.flush();

    const hidePost = env.requests.find((r) => r.method === 'POST' && r.url.endsWith('/admin/comments/cmt-1/hide'));
    assert.ok(hidePost, 'expected POST /admin/comments/cmt-1/hide');

    // Switch to hidden filter and restore
    const statusFilter = env.byId('statusFilter') as unknown as { value: string; dispatchEvent(e: unknown): boolean };
    statusFilter.value = 'hidden';
    env.dispatch(statusFilter, 'change');
    await env.flush();

    const restoreBtn = env.document.querySelector('#tableBody button') as unknown as {
      textContent: string;
      click(): void;
    };
    assert.equal(restoreBtn.textContent, 'Restore');
    restoreBtn.click();
    await env.flush();

    const restorePost = env.requests.find(
      (r) => r.method === 'POST' && r.url.endsWith('/admin/comments/cmt-2/restore'),
    );
    assert.ok(restorePost, 'expected POST /admin/comments/cmt-2/restore');

    // Empty state for hidden filter
    emptyHidden = true;
    env.dispatch(statusFilter, 'change');
    await env.flush();
    assert.equal(env.byId('emptyState').style.display, 'block');
    assert.equal(env.byId('emptyBody').textContent, 'No hidden comments.');

    await env.cleanup();
  });

  it('requests no private comments before authentication and reports a failed check in the queue', async () => {
    for (const failure of ['unauthenticated', 'offline'] as const) {
      const env = await mountAdminPage({
        page: 'comments',
        fetch: (url) => {
          if (new URL(url).pathname.endsWith('/admin/check')) {
            return failure === 'offline' ? Promise.reject(new Error('offline')) : jsonResponse({ authenticated: false });
          }
          throw new Error('private comments read before authentication');
        },
      });
      try {
        await env.flush();
        assert.equal(env.requests.length, 1);
        assert.deepEqual(env.navigations, failure === 'offline' ? [] : ['/']);
        if (failure === 'offline') assert.match(env.byId('emptyBody').textContent ?? '', /sign-in check/i);
      } finally { await env.cleanup(); }
    }
  });
});
