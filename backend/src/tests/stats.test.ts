import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractCollectionArgs, readSource, stripJsComments } from './guard-helpers';
import { createStatsRouter, type StatsDb } from '../routes/stats';
import { CLAIMS_COLLECTION, LAUNCH_VOTES_COLLECTION } from '../utils/votes';
import { PAGE_VIEWS_COLLECTION } from '../utils/page-views';
import { SITE_SCANS_COLLECTION } from '../utils/sites';
import { PUBLIC_SUBMISSION_STATUS } from '../utils/catalog';

const SUBMISSIONS = 'submissions';

type Row = Record<string, unknown>;

/**
 * A fake store that counts real rows against the filter the route passes, so a wrong filter is
 * a wrong number here rather than a green test. Any collection the route was not expected to
 * touch throws, which is how an accidental second read gets caught.
 */
function fakeDb(options: { fail?: boolean; rows?: Record<string, Row[]> } = {}): { db: StatsDb; counted: string[] } {
    const rows = options.rows ?? {};
    const counted: string[] = [];

    function matches(row: Row, filter: Row): boolean {
        return Object.entries(filter).every(([key, value]) => row[key] === value);
    }

    const db: StatsDb = {
        collection(name: string) {
            return {
                async countDocuments(filter: Row = {}) {
                    if (options.fail) throw new Error('store down');
                    counted.push(name);
                    return (rows[name] ?? []).filter((row) => matches(row, filter)).length;
                },
                // Driver-shaped (AUDIT-1213 B0): the real Mongo driver returns a Cursor
                // synchronously from aggregate(); rows arrive only via toArray(). A fake
                // returning an array let the route treat the cursor itself as the rows.
                aggregate(pipeline: Row[] = []) {
                    return {
                        async toArray(): Promise<Row[]> {
                            if (options.fail) throw new Error('store down');
                            counted.push(name);
                            const group = (pipeline.find((s) => s.$group)?.$group ?? {}) as Row;
                            const match = (pipeline.find((s) => s.$match)?.$match ?? {}) as Row;
                            const dayGte = (match.day as Row | undefined)?.$gte;
                            const inWindow = (rows[name] ?? []).filter(
                                (row) => typeof dayGte !== 'string' || String(row.day ?? '') >= dayGte,
                            );
                            if (group._id === '$day') {
                                const byDay = new Map<string, number>();
                                for (const row of inWindow) {
                                    const day = String(row.day ?? '');
                                    byDay.set(
                                        day,
                                        (byDay.get(day) ?? 0) + (typeof row.count === 'number' ? row.count : 0),
                                    );
                                }
                                return [...byDay.entries()].map(([_id, total]) => ({ _id, total }));
                            }
                            // The lifetime pipeline is `$sum: '$count'` over the page-view rows.
                            const total = inWindow.reduce(
                                (sum, row) => sum + (typeof row.count === 'number' ? row.count : 0),
                                0,
                            );
                            return [{ _id: null, total }];
                        },
                    };
                },
            };
        },
    };
    return { db, counted };
}

function get(router: ReturnType<typeof createStatsRouter>) {
    return router.request('/stats');
}

describe('GET /stats', () => {
    it('counts each figure from its own collection, over the same filter the public page uses', async () => {
        const { db, counted } = fakeDb({
            rows: {
                [SUBMISSIONS]: [
                    { status: PUBLIC_SUBMISSION_STATUS },
                    { status: PUBLIC_SUBMISSION_STATUS },
                    { status: 'pending' },
                    { status: 'rejected' },
                ],
                [SITE_SCANS_COLLECTION]: [{}, {}, {}],
                [LAUNCH_VOTES_COLLECTION]: [{}, {}, {}, {}, {}],
                [CLAIMS_COLLECTION]: [{ status: 'approved' }, { status: 'approved' }, { status: 'pending' }],
                // Page views are summed, not counted: two day-rows holding 7 and 5 views are 12.
                [PAGE_VIEWS_COLLECTION]: [{ count: 7 }, { count: 5 }],
            },
        });
        const res = await get(createStatsRouter({ db: async () => db }));
        assert.strictEqual(res.status, 200);
        const body = (await res.json()) as { ok: boolean; stats: Record<string, number> };
        assert.strictEqual(body.ok, true);

        // 2 approved of 4 submissions: a count of every row would say 4 and be a lie.
        assert.strictEqual(body.stats.launches, 2);
        assert.strictEqual(body.stats.sites, 3);
        assert.strictEqual(body.stats.votes, 5);
        assert.strictEqual(body.stats.claims, 2);
        assert.strictEqual(body.stats.views, 12, 'the total is the sum of the counter rows');

        // One read per figure, from exactly the five named collections.
        // (viewsByDay adds a second aggregate on the same collection — deduped here.)
        assert.deepStrictEqual(
            [...new Set(counted)].sort(),
            [
                CLAIMS_COLLECTION,
                LAUNCH_VOTES_COLLECTION,
                PAGE_VIEWS_COLLECTION,
                SITE_SCANS_COLLECTION,
                SUBMISSIONS,
            ].sort(),
        );
    });

    it('answers honest zeros on a fresh store rather than failing', async () => {
        const { db } = fakeDb({ rows: {} });
        const res = await get(createStatsRouter({ db: async () => db }));
        assert.strictEqual(res.status, 200);
        const body = (await res.json()) as { ok: boolean; stats: Record<string, number> };
        assert.strictEqual(body.ok, true);
        // FSA sparkline: an empty store still answers a zero-filled 14-day series.
        assert.deepStrictEqual(body.stats, {
            launches: 0,
            sites: 0,
            votes: 0,
            claims: 0,
            views: 0,
            viewsByDay: Array(14).fill(0),
        });
    });

    it('says so when the store is unreachable, and never reports zero as if it were data', async () => {
        const { db } = fakeDb({ fail: true });
        const res = await get(createStatsRouter({ db: async () => db }));
        assert.strictEqual(res.status, 503);
        const body = (await res.json()) as { ok: boolean };
        assert.strictEqual(body.ok, false);
        assert.strictEqual('stats' in body, false);
    });

    it('publishes one page-view total, because Jay picked it (5 Dec 2026), and no per-page number', async () => {
        const { db } = fakeDb({
            rows: {
                [PAGE_VIEWS_COLLECTION]: [
                    { path: '/launches', day: '2026-12-04', count: 40 },
                    { path: '/launches', day: '2026-12-05', count: 2 },
                    { path: '/', day: '2026-12-05', count: 9 },
                ],
            },
        });
        const res = await get(createStatsRouter({ db: async () => db }));
        const body = (await res.json()) as { stats: Record<string, number> };
        assert.strictEqual(body.stats.views, 51);
        // One aggregate. A per-page key would name a launch's traffic and turn it into a contest.
        assert.deepStrictEqual(Object.keys(body.stats).sort(), [
            'claims',
            'launches',
            'sites',
            'views',
            'viewsByDay',
            'votes',
        ]);
    });
});

