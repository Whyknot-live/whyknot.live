/**
 * Guards GOAL-14 wiring: verification badges carry their real date, and the
 * maker profile shows live claim status (2026-12-11).
 *
 * The build data already carries `verifiedAt` (from an approved domain claim:
 * `domain-claim.ts` and `claim-merge.ts`), and `VerifyBadge` renders
 * `Verified · <date>` when it is passed one — but the binary usages passed
 * state only, so a verified profile showed the same dateless label as an
 * unverified one. This reads the real page sources (comments stripped) and
 * requires every verifyState-state badge (GOAL-14 recheck: state derived
 * from the row's `verifyState` field, which carries verified/stale/expired
 * for store claims and verified/unverified for editorial ones) to also pass
 * `date` derived from `verifiedAt` via `formatDate`, and the maker page to
 * mount `ClaimStatus` owning the one dated chip (one-chip ruling, 12 Dec 2026:
 * the page's static badge is deleted; SSR state+date flow into ClaimStatus).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '');

const readPage = (rel: string) => withoutComments(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));

/** Every VerifyBadge tag whose state is derived from a row's `verifyState` field. */
function verifyStateBadges(source: string): string[] {
    return [...source.matchAll(/<VerifyBadge\b[^>]*>/g)]
        .map((m) => m[0])
        .filter((tag) => /state=\{[^}]*verifyState/.test(tag));
}

/** verifyState badges that still pass no date derived from verifiedAt. */
function badgesMissingDate(source: string): string[] {
    return verifyStateBadges(source).filter((tag) => !/date=\{[^}]*verifiedAt[^}]*formatDate\(/.test(tag));
}

function hasClaimStatusMount(source: string): boolean {
    return (
        /import\s+ClaimStatus\s+from\s+['"][^'"]*ClaimStatus\.astro['"]/.test(source) &&
        /<ClaimStatus\s+makerHandle=\{maker\.slug\}/.test(source)
    );
}

/** One-chip shape: no static badge on the page; ClaimStatus (chip owner) mounted with SSR state+date, not labelOnly. */
function hasOneChipMount(source: string): boolean {
    return (
        allBadgeTags(source).length === 0 &&
        hasClaimStatusMount(source) &&
        /<ClaimStatus\b[^>]*initialState=\{[^}]*verifyState[^}]*\}/.test(source) &&
        /<ClaimStatus\b[^>]*initialDate=\{[^}]*verifiedAt[^}]*formatDate\(/.test(source) &&
        !/<ClaimStatus\b[^>]*\blabelOnly\b/.test(source)
    );
}

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every .astro under pages + components (same walk as hidden-display-guard). */
function astroFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...astroFiles(full));
        else if (entry.endsWith('.astro')) out.push(full);
    }
    return out.sort();
}

const sweptSource = (file: string) => withoutComments(readFileSync(file, 'utf8'));

/** All VerifyBadge tags in one source, multi-line included ([^>] spans newlines). */
function allBadgeTags(source: string): string[] {
    return [...source.matchAll(/<VerifyBadge\b[^>]*>/g)].map((m) => m[0]);
}

/** MakerCard tags (multi-line, e.g. makers/index and launches/[slug] callers). */
function makerCardTags(source: string): string[] {
    return [...source.matchAll(/<MakerCard\b[^>]*>/g)].map((m) => m[0]);
}

/** ClaimStatus distinguishes an outage from an unclaimed handle (F3). */
function hasUnavailableBranch(source: string): boolean {
    return (
        /const render = \(status: string \| null, failed = false\)/.test(source) &&
        source.includes("'Claim status unavailable right now.'") &&
        [...source.matchAll(/render\(null,\s*true\)/g)].length >= 2
    );
}

