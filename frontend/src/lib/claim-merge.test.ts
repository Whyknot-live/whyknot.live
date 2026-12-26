import { domainClaimState, type DomainClaim } from './domain-claim'
import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    applyVerifiedClaims,
    bareDomain,
    bareHost,
    fetchApprovedClaims,
    parseApprovedClaim,
    type ClaimableMaker,
    type ClaimableSite,
} from './claim-merge';

const DAY = '2026-12-01T00:00:00.000Z';

function row(overrides: Record<string, unknown> = {}) {
    return { makerHandle: 'ada', domain: 'ada.builds', method: 'dns', reviewedAt: DAY, ...overrides };
}

type Maker = ClaimableMaker & { name: string };
type Site = ClaimableSite & { slug: string };

const maker = (overrides: Partial<Maker> = {}): Maker => ({
    slug: 'ada',
    name: 'Ada',
    domain: 'ada.builds',
    verified: false,
    ...overrides,
});

const site = (overrides: Partial<Site> = {}): Site => ({
    slug: 'ada-site',
    url: 'https://ada.builds',
    verified: false,
    ...overrides,
});

test('parse: a complete approved claim parses', () => {
    const parsed = parseApprovedClaim(row());
    assert.ok(parsed);
    assert.equal(parsed.makerHandle, 'ada');
    assert.equal(parsed.domain, 'ada.builds');
    assert.equal(parsed.method, 'dns');
    assert.equal(parsed.reviewedAt.toISOString(), DAY);
});

test('parse: a handle with a space, an empty handle and a missing handle are refused', () => {
    assert.equal(parseApprovedClaim(row({ makerHandle: 'ada lovelace' })), null);
    assert.equal(parseApprovedClaim(row({ makerHandle: '   ' })), null);
    assert.equal(parseApprovedClaim(row({ makerHandle: undefined })), null);
});

test('parse: a domain that normalises to nothing, or has no dot, is refused', () => {
    assert.equal(parseApprovedClaim(row({ domain: 'https://' })), null);
    assert.equal(parseApprovedClaim(row({ domain: 'localhost' })), null);
    assert.equal(parseApprovedClaim(row({ domain: 42 })), null);
});

test('parse: an unknown method is refused', () => {
    assert.equal(parseApprovedClaim(row({ method: 'carrier-pigeon' })), null);
});

test('parse: an unparseable or missing approval day is refused', () => {
    assert.equal(parseApprovedClaim(row({ reviewedAt: 'sometime' })), null);
    assert.equal(parseApprovedClaim(row({ reviewedAt: undefined })), null);
});

test('parse: a stale claim carries badgeState and lastPassAt', () => {
    const parsed = parseApprovedClaim(row({ badgeState: 'stale', lastPassAt: '2026-08-15T00:00:00.000Z' }));
    assert.ok(parsed);
    assert.equal(parsed.badgeState, 'stale');
    assert.equal(parsed.lastPassAt.toISOString(), '2026-08-15T00:00:00.000Z');
});

test('parse: an expired claim carries badgeState expired', () => {
    const parsed = parseApprovedClaim(row({ badgeState: 'expired', lastPassAt: '2026-01-01T00:00:00.000Z' }));
    assert.ok(parsed);
    assert.equal(parsed.badgeState, 'expired');
});

test('parse: a missing badgeState fails closed and lastPassAt falls back to reviewedAt', () => {
    const parsed = parseApprovedClaim(row());
    assert.ok(parsed);
    assert.equal(parsed.badgeState, 'unverified');
    assert.equal(parsed.lastPassAt.toISOString(), DAY);
});

test('parse: a failed badgeState from the recheck producer passes through (FSA-06)', () => {
    const parsed = parseApprovedClaim(row({ badgeState: 'failed', lastPassAt: '2026-08-15T00:00:00.000Z' }));
    assert.ok(parsed);
    assert.equal(parsed.badgeState, 'failed');
});

test('parse: an unknown badgeState fails closed rather than guessing a current state', () => {
    for (const badgeState of ['pending', 'bogus', 42, null]) {
        const parsed = parseApprovedClaim(row({ badgeState }));
        assert.ok(parsed);
        assert.equal(parsed.badgeState, 'unverified');
    }
});

test('parse: an unparseable lastPassAt falls back to reviewedAt', () => {
    const parsed = parseApprovedClaim(row({ badgeState: 'expired', lastPassAt: 'sometime' }));
    assert.ok(parsed);
    assert.equal(parsed.lastPassAt.toISOString(), DAY);
});

