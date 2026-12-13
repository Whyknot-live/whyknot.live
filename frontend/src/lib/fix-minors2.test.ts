/**
 * AUDIT-1213 deferred minors legs (fix-minors2): source pins for the four
 * named deferred items from the fix-minors sweep — SCR-54 blog links inside
 * the empty panel, SCR-58 methodology code-chip size, SCR-34 launch-status
 * action weighting, SCR-36 edit status message styling. House pattern
 * (fix-minors): these seams build and typecheck fine when absent, so only a
 * test reading the source holds them. Contrast pins compute real ratios
 * from the token hex (contrast-tokens.test.ts math).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pagesDir = new URL('../pages/', import.meta.url);
const compDir = new URL('../components/', import.meta.url);
const stylesDir = new URL('../styles/', import.meta.url);
const read = (rel: string, base = pagesDir) => readFileSync(new URL(rel, base), 'utf8');

const tokensCss = read('tokens.css', stylesDir);

type Rgb = { r: number; g: number; b: number };
const hex = (s: string): Rgb => ({
    r: parseInt(s.slice(1, 3), 16),
    g: parseInt(s.slice(3, 5), 16),
    b: parseInt(s.slice(5, 7), 16),
});
const lum = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const tok = (block: string, name: string): string => {
    const m = block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} hex not found`);
    return m[1];
};
const lightBlock = tokensCss.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
const darkBlock = tokensCss.match(/:root\[data-theme=["']?dark["']?\]\s*\{([^}]*)\}/)?.[1] ?? '';

describe('SCR-54: blog Subscribe/RSS links sit inside the empty panel', () => {
    it('EmptyState exposes a bare foot slot — no wrapper, so other callers render nothing extra', () => {
        const empty = read('EmptyState.astro', compDir);
        assert.match(
            empty,
            /<\/div>\s*<slot name="foot" \/>\s*<\/div>/,
            'foot slot must be a bare child of the panel after the actions cluster',
        );
    });

    it('blog passes its existing Subscribe/RSS paragraph as the foot slot, under the CTA', () => {
        const blog = read('blog.astro');
        const panel = blog.match(/<EmptyState[\s\S]*?<\/EmptyState>/)?.[0] ?? '';
        assert.ok(panel, 'blog EmptyState must wrap its foot content (open/close, not self-closing)');
        assert.match(panel, /actionLabel="Read the methodology"/, 'CTA stays the panel action');
        assert.match(
            panel,
            /<a href="\/newsletter#subscribe">Subscribe to the newsletter<\/a>/,
            'Subscribe link inside the panel',
        );
        assert.match(panel, /<a href="\/rss\.xml">follow the RSS feed<\/a>/, 'RSS link inside the panel');
        const after = blog.slice(blog.indexOf('</EmptyState>'));
        assert.doesNotMatch(after, /Subscribe to the newsletter/, 'links must not remain detached below the panel');
    });
});

describe('SCR-58: methodology code chips bump one token step, page-scoped', () => {
    it('methodology carries a page-scoped code size at --text-md', () => {
        const src = read('legal/methodology.astro');
        assert.match(
            src,
            /<style>[\s\S]*?code\s*\{[^}]*font-size:\s*var\(--text-md\)/,
            'page-scoped chip size bump missing',
        );
    });

    it('the global code rule stays .9em site-wide (scope proof)', () => {
        assert.match(
            tokensCss,
            /code,\s*pre\s*\{[^}]*font-size:\s*0?\.9em/,
            'global code size changed — bump must stay page-scoped',
        );
    });

    it('chip colours clear 4.5:1 on the chip surface in both themes', () => {
        const lightFg = hex(tok(lightBlock, '--color-accent-700'));
        const lightBg = hex(tok(lightBlock, '--color-surface-alt'));
        assert.ok(ratio(lightFg, lightBg) >= 4.5, `light chip ${ratio(lightFg, lightBg).toFixed(2)}:1`);
        // --color-accent-150 is defined once in :root and inherited by the dark theme.
        const darkFg = hex(tok(lightBlock, '--color-accent-150'));
        const darkBg = hex(tok(darkBlock, '--color-surface-alt'));
        assert.ok(ratio(darkFg, darkBg) >= 4.5, `dark chip ${ratio(darkFg, darkBg).toFixed(2)}:1`);
    });
});

describe('SCR-34: launch-status actions split primary vs quiet ghost', () => {
    it('"See the board" is the solid primary; "Submit a launch" stays quiet ghost', () => {
        const src = read('launch-status/index.astro');
        const board = src.match(/<a\s+class="([^"]*)"\s+href="\/launches"\s*>\s*See the board\s*<\/a>/);
        assert.ok(board, 'See the board link not found');
        assert.strictEqual(board[1], 'btn', 'See the board must be the solid primary');
        const submit = src.match(/<a\s+class="([^"]*)"\s+href="\/submit"\s*>\s*Submit a launch\s*<\/a>/);
        assert.ok(submit, 'Submit a launch link not found');
        assert.strictEqual(submit[1], 'btn btn-ghost', 'Submit a launch must stay the quiet ghost');
    });
});

describe('SCR-36: edit status reads as a standard body message, edit-scoped', () => {
    it('edit page overrides the status to body size, sans, full-strength text', () => {
        const src = read('edit.astro');
        const rule = src.match(/\[data-edit-status\]\s*\{([^}]*)\}/)?.[1] ?? '';
        assert.ok(rule, 'edit-scoped status rule missing');
        assert.match(rule, /font-size:\s*var\(--text-base\)/, 'status must be body size');
        assert.match(rule, /font-family:\s*inherit/, 'status must leave the mono pill font');
        assert.match(rule, /color:\s*var\(--color-text\)/, 'status must use full-strength text colour');
        assert.match(rule, /text-align:\s*left/, 'status must leave centred pill alignment');
    });

    it('the shared .form-note rule is untouched (waitlist keeps its mono xs note)', () => {
        const waitlistCss = read('components/waitlist.css', stylesDir);
        assert.match(
            waitlistCss,
            /\.form-note\s*\{[^}]*font-size:\s*var\(--text-xs\)[^}]*font-family:\s*var\(--font-mono\)/,
            'shared .form-note changed — restyle must stay edit-scoped',
        );
    });

    it('full-strength text on the card surface clears 4.5:1 in both themes', () => {
        for (const [name, block] of [
            ['light', lightBlock],
            ['dark', darkBlock],
        ] as const) {
            const fg = hex(tok(block, '--color-text'));
            const bg = hex(tok(block, '--color-surface'));
            assert.ok(ratio(fg, bg) >= 4.5, `${name} status text ${ratio(fg, bg).toFixed(2)}:1 on surface`);
        }
    });
});
