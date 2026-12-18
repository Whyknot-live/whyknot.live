/**
 * Admin mail panel (AUDIT-1213 B7 / SCR-71, 13 Dec 2026): the "Newsletter
 * roundup" section must sit clear of the reader/list cards above it
 * (margin-top + internal padding, never flush on a border), sender names in
 * list rows must wrap in full (never ellipsis-truncated — names matter),
 * roundup fields are compact stacked fields with no native resize chrome
 * and real spacing around the Preview/Send buttons, and the mail header is
 * the shared solid `.admin-header` slab every other admin page uses.
 * Choice named: compact stacked fields (not two-column) — each roundup line
 * is "Name | tagline | URL" and needs full width; two columns would force
 * horizontal scrolling. Heights come from the rows attributes once the
 * 140px reply-field minimum no longer applies to these fields.
 * FSA-05d arm/send behaviour is pinned separately (newsletter-send-ui).
 * House pattern mirrors chrome-visuals.test.ts. Tokens read, never edited.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mailCss = readFileSync(new URL('./styles/mail.css', import.meta.url), 'utf8');
const adminCss = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');
const page = readFileSync(new URL('./pages/mail.astro', import.meta.url), 'utf8');

/** Bodies of every rule whose selector list contains `exact` as a whole selector, joined. */
function ruleForExact(source: string, exact: string): string {
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
    const bodies: string[] = [];
    for (const m of stripped.matchAll(/[^{}]+\{([^}]*)\}/g)) {
        const selectorList = m[0].slice(0, m[0].indexOf('{'));
        const parts = selectorList.split(',').map((s) => s.trim());
        if (parts.includes(exact)) bodies.push(m[1]);
    }
    return bodies.join('\n');
}
const panelBody = () => ruleForExact(mailCss, '.newsletter-panel');
const roundupTextareaBody = () => ruleForExact(mailCss, '.newsletter-panel textarea');
const pageTextareaBody = () => ruleForExact(mailCss, '.mail-page textarea');
const rowFromBody = () => ruleForExact(mailCss, '.mail-row-from');
const adminHeaderBody = () => ruleForExact(adminCss, '.admin-header');

function tokenPx(name: string): number {
    const m =
        tokens.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([0-9.]+)px`)) ??
        tokens.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([0-9.]+)rem`));
    assert.ok(m, `${name} token exists`);
    const pxVariant = tokens.includes(`${name}:`) && /px/.test(m[0]);
    return pxVariant ? parseFloat(m[1]) : parseFloat(m[1]) * 16;
}
const spacingToken = (body: string, prop: string): number => {
    const m = body.match(new RegExp(`${prop}\\s*:\\s*var\\((--space-[\\w-]+)\\)`));
    assert.ok(m, `${prop} comes from a spacing token in: ${body.slice(0, 120)}`);
    return tokenPx(m[1]);
};