test('makers: a stale claim sets verifyState stale and dates the badge from lastPassAt', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [
        row({ badgeState: 'stale', lastPassAt: '2026-08-15T00:00:00.000Z' }),
    ]);
    assert.equal(makers[0].verified, true);
    assert.equal(makers[0].verifyState, 'stale');
    assert.equal(makers[0].verifiedAt?.toISOString(), '2026-08-15T00:00:00.000Z');
});

test('makers: an expired claim sets verifyState expired', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [
        row({ badgeState: 'expired', lastPassAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    assert.equal(makers[0].verifyState, 'expired');
    assert.equal(makers[0].verifiedAt?.toISOString(), '2026-01-01T00:00:00.000Z');
});

test('makers: a claim without badgeState sets verifyState unverified', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [row()]);
    assert.equal(makers[0].verifyState, 'unverified');
});

test('sites: an expired claim sets verifyState expired and dates from lastPassAt', () => {
    const { sites } = applyVerifiedClaims([], [site()], [
        row({ badgeState: 'expired', lastPassAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    assert.equal(sites[0].verified, true);
    assert.equal(sites[0].verifyState, 'expired');
    assert.equal(sites[0].verifiedAt?.toISOString(), '2026-01-01T00:00:00.000Z');
});

test('sites: a stale claim sets verifyState stale', () => {
    const { sites } = applyVerifiedClaims([], [site()], [
        row({ badgeState: 'stale', lastPassAt: '2026-08-15T00:00:00.000Z' }),
    ]);
    assert.equal(sites[0].verifyState, 'stale');
});

test('parse: a non-object is refused', () => {
    assert.equal(parseApprovedClaim(null), null);
    assert.equal(parseApprovedClaim('ada'), null);
    assert.equal(parseApprovedClaim([]), null);
});

test('normalise: scheme, www, path and case are stripped the way the badge strips them', () => {
    assert.equal(bareDomain('https://WWW.Ada.Builds/pricing/'), 'ada.builds');
    assert.equal(bareHost('https://www.ada.builds/pricing'), 'ada.builds');
    assert.equal(bareHost('not a url'), '');
});

test('makers: an approved claim with the recorded domain verifies the maker', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [row()]);
    assert.equal(makers[0].verified, true);
    assert.equal(makers[0].verifiedAt?.toISOString(), DAY);
});

test('makers: a recorded domain written with a scheme or www still matches', () => {
    const { makers } = applyVerifiedClaims([maker({ domain: 'https://www.ada.builds/' })], [], [row({ domain: 'ADA.builds' })]);
    assert.equal(makers[0].verified, true);
});

test('makers: a handle typed in another case still matches the lowercase slug', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [row({ makerHandle: 'Ada' })]);
    assert.equal(makers[0].verified, true);
    assert.equal(makers[0].verifiedAt?.toISOString(), DAY);
});

test('makers: a claim for another handle leaves the maker unverified', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [row({ makerHandle: 'grace' })]);
    assert.equal(makers[0].verified, false);
    assert.equal(makers[0].verifiedAt, undefined);
});

test('makers: a claim for a different domain than the recorded one is refused', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [row({ domain: 'ada.example' })]);
    assert.equal(makers[0].verified, false);
});

test('makers: a newer claim for another domain never hides the one on the recorded domain', () => {
    const other = row({ domain: 'ada.example', reviewedAt: '2026-12-02T00:00:00.000Z' });
    const { makers } = applyVerifiedClaims([maker()], [], [row(), other]);
    assert.equal(makers[0].verified, true);
    assert.equal(makers[0].verifiedAt?.toISOString(), DAY);
});

test('makers: two claims on the recorded domain keep the newest approval day', () => {
    const newer = row({ reviewedAt: '2026-12-02T00:00:00.000Z' });
    const { makers } = applyVerifiedClaims([maker()], [], [row(), newer]);
    assert.equal(makers[0].verifiedAt?.toISOString(), '2026-12-02T00:00:00.000Z');
});

test('makers: a maker with no recorded domain takes the approved one', () => {
    const { makers } = applyVerifiedClaims([maker({ domain: undefined })], [], [row()]);
    assert.equal(makers[0].verified, true);
});

