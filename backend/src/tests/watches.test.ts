import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createWatchesRouter, type WatchesCollection, type WatchesDb } from '../routes/watches';
import { SITE_SCANS_COLLECTION } from '../utils/sites';
import {
    DEFAULT_ALERTS,
    WATCHES_COLLECTION,
    WATCH_SLUG_MAX_LENGTH,
    WATCH_UNIQUE_INDEX,
    countWatchers,
    normaliseAlerts,
    normaliseDeviceKey,
    normaliseWatchSlug,
    parseWatchInput,
} from '../utils/watches';

const NOW = new Date('2026-12-05T09:00:00.000Z');

type Row = Record<string, unknown>;

const KEY_A = 'device-aaaaaaaaaaaaaaaa01';
const KEY_B = 'device-bbbbbbbbbbbbbbbb02';

function makeCollection(overrides: Partial<WatchesCollection> = {}): WatchesCollection {
    const unused = async (): Promise<never> => {
        throw new Error('the route called a collection method this fake does not expect');
    };
    const collection: WatchesCollection = {
        find: unused as unknown as WatchesCollection['find'],
        findOne: unused,
        updateOne: unused,
        deleteOne: unused,
    };
    return Object.assign(collection, overrides);
}

interface FakeOptions {
    rows?: Row[];
    /** Hosts present in `site_scans` (defaults to the test fixtures). */
    sites?: string[];
    /** Any database access throws: the outage path. */
    throwOnUse?: boolean;
    /** The `site_scans` lookup throws: outage path during existence check. */
    throwOnSiteLookup?: boolean;
    /** `countDocuments` throws: outage path during count read. */
    throwOnCount?: boolean;
    /** The store refuses to build the unique fence. */
    refuseIndex?: boolean;
    /** The first upsert throws MongoDB's duplicate-key error (two devices racing). */
    raceOnUpsert?: boolean;
}

/** A fake driver over plain rows that enforces the (slug, deviceKey) fence on upsert. */
function fakeDb(options: FakeOptions = {}) {
    const rows = options.rows ?? [];
    const sites = new Set(options.sites ?? ['acme.test', 'one.test', 'two.test']);
    let writes = 0;
    let indexCalls = 0;
    let findCalls = 0;
    let countCalls = 0;
    let raced = false;

    function matches(row: Row, filter: Row): boolean {
        return Object.entries(filter).every(([key, value]) => row[key] === value);
    }

    function collection(name: string): WatchesCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched');
        if (name === SITE_SCANS_COLLECTION) {
            return makeCollection({
                findOne: async (filter) => {
                    if (options.throwOnSiteLookup) throw new Error('site_scans lookup failed');
                    const host = typeof filter.host === 'string' ? filter.host : null;
                    return host && sites.has(host) ? { host, slug: host } : null;
                },
            });
        }
        if (name !== WATCHES_COLLECTION) throw new Error(`unexpected collection ${name}`);

        return makeCollection({
            find: ((filter: Row) => ({
                toArray: async () => {
                    findCalls += 1;
                    return rows.filter((row) => matches(row, filter));
                },
            })) as unknown as WatchesCollection['find'],
            findOne: async (filter) => rows.find((row) => matches(row, filter)) ?? null,
            countDocuments: async (filter) => {
                countCalls += 1;
                if (options.throwOnCount) throw new Error('countDocuments failed');
                return rows.filter((row) => matches(row, filter)).length;
            },
            updateOne: async (filter, update, settings) => {
                writes += 1;
                // A racing upsert is refused by the store's fence even when the row is already
                // there: that is what Mongo does, and the retry must be a plain update.
                if (settings?.upsert && options.raceOnUpsert && !raced) {
                    raced = true;
                    const err = new Error('E11000 duplicate key error');
                    (err as unknown as { code: number }).code = 11000;
                    throw err;
                }
                const existing = rows.find((row) => matches(row, filter));
                if (settings?.upsert && !existing) {
                    const insert = (update as { $setOnInsert?: Row }).$setOnInsert ?? {};
                    const set = (update as { $set?: Row }).$set ?? {};
                    rows.push({ ...filter, ...insert, ...set });
                    return { matchedCount: 0, upsertedCount: 1 };
                }
                if (!existing) return { matchedCount: 0, modifiedCount: 0 };
                Object.assign(existing, (update as { $set?: Row }).$set ?? {});
                return { matchedCount: 1, modifiedCount: 1 };
            },
            deleteOne: async (filter) => {
                writes += 1;
                const index = rows.findIndex((row) => matches(row, filter));
                if (index === -1) return { deletedCount: 0 };
                rows.splice(index, 1);
                return { deletedCount: 1 };
            },
            createIndex: async (keys) => {
                indexCalls += 1;
                if (options.refuseIndex) throw new Error('index refused');
                assert.deepStrictEqual(keys, WATCH_UNIQUE_INDEX);
                return 'ok';
            },
        });
    }

    return {
        db: { collection } as WatchesDb,
        rows,
        writes: () => writes,
        indexes: () => indexCalls,
        findCalls: () => findCalls,
        countCalls: () => countCalls,
    };
}

