import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

describe('claims.astro behavioral tests', () => {
  it('discards a late form response after an edit, even if the original value is restored', async () => {
    let finish!: (response: Response) => void;
    const env = await mountAdminPage({
      page: 'claims',
      fetch: (url) => {
        if (new URL(url).pathname.endsWith('/admin/makers')) return new Promise<Response>((resolve) => { finish = resolve; });
        if (url.includes('/admin/check')) return jsonResponse({ authenticated: true });
        return jsonResponse({ ok: true, stats: {}, data: [], pagination: { page: 1, pages: 1, total: 0 } });
      },
    });
    try {
      await env.flush();
      const form = env.byId('assignForm');
      const handle = env.byId('assignHandle') as unknown as { value: string };
      handle.value = 'sample';
      (env.byId('assignEmail') as unknown as { value: string }).value = 'demo@example.test';
      env.dispatch(form, 'submit');
      await env.flush();
      handle.value = 'sample-two';
      env.dispatch(form, 'input');
      handle.value = 'sample';
      env.dispatch(form, 'input');
      finish(jsonResponse({ error: 'handle_has_account' }, 409));
      await env.flush();
      assert.equal(env.byId('assignButton').dataset.replace, undefined);
      assert.equal(env.byId('assignButton').textContent, 'Give handle');
    } finally {
      await env.cleanup();
    }
  });

  it('defaults to status=awaiting, renders stats and rows, and handles filters and empty states', async () => {
    const env = await mountAdminPage({
      page: 'claims',
      fetch: (url) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
        if (parsed.searchParams.get('stats') === '1') {
          return jsonResponse({
            ok: true,
            stats: { pending: 3, approved: 12, medianReviewTimeMs: 7_200_000 },
          });
        }
        if (parsed.searchParams.get('status') === 'rejected') {
          return jsonResponse({ ok: true, data: [], pagination: { page: 1, pages: 1, total: 0 } });
        }
        return jsonResponse({
          ok: true,
          data: [
            {
              claimId: 'claim-1',
              makerHandle: 'ada',
              domain: 'ada.dev',
              method: 'dns',
              ownerEmail: 'ada@ada.dev',
              status: 'verified',
              checks: 2,
              createdAt: '2026-12-10T10:00:00Z',
            },
          ],
          pagination: { page: 1, pages: 1, total: 1 },
        });
      },
    });
    await env.flush();

    const statusFilter = env.byId('statusFilter') as unknown as { value: string; dispatchEvent(e: unknown): boolean };
    assert.equal(statusFilter.value, 'awaiting');

    const initialListReq = env.requests.find(
      (r) => r.url.includes('/admin/claims?') && !r.url.includes('stats=1'),
    );
    assert.ok(initialListReq, 'expected initial claims list request');
    assert.match(initialListReq.url, /status=awaiting/);

    assert.equal(env.byId('statPending').textContent, '3');
    assert.equal(env.byId('statMedian').textContent, '2.0 hours');
    assert.equal(env.byId('statApproved').textContent, '12');
    assert.equal(env.document.querySelectorAll('#tableBody tr').length, 1);
    assert.match(env.byId('tableBody').textContent ?? '', /@ada/);

    // Filter by method
    const methodFilter = env.byId('methodFilter') as unknown as { value: string; dispatchEvent(e: unknown): boolean };
    methodFilter.value = 'dns';
    env.dispatch(methodFilter, 'change');
    await env.flush();
    assert.match(env.requests.at(-1)!.url, /method=dns/);

    // Filter by status -> empty state
    statusFilter.value = 'rejected';
    env.dispatch(statusFilter, 'change');
    await env.flush();
    assert.equal(env.byId('emptyState').style.display, 'block');
    assert.equal(env.byId('resultCount').textContent, '0 results');

    await env.cleanup();
  });

  it('posts approve and reject decisions to /admin/claims/:id and reloads', async () => {
    const env = await mountAdminPage({
      page: 'claims',
      fetch: (url, init) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
        if (init?.method === 'POST') return jsonResponse({ ok: true });
        if (parsed.searchParams.get('stats') === '1') {
          return jsonResponse({ ok: true, stats: { pending: 2, approved: 5, medianReviewTimeMs: 1_800_000 } });
        }
        return jsonResponse({
          ok: true,
          data: [
            {
              claimId: 'claim-42',
              makerHandle: 'grace',
              domain: 'grace.io',
              method: 'file',
              ownerEmail: 'grace@grace.io',
              status: 'verified',
              checks: 1,
              createdAt: '2026-12-10T10:00:00Z',
            },
          ],
          pagination: { page: 1, pages: 1, total: 1 },
        });
      },
    });
    await env.flush();

    const buttons = Array.from(env.document.querySelectorAll('#tableBody button')) as unknown as Array<{
      textContent: string;
      click(): void;
    }>;
    const approveBtn = buttons.find((b) => b.textContent === 'Approve')!;
    approveBtn.click();
    await env.flush();

    const approvePost = env.requests.find((r) => r.method === 'POST' && r.url.includes('/admin/claims/claim-42'));
    assert.ok(approvePost, 'expected approve POST');
    assert.deepEqual(approvePost.json, { decision: 'approved' });

    // Reject on refreshed row
    const refreshedButtons = Array.from(env.document.querySelectorAll('#tableBody button')) as unknown as Array<{
      textContent: string;
      click(): void;
    }>;
    const rejectBtn = refreshedButtons.find((b) => b.textContent === 'Reject')!;
    rejectBtn.click();
    await env.flush();

    const postReqs = env.requests.filter((r) => r.method === 'POST' && r.url.includes('/admin/claims/claim-42'));
    assert.equal(postReqs.length, 2);
    assert.deepEqual(postReqs[1].json, { decision: 'rejected' });

    await env.cleanup();
  });

  it('offers no approval for a claim that has not passed its domain check, and still rejects it', async () => {
    const env = await mountAdminPage({
      page: 'claims',
      fetch: (url, init) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
        if (init?.method === 'POST') return jsonResponse({ ok: true });
        if (parsed.searchParams.get('stats') === '1') return jsonResponse({ ok: true, stats: { pending: 1, approved: 0 } });
        return jsonResponse({
          ok: true,
          data: [{ claimId: 'claim-7', makerHandle: 'lin', domain: 'lin.dev', method: 'dns', ownerEmail: 'lin@lin.dev', status: 'pending' }],
          pagination: { page: 1, pages: 1, total: 1 },
        });
      },
    });
    await env.flush();

    const buttons = Array.from(env.document.querySelectorAll('#tableBody button')) as unknown as Array<{
      textContent: string;
      disabled: boolean;
      click(): void;
    }>;
    assert.equal(buttons.find((b) => b.textContent === 'Approve')!.disabled, true);
    buttons.find((b) => b.textContent === 'Reject')!.click();
    await env.flush();
    assert.deepEqual(env.requests.find((r) => r.method === 'POST')!.json, { decision: 'rejected' });

    await env.cleanup();
  });

  it('counts and names the whole group it rejects, and sends exactly that', async () => {
    // Three claims in the group, one on this page: the others are on another page or hidden by a search.
    const group = [
      { claimId: 'claim-a', makerHandle: 'junk-a' },
      { claimId: 'claim-b', makerHandle: 'junk-b' },
      { claimId: 'claim-c', makerHandle: 'junk-c' },
    ];
    const env = await mountAdminPage({
      page: 'claims',
      fetch: (url, init) => {
        const parsed = new URL(url);
        if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
        if (init?.method === 'POST') return jsonResponse({ ok: true, rejected: 3 });
        if (parsed.searchParams.get('stats') === '1') return jsonResponse({ ok: true, stats: { pending: 3, approved: 0 } });
        return jsonResponse({
          ok: true,
          data: [{ ...group[0], domain: 'spam.example', method: 'dns', ownerEmail: 'x@spam.example', status: 'pending', group }],
          pagination: { page: 1, pages: 3, total: 3 },
        });
      },
    });
    await env.flush();

    const asked: string[] = [];
    let answer = false;
    const saved = globalThis.confirm;
    globalThis.confirm = (message?: string) => {
      asked.push(String(message));
      return answer;
    };
    try {
      const press = async () => {
        const buttons = Array.from(env.document.querySelectorAll('#tableBody button')) as unknown as Array<{
          textContent: string;
          click(): void;
        }>;
        buttons.find((b) => b.textContent === 'Reject all 3')!.click();
        await env.flush();
      };
      const posts = () => env.requests.filter((r) => r.method === 'POST');

      await press();
      assert.match(asked[0], /^Reject 3 claims /);
      for (const member of group) assert.ok(asked[0].includes(`@${member.makerHandle}`), member.makerHandle);
      assert.equal(posts().length, 0, 'Cancel sends nothing');

      answer = true;
      await press();
      assert.equal(posts().length, 1);
      assert.ok(posts()[0].url.endsWith('/admin/claims/claim-a/reject-group'));
      assert.deepEqual(posts()[0].json, { claimIds: ['claim-a', 'claim-b', 'claim-c'] });
    } finally {
      globalThis.confirm = saved;
    }

    await env.cleanup();
  });

  it('keeps claims private until the sign-in answer and reports a failed check in the page', async () => {
    for (const failure of ['unauthenticated', 'offline'] as const) {
      const env = await mountAdminPage({
        page: 'claims',
        fetch: (url) => {
          if (new URL(url).pathname.endsWith('/admin/check')) {
            return failure === 'offline' ? Promise.reject(new Error('offline')) : jsonResponse({ authenticated: false });
          }
          throw new Error('private claims read before authentication');
        },
      });
      try {
        await env.flush();
        assert.equal(env.requests.length, 1);
        assert.deepEqual(env.navigations, failure === 'offline' ? [] : ['/']);
        if (failure === 'offline') assert.match(env.byId('loadingState').textContent ?? '', /Failed/i);
      } finally { await env.cleanup(); }
    }
  });
});
