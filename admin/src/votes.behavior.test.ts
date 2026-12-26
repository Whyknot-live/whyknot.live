import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

const vote = { slug: 'gamma', voterHandle: 'eve', votedAt: '2026-12-22T10:00:00Z', joinedAt: '2026-12-22T09:58:00Z', removedAt: null, reason: null };

describe('votes.astro', () => {
  it('removes a vote only with a reason, and shows removed votes with theirs', async () => {
    const env = await mountAdminPage({
      page: 'votes',
      fetch: (url, init) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
        if (init?.method === 'POST') return jsonResponse({ ok: true, votes: 0 });
        return parsed.searchParams.get('show') === 'removed'
          ? jsonResponse({ ok: true, votes: [{ ...vote, removedAt: '2026-12-23T10:00:00Z', reason: 'Bought' }] })
          : jsonResponse({ ok: true, votes: [vote] });
      },
    });
    await env.flush();
    assert.equal(env.byId('resultCount').textContent, '1 vote');

    const button = env.document.querySelector('#tableBody button') as unknown as { click(): void };
    const reason = env.document.querySelector('#tableBody input') as unknown as { value: string };
    button.click();
    await env.flush();
    assert.ok(!env.requests.some((r) => r.method === 'POST'), 'no reason, no removal');

    reason.value = 'Bought';
    button.click();
    await env.flush();
    assert.ok(env.requests.some((r) => r.method === 'POST' && r.url.endsWith('/admin/votes/remove')));

    const show = env.byId('showFilter') as unknown as { value: string; dispatchEvent(e: unknown): boolean };
    show.value = 'removed';
    env.dispatch(show, 'change');
    await env.flush();
    assert.match(env.byId('tableBody').textContent ?? '', /Bought \(removed/);
    assert.equal(env.document.querySelector('#tableBody button'), null);
    await env.cleanup();
  });

  it('requests no private votes before authentication and reports a failed check in the queue', async () => {
    for (const failure of ['unauthenticated', 'offline'] as const) {
      const env = await mountAdminPage({
        page: 'votes',
        fetch: (url) => {
          if (new URL(url).pathname.endsWith('/admin/check')) {
            return failure === 'offline' ? Promise.reject(new Error('offline')) : jsonResponse({ authenticated: false });
          }
          throw new Error('private votes read before authentication');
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
