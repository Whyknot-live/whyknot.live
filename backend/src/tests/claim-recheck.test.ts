/**
 * GOAL-14 recheck: stale/expired badge derivation, the recheck runner, the
 * admin recheck endpoint, and the additive `/claims/verified` public shape.
 *
 * Semantics pinned here (Jay: expire after 90 days without a passing recheck):
 * base = lastPassAt ?? reviewedAt; a failed check after the last pass is
 * `stale` (stronger signal, wins over expiry); otherwise a base older than
 * 90 days is `expired` — exactly 90 days is still `verified`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sign } from 'hono/jwt';
import { CLAIM_BADGE_WINDOW_MS, claimBadgeState, createClaimRouter, verifiedClaimRow } from '../routes/claim';
import { createAdminClaimsRouter } from '../routes/admin-claims';
import { MAX_RECHECK_PER_RUN, recheckApprovedClaims, type RecheckClaimsDb } from '../jobs/recheck-claims';
import type { ClaimMethod } from '../utils/verify-checks';

const NOW = new Date('2026-12-11T00:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.valueOf() - n * DAY_MS);

describe('claimBadgeState derivation', () => {
    it('the window is exactly 90 days', () => {
        assert.equal(CLAIM_BADGE_WINDOW_MS, 90 * DAY_MS);
    });

    it('a fresh pass is verified', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: daysAgo(10), lastCheckedAt: daysAgo(1), lastCheckOk: true, reviewedAt: daysAgo(30) },
                NOW,
            ),
            'verified',
        );
    });

    it('a failed check after the last pass is stale', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: daysAgo(20), lastCheckedAt: daysAgo(1), lastCheckOk: false, reviewedAt: daysAgo(20) },
                NOW,
            ),
            'stale',
        );
    });

    it('a pass older than 90 days with no newer failure is expired', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: daysAgo(91), lastCheckedAt: daysAgo(91), lastCheckOk: true, reviewedAt: daysAgo(91) },
                NOW,
            ),
            'expired',
        );
    });

    it('stale takes precedence over expired when the latest check failed after an old pass', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: daysAgo(200), lastCheckedAt: daysAgo(2), lastCheckOk: false, reviewedAt: daysAgo(200) },
                NOW,
            ),
            'stale',
        );
    });

    it('exactly 90 days is still verified; one millisecond past is expired (boundary pin)', () => {
        const base = daysAgo(90);
        assert.equal(
            claimBadgeState({ lastPassAt: base, lastCheckOk: true, lastCheckedAt: base, reviewedAt: base }, NOW),
            'verified',
        );
        assert.equal(
            claimBadgeState(
                { lastPassAt: new Date(base.valueOf() - 1), lastCheckOk: true, lastCheckedAt: base, reviewedAt: base },
                NOW,
            ),
            'expired',
        );
    });

    // FSA-06: 'failed' is reachable — a claim that NEVER passed (no lastPassAt)
    // whose latest check failed. Passed-then-failed stays 'stale' (NC below);
    // never-passed with no check keeps the reviewedAt fallback unchanged.
    it('never passed and latest check failed is failed (FSA-06)', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: null, lastCheckOk: false, lastCheckedAt: daysAgo(1), reviewedAt: daysAgo(20) },
                NOW,
            ),
            'failed',
        );
    });

    it('never passed, no pass instant at all, and a failed check is still failed', () => {
        assert.equal(claimBadgeState({ lastCheckOk: false, lastCheckedAt: daysAgo(1) }, NOW), 'failed');
    });

    it('negative control: passed then failed stays stale, not failed (FSA-06)', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: daysAgo(20), lastCheckOk: false, lastCheckedAt: daysAgo(1), reviewedAt: daysAgo(20) },
                NOW,
            ),
            'stale',
        );
    });

    it('never passed with a failed check BEFORE approval keeps the reviewedAt fallback (FSA-06 boundary)', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: null, lastCheckOk: false, lastCheckedAt: daysAgo(30), reviewedAt: daysAgo(5) },
                NOW,
            ),
            'verified',
        );
    });

    it('missing recheck fields fall back to reviewedAt as the base', () => {
        assert.equal(claimBadgeState({ reviewedAt: daysAgo(5) }, NOW), 'verified');
        assert.equal(claimBadgeState({ reviewedAt: daysAgo(120) }, NOW), 'expired');
    });

    it('a recent lastPassAt overrides an old reviewedAt', () => {
        assert.equal(
            claimBadgeState(
                { lastPassAt: daysAgo(3), reviewedAt: daysAgo(300), lastCheckOk: true, lastCheckedAt: daysAgo(3) },
                NOW,
            ),
            'verified',
        );
    });

    it('a failure at or before the last pass is not stale', () => {
        const base = daysAgo(10);
        assert.equal(
            claimBadgeState({ lastPassAt: base, lastCheckedAt: base, lastCheckOk: false, reviewedAt: base }, NOW),
            'verified',
        );
        assert.equal(
            claimBadgeState(
                { lastPassAt: base, lastCheckedAt: daysAgo(11), lastCheckOk: false, reviewedAt: base },
                NOW,
            ),
            'verified',
        );
    });

    it('no derivable pass instant falls back to verified rather than inventing expiry', () => {
        assert.equal(claimBadgeState({}, NOW), 'verified');
        // FSA-06 deliberate change: a failed latest check with no pass instant is
        // now 'failed' (see matrix above), not the old verified fallback.
        assert.equal(claimBadgeState({ lastCheckOk: false, lastCheckedAt: daysAgo(1) }, NOW), 'failed');
    });
});

// --- runner ---

type Row = Record<string, unknown>;

function claimRow(over: Row = {}): Row {
    return {
        claimId: 'c1',
        makerHandle: 'ada',
        domain: 'ada.example',
        method: 'dns',
        token: 'token-for-c1',
        status: 'approved',
        reviewedAt: daysAgo(200),
        ...over,
    };
}

function fakeRecheckDb(rows: Row[], opts: { failUpdateFor?: string } = {}): RecheckClaimsDb {
    return {
        collection: () => ({
            find: (filter: Row) => ({
                toArray: async () => rows.filter((r) => filter.status === undefined || r.status === filter.status),
            }),
            updateOne: async (filter: Row, update: Row) => {
                const row = rows.find((r) => r.claimId === filter.claimId);
                if (!row) return { matchedCount: 0, modifiedCount: 0 };
                if (opts.failUpdateFor && row.claimId === opts.failUpdateFor) {
                    throw new Error(`write exploded for ${String(row.token)}`);
                }
                Object.assign(row, (update.$set as Row) ?? {});
                return { matchedCount: 1, modifiedCount: 1 };
            },
        }),
    };
}

const RUN_NOW = new Date('2026-12-11T12:00:00.000Z');

describe('recheckApprovedClaims runner', () => {
    it('a passing recheck stamps lastCheckedAt/lastCheckOk/lastPassAt and counts passed', async () => {
        const rows = [claimRow({ lastPassAt: daysAgo(100) })];
        const seen: Array<[ClaimMethod, string, string]> = [];
        const result = await recheckApprovedClaims(fakeRecheckDb(rows), {
            now: () => RUN_NOW,
            runCheck: async (method: ClaimMethod, domain: string, token: string) => {
                seen.push([method, domain, token]);
                return { ok: true, detail: 'dns_txt_match' };
            },
        });
        assert.deepEqual(result, { checked: 1, passed: 1, failed: 0, skipped: 0 });
        assert.deepEqual(seen, [['dns', 'ada.example', 'token-for-c1']]);
        assert.equal(rows[0].lastCheckOk, true);
        assert.equal((rows[0].lastCheckedAt as Date).toISOString(), RUN_NOW.toISOString());
        assert.equal((rows[0].lastPassAt as Date).toISOString(), RUN_NOW.toISOString());
    });

    it('a failing recheck sets lastCheckOk=false and keeps the old lastPassAt', async () => {
        const oldPass = daysAgo(100);
        const rows = [claimRow({ lastPassAt: oldPass })];
        const result = await recheckApprovedClaims(fakeRecheckDb(rows), {
            now: () => RUN_NOW,
            runCheck: async () => ({ ok: false, detail: 'dns_txt_not_found' }),
        });
        assert.deepEqual(result, { checked: 1, passed: 0, failed: 1, skipped: 0 });
        assert.equal(rows[0].lastCheckOk, false);
        assert.equal((rows[0].lastCheckedAt as Date).toISOString(), RUN_NOW.toISOString());
        assert.equal((rows[0].lastPassAt as Date).toISOString(), oldPass.toISOString());
    });

    it('a badge-state flip queues one verification alert; a repeat run with no flip queues none', async () => {
        const claims = [claimRow({ lastPassAt: daysAgo(10), lastCheckedAt: daysAgo(1), lastCheckOk: true })];
        const watches: Row[] = [
            {
                slug: 'ada.example',
                deviceKey: 'd'.repeat(20),
                watching: true,
                alerts: { reviews: true, score: true, verification: true, digest: false },
                email: 'watcher@example.com',
                emailStatus: 'confirmed',
            },
        ];
        const sends: Row[] = [];
        const matchAll = (r: Row, f: Row) => Object.entries(f).every(([k, v]) => r[k] === v);
        const db = {
            collection: (name: string) => {
                const rows =
                    name === 'claims'
                        ? claims
                        : name === 'watches'
                          ? watches
                          : name === 'watch_alert_sends'
                            ? sends
                            : [];
                return {
                    find: (filter: Row) => ({ toArray: async () => rows.filter((r) => matchAll(r, filter)) }),
                    findOne: async (filter: Row) => rows.find((r) => matchAll(r, filter)) ?? null,
                    updateOne: async (filter: Row, update: Row) => {
                        const row = rows.find((r) => r.claimId === filter.claimId);
                        if (!row) return { matchedCount: 0, modifiedCount: 0 };
                        Object.assign(row, (update.$set as Row) ?? {});
                        return { matchedCount: 1, modifiedCount: 1 };
                    },
                    insertOne: async (doc: Row) => {
                        if (
                            name === 'watch_alert_sends' &&
                            sends.some(
                                (s) =>
                                    s.slug === doc.slug &&
                                    s.alertKey === doc.alertKey &&
                                    s.eventId === doc.eventId &&
                                    s.email === doc.email,
                            )
                        ) {
                            throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
                        }
                        const row = { _id: `s${sends.length + 1}`, ...doc };
                        rows.push(row);
                        return { insertedId: row._id };
                    },
                    countDocuments: async (filter: Row) => rows.filter((r) => matchAll(r, filter)).length,
                };
            },
        } as unknown as RecheckClaimsDb;
        const failing = { now: () => RUN_NOW, runCheck: async () => ({ ok: false, detail: 'dns_txt_not_found' }) };
        const first = await recheckApprovedClaims(db, failing);
        assert.equal(first.failed, 1);
        assert.equal(sends.length, 1, 'verified -> stale queues exactly one verification alert row');
        assert.equal(sends[0].alertKey, 'verification');
        assert.equal(sends[0].slug, 'ada.example');
        assert.equal(sends[0].status, 'pending');
        const second = await recheckApprovedClaims(db, failing);
        assert.equal(second.failed, 1);
        assert.equal(sends.length, 1, 'still stale on the next run: no transition, no second row');
    });

    it('only approved claims are rechecked', async () => {
        const rows = [
            claimRow({ claimId: 'a', domain: 'a.example' }),
            claimRow({ claimId: 'p', domain: 'p.example', status: 'pending' }),
            claimRow({ claimId: 'v', domain: 'v.example', status: 'verified' }),
        ];
        const result = await recheckApprovedClaims(fakeRecheckDb(rows), {
            now: () => RUN_NOW,
            runCheck: async () => ({ ok: true, detail: 'ok' }),
        });
        assert.equal(result.checked, 1);
        assert.equal(rows[1].lastCheckedAt, undefined);
        assert.equal(rows[2].lastCheckedAt, undefined);
    });

    it('runs oldest lastCheckedAt first, never-checked (null) first, capped at 100 per run', async () => {
        assert.equal(MAX_RECHECK_PER_RUN, 100);
        const rows: Row[] = [];
        // 105 approved claims: c0 never checked, c1..c104 checked days ago ascending.
        rows.push(claimRow({ claimId: 'c0', domain: 'c0.example' }));
        for (let i = 1; i <= 104; i += 1) {
            rows.push(claimRow({ claimId: `c${i}`, domain: `c${i}.example`, lastCheckedAt: daysAgo(200 - i) }));
        }
        const order: string[] = [];
        const result = await recheckApprovedClaims(fakeRecheckDb(rows), {
            now: () => RUN_NOW,
            runCheck: async (_m: ClaimMethod, domain: string) => {
                order.push(domain);
                return { ok: true, detail: 'ok' };
            },
        });
        assert.equal(result.checked, 100);
        assert.equal(result.skipped, 5);
        assert.equal(order[0], 'c0.example');
        assert.equal(order[1], 'c1.example');
        assert.equal(order[99], 'c99.example');
    });

    it('a per-claim throw is logged, counted failed, and never stops the run; the token never reaches the log', async () => {
        const rows = [
            claimRow({ claimId: 'boom', domain: 'boom.example', token: 'SECRET-TOKEN-BOOM' }),
            claimRow({ claimId: 'fine', domain: 'fine.example', token: 'token-fine' }),
        ];
        const logged: string[] = [];
        const orig = { log: console.log, warn: console.warn, error: console.error };
        console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
        console.warn = (...args: unknown[]) => logged.push(args.map(String).join(' '));
        console.error = (...args: unknown[]) => logged.push(args.map(String).join(' '));
        try {
            const result = await recheckApprovedClaims(fakeRecheckDb(rows), {
                now: () => RUN_NOW,
                runCheck: async (_m: ClaimMethod, domain: string, token: string) => {
                    if (domain === 'boom.example') throw new Error(`checker exploded with ${token}`);
                    return { ok: true, detail: 'ok' };
                },
            });
            assert.deepEqual(result, { checked: 2, passed: 1, failed: 1, skipped: 0 });
        } finally {
            console.log = orig.log;
            console.warn = orig.warn;
            console.error = orig.error;
        }
        assert.equal(rows[0].lastCheckedAt, undefined, 'a thrown check must not stamp the claim');
        assert.ok(rows[1].lastCheckedAt instanceof Date, 'the claim after the throw still ran');
        const all = logged.join('\n');
        assert.ok(!all.includes('SECRET-TOKEN-BOOM'), 'token must never be logged');
        assert.ok(all.includes('boom.example'), 'the failure is logged with its domain');
    });

    it('F1: a throwing write is counted failed and never stops the run (2nd of 3 claims)', async () => {
        const rows = [
            claimRow({ claimId: 'w1', domain: 'w1.example', token: 'token-w1' }),
            claimRow({ claimId: 'w2', domain: 'w2.example', token: 'SECRET-WRITE-TOKEN' }),
            claimRow({ claimId: 'w3', domain: 'w3.example', token: 'token-w3' }),
        ];
        const logged: string[] = [];
        const orig = { log: console.log, warn: console.warn, error: console.error };
        console.log = (...args: unknown[]) => logged.push(args.map(String).join(' '));
        console.warn = (...args: unknown[]) => logged.push(args.map(String).join(' '));
        console.error = (...args: unknown[]) => logged.push(args.map(String).join(' '));
        try {
            const result = await recheckApprovedClaims(fakeRecheckDb(rows, { failUpdateFor: 'w2' }), {
                now: () => RUN_NOW,
                runCheck: async () => ({ ok: true, detail: 'ok' }),
            });
            // The write-failed claim counts failed (its pass was not recorded); the run completes.
            assert.deepEqual(result, { checked: 3, passed: 2, failed: 1, skipped: 0 });
        } finally {
            console.log = orig.log;
            console.warn = orig.warn;
            console.error = orig.error;
        }
        assert.ok(rows[0].lastCheckedAt instanceof Date, 'claim before the write failure is stamped');
        assert.equal(rows[1].lastCheckedAt, undefined, 'the claim whose write threw stays unstamped');
        assert.ok(rows[2].lastCheckedAt instanceof Date, 'the claim after the write failure still ran');
        const all = logged.join('\n');
        assert.ok(!all.includes('SECRET-WRITE-TOKEN'), 'token must never be logged on a write failure');
        assert.ok(all.includes('w2.example'), 'the write failure is logged with its domain');
    });

    it('F4: an injected limit above the cap is clamped to at most 100 processed', async () => {
        const rows: Row[] = [];
        for (let i = 0; i < 105; i += 1) {
            rows.push(claimRow({ claimId: `l${i}`, domain: `l${i}.example` }));
        }
        const result = await recheckApprovedClaims(fakeRecheckDb(rows), {
            now: () => RUN_NOW,
            limit: 500,
            runCheck: async () => ({ ok: true, detail: 'ok' }),
        });
        assert.equal(result.checked, 100);
        assert.equal(result.skipped, 5);
    });
});

// --- public shape ---

describe('verifiedClaimRow recheck shape', () => {
    it('carries badgeState and lastPassAt (fallback reviewedAt), and nothing private', () => {
        const row = verifiedClaimRow(
            {
                makerHandle: 'ada',
                domain: 'ada.example',
                method: 'dns',
                reviewedAt: daysAgo(200),
                // staleness fields arrive on the stored doc; the Pick type carries them too
                ...({
                    lastPassAt: daysAgo(200),
                    lastCheckOk: false,
                    lastCheckedAt: daysAgo(1),
                } as Record<string, unknown>),
            } as Parameters<typeof verifiedClaimRow>[0],
            NOW,
        );
        assert.ok(row);
        assert.equal(row.badgeState, 'stale');
        assert.equal(row.lastPassAt.toISOString(), daysAgo(200).toISOString());
        assert.equal(row.reviewedAt.toISOString(), daysAgo(200).toISOString());
        const wire = JSON.stringify(row);
        assert.ok(!wire.includes('token'));
        assert.ok(!wire.includes('ownerEmail'));
        assert.ok(!wire.includes('checkLog'));
    });

    it('lastPassAt falls back to reviewedAt for a pre-recheck claim', () => {
        const row = verifiedClaimRow(
            { makerHandle: 'ada', domain: 'ada.example', method: 'dns', reviewedAt: daysAgo(2) },
            NOW,
        );
        assert.ok(row);
        assert.equal(row.badgeState, 'verified');
        assert.equal(row.lastPassAt.toISOString(), row.reviewedAt.toISOString());
    });
});

describe('GET /claims/verified serves the derived badge state', () => {
    it('fresh=verified, failed-after-pass=stale, old pass without failure=expired', async () => {
        const t = Date.now();
        const d = (n: number) => new Date(t - n * DAY_MS);
        const stored = [
            {
                makerHandle: 'fresh',
                domain: 'fresh.example',
                method: 'dns',
                status: 'approved',
                token: 'tok-fresh',
                ownerEmail: 'fresh@example.com',
                reviewedAt: d(1),
                lastPassAt: d(1),
                lastCheckOk: true,
                lastCheckedAt: d(1),
                checkLog: [],
            },
            {
                makerHandle: 'stale',
                domain: 'stale.example',
                method: 'dns',
                status: 'approved',
                token: 'tok-stale',
                ownerEmail: 'stale@example.com',
                reviewedAt: d(60),
                lastPassAt: d(60),
                lastCheckOk: false,
                lastCheckedAt: d(1),
                checkLog: [],
            },
            {
                makerHandle: 'expired',
                domain: 'expired.example',
                method: 'dns',
                status: 'approved',
                token: 'tok-expired',
                ownerEmail: 'expired@example.com',
                reviewedAt: d(100),
                lastPassAt: d(100),
                lastCheckOk: true,
                lastCheckedAt: d(100),
                checkLog: [],
            },
        ];
        const db = {
            collection: () => ({
                find: () => ({
                    sort: () => ({
                        limit: () => ({ toArray: async () => stored }),
                    }),
                }),
            }),
        };
        const router = createClaimRouter({ db: async () => db as never });
        const res = await router.request('/claims/verified');
        assert.equal(res.status, 200);
        const text = await res.text();
        assert.ok(
            !text.includes('tok-fresh') && !text.includes('fresh@example.com'),
            'private fields stay server-side',
        );
        const body = JSON.parse(text) as { ok: boolean; claims: Array<Record<string, unknown>> };
        assert.equal(body.ok, true);
        assert.equal(body.claims.length, 3);
        const byHandle = new Map(body.claims.map((c) => [c.makerHandle, c]));
        assert.equal(byHandle.get('fresh')?.badgeState, 'verified');
        assert.equal(byHandle.get('stale')?.badgeState, 'stale');
        assert.equal(byHandle.get('expired')?.badgeState, 'expired');
        assert.equal(byHandle.get('stale')?.lastPassAt, d(60).toISOString());
        assert.equal(byHandle.get('expired')?.lastPassAt, d(100).toISOString());
        assert.equal(byHandle.get('fresh')?.reviewedAt, d(1).toISOString());
    });
});

// --- admin endpoint ---

const ADMIN_FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_recheck_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
};

async function withAdminFixtures(run: () => Promise<void>): Promise<void> {
    const saved = new Map(Object.keys(ADMIN_FIXTURES).map((key) => [key, process.env[key]]));
    Object.assign(process.env, ADMIN_FIXTURES);
    try {
        await run();
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

async function adminCookie(): Promise<string> {
    const token = await sign(
        { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
        process.env.ADMIN_JWT_SECRET as string,
    );
    return `adminToken=${token}`;
}

describe('POST /admin/claims/recheck', () => {
    it('refuses an unauthenticated flush', async () => {
        await withAdminFixtures(async () => {
            let ran = false;
            const router = createAdminClaimsRouter({
                db: async () => fakeRecheckDb([]) as never,
                recheck: async () => {
                    ran = true;
                    return { checked: 0, passed: 0, failed: 0, skipped: 0 };
                },
            });
            const res = await router.request('/admin/claims/recheck', { method: 'POST' });
            assert.equal(res.status, 401);
            assert.equal(ran, false);
        });
    });

    it('an admin flush runs the runner and returns its counts', async () => {
        await withAdminFixtures(async () => {
            const router = createAdminClaimsRouter({
                db: async () => fakeRecheckDb([]) as never,
                recheck: async () => ({ checked: 3, passed: 2, failed: 1, skipped: 4 }),
            });
            const res = await router.request('/admin/claims/recheck', {
                method: 'POST',
                headers: { cookie: await adminCookie() },
            });
            assert.equal(res.status, 200);
            assert.deepEqual(await res.json(), { ok: true, checked: 3, passed: 2, failed: 1, skipped: 4 });
        });
    });
});
