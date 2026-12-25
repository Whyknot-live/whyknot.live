import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

function makeSubmissionsFetch() {
  return (url: string, init?: RequestInit) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
    if (init?.method === 'POST') {
      const parsedBody = init.body ? (JSON.parse(String(init.body)) as { decision: string }) : { decision: 'approved' };
      return jsonResponse({ ok: true, status: parsedBody.decision });
    }
    const status = parsed.searchParams.get('status') ?? '';
    const limit = parsed.searchParams.get('limit');
    if (limit === '1') {
      const counts: Record<string, number> = { queued: 1, approved: 4, changes_requested: 2, rejected: 0 };
      return jsonResponse({
        ok: true,
        data: [],
        pagination: { page: 1, pages: 1, total: counts[status] ?? 0 },
      });
    }
    if (status === 'rejected') {
      return jsonResponse({ ok: true, data: [], pagination: { page: 1, pages: 1, total: 0 } });
    }
    return jsonResponse({
      ok: true,
      data: [
        {
          slug: 'cool-app',
          url: 'https://www.cool.app',
          name: 'Cool App',
          tagline: 'Ships fast',
          topics: ['tools'],
          makerHandle: 'maker1',
          status: 'queued',
          slotDate: '2026-12-20',
          createdAt: '2026-12-10T09:00:00Z',
        },
      ],
      pagination: { page: 1, pages: 1, total: 1 },
    });
  };
}

describe('submissions.astro behavioral tests', () => {
  it('loads the page and all four exact totals with two queue reads', async () => {
    const fallback = makeSubmissionsFetch();
    const env = await mountAdminPage({ page: 'submissions', fetch: (url, init) =>
      new URL(url).searchParams.get('stats') === '1'
        ? jsonResponse({ ok: true, statusCounts: { queued: 17, approved: 8, changes_requested: 3, rejected: 0 } })
        : fallback(url, init),
    });
    try {
      await env.flush();
      assert.equal(env.requests.filter((r) => r.url.includes('/admin/submissions')).length, 2);
      assert.deepEqual(['statQueued','statApproved','statChanges','statRejected'].map((id) => env.byId(id).textContent), ['17','8','3','0']);
    } finally { await env.cleanup(); }
  });

  it('defaults to status=queued, updates filter buttons, and shows empty state', async () => {
    const env = await mountAdminPage({
      page: 'submissions',
      fetch: makeSubmissionsFetch(),
    });
    await env.flush();

    assert.equal(env.byId('statQueued').textContent, '1');
    assert.equal(env.byId('statApproved').textContent, '4');
    assert.equal(env.byId('statChanges').textContent, '2');
    assert.equal(env.byId('statRejected').textContent, '0');

    const listReq = env.requests.find((r) => r.url.includes('limit=50'));
    assert.ok(listReq);
    assert.match(listReq.url, /status=queued/);

    assert.equal(env.document.querySelectorAll('#tableBody tr').length, 1);
    assert.match(env.byId('tableBody').textContent ?? '', /Cool App/);

    // Switch filter to Rejected -> empty state
    const rejectedBtn = env.document.querySelector('.status-filter[data-status="rejected"]') as unknown as {
      getAttribute(n: string): string | null;
      click(): void;
    };
    rejectedBtn.click();
    await env.flush();

    assert.equal(rejectedBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(env.byId('emptyState').style.display, 'block');
    assert.equal(env.byId('emptyTitle').textContent, 'No rejected submissions');

    await env.cleanup();
  });

  it('approves directly and validates/submits the inline reason row for changes_requested and rejected', async () => {
    const env = await mountAdminPage({
      page: 'submissions',
      fetch: makeSubmissionsFetch(),
    });
    await env.flush();

    // 1. Approve directly
    const approveBtn = env.document.querySelector('.action-btn--approve') as unknown as { click(): void };
    approveBtn.click();
    await env.flush();

    const approvePost = env.requests.find((r) => r.method === 'POST' && r.url.includes('/admin/submissions/cool-app'));
    assert.ok(approvePost);
    assert.deepEqual(approvePost.json, { decision: 'approved' });
    assert.equal(env.byId('notice').style.display, 'block');

    // 2. Request changes opens reason row and requires a non-empty reason
    const changesBtn = env.document.querySelector('.action-btn--changes') as unknown as { click(): void };
    changesBtn.click();

    const reasonRow = env.document.querySelector('tr.reason-row');
    assert.ok(reasonRow, 'expected inline reason row');
    const reasonInput = env.byId('reasonInput') as unknown as { value: string; dispatchEvent(e: unknown): boolean };
    const reasonError = reasonRow.querySelector('.reason-error') as unknown as { hidden: boolean };
    const confirmBtn = reasonRow.querySelector('.reason-actions .action-btn--approve') as unknown as { click(): void };

    // Empty submit shows validation error and does not POST
    const postsBeforeEmpty = env.requests.filter((r) => r.method === 'POST').length;
    confirmBtn.click();
    assert.equal(reasonError.hidden, false);
    assert.equal(env.requests.filter((r) => r.method === 'POST').length, postsBeforeEmpty);

    // Non-empty reason posts changes_requested with reason
    reasonInput.value = 'Please add a clearer screenshot';
    confirmBtn.click();
    await env.flush();

    const changesPost = env.requests.filter((r) => r.method === 'POST').at(-1)!;
    assert.deepEqual(changesPost.json, {
      decision: 'changes_requested',
      reason: 'Please add a clearer screenshot',
    });

    // 3. Reject opens reason row, Escape closes it, and empty confirm sends rejected without reason
    const rejectBtn = env.document.querySelector('.action-btn--reject') as unknown as { click(): void };
    rejectBtn.click();
    assert.ok(env.document.querySelector('tr.reason-row'));
    env.keyDown(env.byId('reasonInput'), 'Escape');
    assert.equal(env.document.querySelector('tr.reason-row'), null);

    rejectBtn.click();
    const rejectConfirm = env.document.querySelector('tr.reason-row .reason-actions .action-btn--approve') as unknown as {
      click(): void;
    };
    rejectConfirm.click();
    await env.flush();

    const rejectPost = env.requests.filter((r) => r.method === 'POST').at(-1)!;
    assert.deepEqual(rejectPost.json, { decision: 'rejected' });

    await env.cleanup();
  });
});
