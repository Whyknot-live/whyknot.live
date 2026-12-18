import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readSource, stripAstroComments, stripJsComments } from './guard-helpers';
import {
    PAGE_VIEW_MAX_PATH_LENGTH,
    buildViewKey,
    normalizePagePath,
    sumViewCounts,
    viewDay,
} from '../utils/page-views';
import { VIEW_SUM_MAX_DAYS, createViewsRouter, type ViewsDb } from '../routes/views';

/**
 * A fake store over plain rows. `updateOne` applies the `$inc`/upsert the route uses, so the
 * aggregate rule (one row per path+day) is exercised rather than assumed.
 */
function fakeDb(options: { fail?: boolean; seed?: Array<{ path: string; day: string; count: number }> } = {}): {
    db: ViewsDb;
    rows: Array<{ path: string; day: string; count: number }>;
} {
    const rows: Array<{ path: string; day: string; count: number }> = [...(options.seed ?? [])];

    function matched(filter: Record<string, unknown>) {
        return rows.filter((row) =>
            Object.entries(filter).every(([key, value]) => (row as Record<string, unknown>)[key] === value),
        );
    }

    function sortRows(order: Record<string, 1 | -1>) {
        const [field, direction] = Object.entries(order)[0] ?? ['count', -1];
        return [...matched({})].sort((a, b) => {
            const left = (a as Record<string, unknown>)[field] as number;
            const right = (b as Record<string, unknown>)[field] as number;
            return direction === -1 ? right - left : left - right;
        });
    }

    const store = {
        async updateOne(
            filter: Record<string, unknown>,
            update: Record<string, unknown>,
            opts?: Record<string, unknown>,
        ) {
            if (options.fail) throw new Error('store down');
            const path = String(filter.path);
            const day = String(filter.day);
            const inc = (update as { $inc?: { count?: number } }).$inc?.count ?? 0;
            const existing = rows.find((row) => row.path === path && row.day === day);
            if (existing) {
                existing.count += inc;
            } else if (opts?.upsert) {
                rows.push({ path, day, count: inc });
            }
            return { acknowledged: true };
        },
        find(filter: Record<string, unknown>) {
            return {
                sort(order: Record<string, 1 | -1>) {
                    return {
                        limit(count: number) {
                            return {
                                async toArray() {
                                    if (options.fail) throw new Error('store down');
                                    const source = Object.keys(filter).length ? matched(filter) : sortRows(order);
                                    return source.slice(0, count);
                                },
                            };
                        },
                    };
                },
            };
        },
    };

    return { db: { collection: () => store }, rows };
}

function request(router: ReturnType<typeof createViewsRouter>, path: string, init?: RequestInit) {
    return router.request(path, init);
}

