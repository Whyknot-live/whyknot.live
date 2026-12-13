/**
 * AUDIT-1213 M8 (FIXES M12/M14): tall-viewport dead void on short pages + legal H1.
 *
 * M12 measured at HEAD (1280x1400 DOM probe): failure card-foot bottom 350px,
 * careers article bottom 462px, confirm panel bottom 481px, status 503px,
 * payment-success grid 484px, contact 646px, feedback 553px — all in a 1400px
 * viewport with the footer at 1528px. Short pages must centre their block
 * (shared .stage-center flex chain) instead of pinning content to the top.
 *
 * M14 root cause (measured, both themes): the legal H1 computed
 * -webkit-text-fill-color is rgba(0,0,0,0) — tokens.css gradient .page-title
 * sets transparent fill; the pages.css legal override removes the background
 * but never resets the fill, so glyphs paint invisible. Nav clearance was
 * already fine (H1 top 160px vs nav bottom 76px); the pins below hold both.
 *
 * Source guards on purpose (house pattern): centring and fill resets build
 * and typecheck fine when absent, so only a test reading the source holds them.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pagesDir = new URL('../pages/', import.meta.url);
const stylesDir = new URL('../styles/components/', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, pagesDir), 'utf8');
const css = readFileSync(new URL('pages.css', stylesDir), 'utf8');
const layoutCss = readFileSync(new URL('layout.css', stylesDir), 'utf8');
const screenerCss = readFileSync(new URL('screener.css', stylesDir), 'utf8');

const remOf = (block: string, prop: RegExp): number => {
    const m = block.match(prop);
    assert.ok(m, `padding value not found in: ${block.slice(0, 120)}`);
    return parseFloat(m[1]);
};

describe('M14: legal H1 paints solid and clears the fixed nav on all three pages', () => {
    const legalTitle = css.match(/\.privacy-page \.page-title,\s*\.terms-page \.page-title \{([^}]*)\}/)?.[1] ?? '';

    it('resets the gradient text fill to the solid text token (the invisible-H1 root cause)', () => {
        assert.match(
            legalTitle,
            /-webkit-text-fill-color:\s*var\(--color-text\)/,
            'legal title must reset -webkit-text-fill-color to solid text',
        );
        assert.match(legalTitle, /background:\s*none/);
    });

    it('page + header padding stack to at least the 6rem nav-clearance fallback', () => {
        const pagePad = css.match(/\.privacy-page,\s*\.terms-page \{([^}]*)\}/)?.[1] ?? '';
        const headerPad = css.match(/\.privacy-header,\s*\.terms-header \{([^}]*)\}/)?.[1] ?? '';
        const total = remOf(pagePad, /padding-top:\s*([\d.]+)rem/) + remOf(headerPad, /padding:\s*([\d.]+)rem/);
        assert.ok(total >= 6, `legal stack padding ${total}rem must be >= 6rem nav clearance`);
    });

    it('H1 sits above the Last-updated line in source order on all three legal pages', () => {
        for (const file of ['privacy-policy.astro', 'terms-of-service.astro', 'cookie-policy.astro']) {
            const src = read(file);
            const h1 = src.indexOf('class="page-title"');
            const updated = src.indexOf('last-updated');
            assert.ok(h1 > -1, `${file}: H1 missing`);
            assert.ok(updated > h1, `${file}: Last-updated must follow the H1`);
        }
    });
});

describe('M12: short pages centre their block (shared stage-center seam)', () => {
    it('layout.css carries the flex centring chain (main grows, block centres)', () => {
        assert.match(
            layoutCss,
            /main\.site-main:has\(\.stage-center\)\s*\{[^}]*display:\s*flex/,
            'main must become a flex column when a stage is present',
        );
        assert.match(
            layoutCss,
            /\.stage-center\s*\{[^}]*justify-content:\s*center/,
            'stage-center must centre its block vertically',
        );
        assert.match(layoutCss, /\.stage-center\s*\{[^}]*flex:\s*1/, 'stage-center must take the grown main height');
        assert.match(
            layoutCss,
            /\.stage-center > \.btn\s*\{[^}]*align-self:\s*flex-start/,
            'direct-child buttons must keep pill width, not stretch under the column',
        );
    });

    it('each short page applies stage-center to its content block', () => {
        const cases: Array<[string, RegExp]> = [
            ['screener/scan.astro', /class="scan-shell stage-center"/],
            ['newsletter/confirm.astro', /class="container section stage-center"/],
            ['status.astro', /class="section stage-center"/],
            ['payment/success.astro', /class="container section stage-center"/],
            // R3 deliberate: failure additionally opts into the bounded
            // centring zone (SCR-50); it still carries stage-center.
            ['payment/failure.astro', /class="container section stage-center stage-center--bounded"/],
            ['about.astro', /class="section stage-center"/],
            ['careers.astro', /class="section stage-center"/],
            ['contact.astro', /class="section stage-center"/],
            ['feedback.astro', /class="section stage-center"/],
        ];
        for (const [file, pattern] of cases) {
            assert.match(read(file), pattern, `${file} must centre its short-page block`);
        }
    });

    it('article prose pages cap reading measure at 75ch or less', () => {
        const rule = layoutCss.match(/article\.section p\s*\{([^}]*)\}/)?.[1] ?? '';
        const cap = rule.match(/max-width:\s*([\d.]+)ch/)?.[1];
        assert.ok(cap, 'article.section p must carry a ch max-width');
        assert.ok(parseFloat(cap) <= 75, `prose cap ${cap}ch must be <= 75ch`);
    });
});

describe('M12: payment failure groups its actions and guides the retry', () => {
    const failure = read('payment/failure.astro');

    it('actions are grouped left as primary + quiet secondary (no space-between card-foot)', () => {
        assert.strictEqual(
            failure.includes('class="card-foot"'),
            false,
            'card-foot spreads the two buttons to opposite edges',
        );
        assert.match(failure, /class="cluster"/, 'actions must sit in one left-aligned cluster');
        assert.match(failure, /class="btn btn-ghost" href="\/contact"/, 'support stays a quiet ghost secondary');
    });

    it('carries retry guidance for the cancelled and verify reasons', () => {
        assert.match(failure, /Try again/, 'guidance must tell the reader to retry');
        assert.match(failure, /payment ID/, 'verify guidance reuses the existing payment-ID instruction');
    });
});

describe('M12: careers carries a designed empty-roles panel from existing copy', () => {
    const careers = read('careers.astro');

    it('renders the shared EmptyState panel for the no-roles state', () => {
        assert.match(careers, /import EmptyState/, 'careers must reuse the shared EmptyState panel');
        assert.match(careers, /title="No open roles yet"/);
        // Panel body reuses the page's own existing sentence; no fabricated roles prose.
        assert.match(careers, /Future roles will be published here/);
    });
});

describe('M12: screener report empty state is wrapped in the standard panel', () => {
    it('.report-empty carries surface, border and radius (panel, not three bare lines)', () => {
        const rule = screenerCss.match(/\.report-empty\s*\{([^}]*)\}/)?.[1] ?? '';
        assert.match(rule, /border:\s*1px solid/);
        assert.match(rule, /border-radius:\s*var\(--radius-lg\)/);
        assert.match(rule, /background:\s*var\(--color-bg-alt\)/);
    });
});