test('makers: an already-verified maker is never lowered', () => {
    const before = maker({ verified: true });
    // A matching claim, not an empty list: with [] the function returns early and this test could
    // never fail. Against a real claim the guard is what keeps the object and its own day intact.
    const { makers } = applyVerifiedClaims([before], [], [row()]);
    assert.equal(makers[0].verified, true);
    assert.equal(makers[0], before);
    assert.equal(makers[0].verifiedAt, undefined);
});

test('makers: an already-verified maker keeps its own approval day, not the claim day', () => {
    const day = new Date('2026-11-01T00:00:00.000Z');
    const before = maker({ verified: true, verifiedAt: day });
    const { makers } = applyVerifiedClaims([before], [], [row()]);
    assert.equal(makers[0].verified, true);
    assert.equal(makers[0].verifiedAt?.toISOString(), day.toISOString());
});

test('makers: an invalid row among valid ones is skipped, not thrown', () => {
    const { makers } = applyVerifiedClaims([maker()], [], [row({ domain: '' }), 'nonsense', row()]);
    assert.equal(makers[0].verified, true);
});

test('makers: the input array and its objects are not mutated', () => {
    const input = [maker()];
    applyVerifiedClaims(input, [], [row()]);
    assert.equal(input[0].verified, false);
});

test('sites: an approved claim verifies the site on the same host', () => {
    const { sites } = applyVerifiedClaims([], [site()], [row()]);
    assert.equal(sites[0].verified, true);
    assert.equal(sites[0].verifiedAt?.toISOString(), DAY);
});

test('sites: www and a path on the site URL still match', () => {
    const { sites } = applyVerifiedClaims([], [site({ url: 'https://www.ada.builds/pricing' })], [row()]);
    assert.equal(sites[0].verified, true);
});

test('sites: another domain leaves the site unverified', () => {
    const { sites } = applyVerifiedClaims([], [site({ url: 'https://grace.dev' })], [row()]);
    assert.equal(sites[0].verified, false);
});

test('sites: a lookalike subdomain of the claimed host is not the claim', () => {
    const { sites } = applyVerifiedClaims([], [site({ url: 'https://ada.builds.evil.example' })], [row()]);
    assert.equal(sites[0].verified, false);
});

test('sites: an unparseable site URL fails closed', () => {
    const { sites } = applyVerifiedClaims([], [site({ url: 'not a url' })], [row()]);
    assert.equal(sites[0].verified, false);
});

test('sites: an already-verified site keeps its own approval day', () => {
    const day = new Date('2026-11-01T00:00:00.000Z');
    const before = site({ verified: true, verifiedAt: day });
    const { sites } = applyVerifiedClaims([], [before], [row()]);
    assert.equal(sites[0].verifiedAt?.toISOString(), day.toISOString());
});

test('sites: a duplicate claim verifies once and keeps the newest approval', () => {
    const newer = row({ reviewedAt: '2026-12-02T00:00:00.000Z' });
    const { sites } = applyVerifiedClaims([], [site()], [row(), newer]);
    assert.equal(sites[0].verifiedAt?.toISOString(), '2026-12-02T00:00:00.000Z');
});

test('an empty claim list returns the same rows, copied', () => {
    const makers = [maker()];
    const { makers: out } = applyVerifiedClaims(makers, [], []);
    assert.equal(out[0], makers[0]);
    assert.notEqual(out, makers);
});

test('a claim list that is not iterable does not throw', () => {
    const { makers } = applyVerifiedClaims([maker()], [], null as unknown as unknown[]);
    assert.equal(makers[0].verified, false);
});

test('fetch: an answered store returns its rows, and no base returns nothing', async () => {
    const asked: string[] = [];
    const fake = (async (input: string | URL | Request) => {
        asked.push(String(input));
        return new Response(JSON.stringify({ ok: true, claims: [row()] }), { status: 200 });
    }) as unknown as typeof fetch;
    const rows = await fetchApprovedClaims('https://api.example/', fake);
    assert.equal(rows?.length, 1);
    assert.equal(asked[0], 'https://api.example/api/claims/verified?limit=500');
    assert.equal(await fetchApprovedClaims('   ', fake), null);
});

test('fetch: a store that failed, answered not-ok, or threw falls back to the content', async () => {
    const failed = (async () =>
        new Response(JSON.stringify({ ok: false, claims: [] }), { status: 200 })) as unknown as typeof fetch;
    assert.equal(await fetchApprovedClaims('https://api.example', failed), null);

    const http = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    assert.equal(await fetchApprovedClaims('https://api.example', http), null);

    const thrown = (async () => {
        throw new Error('offline');
    }) as unknown as typeof fetch;
    assert.equal(await fetchApprovedClaims('https://api.example', thrown), null);

    const shapeless = (async () =>
        new Response(JSON.stringify({ ok: true, claims: 'nope' }), { status: 200 })) as unknown as typeof fetch;
    assert.equal(await fetchApprovedClaims('https://api.example', shapeless), null);
});