function routerFor(db: WatchesDb) {
    return createWatchesRouter({ db: async () => db, now: () => NOW });
}

async function put(router: ReturnType<typeof routerFor>, slug: string, key: string | null, payload: unknown) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (key) headers['X-Watch-Key'] = key;
    return router.request(`/sites/${slug}/watches`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
    });
}

async function read(router: ReturnType<typeof routerFor>, slug: string, key: string | null = null) {
    const headers: Record<string, string> = {};
    if (key) headers['X-Watch-Key'] = key;
    return router.request(`/sites/${slug}/watches`, { headers });
}

describe('watch rules', () => {
    it('takes a device key from 16 to 64 characters and refuses everything else', () => {
        assert.strictEqual(normaliseDeviceKey('a'.repeat(15)), null);
        assert.strictEqual(normaliseDeviceKey('a'.repeat(16)), 'a'.repeat(16));
        assert.strictEqual(normaliseDeviceKey('a'.repeat(64)), 'a'.repeat(64));
        assert.strictEqual(normaliseDeviceKey('a'.repeat(65)), null);
        assert.strictEqual(normaliseDeviceKey(`  ${KEY_A}  `), KEY_A);
        assert.strictEqual(normaliseDeviceKey('device aaaaaaaaaaaaaaaa'), null);
        assert.strictEqual(normaliseDeviceKey('device/aaaaaaaaaaaaaaaa'), null);
        assert.strictEqual(normaliseDeviceKey(''), null);
        assert.strictEqual(normaliseDeviceKey(null), null);
        assert.strictEqual(normaliseDeviceKey(42), null);
    });

    it('fills alert defaults, keeps the other keys on a partial map, and ignores an unknown key', () => {
        assert.deepStrictEqual(normaliseAlerts(undefined), DEFAULT_ALERTS);
        assert.deepStrictEqual(normaliseAlerts({ digest: true }), { ...DEFAULT_ALERTS, digest: true });
        assert.deepStrictEqual(normaliseAlerts({ reviews: false, mystery: true }), {
            ...DEFAULT_ALERTS,
            reviews: false,
        });
    });

    it('refuses an alert value that is not a boolean, so a string never becomes "on"', () => {
        assert.strictEqual(normaliseAlerts({ reviews: 'yes' }), null);
        assert.strictEqual(normaliseAlerts({ score: 1 }), null);
        assert.strictEqual(normaliseAlerts([]), null);
        assert.strictEqual(normaliseAlerts('on'), null);
    });

    it('refuses a body that is not a watch, with one plain sentence', () => {
        assert.strictEqual(parseWatchInput(null).ok, false);
        assert.strictEqual(parseWatchInput([]).ok, false);
        assert.strictEqual(parseWatchInput({}).ok, false);
        assert.strictEqual(parseWatchInput({ watching: 'true' }).ok, false);
        assert.strictEqual(parseWatchInput({ watching: true, alerts: { score: 'on' } }).ok, false);
        const good = parseWatchInput({ watching: true, alerts: { digest: true } });
        assert.deepStrictEqual(good, {
            ok: true,
            watching: true,
            alerts: { ...DEFAULT_ALERTS, digest: true },
        });
    });

    it('counts distinct device keys, never rows, and ignores a stored row with no usable key', () => {
        assert.strictEqual(countWatchers([]), 0);
        assert.strictEqual(countWatchers([{ deviceKey: KEY_A }, { deviceKey: KEY_A }]), 1);
        assert.strictEqual(countWatchers([{ deviceKey: KEY_A }, { deviceKey: KEY_B }]), 2);
        assert.strictEqual(countWatchers([{ deviceKey: 'short' }, { deviceKey: KEY_A }]), 1);
    });

    it('validates site slugs up to 253 lowercase hostname/slug characters and rejects malformed ones', () => {
        assert.strictEqual(normaliseWatchSlug('acme.test'), 'acme.test');
        assert.strictEqual(normaliseWatchSlug('nonexistent-test-slug'), 'nonexistent-test-slug');
        assert.strictEqual(normaliseWatchSlug('a'), 'a');
        assert.strictEqual(normaliseWatchSlug('a'.repeat(WATCH_SLUG_MAX_LENGTH)), 'a'.repeat(WATCH_SLUG_MAX_LENGTH));
        assert.strictEqual(normaliseWatchSlug('a'.repeat(WATCH_SLUG_MAX_LENGTH + 1)), null);
        assert.strictEqual(normaliseWatchSlug(''), null);
        assert.strictEqual(normaliseWatchSlug('   '), null);
        assert.strictEqual(normaliseWatchSlug('.acme.test'), null);
        assert.strictEqual(normaliseWatchSlug('acme.test.'), null);
        assert.strictEqual(normaliseWatchSlug('-acme.test'), null);
        assert.strictEqual(normaliseWatchSlug('acme..test'), null);
        assert.strictEqual(normaliseWatchSlug('ACME.test'), null);
        assert.strictEqual(normaliseWatchSlug('acme$test'), null);
        assert.strictEqual(normaliseWatchSlug('acme test'), null);
        assert.strictEqual(normaliseWatchSlug(null), null);
    });
});

