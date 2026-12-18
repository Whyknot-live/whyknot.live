import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogRouter, type CatalogDb } from '../routes/catalog';

type Row = Record<string, unknown>;

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, value]) => row[key] === value);
}

interface FakeCatalogDb extends CatalogDb {
    seenFilters: Row[];
    lastPagination: { skip?: number; limit?: number };
}

function fakeDb(rows: Row[]): FakeCatalogDb {
    const seenFilters: Row[] = [];
    const lastPagination: { skip?: number; limit?: number } = {};
    return {
        seenFilters,
        lastPagination,
        collection: () => ({
            countDocuments: async (filter) => {
                seenFilters.push(filter);
                return rows.filter((row) => matches(row, filter)).length;
            },
            find: (filter) => {
                seenFilters.push(filter);
                const filtered = rows.filter((row) => matches(row, filter));
                return {
                    sort: () => ({
                        skip: (n: number) => {
                            lastPagination.skip = n;
                            return {
                                limit: (m: number) => {
                                    lastPagination.limit = m;
                                    return {
                                        toArray: async () => filtered.slice(n, n + m),
                                    };
                                },
                            };
                        },
                    }),
                };
            },
            findOne: async (filter) => {
                seenFilters.push(filter);
                return rows.find((row) => matches(row, filter)) ?? null;
            },
        }),
    };
}

function submission(over: Row = {}): Row {
    return {
        slug: 'alpha-tool',
        name: 'Alpha Tool',
        tagline: 'Fast local dev tool',
        url: 'https://alpha.example',
        topics: ['dev', 'cli'],
        makerHandle: 'alpha-maker',
        status: 'approved',
        slotDate: '2026-12-10',
        createdAt: new Date('2026-12-09T10:00:00.000Z'),
        votes: 12,
        comments: 3,
        votesBySource: { verified: 10, unverified: 2 },
        reviewReason: 'Internal editorial note',
        reviewedAt: new Date('2026-12-09T11:00:00.000Z'),
        ...over,
    };
}

describe('GET /launches', () => {
    it('returns only approved submissions, strips internal review fields, and sorts deterministically', async () => {
        const db = fakeDb([
            submission({ slug: 'queued-one', name: 'Queued One', status: 'queued', slotDate: '2026-12-15' }),
            submission({ slug: 'rejected-one', name: 'Rejected One', status: 'rejected', slotDate: '2026-12-15' }),
            submission({
                slug: 'changes-one',
                name: 'Changes One',
                status: 'changes_requested',
                slotDate: '2026-12-15',
            }),
            submission({ slug: 'beta', name: 'Beta', status: 'approved', slotDate: '2026-12-12' }),
            submission({ slug: 'alpha', name: 'Alpha', status: 'approved', slotDate: '2026-12-12' }),
            submission({ slug: 'older', name: 'Older', status: 'approved', slotDate: '2026-12-08' }),
        ]);
        const router = createCatalogRouter({ db: async () => db });

        const res = await router.request('/launches');
        assert.equal(res.status, 200);

        const body = (await res.json()) as {
            launches: Row[];
            total: number;
            limit: number;
            offset: number;
        };
        assert.equal(body.total, 3);
        assert.equal(body.limit, 24);
        assert.equal(body.offset, 0);
        assert.deepEqual(
            body.launches.map((l) => l.slug),
            ['alpha', 'beta', 'older'],
        );

        // Approval filter was explicitly passed to Mongo queries
        assert.deepEqual(db.seenFilters, [{ status: 'approved' }, { status: 'approved' }]);

        // Internal review fields must never leak to public catalog responses
        for (const launch of body.launches) {
            assert.equal('reviewReason' in launch, false);
            assert.equal('reviewedAt' in launch, false);
            assert.equal('status' in launch, false);
        }
    });

    it('clamps limit and offset pagination parameters', async () => {
        const db = fakeDb([submission()]);
        const router = createCatalogRouter({ db: async () => db });

        const high = await router.request('/launches?limit=999&offset=999999');
        assert.equal(high.status, 200);
        const highBody = (await high.json()) as { limit: number; offset: number };
        assert.equal(highBody.limit, 60);
        assert.equal(highBody.offset, 10_000);
        assert.deepEqual(db.lastPagination, { skip: 10_000, limit: 60 });

        const low = await router.request('/launches?limit=-5&offset=-10');
        assert.equal(low.status, 200);
        const lowBody = (await low.json()) as { limit: number; offset: number };
        assert.equal(lowBody.limit, 24);
        assert.equal(lowBody.offset, 0);
        assert.deepEqual(db.lastPagination, { skip: 0, limit: 24 });
    });

    it('returns 500 when the database fails', async () => {
        const router = createCatalogRouter({
            db: async () => {
                throw new Error('Mongo disconnected');
            },
        });

        const res = await router.request('/launches');
        assert.equal(res.status, 500);
        assert.deepEqual(await res.json(), { error: 'server_error' });
    });
});

describe('GET /launches/:slug', () => {
    it('returns an approved launch without internal review fields', async () => {
        const db = fakeDb([submission({ slug: 'approved-app' })]);
        const router = createCatalogRouter({ db: async () => db });

        const res = await router.request('/launches/approved-app');
        assert.equal(res.status, 200);

        const body = (await res.json()) as { launch: Row };
        assert.equal(body.launch.slug, 'approved-app');
        assert.equal(body.launch.name, 'Alpha Tool');
        assert.equal('reviewReason' in body.launch, false);
        assert.equal('reviewedAt' in body.launch, false);
        assert.deepEqual(db.seenFilters, [{ slug: 'approved-app', status: 'approved' }]);
    });

    it('returns 404 for unapproved submissions (negative control) and missing slugs', async () => {
        const db = fakeDb([
            submission({ slug: 'pending-app', status: 'queued' }),
            submission({ slug: 'rejected-app', status: 'rejected' }),
        ]);
        const router = createCatalogRouter({ db: async () => db });

        const unapproved = await router.request('/launches/pending-app');
        assert.equal(unapproved.status, 404);
        assert.deepEqual(await unapproved.json(), { error: 'not_found' });

        const rejected = await router.request('/launches/rejected-app');
        assert.equal(rejected.status, 404);
        assert.deepEqual(await rejected.json(), { error: 'not_found' });

        const missing = await router.request('/launches/does-not-exist');
        assert.equal(missing.status, 404);
        assert.deepEqual(await missing.json(), { error: 'not_found' });
    });

    it('returns 500 when the database fails', async () => {
        const router = createCatalogRouter({
            db: async () => {
                throw new Error('Mongo read timeout');
            },
        });

        const res = await router.request('/launches/approved-app');
        assert.equal(res.status, 500);
        assert.deepEqual(await res.json(), { error: 'server_error' });
    });
});
