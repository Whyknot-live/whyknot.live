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
import { readSource, stripAstroComments, stripCssComments } from './guard-helpers';

const readPage = (rel: string) => readSource(import.meta.url, `../pages/${rel}`);
const readComp = (rel: string) => readSource(import.meta.url, `../components/${rel}`);
const readStyle = (rel: string) => readSource(import.meta.url, `../styles/${rel}`);

const tokensCss = readStyle('tokens.css');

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
const tok = (block: string, name: string): string | null => {
    const m = block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`));
    return m ? m[1] : null;
};

const hasEmptyStateFootSlot = (emptySrc: string): boolean =>
    /<\/div>\s*<slot name="foot" \/>\s*<\/div>/.test(stripAstroComments(emptySrc));

const hasBlogLinksInsideEmptyPanel = (blogSrc: string): boolean => {
    const clean = stripAstroComments(blogSrc);
    const panel = clean.match(/<EmptyState[\s\S]*?<\/EmptyState>/)?.[0] ?? '';
    if (!panel) return false;
    const after = clean.slice(clean.indexOf('</EmptyState>'));
    return (
        /actionLabel="Read the methodology"/.test(panel) &&
        /<a href="\/newsletter#subscribe">Subscribe to the newsletter<\/a>/.test(panel) &&
        /<a href="\/rss\.xml">follow the RSS feed<\/a>/.test(panel) &&
        !/Subscribe to the newsletter/.test(after)
    );
};

const hasPageScopedMethodologyCodeChips = (methodologySrc: string, tokensSrc: string): boolean => {
    const cleanPage = stripAstroComments(methodologySrc);
    const cleanTokens = stripCssComments(tokensSrc);
    return (
        /<style>[\s\S]*?code\s*\{[^}]*font-size:\s*var\(--text-md\)/.test(cleanPage) &&
        /code,\s*pre\s*\{[^}]*font-size:\s*0?\.9em/.test(cleanTokens)
    );
};

const hasAccessibleChipTokens = (tokensSrc: string): boolean => {
    const clean = stripCssComments(tokensSrc);
    const light = clean.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
    const dark = clean.match(/:root\[data-theme=["']?dark["']?\]\s*\{([^}]*)\}/)?.[1] ?? '';
    const lightFg = tok(light, '--color-accent-700');
    const lightBg = tok(light, '--color-surface-alt');
    const darkFg = tok(light, '--color-accent-150');
    const darkBg = tok(dark, '--color-surface-alt');
    if (!lightFg || !lightBg || !darkFg || !darkBg) return false;
    return ratio(hex(lightFg), hex(lightBg)) >= 4.5 && ratio(hex(darkFg), hex(darkBg)) >= 4.5;
};

const hasSplitLaunchStatusActions = (src: string): boolean => {
    const clean = stripAstroComments(src);
    const board = clean.match(/<a\s+class="([^"]*)"\s+href="\/launches">\s*See the board\s*<\/a>/);
    const submit = clean.match(/<a\s+class="([^"]*)"\s+href="\/submit">\s*Submit a launch\s*<\/a>/);
    return board?.[1] === 'btn' && submit?.[1] === 'btn btn-ghost';
};

const hasEditScopedStatusMessage = (editSrc: string, waitlistCssSrc: string): boolean => {
    const cleanEdit = stripAstroComments(editSrc);
    const cleanWaitlist = stripCssComments(waitlistCssSrc);
    const rule = cleanEdit.match(/\[data-edit-status\]\s*\{([^}]*)\}/)?.[1] ?? '';
    if (!rule) return false;
    return (
        /font-size:\s*var\(--text-base\)/.test(rule) &&
        /font-family:\s*inherit/.test(rule) &&
        /color:\s*var\(--color-text\)/.test(rule) &&
        /text-align:\s*left/.test(rule) &&
        /\.form-note\s*\{[^}]*font-size:\s*var\(--text-xs\)[^}]*font-family:\s*var\(--font-mono\)/.test(cleanWaitlist)
    );
};

const hasAccessibleStatusTextTokens = (tokensSrc: string): boolean => {
    const clean = stripCssComments(tokensSrc);
    const light = clean.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
    const dark = clean.match(/:root\[data-theme=["']?dark["']?\]\s*\{([^}]*)\}/)?.[1] ?? '';
    for (const block of [light, dark]) {
        const fg = tok(block, '--color-text');
        const bg = tok(block, '--color-surface');
        if (!fg || !bg || ratio(hex(fg), hex(bg)) < 4.5) return false;
    }
    return true;
};

describe('SCR-54: blog Subscribe/RSS links sit inside the empty panel', () => {
    it('EmptyState exposes a bare foot slot — no wrapper, so other callers render nothing extra', () => {
        assert.strictEqual(hasEmptyStateFootSlot(readComp('EmptyState.astro')), true);
    });

    it('negative control: removing the foot slot fails the EmptyState guard', () => {
        assert.strictEqual(hasEmptyStateFootSlot('<div class="panel"><div></div></div>'), false);
    });

    it('blog passes its existing Subscribe/RSS paragraph as the foot slot, under the CTA', () => {
        assert.strictEqual(hasBlogLinksInsideEmptyPanel(readPage('blog.astro')), true);
    });

    it('negative control: detaching the Subscribe link below </EmptyState> fails the guard', () => {
        const blog = readPage('blog.astro');
        const detached = blog + '\n<p><a href="/newsletter#subscribe">Subscribe to the newsletter</a></p>';
        assert.strictEqual(hasBlogLinksInsideEmptyPanel(detached), false);
    });
});

describe('SCR-58: methodology code chips bump one token step, page-scoped', () => {
    it('methodology carries a page-scoped code size at --text-md while global code stays .9em', () => {
        assert.strictEqual(hasPageScopedMethodologyCodeChips(readPage('legal/methodology.astro'), tokensCss), true);
    });

    it('negative control: changing global code size away from .9em fails the scope guard', () => {
        assert.strictEqual(
            hasPageScopedMethodologyCodeChips(
                readPage('legal/methodology.astro'),
                'code, pre { font-size: var(--text-md); }',
            ),
            false,
        );
    });

    it('chip colours clear 4.5:1 on the chip surface in both themes', () => {
        assert.strictEqual(hasAccessibleChipTokens(tokensCss), true);
    });

    it('negative control: low-contrast chip tokens fail the contrast guard', () => {
        assert.strictEqual(
            hasAccessibleChipTokens(
                ':root { --color-accent-700: #cccccc; --color-surface-alt: #ffffff; --color-accent-150: #eeeeee; } :root[data-theme=dark] { --color-surface-alt: #111111; }',
            ),
            false,
        );
    });
});

describe('SCR-34: launch-status actions split primary vs quiet ghost', () => {
    it('"See the board" is the solid primary; "Submit a launch" stays quiet ghost', () => {
        assert.strictEqual(hasSplitLaunchStatusActions(readPage('launch-status/index.astro')), true);
    });

    it('negative control: making both actions solid primary fails the weighting guard', () => {
        assert.strictEqual(
            hasSplitLaunchStatusActions(
                '<a class="btn" href="/launches">See the board</a><a class="btn" href="/submit">Submit a launch</a>',
            ),
            false,
        );
    });
});

describe('SCR-36: edit status reads as a standard body message, edit-scoped', () => {
    it('edit page overrides the status to body size, sans, full-strength text without altering .form-note', () => {
        assert.strictEqual(
            hasEditScopedStatusMessage(readPage('edit.astro'), readStyle('components/waitlist.css')),
            true,
        );
    });

    it('negative control: mutating shared .form-note away from mono xs fails the scope guard', () => {
        assert.strictEqual(
            hasEditScopedStatusMessage(
                readPage('edit.astro'),
                '.form-note { font-size: var(--text-base); font-family: inherit; }',
            ),
            false,
        );
    });

    it('full-strength text on the card surface clears 4.5:1 in both themes', () => {
        assert.strictEqual(hasAccessibleStatusTextTokens(tokensCss), true);
    });
});