describe('the numbers on /stats are counts, not constants', () => {
    const source = readSource(import.meta.url, '../routes/stats.ts');

    const COLLECTION_VALUES: Record<string, string> = {
        SUBMISSIONS_COLLECTION: SUBMISSIONS,
        SITE_SCANS_COLLECTION,
        LAUNCH_VOTES_COLLECTION,
        CLAIMS_COLLECTION,
        PAGE_VIEWS_COLLECTION,
    };
    const EXPECTED_COLLECTIONS = [
        SUBMISSIONS,
        SITE_SCANS_COLLECTION,
        LAUNCH_VOTES_COLLECTION,
        CLAIMS_COLLECTION,
        PAGE_VIEWS_COLLECTION,
    ].sort();
    const FORBIDDEN_COLLECTIONS = ['waitlist', 'payment', 'subscription', 'newsletter', 'mail_'];

    const hasNumericFigureLiteral = (src: string): boolean =>
        /\b(launches|sites|votes|claims)\s*[:=]\s*-?\d/.test(stripJsComments(src));

    const resolveCollectionNames = (src: string): { raw: string[]; resolved: string[] } => {
        const raw = extractCollectionArgs(src).map((arg) => {
            const quoted = /^(['"`])([\s\S]*)\1$/.exec(arg);
            return quoted ? quoted[2] : arg;
        });
        const resolved = [...new Set(raw)].map((name) => COLLECTION_VALUES[name] ?? name).sort();
        return { raw, resolved };
    };

    const readsOnlyFivePublicCollections = (src: string): boolean => {
        const { raw, resolved } = resolveCollectionNames(src);
        if (resolved.length !== EXPECTED_COLLECTIONS.length) return false;
        for (let i = 0; i < EXPECTED_COLLECTIONS.length; i++) {
            if (resolved[i] !== EXPECTED_COLLECTIONS[i]) return false;
        }
        for (const name of resolved) {
            for (const forbidden of FORBIDDEN_COLLECTIONS) {
                if (name.includes(forbidden)) return false;
            }
        }
        return raw.includes('SUBMISSIONS_COLLECTION') || raw.includes(SUBMISSIONS);
    };

    it('every figure is a countDocuments result, so a fresh store reads zero', () => {
        // A literal beside a figure name is the failure mode this guards: a page that says
        // "1,204 launches" no matter what the store holds.
        assert.strictEqual(hasNumericFigureLiteral(source), false, 'a figure is assigned a numeric literal');
    });

    it('negative control: a hardcoded numeric figure fails the literal guard', () => {
        assert.strictEqual(hasNumericFigureLiteral('const stats = { launches: 1204, sites: 0 }'), true);
        assert.strictEqual(hasNumericFigureLiteral('// launches: 1204\nconst ok = true'), false);
    });

    it('reads the five public collections and nothing else', () => {
        // Matched by every argument passed to collection(...), then resolved through the same
        // constants the route uses, so single-quoted, double-quoted, template, and identifier
        // arguments are all checked rather than silently bypassed.
        const { raw, resolved } = resolveCollectionNames(source);
        assert.deepStrictEqual(resolved, EXPECTED_COLLECTIONS);
        for (const name of resolved) {
            for (const forbidden of FORBIDDEN_COLLECTIONS) {
                assert.ok(!name.includes(forbidden), `stats reads ${name}`);
            }
        }
        assert.ok(raw.includes('SUBMISSIONS_COLLECTION') || raw.includes(SUBMISSIONS));
        assert.strictEqual(readsOnlyFivePublicCollections(source), true);
    });

    it('negative control: double-quoted, template, or identifier forbidden collections fail the guard', () => {
        assert.strictEqual(
            readsOnlyFivePublicCollections(`${source}\ndb.collection("waitlist").countDocuments()`),
            false,
            'double-quoted waitlist collection must fail',
        );
        assert.strictEqual(
            readsOnlyFivePublicCollections(`${source}\ndb.collection(\`newsletter\`).countDocuments()`),
            false,
            'template-literal newsletter collection must fail',
        );
        assert.strictEqual(
            readsOnlyFivePublicCollections(`${source}\ndb.collection(WAITLIST_COLLECTION).countDocuments()`),
            false,
            'unknown identifier collection must fail',
        );
        assert.strictEqual(
            readsOnlyFivePublicCollections(`${source}\n// db.collection("waitlist").countDocuments()`),
            true,
            'commented-out collection reference is ignored',
        );
    });
});

// Sparkline series (decider #10 pick A): last 14 UTC days ending today,
// zero-filled, derived from the same page_views buckets the total sums.
describe('viewsByDay series', () => {
    const NOW = new Date('2026-12-12T10:00:00.000Z');

    it('returns 14 zero-filled days ending today, summing every path per day', async () => {
        const { db } = fakeDb({
            rows: {
                [PAGE_VIEWS_COLLECTION]: [
                    { path: '/launches', day: '2026-11-28', count: 99 }, // outside window
                    { path: '/launches', day: '2026-11-29', count: 3 },
                    { path: '/', day: '2026-11-29', count: 4 },
                    { path: '/launches', day: '2026-12-12', count: 10 },
                    { path: '/pricing', day: '2026-12-12', count: 'bad' },
                ],
            },
        });
        const res = await get(createStatsRouter({ db: async () => db, now: () => NOW }));
        const body = (await res.json()) as { stats: { views: number; viewsByDay: number[] } };
        assert.strictEqual(body.stats.viewsByDay.length, 14);
        assert.strictEqual(body.stats.viewsByDay[0], 7, 'first window day sums all paths');
        assert.strictEqual(body.stats.viewsByDay[13], 10, 'today sums valid counts only (malformed row counts zero)');
        assert.deepStrictEqual(
            body.stats.viewsByDay.slice(1, 13),
            Array(12).fill(0),
            'missing days are zero-filled for a continuous line',
        );
        assert.strictEqual(body.stats.views, 116, 'lifetime total unchanged by the series read (no double count)');
    });

    it('answers fourteen zeros on an empty store', async () => {
        const { db } = fakeDb({ rows: {} });
        const res = await get(createStatsRouter({ db: async () => db, now: () => NOW }));
        const body = (await res.json()) as { stats: { viewsByDay: number[] } };
        assert.deepStrictEqual(body.stats.viewsByDay, Array(14).fill(0));
    });
});

// AUDIT-1213 B0 pin: aggregate() must be read through the cursor's toArray(), exactly as the
// real driver hands it back. The fake above is cursor-shaped on purpose — if the route ever
// treats the aggregate result itself as the row array again, these seeded figures come back
// zero (total) or the read fails outright (series), and this test reds.
describe('driver-shaped aggregate cursor (AUDIT-1213 B0)', () => {
    const NOW = new Date('2026-12-12T10:00:00.000Z');

    it('reads the lifetime total and the day series through toArray()', async () => {
        const { db } = fakeDb({
            rows: {
                [PAGE_VIEWS_COLLECTION]: [
                    { path: '/', day: '2026-12-11', count: 6 },
                    { path: '/', day: '2026-12-12', count: 4 },
                    { path: '/launches', day: '2026-12-12', count: 3 },
                ],
            },
        });
        const res = await get(createStatsRouter({ db: async () => db, now: () => NOW }));
        assert.strictEqual(res.status, 200);
        const body = (await res.json()) as { stats: { views: number; viewsByDay: number[] } };
        assert.strictEqual(body.stats.views, 13);
        assert.strictEqual(body.stats.viewsByDay.length, 14);
        assert.strictEqual(body.stats.viewsByDay[12], 6, 'yesterday sums through the cursor');
        assert.strictEqual(body.stats.viewsByDay[13], 7, 'today sums every path through the cursor');
    });

    it('answers honest zeros through an empty cursor', async () => {
        const { db } = fakeDb({ rows: {} });
        const res = await get(createStatsRouter({ db: async () => db, now: () => NOW }));
        assert.strictEqual(res.status, 200);
        const body = (await res.json()) as { stats: { views: number; viewsByDay: number[] } };
        assert.strictEqual(body.stats.views, 0);
        assert.deepStrictEqual(body.stats.viewsByDay, Array(14).fill(0));
    });
});
