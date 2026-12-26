import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage, textResponse } from './test-helpers/astro-harness';

function makeDashboardFetch(options: {
  authenticated?: boolean;
  pages?: number;
  rowsByPage?: Record<number, Array<{ email: string; interests?: string[]; createdAt: string }>>;
  csvBody?: string;
} = {}) {
  const authenticated = options.authenticated ?? true;
  const totalPages = options.pages ?? 2;
  const rowsByPage = options.rowsByPage ?? {
    1: [
      { email: 'alice@example.com', interests: ['design', 'tools'], createdAt: '2026-12-01T10:00:00Z' },
      { email: 'bob@example.com', interests: [], createdAt: '2026-12-02T11:00:00Z' },
    ],
    2: [
      { email: 'carol@example.com', interests: ['ai'], createdAt: '2026-12-03T12:00:00Z' },
    ],
  };

  return (url: string) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/admin/check')) {
      return jsonResponse({ authenticated });
    }
    if (parsed.pathname.endsWith('/admin/stats')) {
      return jsonResponse({
        ok: true,
        stats: {
          total: 120,
          last24h: 8,
          last7days: 34,
          interests: [
            { name: 'design', count: 60 },
            { name: 'ai', count: 40 },
          ],
        },
      });
    }
    if (parsed.pathname.endsWith('/admin/waitlist')) {
      if (parsed.searchParams.get('format') === 'csv') {
        return textResponse(options.csvBody ?? 'email,interests\nalice@example.com,design\n', 200, 'text/csv');
      }
      const page = Number(parsed.searchParams.get('page') ?? '1');
      const data = rowsByPage[page] ?? [];
      return jsonResponse({
        ok: true,
        data,
        pagination: { page, pages: totalPages, total: 51 },
      });
    }
    return jsonResponse({ ok: true });
  };
}

