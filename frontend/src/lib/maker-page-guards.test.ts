/**
 * Guards for the maker page header shape (Jay's screen audit, 11 Dec 2026:
 * duplicate badges, no structural coherence, cluttered).
 *
 * One-chip ruling (12 Dec 2026, supersedes the 1874c60 shape pinned here
 * before): ClaimStatus owns the ONE dated chip (SSR state+date props,
 * change-guarded live updates) and the one sentence; the static name-row
 * badge, the separate domain line and the static claim note are deleted.
 * Source reads only; the rendered proof is the capture batch.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../pages/maker/[handle].astro', import.meta.url), 'utf8');

/** Every way a maker header can break the one-chip shape, named plainly. */
function headerViolations(src: string): string[] {
    const violations: string[] = [];
    const badges = src.match(/<VerifyBadge/g) ?? [];
    if (badges.length !== 0) {
        violations.push(
            `a static VerifyBadge still sits on the maker page (${badges.length} found; ClaimStatus owns the one chip)`,
        );
    }
    if (/Verified domain/.test(src)) {
        violations.push('verification is stated a second time outside the badge ("Verified domain")');
    }
    if (!/<ClaimStatus\b[^>]*initialState=/.test(src)) {
        violations.push('ClaimStatus (the chip owner) is not mounted with SSR initial state');
    }
    const meta = src.match(/class="maker-meta"[^>]*>([\s\S]*?)<\/div>/);
    if (meta && /Claim this profile/.test(meta[1])) {
        violations.push('the claim action is packed into the meta line');
    }
    if (/class="maker-domain"/.test(src)) {
        violations.push('the domain is stated on its own line beside the sentence');
    }
    if (/class="maker-claim-note"/.test(src)) {
        violations.push('the claim note is duplicated beside the sentence');
    }
    return violations;
}

