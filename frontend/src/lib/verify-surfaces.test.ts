/**
 * AUDIT-1213 BLOCKER B2 — lapsed verification must not surface as current.
 *
 * `applyVerifiedClaims` (claim-merge.ts) sets `verified: true` for every
 * approved claim, including one whose recheck state is `expired`, `stale` or
 * `failed` (backend claimBadgeState, claim.ts). The badge reads `verifyState`,
 * so a lapsed profile shows an Expired chip — but surfaces that filter or rank
 * on the boolean alone called it verified: /verified listed it, ranked boards
 * podiumed it, /makers pitched "domains verified" over it. These pins require
 * every such surface to derive from the same effective state the badge shows.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    effectiveVerifyState,
    isCurrentlyVerified,
    isLapsedVerification,
    rankByScoreTrustFirst,
    type ClaimVerifyState,
} from './claim-merge';

const read = (rel: string) =>
    readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');

type Row = { slug: string; score: number; verified: boolean; verifyState?: ClaimVerifyState };
const row = (overrides: Partial<Row> = {}): Row => ({
    slug: 'site',
    score: 50,
    verified: false,
    ...overrides,
});

describe('effective verify state mirrors the badge derivation (SiteCard:55)', () => {
    it('a lapsed claim keeps its verifyState even though verified=true', () => {
        assert.equal(effectiveVerifyState(row({ verified: true, verifyState: 'expired' })), 'expired');
        assert.equal(effectiveVerifyState(row({ verified: true, verifyState: 'stale' })), 'stale');
        assert.equal(effectiveVerifyState(row({ verified: true, verifyState: 'failed' })), 'failed');
    });

    it('an absent verifyState derives from the boolean, exactly like the badge fallback', () => {
        assert.equal(effectiveVerifyState(row({ verified: true })), 'verified');
        assert.equal(effectiveVerifyState(row({ verified: false })), 'unverified');
    });

    it('only the verified state is currently verified', () => {
        assert.equal(isCurrentlyVerified(row({ verified: true, verifyState: 'verified' })), true);
        assert.equal(isCurrentlyVerified(row({ verified: true })), true);
        for (const verifyState of ['expired', 'stale', 'failed', 'unverified'] as const) {
            assert.equal(
                isCurrentlyVerified(row({ verified: true, verifyState })),
                false,
                `${verifyState} must not count as currently verified`,
            );
        }
        // `pending` exists in the badge vocabulary (VerifyBadge.astro) but no
        // data row carries it; it must never count as verified either.
        assert.equal(isCurrentlyVerified(row({ verified: true, verifyState: 'pending' as ClaimVerifyState })), false);
        assert.equal(isCurrentlyVerified(row({ verified: false })), false);
    });

    it('lapsed means expired, stale or failed — never verified/unverified/pending', () => {
        for (const verifyState of ['expired', 'stale', 'failed'] as const) {
            assert.equal(isLapsedVerification(row({ verified: true, verifyState })), true, verifyState);
        }
        assert.equal(isLapsedVerification(row({ verified: true, verifyState: 'verified' })), false);
        assert.equal(isLapsedVerification(row({ verified: false, verifyState: 'pending' as ClaimVerifyState })), false);
        assert.equal(isLapsedVerification(row({ verified: false })), false);
    });
});

describe('/verified directory excludes lapsed profiles (BLOCKER)', () => {
    const fixtures: Row[] = [
        row({ slug: 'current', verified: true, verifyState: 'verified' }),
        row({ slug: 'expired', score: 99, verified: true, verifyState: 'expired' }),
        row({ slug: 'stale', verified: true, verifyState: 'stale' }),
        row({ slug: 'failed', verified: true, verifyState: 'failed' }),
        row({ slug: 'never', verified: false }),
    ];

    it('keeps only currently verified rows', () => {
        assert.deepEqual(
            fixtures.filter(isCurrentlyVerified).map((s) => s.slug),
            ['current'],
        );
    });

    it('the page filters on current verification state, not the boolean alone', () => {
        const page = read('pages/verified/index.astro');
        assert.match(page, /isCurrentlyVerified\(site\)/, '/verified must filter via isCurrentlyVerified');
        assert.doesNotMatch(page, /\.filter\(\(site\) => site\.verified\)/, 'boolean-only filter is the defect');
    });
});

describe('ranked surfaces demote lapsed verification below current rows', () => {
    const board: Row[] = [
        row({ slug: 'expired-top', score: 99, verified: true, verifyState: 'expired' }),
        row({ slug: 'verified-mid', score: 80, verified: true, verifyState: 'verified' }),
        row({ slug: 'unverified-low', score: 70 }),
        row({ slug: 'stale-top', score: 98, verified: true, verifyState: 'stale' }),
    ];

    it('an expired fixture is not in the top ranks ahead of current rows', () => {
        const ranked = rankByScoreTrustFirst(board);
        assert.deepEqual(ranked.map((s) => s.slug).slice(0, 2), ['verified-mid', 'unverified-low']);
        assert.deepEqual(ranked.map((s) => s.slug).slice(2), ['expired-top', 'stale-top']);
    });

    it('orders by score desc inside each group and honours a tiebreak', () => {
        const tied = [row({ slug: 'zeta', score: 90 }), row({ slug: 'alpha', score: 90 })];
        assert.deepEqual(
            rankByScoreTrustFirst(tied, (a, b) => a.slug.localeCompare(b.slug)).map((s) => s.slug),
            ['alpha', 'zeta'],
        );
    });

    it('does not mutate its input', () => {
        const input = [...board];
        rankByScoreTrustFirst(input);
        assert.deepEqual(
            input.map((s) => s.slug),
            board.map((s) => s.slug),
        );
    });

    it('trending ranks trust-first and says so in its method note', () => {
        const page = read('pages/trending/index.astro');
        assert.match(page, /rankByScoreTrustFirst\(sites/, 'trending must demote lapsed rows');
        assert.match(page, /verification has lapsed/, 'trending must explain the demotion in words');
        assert.match(page, /current verification first/, 'trending intro must not claim pure score order');
    });

    it('discover board demotes server-side and in its client re-sort', () => {
        const loader = read('lib/discover.ts');
        assert.match(loader, /rankByScoreTrustFirst\(sites\)/, 'discover loader must demote lapsed rows');
        const page = read('pages/discover/index.astro');
        assert.match(page, /data-lapsed=/, 'discover cards must carry their lapsed flag to the client sort');
        assert.match(page, /data-lapsed/, 'discover client sort must read the lapsed flag');
    });

    it('the home rail and picks demote lapsed rows the same way', () => {
        const home = read('pages/index.astro');
        assert.match(home, /rankByScoreTrustFirst\(sites\)/, 'home picks/rail must demote lapsed rows');
    });
});

describe('/makers pitch copy cannot claim what its cards contradict (SCR-19)', () => {
    it('no longer says every maker domain is verified', () => {
        const page = read('pages/makers/index.astro');
        assert.doesNotMatch(page, /with their domains verified/, 'the pitch claimed what an Expired card contradicted');
        assert.match(page, /current domain-verification state/, 'the pitch must describe per-profile state instead');
    });

    it('still wires each card from its verifyState with its date', () => {
        const page = read('pages/makers/index.astro');
        assert.match(page, /verification=\{maker\.verifyState/, 'MakerCard must keep verifyState wiring');
        assert.match(page, /verifiedDate=\{maker\.verifiedAt/, 'MakerCard must keep its verifiedAt date');
    });
});

describe('other boolean-only verified claims found by the grep sweep', () => {
    it('/badges offers a Verified badge only for currently verified sites', () => {
        const page = read('pages/badges.astro');
        assert.doesNotMatch(
            page,
            /if \(site\.verified\)|if \(exampleSite\.verified\)/,
            'lapsed sites must not be offered a Verified badge',
        );
        // F2F3-1 deliberate update: known-slug selection moved to the runtime
        // script (static build), so the per-site effective state now derives
        // into the shipped descriptor (currentlyVerified: isCurrentlyVerified(s))
        // and gates the client-side Verified card on that derived field.
        assert.match(
            page,
            /currentlyVerified: isCurrentlyVerified\(s\)/,
            'descriptor badge offer must derive from effective state',
        );
        assert.match(
            page,
            /if \(site\.currentlyVerified\)/,
            'client Verified card gates on the derived effective state, never the raw boolean',
        );
        assert.match(
            page,
            /isCurrentlyVerified\(exampleSite\)/,
            'example badge offer must derive from effective state',
        );
    });

    it('llms-full reports the effective verification state, not the boolean', () => {
        const page = read('pages/llms-full.txt.ts');
        const builder = read('lib/llms-full.ts');
        assert.match(page, /buildLlmsFullResponse\(/, 'llms-full endpoint must delegate to the pure builder');
        assert.match(builder, /effectiveVerifyState\(site\)/, 'llms-full must report effective state');
        assert.doesNotMatch(
            builder,
            /site\.verified \? 'verified domain ownership'/,
            'boolean-only line is the defect',
        );
    });

    it('the hero constellation counts only currently verified sites as verified', () => {
        const hero = read('components/HeroConstellation.astro');
        assert.match(hero, /isCurrentlyVerified\(s\)/, 'hero verified count/payload must use effective state');
        assert.doesNotMatch(hero, /s\.verified \? 1 : 0/, 'boolean-only payload is the defect');
    });
});

describe('negative controls', () => {
    it('the old boolean-only /verified filter shape is detected as the defect', () => {
        const fixture = 'const sites = (await getFlatSites()).filter((site) => site.verified);';
        assert.match(fixture, /\.filter\(\(site\) => site\.verified\)/);
        assert.doesNotMatch(fixture, /isCurrentlyVerified/);
    });

    it('a lapsed fixture fails the currently-verified check the directory relies on', () => {
        assert.equal(isCurrentlyVerified(row({ verified: true, verifyState: 'expired' })), false);
    });
});