describe('GET /api/sites/:slug/watches', () => {
    it('answers the count only when no device key is offered', async () => {
        const { db } = fakeDb({ rows: [{ slug: 'acme.test', deviceKey: KEY_A, alerts: DEFAULT_ALERTS }] });
        const response = await read(routerFor(db), 'acme.test');
        assert.strictEqual(response.status, 200);
        const body = (await response.json()) as Row;
        assert.deepStrictEqual(body, { ok: true, count: 1 });
        assert.ok(!('watching' in body) && !('alerts' in body));
    });

    it('answers this device state with a valid key, and a stale key is simply not watching', async () => {
        const { db } = fakeDb({
            rows: [{ slug: 'acme.test', deviceKey: KEY_A, alerts: DEFAULT_ALERTS }],
        });
        const mine = (await (await read(routerFor(db), 'acme.test', KEY_A)).json()) as Row;
        assert.deepStrictEqual(mine, { ok: true, count: 1, watching: true, alerts: DEFAULT_ALERTS });

        const stale = (await (await read(routerFor(db), 'acme.test', KEY_B)).json()) as Row;
        assert.deepStrictEqual(stale, {
            ok: true,
            count: 1,
            watching: false,
            alerts: DEFAULT_ALERTS,
        });
    });

    it('refuses a malformed device key rather than pretending it watches nothing', async () => {
        const response = await read(routerFor(fakeDb().db), 'acme.test', 'short');
        assert.strictEqual(response.status, 400);
    });

    it('answers an outage with 503 and no count at all', async () => {
        const response = await read(routerFor(fakeDb({ throwOnUse: true }).db), 'acme.test');
        assert.strictEqual(response.status, 503);
        const body = (await response.json()) as Row;
        assert.deepStrictEqual(body, { ok: false });
        assert.ok(!('count' in body));
    });

    it('returns 404 for malformed or overlong slugs without touching the database', async () => {
        const router = routerFor(fakeDb({ throwOnUse: true }).db);
        assert.strictEqual((await read(router, 'a'.repeat(WATCH_SLUG_MAX_LENGTH + 1))).status, 404);
        assert.strictEqual((await read(router, 'bad..slug')).status, 404);
        assert.strictEqual((await read(router, 'bad$slug')).status, 404);
    });

    it('uses countDocuments({ slug }) instead of loading watch documents with find().toArray()', async () => {
        const fake = fakeDb({
            rows: [
                { slug: 'acme.test', deviceKey: KEY_A, alerts: DEFAULT_ALERTS },
                { slug: 'acme.test', deviceKey: KEY_B, alerts: DEFAULT_ALERTS },
            ],
        });
        const response = await read(routerFor(fake.db), 'acme.test');
        assert.strictEqual(response.status, 200);
        assert.deepStrictEqual(await response.json(), { ok: true, count: 2 });
        assert.strictEqual(fake.countCalls(), 1);
        assert.strictEqual(fake.findCalls(), 0);
    });

    it('answers 503 when countDocuments throws', async () => {
        const response = await read(routerFor(fakeDb({ throwOnCount: true }).db), 'acme.test');
        assert.strictEqual(response.status, 503);
        assert.deepStrictEqual(await response.json(), { ok: false });
    });
});