// The badge list is read on every page that shows a maker or a site. One endpoint, one request:
// the global rate limit is 100/min (docs/API.md:34), so per-page fetches 429 a populated store and
// silently ship a build with badges missing.
describe('fetchApprovedClaims build safety', () => {
    test('fetches once across fifty page renders and asks for a timeout', async () => {
        let calls = 0;
        let sawSignal: AbortSignal | undefined;
        const stub = (async (_input: string | URL | Request, init?: RequestInit) => {
            calls += 1;
            sawSignal = init?.signal ?? undefined;
            return new Response(JSON.stringify({ ok: true, claims: [row()] }), { status: 200 });
        }) as unknown as typeof fetch;
        const results = await Promise.all(
            Array.from({ length: 50 }, () => fetchApprovedClaims('https://build.example', stub))
        );
        assert.equal(calls, 1);
        assert.ok(results.every((rows) => Array.isArray(rows) && rows.length === 1));
        assert.ok(sawSignal instanceof AbortSignal);
    });

    test('returns the fallback and prints one line when the socket times out', async () => {
        const lines: string[] = [];
        const stub = (async () => {
            throw new Error('The operation was aborted due to timeout');
        }) as unknown as typeof fetch;
        for (let i = 0; i < 50; i += 1) {
            assert.equal(await fetchApprovedClaims('https://slow.example', stub, (line) => lines.push(line)), null);
        }
        assert.equal(lines.length, 1);
    });

    test('says when a full page may have dropped an older approved claim', async () => {
        const lines: string[] = [];
        const full = Array.from({ length: 500 }, (_, i) => row({ makerHandle: `maker${i}` }));
        const stub = (async () =>
            new Response(JSON.stringify({ ok: true, claims: full }), { status: 200 })) as unknown as typeof fetch;
        const rows = await fetchApprovedClaims('https://full.example', stub, (line) => lines.push(line));
        assert.equal(rows?.length, 500);
        assert.ok(lines.some((line) => /older claim/i.test(line)), `no truncation line in ${JSON.stringify(lines)}`);
    });
});

// Joined from domain-claim.test.ts
;(() => {

const approved = new Date('2026-10-01T00:00:00.000Z')

function claim(domain: string, method: DomainClaim['method'] = 'dns'): DomainClaim {
    return { domain, method, approvedAt: approved }
}

describe('domainClaimState', () => {
    it('fails closed when there is no claim', () => {
        assert.deepStrictEqual(
            domainClaimState({ url: 'https://example.com' }),
            { verified: false },
        )
    })

    it('verifies a claim whose domain is the host, ignoring protocol and www', () => {
        const result = domainClaimState({
            url: 'https://www.example.com/work',
            domainClaim: claim('example.com'),
        })
        assert.strictEqual(result.verified, true)
        assert.strictEqual(result.verifiedAt?.toISOString(), approved.toISOString())
    })

    it('rejects a claim for a different host', () => {
        const result = domainClaimState({
            url: 'https://example.com',
            domainClaim: claim('other.example'),
        })
        assert.strictEqual(result.verified, false)
    })

    it('rejects a sibling subdomain the claim does not cover', () => {
        const result = domainClaimState({
            url: 'https://shop.example.com',
            domainClaim: claim('example.com'),
        })
        assert.strictEqual(result.verified, false)
    })

    it('rejects an unparseable site URL', () => {
        const result = domainClaimState({
            url: 'not a url',
            domainClaim: claim('example.com'),
        })
        assert.strictEqual(result.verified, false)
    })

    it('normalizes a stored claim domain with a path or protocol', () => {
        const result = domainClaimState({
            url: 'https://example.com',
            domainClaim: claim('https://WWW.Example.com/notes'),
        })
        assert.strictEqual(result.verified, true)
    })

    it('accepts the backend file and meta methods, not only dns', () => {
        for (const method of ['dns', 'file', 'meta'] as const) {
            assert.strictEqual(
                domainClaimState({ url: 'https://example.com', domainClaim: claim('example.com', method) }).verified,
                true,
            )
        }
    })
})
})()