describe('dashboard.astro behavioral tests', () => {
  it('redirects unauthenticated users to /', async () => {
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: makeDashboardFetch({ authenticated: false }),
    });
    await env.flush();

    assert.deepEqual(env.navigations, ['/']);
    assert.equal(env.requests.filter((r) => !r.url.endsWith('/admin/check')).length, 0);
    await env.cleanup();
  });

  it('shows the dashboard error state and requests no private data when the sign-in check fails', async () => {
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: () => Promise.reject(new Error('offline')),
    });
    try {
      await env.flush();
      assert.equal(env.requests.length, 1);
      assert.deepEqual(env.navigations, []);
      assert.match(env.byId('loadingState').textContent ?? '', /Failed/i);
    } finally { await env.cleanup(); }
  });

  it('renders stats, interest breakdown, waitlist rows, and pagination controls', async () => {
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: makeDashboardFetch(),
    });
    await env.flush();

    assert.equal(env.byId('statTotal').textContent, '120');
    assert.equal(env.byId('statLast24h').textContent, '8');
    assert.equal(env.byId('statLast7days').textContent, '34');
    assert.equal(env.byId('statsContainer').style.display, 'grid');
    assert.equal(env.byId('interestCard').style.display, 'block');
    assert.equal(env.document.querySelectorAll('#interestList li').length, 2);

    const rows = env.document.querySelectorAll('#tableBody tr');
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent ?? '', /alice@example\.com/);
    assert.match(rows[1].textContent ?? '', /None/);
    assert.equal(env.byId('pageInfo').textContent, 'Page 1 of 2');
    assert.equal(env.byId('resultCount').textContent, '1-2 of 51');

    const prevBtn = env.byId('prevBtn') as unknown as { disabled: boolean; click(): void };
    const nextBtn = env.byId('nextBtn') as unknown as { disabled: boolean; click(): void };
    assert.equal(prevBtn.disabled, true);
    assert.equal(nextBtn.disabled, false);

    // Next page
    nextBtn.click();
    await env.flush();
    assert.equal(env.byId('pageInfo').textContent, 'Page 2 of 2');
    assert.equal(prevBtn.disabled, false);
    assert.equal(nextBtn.disabled, true);
    assert.match(env.byId('tableBody').textContent ?? '', /carol@example\.com/);

    // Previous page
    prevBtn.click();
    await env.flush();
    assert.equal(env.byId('pageInfo').textContent, 'Page 1 of 2');

    await env.cleanup();
  });

  it('debounces email search by 300ms and filters by selected interest', async () => {
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: makeDashboardFetch(),
    });
    await env.flush();

    const waitlistRequestsBefore = env.requests.filter((r) => r.url.includes('/admin/waitlist')).length;

    const searchInput = env.byId('searchInput') as unknown as {
      value: string;
      dispatchEvent(e: unknown): boolean;
    };
    searchInput.value = 'ali';
    env.dispatch(searchInput, 'input');
    env.timers.tick(150);
    searchInput.value = 'alice';
    env.dispatch(searchInput, 'input');
    env.timers.tick(200);
    await env.flush();

    // Still hasn't fired because second input reset the 300ms timer
    assert.equal(
      env.requests.filter((r) => r.url.includes('/admin/waitlist')).length,
      waitlistRequestsBefore,
    );

    env.timers.tick(100);
    await env.flush();

    const searchReqs = env.requests.filter((r) => r.url.includes('search=alice'));
    assert.equal(searchReqs.length, 1);
    assert.match(searchReqs[0].url, /page=1/);

    const interestFilter = env.byId('interestFilter') as unknown as {
      value: string;
      dispatchEvent(e: unknown): boolean;
    };
    interestFilter.value = 'design';
    env.dispatch(interestFilter, 'change');
    await env.flush();

    const filteredReq = env.requests.at(-1)!;
    assert.match(filteredReq.url, /interest=design/);
    assert.match(filteredReq.url, /search=alice/);

    await env.cleanup();
  });

  it('exports CSV with active filters and cleans up blob object URL', async () => {
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: makeDashboardFetch({ csvBody: 'email\nalice@example.com\n' }),
    });
    await env.flush();

    const clickedDownloads: Array<{ href: string; download: string }> = [];
    env.document.addEventListener('click', (event) => {
      const target = event.target as unknown as { tagName?: string; href?: string; download?: string } | null;
      if (target?.tagName === 'A') {
        clickedDownloads.push({ href: target.href ?? '', download: target.download ?? '' });
      }
    });

    const interestFilter = env.byId('interestFilter') as unknown as {
      value: string;
      dispatchEvent(e: unknown): boolean;
    };
    interestFilter.value = 'ai';
    env.dispatch(interestFilter, 'change');
    await env.flush();

    const exportBtn = env.byId('exportBtn') as unknown as {
      disabled: boolean;
      textContent: string;
      click(): void;
    };
    exportBtn.click();
    await env.flush();

    const csvReq = env.requests.find((r) => r.url.includes('format=csv'));
    assert.ok(csvReq, 'expected CSV export request');
    assert.match(csvReq.url, /interest=ai/);
    assert.equal(env.objectUrls.created.length, 1);
    assert.deepEqual(env.objectUrls.revoked, [env.objectUrls.created[0].url]);
    assert.equal(clickedDownloads.length, 1);
    assert.match(clickedDownloads[0].download, /^whyknot-waitlist-\d{4}-\d{2}-\d{2}\.csv$/);
    assert.equal(exportBtn.disabled, false);
    assert.equal(exportBtn.textContent, 'Export CSV');

    await env.cleanup();
  });

  it('skips background intervals and restores one interval after page restoration', async () => {
    const env = await mountAdminPage({ page: 'dashboard', fetch: makeDashboardFetch() });
    try {
      await env.flush();
      let hidden = false;
      Object.defineProperty(env.document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' });
      const before = env.requests.length;
      hidden = true;
      env.dispatch(env.document, 'visibilitychange');
      env.timers.tick(90000);
      await env.flush();
      assert.equal(env.requests.length, before, 'a hidden dashboard needs no background reads');
      hidden = false;
      env.dispatch(env.document, 'visibilitychange');
      env.dispatch(env.window, 'pagehide');
      env.timers.tick(60000);
      assert.equal(env.requests.length, before, 'a cached page must stay dormant');
      env.dispatch(env.window, 'pageshow');
      env.dispatch(env.window, 'pageshow');
      assert.equal(env.timers.activeIntervals().length, 1);
      env.timers.tick(30000);
      await env.flush();
      assert.equal(env.requests.length, before + 2, 'one stats read and one waitlist read');
    } finally {
      await env.cleanup();
    }
  });

  it('does not launch another automatic refresh while initial loads are pending', async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const reply = makeDashboardFetch();
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: async url => {
        if (url.includes('/waitlist') || url.includes('/stats')) await wait;
        return reply(url);
      },
    });
    try {
      await env.flush();
      const before = env.requests.length;
      env.timers.tick(90000);
      await env.flush();
      assert.equal(env.requests.length, before);
      release();
      await env.flush();
      env.timers.tick(30000);
      await env.flush();
      assert.equal(env.requests.length, before + 2);
    } finally {
      release();
      await env.cleanup();
    }
  });

  it('polls every 30 seconds and cleans up active intervals on teardown', async () => {
    const env = await mountAdminPage({
      page: 'dashboard',
      fetch: makeDashboardFetch(),
    });
    await env.flush();

    const intervals = env.timers.activeIntervals();
    assert.equal(intervals.length, 1);
    assert.equal(intervals[0].delay, 30000);

    const countBefore = env.requests.length;
    env.timers.tick(30000);
    await env.flush();

    const added = env.requests.slice(countBefore);
    assert.ok(added.some((r) => r.url.includes('/admin/stats')));
    assert.ok(added.some((r) => r.url.includes('/admin/waitlist')));

    await env.cleanup();
    assert.equal(env.timers.activeIntervals().length, 0);
    assert.equal(env.timers.activeTimeouts().length, 0);
  });
});