describe('PUT /api/sites/:slug/watches', () => {
    it('refuses a write with no device key and touches nothing', async () => {
        const fake = fakeDb();
        const response = await put(routerFor(fake.db), 'acme.test', null, { watching: true });
        assert.strictEqual(response.status, 400);
        assert.strictEqual(fake.writes(), 0);
        assert.strictEqual(fake.rows.length, 0);
    });

    it('refuses a malformed key and a body that is not a watch, and writes nothing', async () => {
        const fake = fakeDb();
        const router = routerFor(fake.db);
        assert.strictEqual((await put(router, 'acme.test', 'short', { watching: true })).status, 400);
        assert.strictEqual((await put(router, 'acme.test', KEY_A, {})).status, 400);
        assert.strictEqual((await put(router, 'acme.test', KEY_A, { watching: 'yes' })).status, 400);
        assert.strictEqual(fake.writes(), 0);
        assert.strictEqual(fake.rows.length, 0);
    });

    it('counts one watcher twice over, two devices as two, and reads the count after the write', async () => {
        const fake = fakeDb();
        const router = routerFor(fake.db);
        const first = (await (await put(router, 'acme.test', KEY_A, { watching: true })).json()) as Row;
        assert.deepStrictEqual(first, {
            ok: true,
            count: 1,
            watching: true,
            alerts: DEFAULT_ALERTS,
        });

        const again = (await (await put(router, 'acme.test', KEY_A, { watching: true })).json()) as Row;
        assert.strictEqual(again.count, 1);
        assert.strictEqual(fake.rows.length, 1);

        const second = (await (await put(router, 'acme.test', KEY_B, { watching: true })).json()) as Row;
        assert.strictEqual(second.count, 2);
    });

    it('stores the alert choices it was given and hands them back on the next read', async () => {
        const fake = fakeDb();
        const router = routerFor(fake.db);
        const alerts = { reviews: false, score: true, verification: false, digest: true };
        const body = (await (await put(router, 'acme.test', KEY_A, { watching: true, alerts })).json()) as Row;
        assert.deepStrictEqual(body.alerts, alerts);

        const readBack = (await (await read(router, 'acme.test', KEY_A)).json()) as Row;
        assert.deepStrictEqual(readBack.alerts, alerts);
    });

    it('removes the row on unwatch, idempotently, and the count drops', async () => {
        const fake = fakeDb();
        const router = routerFor(fake.db);
        await put(router, 'acme.test', KEY_A, { watching: true });
        await put(router, 'acme.test', KEY_B, { watching: true });

        const off = (await (await put(router, 'acme.test', KEY_A, { watching: false })).json()) as Row;
        assert.deepStrictEqual(off, {
            ok: true,
            count: 1,
            watching: false,
            alerts: DEFAULT_ALERTS,
        });
        const twice = (await (await put(router, 'acme.test', KEY_A, { watching: false })).json()) as Row;
        assert.strictEqual(twice.count, 1);
        assert.strictEqual(fake.rows.length, 1);
    });

    it('keeps two sites apart: a watch on one never counts on the other', async () => {
        const fake = fakeDb();
        const router = routerFor(fake.db);
        await put(router, 'one.test', KEY_A, { watching: true });
        const other = (await (await read(router, 'two.test')).json()) as Row;
        assert.strictEqual(other.count, 0);
    });

    it('turns the loser of a racing upsert into a plain update, not a 503', async () => {
        const fake = fakeDb({ raceOnUpsert: true });
        // The racing device's row exists by the time the retry lands.
        fake.rows.push({ slug: 'acme.test', deviceKey: KEY_A, alerts: DEFAULT_ALERTS });
        const response = await put(routerFor(fake.db), 'acme.test', KEY_A, { watching: true });
        assert.strictEqual(response.status, 200);
        const body = (await response.json()) as Row;
        assert.strictEqual(body.count, 1);
        assert.strictEqual(fake.rows.length, 1);
    });

    it('fails closed with 503 when the unique fence cannot be built, and writes nothing', async () => {
        const fake = fakeDb({ refuseIndex: true });
        const response = await put(routerFor(fake.db), 'acme.test', KEY_A, { watching: true });
        assert.strictEqual(response.status, 503);
        assert.strictEqual(fake.rows.length, 0);
        assert.strictEqual(fake.indexes(), 1);
    });

    it('answers an outage with 503 and no count', async () => {
        const response = await put(routerFor(fakeDb({ throwOnUse: true }).db), 'acme.test', KEY_A, {
            watching: true,
        });
        assert.strictEqual(response.status, 503);
        const body = (await response.json()) as Row;
        assert.deepStrictEqual(body, { ok: false });
    });

    it('rejects oversized bodies with 413 Payload Too Large before touching the database', async () => {
        const fake = fakeDb({ throwOnUse: true });
        const response = await put(routerFor(fake.db), 'nonexistent-test-slug', KEY_A, {
            watching: true,
            padding: 'x'.repeat(32 * 1024),
        });
        assert.strictEqual(response.status, 413);
        assert.strictEqual(fake.writes(), 0);
        assert.strictEqual(fake.rows.length, 0);
    });

    it('returns 404 for malformed or overlong slugs without touching the database', async () => {
        const fake = fakeDb({ throwOnUse: true });
        const router = routerFor(fake.db);
        assert.strictEqual(
            (await put(router, 'a'.repeat(WATCH_SLUG_MAX_LENGTH + 1), KEY_A, { watching: true })).status,
            404,
        );
        assert.strictEqual((await put(router, 'bad..slug', KEY_A, { watching: true })).status, 404);
        assert.strictEqual((await put(router, 'bad$slug', KEY_A, { watching: true })).status, 404);
        assert.strictEqual(fake.writes(), 0);
    });

    it('returns 404 and inserts nothing when watching a slug not in site_scans', async () => {
        const fake = fakeDb({ sites: ['acme.test'] });
        const longSlug = 'nonexistent-test-slug-' + 'a'.repeat(178);
        const response = await put(routerFor(fake.db), longSlug, KEY_A, { watching: true });
        assert.strictEqual(response.status, 404);
        assert.deepStrictEqual(await response.json(), { ok: false, error: 'not_found' });
        assert.strictEqual(fake.writes(), 0);
        assert.strictEqual(fake.rows.length, 0);
    });

    it('keeps unwatch idempotent even when the site was removed from site_scans', async () => {
        const fake = fakeDb({
            sites: [],
            rows: [{ slug: 'removed.test', deviceKey: KEY_A, alerts: DEFAULT_ALERTS }],
        });
        const response = await put(routerFor(fake.db), 'removed.test', KEY_A, { watching: false });
        assert.strictEqual(response.status, 200);
        assert.deepStrictEqual(await response.json(), {
            ok: true,
            count: 0,
            watching: false,
            alerts: DEFAULT_ALERTS,
        });
        assert.strictEqual(fake.rows.length, 0);
        assert.strictEqual(fake.countCalls(), 1);
        assert.strictEqual(fake.findCalls(), 0);
    });

    it('uses countDocuments({ slug }) on PUT instead of find().toArray()', async () => {
        const fake = fakeDb();
        const response = await put(routerFor(fake.db), 'acme.test', KEY_A, { watching: true });
        assert.strictEqual(response.status, 200);
        assert.strictEqual(fake.countCalls(), 1);
        assert.strictEqual(fake.findCalls(), 0);
    });

    it('answers 503 when site_scans lookup or countDocuments throws on PUT', async () => {
        const lookupFail = await put(routerFor(fakeDb({ throwOnSiteLookup: true }).db), 'acme.test', KEY_A, {
            watching: true,
        });
        assert.strictEqual(lookupFail.status, 503);
        assert.deepStrictEqual(await lookupFail.json(), { ok: false });

        const countFail = await put(routerFor(fakeDb({ throwOnCount: true }).db), 'acme.test', KEY_A, {
            watching: true,
        });
        assert.strictEqual(countFail.status, 503);
        assert.deepStrictEqual(await countFail.json(), { ok: false });
    });
});