/** The verifyState-badge usages each page must keep (a deleted usage must not pass vacuously). */
const EXPECTED: Array<[rel: string, verifyStateBadges: number]> = [
    ['pages/sites/[slug].astro', 2],
    // One-chip ruling (12 Dec 2026): the maker page carries NO static VerifyBadge —
    // ClaimStatus owns the one dated chip via its initialState/initialDate props.
    ['pages/maker/[handle].astro', 0],
    ['pages/launches/[slug].astro', 1],
    ['pages/index.astro', 1],
    ['pages/trending/index.astro', 1],
];

describe('verification badges carry their verified date', () => {
    for (const [rel, expected] of EXPECTED) {
        it(`${rel} passes date from verifiedAt on every verifyState badge`, () => {
            const source = readPage(rel);
            assert.strictEqual(
                verifyStateBadges(source).length,
                expected,
                `${rel} must keep ${expected} verifyState VerifyBadge usage(s)`,
            );
            assert.deepEqual(
                badgesMissingDate(source),
                [],
                `${rel}: every verifyState badge must pass date={…verifiedAt ? formatDate(…)}`,
            );
        });
    }

    it('maker/[handle] mounts the live ClaimStatus line beside the static badge', () => {
        const source = readPage('pages/maker/[handle].astro');
        assert.ok(
            hasClaimStatusMount(source),
            'maker/[handle] must import ClaimStatus and render <ClaimStatus makerHandle={maker.slug}',
        );
    });

    // One-chip ruling (12 Dec 2026, supersedes the 903076e labelOnly arrangement):
    // ClaimStatus owns the ONE dated chip — the page carries no static VerifyBadge,
    // and ClaimStatus receives the SSR state+date so first paint is already dated.
    it('maker/[handle] carries no static badge; ClaimStatus owns the one chip with SSR state+date', () => {
        const source = readPage('pages/maker/[handle].astro');
        assert.strictEqual(
            allBadgeTags(source).length,
            0,
            'maker/[handle] must carry no static VerifyBadge (ClaimStatus owns the one chip)',
        );
        assert.ok(
            hasOneChipMount(source),
            'maker/[handle] must mount the chip-owning ClaimStatus with initialState+initialDate',
        );
    });
});