describe('the maker page header', () => {
    it('states verification exactly once', () => {
        assert.deepEqual(headerViolations(page), []);
    });

    it('keeps the handle, location and join date on the quiet meta line', () => {
        assert.match(page, /class="maker-meta"/);
        assert.match(page, /@\{maker\.slug\}/);
    });

    it('catches the old crowded header (negative control)', () => {
        const oldShape = `
            <div class="maker-top">
                <div>
                    <h1 style="margin: 0">{maker.name}</h1>
                    <div class="card-meta-row">
                        <span>@{maker.slug}</span>
                        <VerifyBadge state={maker.verified ? 'verified' : 'unverified'} />
                        <span class="card-tagline">Editor-maintained · <a href="/maker/claim">Claim this profile</a></span>
                    </div>
                </div>
            </div>
            <p class="method-note">Verified domain <strong>{maker.domain}</strong></p>`;
        const violations = headerViolations(oldShape);
        assert.ok(
            violations.some((v) => v.includes('static VerifyBadge still sits')),
            violations.join('; '),
        );
        assert.ok(
            violations.some((v) => v.includes('stated a second time')),
            violations.join('; '),
        );
        assert.ok(
            violations.some((v) => v.includes('chip owner')),
            violations.join('; '),
        );
    });

    it('passes the one-chip shape (positive control)', () => {
        const newShape = `
            <div class="maker-name-row"><h1>{maker.name}</h1></div>
            <div class="maker-meta"><span>@{maker.slug}</span></div>
            <ClaimStatus makerHandle={maker.slug} initialState={maker.verifyState} initialDate={undefined} />`;
        assert.deepEqual(headerViolations(newShape), []);
    });

    it('ClaimStatus live updates are change-guarded (same-state polls do not repaint)', () => {
        const claimStatus = readFileSync(new URL('../components/ClaimStatus.astro', import.meta.url), 'utf8');
        assert.match(claimStatus, /lastChipSig/, 'chip repaint is guarded by a signature comparison');
        assert.match(claimStatus, /lastLabelSig/, 'label repaint is guarded by a signature comparison');
        assert.match(claimStatus, /chipSig !== lastChipSig/, 'unchanged chip signature skips the badge rebuild');
    });

    it('reveals run ~350ms and stay static under prefers-reduced-motion', () => {
        const primitives = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');
        const revealRule = primitives.match(/html\.js \[data-reveal\]\s*\{([^}]*)\}/)?.[1] ?? '';
        assert.match(revealRule, /transition:[^;]*0\.35s/, 'reveal transition is the ruled ~350ms');
        const reducedBodies: string[] = [];
        for (const m of primitives.matchAll(/@media \(prefers-reduced-motion: reduce\)/g)) {
            const open = primitives.indexOf('{', m.index);
            let depth = 0;
            for (let i = open; i < primitives.length; i += 1) {
                if (primitives[i] === '{') depth += 1;
                else if (primitives[i] === '}') depth -= 1;
                if (depth === 0) {
                    reducedBodies.push(primitives.slice(open, i));
                    break;
                }
            }
        }
        assert.ok(
            reducedBodies.some((b) => /\[data-reveal\]/.test(b) && /transition:\s*none/.test(b)),
            'a reduced-motion block covers [data-reveal] with transition: none (reveals static)',
        );
    });

    it('a neutral SponsoredTag aside sits after Products', () => {
        // BoostSlot pattern copied inline (its fixed "above the board" copy contradicts
        // after-Products placement); data-ad-slot stays single-owned by BoostSlot.astro
        // (C3 separation guard counts exactly one in source — a second here reds it).
        assert.match(
            page,
            /import\s+SponsoredTag\s+from\s+['"][^'"]*SponsoredTag\.astro['"]/,
            'maker page imports SponsoredTag',
        );
        assert.match(page, /<SponsoredTag\s+showWhy\s*\/>/, 'maker page renders the neutral SponsoredTag in the aside');
        assert.match(page, /<aside[^>]*aria-label="Sponsored placement/, 'the aside is labeled as sponsored placement');
        assert.match(page, /Sponsor this maker/, 'the aside carries the open-slot sponsor CTA text');
        assert.doesNotMatch(
            page,
            /data-ad-slot=/,
            'the maker page declares no ad-slot attribute (BoostSlot owns the single one)',
        );
        const productsAt = page.indexOf('id="maker-products"');
        const asideAt = page.indexOf('Sponsored placement (does not affect rank)');
        assert.ok(productsAt > -1 && asideAt > productsAt, 'the sponsored aside comes after the Products section');
    });

    it('the maker profile carries the reference fact grid (launches / best rank / upvotes / verified claims)', () => {
        assert.match(page, /class="maker-facts"/, 'maker page renders the fact grid');
        for (const label of ['Launches', 'Best rank', 'Upvotes', 'Verified claims']) {
            assert.match(
                page,
                new RegExp(`class="maker-fact-label">${label}<`),
                `fact grid carries the ${label} label`,
            );
        }
        assert.strictEqual((page.match(/class="maker-fact"/g) ?? []).length, 4, 'exactly four fact cells');
    });

    it('the maker profile uses reference-shape launch rows and compact product rows', () => {
        assert.match(page, /import\s+MakerLaunchRow\s+from/, 'maker page imports MakerLaunchRow');
        assert.match(page, /import\s+MakerProductRow\s+from/, 'maker page imports MakerProductRow');
        assert.match(page, /<ol class="maker-launch-list"/, 'launches render as a row list');
        assert.match(page, /<ul class="maker-product-list"/, 'products render as a compact list');
        assert.doesNotMatch(page, /<LaunchCard\b/, 'maker page no longer renders the launch card grid');
        assert.doesNotMatch(page, /<SiteCard\b/, 'maker page no longer renders the site card grid');
    });

    it('the maker hero matches the reference: xl avatar, chip in the name row, domain line under the bio', () => {
        assert.match(page, /<header class="maker-hero"/, 'maker hero wrapper exists');
        assert.match(page, /<Avatar name=\{maker\.name\} size="xl" \/>/, 'hero avatar uses the xl size');
        const nameRow = page.match(/<div class="maker-name-row">([\s\S]*?)<\/div>/)?.[1] ?? '';
        assert.match(nameRow, /<h1>\{maker\.name\}<\/h1>/, 'name renders in the name row');
        assert.match(nameRow, /<ClaimStatus\b/, 'ClaimStatus chip sits inline in the name row');
        const bioAt = page.indexOf('maker-bio-line');
        const lineAt = page.indexOf('data-claim-label={maker.slug}');
        assert.ok(bioAt > -1 && lineAt > bioAt, 'the domain/claim line sits under the bio, outside the hero top');
        assert.match(
            page,
            /Domain \$\{maker\.domain\} · approved \$\{claimDate\}/,
            'domain line uses the reference wording',
        );
    });

    it('maker launch rows use the reference vertical round vote control and sans meta domain', () => {
        const prim = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');
        const vote = prim.match(/\.maker-launch-row \.boost-button \{([^}]*)\}/)?.[1] ?? '';
        assert.match(vote, /flex-direction:\s*column/, 'vote control stacks arrow over count');
        assert.match(vote, /border-radius:\s*var\(--radius-full\)/, 'vote control is round');
        assert.match(
            prim,
            /\.maker-launch-domain\s*\{\s*font-family:\s*var\(--font-sans\);\s*\}/,
            'meta domain uses sans, not mono',
        );
    });
});