function post(router: ReturnType<typeof createViewsRouter>, body: unknown) {
    return request(router, '/views', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
}

describe('normalizePagePath', () => {
    it('treats two spellings of one page as one bucket', () => {
        assert.strictEqual(normalizePagePath('/launches/acme/'), '/launches/acme');
        assert.strictEqual(normalizePagePath('/Launches/Acme'), '/launches/acme');
        assert.strictEqual(normalizePagePath('/a//b'), '/a/b');
    });

    it('keeps the root as one path', () => {
        assert.strictEqual(normalizePagePath('/'), '/');
    });

    it('refuses a query or a fragment instead of cutting it', () => {
        // `location.pathname` - the only thing the beacon sends - carries neither, so the only
        // thing accepting one would add is a substring a caller chose. That is how
        // `/a?x=</script>` became a key; a refused path stores nothing.
        assert.strictEqual(normalizePagePath('/launches/acme?utm_source=x'), null);
        assert.strictEqual(normalizePagePath('/launches/acme#top'), null);
        assert.strictEqual(normalizePagePath('/sites?page=2'), null);
        assert.strictEqual(normalizePagePath('/a?x=</script>'), null);
        assert.strictEqual(normalizePagePath('/?q=1'), null);
        assert.strictEqual(normalizePagePath('/#top'), null);
    });

    it('refuses anything that is not a page path, storing nothing', () => {
        for (const bad of [
            'javascript:alert(1)',
            '//evil.example.com',
            'https://evil.example.com/',
            'sites',
            '/a b',
            '/a?x=</script>',
            '/%2e%2e',
            '/'.padEnd(PAGE_VIEW_MAX_PATH_LENGTH + 1, 'a'),
            '',
            null,
            undefined,
            42,
            { path: '/x' },
        ]) {
            assert.strictEqual(normalizePagePath(bad), null, `expected null for ${String(bad).slice(0, 40)}`);
        }
    });
});

describe('view day and key', () => {
    it('is the UTC day, not local time', () => {
        assert.strictEqual(viewDay(new Date('2026-12-04T23:59:59.000Z')), '2026-12-04');
        assert.strictEqual(viewDay(new Date('2026-12-05T00:00:00.000Z')), '2026-12-05');
    });

    it('is the same key for the same page and day, a different one for another day', () => {
        assert.deepStrictEqual(buildViewKey('/sites', '2026-12-04'), { path: '/sites', day: '2026-12-04' });
        assert.notDeepStrictEqual(buildViewKey('/sites', '2026-12-05'), buildViewKey('/sites', '2026-12-04'));
    });

    it('sums day rows and treats a broken count as zero', () => {
        assert.strictEqual(sumViewCounts([{ count: 2 }, { count: 3 }]), 5);
        assert.strictEqual(sumViewCounts([{ count: 'x' }, {}, { count: 4 }]), 4);
        assert.strictEqual(sumViewCounts([]), 0);
    });
});

describe('POST /views', () => {
    it('increments one aggregate row, never one row per visit', async () => {
        const { db, rows } = fakeDb();
        const router = createViewsRouter({ db: async () => db });

        const first = await post(router, { path: '/launches/acme' });
        assert.strictEqual(first.status, 200);
        const second = await post(router, { path: '/launches/acme/' });
        assert.strictEqual(second.status, 200);

        assert.strictEqual(rows.length, 1, 'two views of one page on one day are one row');
        assert.strictEqual(rows[0].count, 2);
    });

    it('refuses a path outside the whitelist and stores nothing', async () => {
        const { db, rows } = fakeDb();
        const router = createViewsRouter({ db: async () => db });

        for (const path of ['//evil', 'javascript:alert(1)', '/a?b=c', '/a b', 'https://x/', '/%2e%2e']) {
            const response = await post(router, { path });
            assert.strictEqual(response.status, 400, `expected 400 for ${path}`);
        }
        assert.deepStrictEqual(rows, [], 'a refused path writes nothing');
    });

    it('refuses a body that is not JSON with nothing stored', async () => {
        const { db, rows } = fakeDb();
        const router = createViewsRouter({ db: async () => db });
        const response = await request(router, '/views', { method: 'POST', body: 'not json' });
        assert.strictEqual(response.status, 400);
        assert.deepStrictEqual(rows, []);
    });

    it('answers a store outage as 503 { ok: false }, not a throw', async () => {
        const { db } = fakeDb({ fail: true });
        const router = createViewsRouter({ db: async () => db });
        const response = await post(router, { path: '/sites' });
        assert.strictEqual(response.status, 503);
        assert.deepStrictEqual(await response.json(), { ok: false });
    });

    it('stores exactly path, day and count - no identifier of any kind', async () => {
        const { db, rows } = fakeDb();
        const router = createViewsRouter({ db: async () => db });
        await post(router, { path: '/pricing' });
        assert.deepStrictEqual(Object.keys(rows[0]).sort(), ['count', 'day', 'path']);
    });
});

describe('GET /views', () => {
    it('reads one page total across its day rows', async () => {
        const { db } = fakeDb();
        const router = createViewsRouter({ db: async () => db });
        await post(router, { path: '/sites' });
        await post(router, { path: '/sites' });

        const response = await request(router, '/views?path=%2Fsites');
        assert.strictEqual(response.status, 200);
        const body = (await response.json()) as { ok: boolean; path: string; count: number };
        assert.deepStrictEqual(body, { ok: true, path: '/sites', count: 2 });
    });

    it('sums several days and leaves another page out of the total', async () => {
        const { db } = fakeDb({
            seed: [
                { path: '/sites', day: '2026-12-03', count: 5 },
                { path: '/sites', day: '2026-12-04', count: 2 },
                { path: '/pricing', day: '2026-12-04', count: 9 },
            ],
        });
        const router = createViewsRouter({ db: async () => db });
        const response = await request(router, '/views?path=%2Fsites');
        const body = (await response.json()) as { ok: boolean; count: number };
        assert.strictEqual(body.count, 7);
    });

    it('refuses a bad read path', async () => {
        const { db } = fakeDb();
        const router = createViewsRouter({ db: async () => db });
        const response = await request(router, '/views?path=javascript:alert(1)');
        assert.strictEqual(response.status, 400);

        // A stored key never carries a query, so a read must not ask for one either.
        const withQuery = await request(router, '/views?path=%2Fsites%3Fx%3D1');
        assert.strictEqual(withQuery.status, 400);
    });

    it('answers a store outage as 503 { ok: false, count: 0 }', async () => {
        const { db } = fakeDb({ fail: true });
        const router = createViewsRouter({ db: async () => db });
        const response = await request(router, '/views?path=%2Fsites');
        assert.strictEqual(response.status, 503);
        assert.deepStrictEqual(await response.json(), { ok: false, path: '/sites', count: 0 });
    });
});

describe('the read cap', () => {
    it('is generous enough for three years of daily rows on one page', () => {
        assert.ok(VIEW_SUM_MAX_DAYS >= 365 * 3);
    });

    it('is a read guard, not a retention policy', () => {
        // The read sums the newest rows for a page, so a cap a page could reach would publish a
        // total that silently stopped counting - wrong, not merely old. Ten years of daily rows
        // is beyond any page's life here; lowering it means promising less, so change this line
        // in the same commit that lowers it.
        assert.ok(
            VIEW_SUM_MAX_DAYS >= 365 * 10,
            `${VIEW_SUM_MAX_DAYS} days would truncate a page older than ${Math.round(VIEW_SUM_MAX_DAYS / 365)} years`,
        );
    });
});

describe('the beacon in the frontend is first-party and gated on visibility', () => {
    const source = readSource(import.meta.url, '../../../frontend/src/lib/page-counter.ts');

    const isPrivacySafeBeacon = (src: string): boolean => {
        const clean = stripJsComments(src);
        return (
            /visibilityState/.test(clean) &&
            /\/api\/views/.test(clean) &&
            !/document\.cookie|localStorage|sessionStorage|navigator\.userAgent/.test(clean)
        );
    };

    const isLayoutWiredOnce = (layoutSrc: string): boolean => {
        const clean = stripAstroComments(layoutSrc);
        return /import \{ pageCounter \}/.test(clean) && clean.split('/api/views').length - 1 === 0;
    };

    it('sends nothing but the path and keeps no browser storage', () => {
        assert.strictEqual(
            isPrivacySafeBeacon(source),
            true,
            'page-counter.ts must gate on visibilityState and avoid browser storage',
        );
    });

    it('negative control: reading localStorage or document.cookie fails the beacon guard', () => {
        assert.strictEqual(isPrivacySafeBeacon(`${source}\nconst id = localStorage.getItem('uid')`), false);
        assert.strictEqual(isPrivacySafeBeacon(`${source}\nconst c = document.cookie`), false);
        assert.strictEqual(isPrivacySafeBeacon(`// document.cookie\n${source}`), true);
    });

    it('is wired into the layout exactly once', () => {
        const layout = readSource(import.meta.url, '../../../frontend/src/layouts/Layout.astro');
        assert.strictEqual(
            isLayoutWiredOnce(layout),
            true,
            'Layout.astro must import pageCounter without duplicating /api/views',
        );
    });

    it('negative control: duplicating /api/views or dropping pageCounter import fails the layout guard', () => {
        assert.strictEqual(
            isLayoutWiredOnce(
                '<script>import { pageCounter } from "../lib/page-counter"; fetch("/api/views")</script>',
            ),
            false,
        );
        assert.strictEqual(isLayoutWiredOnce('<script>console.log("no counter")</script>'), false);
    });
});