describe('sweep: every verifyState badge everywhere carries its date (F2)', () => {
    it('sweeps all pages+components .astro: each verifyState tag carries date={…verifiedAt…} in the same tag', () => {
        const files = [...astroFiles(join(SRC, 'pages')), ...astroFiles(join(SRC, 'components'))];
        let verifyStateTotal = 0;
        const missing: string[] = [];
        for (const file of files) {
            const source = sweptSource(file);
            const rel = relative(SRC, file);
            for (const tag of allBadgeTags(source)) {
                // Exemption by shape: static state="verified" demo tags and variable
                // state={verification} (MakerCard-internal) carry no `verifyState`
                // field reference and never match; MakerCard wiring has its own asserts.
                if (!/state=\{[^}]*verifyState/.test(tag)) continue;
                verifyStateTotal++;
                if (!/date=\{[^}]*verifiedAt/.test(tag)) missing.push(`${rel}: ${tag.trim()}`);
            }
        }
        // 5 page usages + SiteCard + MakerProductRow = 7 (maker page static badge
        // deleted by the one-chip ruling; ClaimStatus's internal badge uses
        // initialState, not the verifyState shape, and is pinned by
        // hasOneChipMount instead) — a deleted or added usage must not pass silently.
        assert.strictEqual(
            verifyStateTotal,
            7,
            `sweep must find exactly 7 verifyState badges across ${files.length} .astro files, found ${verifyStateTotal}`,
        );
        assert.deepEqual(
            missing,
            [],
            'every verifyState badge must carry date derived from verifiedAt in the same tag',
        );
    });

    it('SiteCard declares verifyState on SiteCardData and wires its badge date from site.verifiedAt', () => {
        const source = withoutComments(readFileSync(new URL('../components/SiteCard.astro', import.meta.url), 'utf8'));
        assert.ok(/verifiedAt\?: Date/.test(source), 'SiteCardData must declare verifiedAt?: Date');
        assert.ok(/verifyState\?:/.test(source), 'SiteCardData must declare verifyState?');
        const badge = allBadgeTags(source).find((tag) => tag.includes('site.verifyState'));
        assert.ok(badge, 'SiteCard must keep its verifyState-derived badge');
        assert.ok(
            /date=\{[^}]*site\.verifiedAt/.test(badge),
            'SiteCard badge date must be derived from site.verifiedAt in the tag',
        );
    });

    it('MakerCard declares verifiedDate and passes it for verified, stale and expired', () => {
        const source = withoutComments(readFileSync(new URL('../components/MakerCard.astro', import.meta.url), 'utf8'));
        assert.ok(/verifiedDate\?: string/.test(source), 'MakerCard Props must declare verifiedDate?: string');
        const badge = allBadgeTags(source).find((tag) => tag.includes('state={verification}'));
        assert.ok(badge, 'MakerCard must keep its state={verification} badge');
        assert.ok(
            /date=\{\s*\(?verification\s*===\s*'verified'\s*\|\|\s*verification\s*===\s*'stale'\s*\|\|\s*verification\s*===\s*'expired'\)?\s*\?\s*verifiedDate/.test(
                badge,
            ),
            'MakerCard badge must pass date for verified/stale/expired (VerifyBadge shows the date for all three)',
        );
    });

    for (const rel of ['pages/makers/index.astro', 'pages/launches/[slug].astro']) {
        it(`${rel} MakerCard caller passes verifiedDate from verifiedAt when verification is verifyState`, () => {
            const source = readPage(rel);
            assert.ok(/formatDate/.test(source), `${rel} must import/use formatDate for verifiedDate`);
            const tag = makerCardTags(source).find((t) => /verification=\{[^}]*verifyState/.test(t));
            assert.ok(tag, `${rel} must keep a MakerCard caller with verifyState verification`);
            assert.ok(
                /verifiedDate=\{[^}]*verifiedAt[^}]*formatDate\(/.test(tag),
                `${rel}: MakerCard tag must pass verifiedDate={…verifiedAt ? formatDate(…)}`,
            );
        });
    }

    it('ClaimStatus source has a distinct unavailable branch for load failures (F3)', () => {
        const source = withoutComments(
            readFileSync(new URL('../components/ClaimStatus.astro', import.meta.url), 'utf8'),
        );
        assert.ok(
            hasUnavailableBranch(source),
            'ClaimStatus render must take a failed flag, label outages distinctly, and call render(null, true) on load error paths',
        );
        assert.ok(
            source.includes("'Unclaimed: editor-maintained.'"),
            'claim:null must still render the existing Unclaimed label',
        );
    });
});

// F2 (review round 2): a scanned row can upgrade `verified` in mergeSiteRows
// (frontend/src/lib/site-merge.ts: `verified: entry.verified || row.verified`)
// after the curated mapping in content.ts set verifyState from the editorial
// boolean. The merged-row guard in getFlatSites must recompute verifyState
// when the pair would disagree (verified=true beside 'unverified'), never
// render an Unverified chip for a verified site. content.ts cannot be
// imported under bun test (astro:content virtual module), so — like the
// .astro sweeps above — this pins the mapping source directly.
describe('content mapping: scanned verified upgrade keeps verifyState in agreement (F2)', () => {
    const contentSource = withoutComments(readFileSync(new URL('../lib/content.ts', import.meta.url), 'utf8'));
    const siteMergeSource = withoutComments(readFileSync(new URL('../lib/site-merge.ts', import.meta.url), 'utf8'));

    it('site-merge upgrades verified from the scanned row (the input this guard must survive)', () => {
        assert.ok(
            /verified:\s*entry\.verified\s*\|\|\s*row\.verified/.test(siteMergeSource),
            'mergeSiteRows must keep upgrading verified via entry.verified || row.verified',
        );
    });

    it('getFlatSites recomputes verifyState when verified=true but verifyState is unverified', () => {
        assert.ok(
            /site\.verified\s*&&\s*site\.verifyState\s*===\s*'unverified'/.test(contentSource),
            'content.ts merged guard must recompute verifyState for the verified+unverified mismatch',
        );
        assert.ok(
            /verifyState:\s*\(site\.verified \? 'verified' : 'unverified'\)/.test(contentSource),
            'content.ts merged guard must derive verifyState from the (possibly upgraded) boolean',
        );
    });
});

describe('negative controls', () => {
    it('a dateless verifyState badge fails the same extraction', () => {
        const fixture = `<VerifyBadge state={maker.verifyState ?? (maker.verified ? 'verified' : 'unverified')} />`;
        assert.deepEqual(badgesMissingDate(fixture), [fixture]);
    });

    it('a dated verifyState badge passes the same extraction', () => {
        const fixture = `<VerifyBadge state={maker.verifyState ?? (maker.verified ? 'verified' : 'unverified')} date={maker.verifiedAt ? formatDate(maker.verifiedAt) : undefined} />`;
        assert.deepEqual(badgesMissingDate(fixture), []);
    });

    it('sweep extraction: MakerCard-internal variable state alone is exempt by shape (covered by MakerCard asserts, not the sweep)', () => {
        const fixture = `<VerifyBadge state={verification} />`;
        // No `verifyState` field reference → the sweep does not count it at all. This is why
        // MakerCard/MakerCard-caller wiring has its own asserts above.
        assert.strictEqual(verifyStateBadges(fixture).length, 0);
        assert.ok(!/state=\{[^}]*verifyState/.test(fixture));
    });

    it('a pure verified-boolean ternary badge is not counted by the verifyState sweep (count guards catch a regression to it)', () => {
        const fixture = `<VerifyBadge state={maker.verified ? 'verified' : 'unverified'} date={maker.verifiedAt ? formatDate(maker.verifiedAt) : undefined} />`;
        assert.strictEqual(verifyStateBadges(fixture).length, 0);
        assert.deepEqual(badgesMissingDate(fixture), []);
    });

    it('old-style ClaimStatus render (no failed branch) fails the unavailable check', () => {
        const fixture = `const render = (status) => { label.textContent = claimLabel(status) };\nconst load = async () => { render(null) }`;
        assert.equal(hasUnavailableBranch(fixture), false);
    });

    it('negative control: a static badge beside a chip-owning ClaimStatus fails the one-chip check', () => {
        const dup = `import ClaimStatus from '../../components/ClaimStatus.astro';\n<VerifyBadge state={maker.verifyState} date={formatDate(maker.verifiedAt)} />\n<ClaimStatus makerHandle={maker.slug} initialState={maker.verifyState} initialDate={formatDate(maker.verifiedAt)} />`;
        assert.equal(hasOneChipMount(dup), false, 'a static badge plus the owning ClaimStatus is two chips');
        const labelOnly = `import ClaimStatus from '../../components/ClaimStatus.astro';\n<ClaimStatus makerHandle={maker.slug} labelOnly />`;
        assert.equal(
            hasOneChipMount(labelOnly),
            false,
            'labelOnly renders no chip at all — the old arrangement must not pass',
        );
        assert.ok(
            hasClaimStatusMount(labelOnly),
            'the fixture still mounts ClaimStatus — only the one-chip guard separates it',
        );
    });

    it('a page without the ClaimStatus mount fails the same check', () => {
        assert.equal(hasClaimStatusMount('<p>no live claim line</p>'), false);
        assert.equal(
            hasClaimStatusMount(
                `import ClaimStatus from '../../components/ClaimStatus.astro';\n<p>imported but never rendered</p>`,
            ),
            false,
        );
    });
});