const roundupSpaced = (body: string) =>
    /margin-top\s*:\s*var\(--space-/.test(body) && /padding\s*:\s*var\(--space-/.test(body);
const senderWraps = (body: string) =>
    !/text-overflow\s*:\s*ellipsis/.test(body) &&
    !/white-space\s*:\s*nowrap/.test(body) &&
    !/overflow\s*:\s*hidden/.test(body) &&
    /overflow-wrap\s*:\s*(anywhere|break-word)/.test(body);
const resizeNone = (body: string) => /resize\s*:\s*none/.test(body);
const compactField = (body: string) => resizeNone(body) && /min-height\s*:\s*(0|auto)\b/.test(body);
const usesSlabHeader = (markup: string) =>
    /<div class="admin-header"/.test(markup) && !/class="mail-head"/.test(markup);

// ---- token contrast for the slab heading (same pair B6 pins) ----
type Rgb = { r: number; g: number; b: number };
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
});
const DARK_FROM = tokens.indexOf(':root[data-theme=dark]');
const tokenHex = (name: string, dark = false): string => {
    const m =
        (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`);
    return m![1];
};
const luminance = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const tokenOnToken = (fg: string, bg: string, dark = false): number =>
    ratio(hexRgb(tokenHex(fg, dark)), hexRgb(tokenHex(bg, dark)));

describe('B7: newsletter roundup is spaced clear of the cards above', () => {
    it('roundup section carries margin-top + internal padding from spacing tokens', () => {
        const body = panelBody();
        assert.ok(body, '.newsletter-panel rule exists in mail.css');
        assert.strictEqual(roundupSpaced(body), true, 'margin-top and padding both spacing tokens');
        assert.ok(spacingToken(body, 'margin-top') >= 16, `margin-top ${spacingToken(body, 'margin-top')}px >= 16px`);
        assert.ok(spacingToken(body, 'padding') >= 16, `padding ${spacingToken(body, 'padding')}px >= 16px`);
    });

    it('negative control: the pre-fix panel (shared .mail-panel only) fails spacing', () => {
        assert.strictEqual(
            roundupSpaced('background: var(--color-surface); border: 1px solid var(--color-border);'),
            false,
        );
    });

    it('panel layout spaces its children (buttons never flush on a field or border)', () => {
        const body = panelBody();
        assert.match(body, /display\s*:\s*grid/, 'roundup children lay out on a grid gap');
        assert.ok(spacingToken(body, 'gap') >= 12, `gap ${spacingToken(body, 'gap')}px >= 12px`);
    });
});

describe('B7: sender names wrap in full, never ellipsis-truncated', () => {
    it('.mail-row-from has no ellipsis/nowrap/hidden truncation and wraps long addresses', () => {
        const body = rowFromBody();
        assert.ok(body, '.mail-row-from rule exists');
        assert.strictEqual(senderWraps(body), true, `.mail-row-from wraps: ${body.slice(0, 160)}`);
    });

    it('negative control: the pre-fix single-line row header fails the wrap check', () => {
        const fixture = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;';
        assert.strictEqual(senderWraps(fixture), false, 'ellipsis truncation must not pass');
    });
});

describe('B7: roundup fields are compact, no native resize chrome', () => {
    it('mail textareas declare resize:none (no native handle on the custom pane)', () => {
        assert.strictEqual(resizeNone(pageTextareaBody()), true, '.mail-page textarea resize:none');
        assert.doesNotMatch(mailCss, /resize\s*:\s*vertical/, 'no resize:vertical left in mail.css');
    });

    it('roundup textareas are compact: resize none and no reply-sized minimum height', () => {
        const body = roundupTextareaBody();
        assert.ok(body, '.newsletter-panel textarea rule exists in mail.css');
        assert.strictEqual(compactField(body), true, `compact roundup field: ${body.slice(0, 160)}`);
    });

    it('negative control: the pre-fix vertical-resize / min-height field fails compactness', () => {
        assert.strictEqual(compactField('resize: vertical; min-height: 140px;'), false);
        assert.strictEqual(resizeNone('resize: vertical;'), false);
    });

    it('roundup fields keep their content rows (5/3/1), sized by rows not a forced minimum', () => {
        assert.match(page, /id="newsletterRising" rows="5"/);
        assert.match(page, /id="newsletterDeals" rows="3"/);
        assert.match(page, /id="newsletterUnderdog" rows="1"/);
    });
});

describe('B7: mail header is the shared solid slab, like every other admin page', () => {
    it('mail page header uses the shared .admin-header slab classes', () => {
        assert.strictEqual(usesSlabHeader(page), true, 'markup uses class="admin-header", no bare mail-head');
        assert.doesNotMatch(mailCss, /\.mail-head(?![\w-])/, 'bare right-floating .mail-head rules deleted');
    });

    it('.admin-header is the solid surface slab (surface + hairline + radius token)', () => {
        const body = adminHeaderBody();
        assert.match(body, /background\s*:\s*var\(--color-surface\)/);
        assert.match(body, /border\s*:\s*1px solid var\(--color-border\)/);
        assert.match(body, /border-radius\s*:\s*var\(--radius-lg\)/);
    });

    it('slab heading text clears 4.5:1 on the slab surface in both themes', () => {
        assert.ok(
            tokenOnToken('--color-text', '--color-surface') >= 4.5,
            `light ${tokenOnToken('--color-text', '--color-surface').toFixed(2)}`,
        );
        assert.ok(
            tokenOnToken('--color-text', '--color-surface', true) >= 4.5,
            `dark ${tokenOnToken('--color-text', '--color-surface', true).toFixed(2)}`,
        );
    });

    it('negative control: the pre-fix bare header markup fails the slab check', () => {
        assert.strictEqual(usesSlabHeader('<div class="mail-head"><h1>Mail</h1><p>x</p></div>'), false);
    });
});

describe('minors sweep: mail subject lines wrap in full, like senders (B7 follow-up)', () => {
    const subjectBody = () => ruleForExact(mailCss, '.mail-row-subject');

    it('subject row has no ellipsis/nowrap/hidden truncation and wraps anywhere', () => {
        const body = subjectBody();
        assert.ok(body, '.mail-row-subject rule exists');
        assert.doesNotMatch(body, /text-overflow\s*:\s*ellipsis/);
        assert.doesNotMatch(body, /white-space\s*:\s*nowrap/);
        assert.doesNotMatch(body, /overflow\s*:\s*hidden/);
        assert.match(body, /overflow-wrap\s*:\s*anywhere/);
    });

    it('negative control: the pre-fix ellipsis subject row fails the wrap predicate', () => {
        const pre = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
        assert.ok(/text-overflow\s*:\s*ellipsis/.test(pre) && !/overflow-wrap\s*:\s*anywhere/.test(pre));
    });
});
