/**
 * AUDIT-1213 M6 small-code bundle pins (13 Dec 2026), one describe per seam.
 * Source guards, house pattern: every one of these builds and typechecks
 * whatever the markup/CSS says, so the source itself is the thing under test.
 * Each defect also gets a negative control proving the pin can fail.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`));
    assert.ok(match, `${selector} rule exists`);
    return match![1];
}

describe('M6-1 review author meta carries its flex-gap class (FIXES M15, SCR-04)', () => {
    const siteReviews = read('../components/SiteReviews.astro');
    const primitives = read('../styles/components/primitives.css');

    const metaClassPainted = (source: string): boolean => /meta\.className\s*=\s*'review-author-meta'/.test(source);

    it('assigns review-author-meta to the meta div in cardHtml', () => {
        assert.strictEqual(
            metaClassPainted(siteReviews),
            true,
            'meta.className must be review-author-meta so name and @handle keep their gap',
        );
    });

    it('the class it assigns is the primitives flex rule with the gap', () => {
        const rule = ruleBody(primitives, '.review-author-meta');
        assert.match(rule, /display:\s*flex/);
        assert.match(rule, /gap:\s*var\(--space-2\)/);
    });

    it('negative control: the pre-fix meta build (no className) fails the same check', () => {
        const fixture = "const meta = document.createElement('div');\nmeta.append(name, handle);";
        assert.strictEqual(metaClassPainted(fixture), false);
    });
});

describe('M6-2 alternatives: ring does not repeat the heading name; derived said once (FIXES M16, SCR-04/05)', () => {
    const graph = read('../components/AlternativesGraph.astro');
    const page = read('../pages/alternatives/[slug].astro');
    const ring = read('../components/ScoreRing.astro');

    const ringRepeatsName = (source: string): boolean => /label=\{row\.site\.name\}/.test(source);

    it('the ring label is WhyKnot score, never the row name the heading already says', () => {
        assert.strictEqual(
            ringRepeatsName(graph),
            false,
            'heading name + ring label repeated the name (Pixelforge 76 PIXELFORGE)',
        );
        assert.match(graph, /label="WhyKnot score"/);
    });

    it('ScoreRing shared label semantics are untouched (label prop still renders when given)', () => {
        assert.match(ring, /\{label && <span class="ring-label">\{label\}<\/span>\}/);
    });

    it('the panel hint still defaults on for the profile block, and can be turned off', () => {
        assert.match(graph, /showHint\s*=\s*true/, 'profile keeps its panel hint by default');
        assert.ok(
            graph.includes('Sites in the library closest to'),
            'the hint copy itself is unchanged for the profile',
        );
    });

    it('the alternatives page says the derived explanation once, in the method note', () => {
        const importEnd = page.indexOf("from '../../lib/alternatives-page';");
        assert.ok(importEnd > 0, 'page imports from alternatives-page');
        const body = page.slice(importEnd);
        assert.strictEqual(
            (body.match(/ALTERNATIVES_METHOD_NOTE/g) ?? []).length,
            1,
            'method note renders exactly once, at the bottom',
        );
        assert.strictEqual(
            (body.match(/ALTERNATIVES_DERIVED_LABEL/g) ?? []).length,
            0,
            'the derived-label duplicate paragraph is gone',
        );
        assert.strictEqual(
            (page.match(/Not curated/g) ?? []).length,
            0,
            'no not-curated sentence remains in the page source',
        );
        assert.match(page, /showHint=\{false\}/, 'the panel-header restatement is suppressed on this page');
    });

    it('the lede no longer restates it either, while the meta description keeps the pinned wording', () => {
        const header = page.slice(page.indexOf('<SectionHeader'), page.indexOf('/>', page.indexOf('<SectionHeader')));
        assert.strictEqual(
            /description=/.test(header),
            false,
            'SectionHeader lede must not repeat the derived explanation',
        );
        assert.match(
            page,
            /description=\{description\}/,
            'Layout meta description still carries the pinned description',
        );
    });

    it('negative control: the pre-fix ring line fails the same check', () => {
        const fixture = '<ScoreRing score={row.site.score} label={row.site.name} size="sm" />';
        assert.strictEqual(ringRepeatsName(fixture), true);
    });
});

describe('M6-3 alert switches: no glow halo, and unwatched never paints ON (FIXES M17, SCR-04)', () => {
    const switchCss = read('../styles/components/switch.css');
    const alertPrefs = read('../components/AlertPrefs.astro');

    const checkedTrackBodies = (source: string): string[] =>
        [...source.matchAll(/[^\n]*\.wk-switch\[aria-checked="true"\] \.wk-switch-track[^{]*\{([^}]*)\}/g)].map(
            (m) => m[1],
        );
    const checkedTrackHasGlow = (source: string): boolean =>
        checkedTrackBodies(source).some((body) => /box-shadow/.test(body));

    const paintSlice = (source: string): string => {
        const start = source.indexOf('function paint(');
        const end = source.indexOf('function say(', start);
        assert.ok(start >= 0 && end > start, 'paint() then say() must exist in AlertPrefs');
        return source.slice(start, end);
    };
    const paintsOffWhenUnwatched = (paint: string): boolean =>
        /state\.watching && byKey\.get\(key\)/.test(paint) && /toggle\.disabled = !state\.watching/.test(paint);

    it('no checked track carries a glow shadow, in either theme', () => {
        assert.ok(checkedTrackBodies(switchCss).length >= 2, 'light and dark checked-track rules both found');
        assert.strictEqual(checkedTrackHasGlow(switchCss), false, 'the accent halo box-shadow is gone');
        assert.doesNotMatch(switchCss, /0 0 (12|16)px/, 'no halo blur remains anywhere in switch.css');
    });

    it('checked still paints the accent track (state stays readable without the halo)', () => {
        for (const body of checkedTrackBodies(switchCss)) {
            assert.match(body, /background:\s*var\(--color-accent\)/);
        }
    });

    it('paint() forces aria-checked off while not watching, and disables the switches', () => {
        assert.strictEqual(paintsOffWhenUnwatched(paintSlice(alertPrefs)), true);
    });

    it('server defaults (reviews/score/verification on) cannot paint ON over the turn-on-watch note', () => {
        // The pre-fix paint read state.alerts straight: a not-watching server answer
        // carries DEFAULT_ALERTS (three on), so switches glowed ON beside the note
        // saying turn on Watch. The watching gate must sit in front of byKey.
        const paint = paintSlice(alertPrefs);
        const gateAt = paint.search(/state\.watching && byKey\.get\(key\)/);
        const setAt = paint.indexOf("toggle.setAttribute('aria-checked'");
        assert.ok(gateAt > setAt - 1 && gateAt >= 0, 'the watching gate guards the aria-checked write');
    });

    it('negative controls: pre-fix glow CSS and pre-fix paint both fail the same checks', () => {
        const glowFixture =
            '.wk-switch[aria-checked="true"] .wk-switch-track {\n  background: var(--color-accent);\n  box-shadow: 0 0 12px -2px var(--color-accent);\n}';
        assert.strictEqual(checkedTrackHasGlow(glowFixture), true);
        const oldPaint =
            "toggle.setAttribute('aria-checked', byKey.get(key) ? 'true' : 'false');\n toggle.disabled = !state.watching;";
        assert.strictEqual(paintsOffWhenUnwatched(oldPaint), false);
    });
});

describe('M6-4 signed-out Post paints visibly muted, not solid primary (FIXES M18, SCR-33)', () => {
    const form = read('../components/CommentForm.astro');
    const tokens = read('../styles/tokens.css');

    const hasMutedDisabled = (source: string): boolean => {
        const body = source.match(/\.comment-form \.btn:disabled\s*\{([^}]*)\}/)?.[1] ?? '';
        return (
            body.includes('--btn-bg: var(--color-surface-container-highest)') &&
            body.includes('--btn-fg: var(--color-text-muted)') &&
            body.includes('--btn-border: var(--color-border)')
        );
    };

    it('the form scopes a token-muted disabled paint onto its Post button', () => {
        assert.strictEqual(
            hasMutedDisabled(form),
            true,
            'disabled Post must differ from the active primary, token-derived',
        );
        const body = form.match(/\.comment-form \.btn:disabled\s*\{([^}]*)\}/)![1];
        assert.doesNotMatch(body, /btn-primary/, 'the muted paint must not reuse the primary token');
        assert.match(body, /opacity:\s*1/, 'no extra wash over the muted tokens (forms.css .85 would thin them)');
    });

    it('every muted token is defined in both themes', () => {
        for (const token of ['--color-surface-container-highest:', '--color-text-muted:', '--color-border:']) {
            const count = tokens.split(token).length - 1;
            assert.ok(count >= 2, `${token} needs a light and a dark definition (found ${count})`);
        }
    });

    it('the sign-in affordance and the SSR disabled state stay', () => {
        assert.match(form, /data-comment-signin/);
        assert.match(form, /<button\s+type="submit"\s+class="btn"\s+disabled\s*>\s*Post comment\s*<\/button>/);
        assert.match(form, /<textarea[\s\S]*?disabled[\s\S]*?>/);
    });

    it('negative control: a global opacity-only disabled rule fails the same check', () => {
        const fixture = '.btn:disabled { opacity: 0.85; cursor: not-allowed; }';
        assert.strictEqual(hasMutedDisabled(fixture), false);
    });
});

describe('M6-5 boost is a horizontal pill, arrow then count (FIXES M8, SCR-21/26/29/32/33)', () => {
    const primitives = read('../styles/components/primitives.css');

    const isHorizontalPill = (source: string): boolean => {
        const body = source.match(/(?:^|\n)[ \t]*\.boost-button[^{]*\{([^}]*)\}/)?.[1] ?? '';
        return (
            /flex-direction:\s*row/.test(body) &&
            !/flex-direction:\s*column/.test(body) &&
            /min-height:\s*2\.75rem/.test(body)
        );
    };

    it('lays out in a row at pill height, keeping the full radius and relative anchor', () => {
        const btn = ruleBody(primitives, '.boost-button');
        assert.match(btn, /flex-direction:\s*row/, 'arrow chip and count sit side by side, like the other controls');
        assert.doesNotMatch(btn, /flex-direction:\s*column/, 'the vertical oval is gone');
        assert.match(btn, /min-height:\s*2\.75rem/, 'chip 1.75rem plus space-2 padding each side');
        assert.match(btn, /border-radius:\s*var\(--radius-full\)/);
        assert.match(btn, /position:\s*relative/);
    });

    it('keeps the press/settle handlers and reward layers the row now carries', () => {
        const button = read('../components/BoostButton.astro');
        assert.match(button, /pointerdown/);
        assert.match(button, /is-settling/);
        assert.match(button, /class="boost-chip"/);
        assert.match(button, /class="boost-count"[^>]*data-boost-count-wrap/);
    });

    it('sparks originate at the chip in the row, not the old column centre', () => {
        const sparks = ruleBody(primitives, '.boost-sparks i');
        assert.match(sparks, /left:\s*calc\(var\(--space-3\) \+ 0\.875rem - 2px\)/);
        assert.match(sparks, /top:\s*calc\(50% - 2px\)/);
    });

    it('negative control: the pre-fix column rule fails the same check', () => {
        const fixture = '.boost-button {\n    flex-direction: column;\n    min-height: 4.125rem;\n}';
        assert.strictEqual(isHorizontalPill(fixture), false);
    });
});
