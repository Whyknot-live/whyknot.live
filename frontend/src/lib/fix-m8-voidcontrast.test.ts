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
import { extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';

const read = (rel: string) => readSource(import.meta.url, `../pages/${rel}`);
const css = readSource(import.meta.url, '../styles/components/pages.css');
const layoutCss = readSource(import.meta.url, '../styles/components/layout.css');
const screenerCss = readSource(import.meta.url, '../styles/components/screener.css');

const remOf = (block: string, prop: RegExp): number | null => {
    const m = block.match(prop);
    return m ? parseFloat(m[1]) : null;
};

const hasSolidLegalH1 = (pagesCss: string): boolean => {
    const clean = stripCssComments(pagesCss);
    const legalTitle = clean.match(/\.privacy-page \.page-title,\s*\.terms-page \.page-title \{([^}]*)\}/)?.[1] ?? '';
    const pagePad = clean.match(/\.privacy-page,\s*\.terms-page \{([^}]*)\}/)?.[1] ?? '';
    const headerPad = clean.match(/\.privacy-header,\s*\.terms-header \{([^}]*)\}/)?.[1] ?? '';
    const pTop = remOf(pagePad, /padding-top:\s*([\d.]+)rem/);
    const hPad = remOf(headerPad, /padding:\s*([\d.]+)rem/);
    return (
        /-webkit-text-fill-color:\s*var\(--color-text\)/.test(legalTitle) &&
        /background:\s*none/.test(legalTitle) &&
        pTop !== null &&
        hPad !== null &&
        pTop + hPad >= 6
    );
};

const hasH1BeforeLastUpdated = (astroSrc: string): boolean => {
    const clean = stripAstroComments(astroSrc);
    const h1 = clean.indexOf('class="page-title"');
    const updated = clean.indexOf('last-updated');
    return h1 > -1 && updated > h1;
};

const hasStageCenterChain = (layoutSrc: string): boolean => {
    const clean = stripCssComments(layoutSrc);
    const proseRule = extractCssRuleBlocks(clean, /^article\.section p$/)[0] ?? '';
    const cap = proseRule.match(/max-width:\s*([\d.]+)ch/)?.[1];
    return (
        /main\.site-main:has\(\.stage-center\)\s*\{[^}]*display:\s*flex/.test(clean) &&
        /\.stage-center\s*\{[^}]*justify-content:\s*center/.test(clean) &&
        /\.stage-center\s*\{[^}]*flex:\s*1/.test(clean) &&
        /\.stage-center > \.btn\s*\{[^}]*align-self:\s*flex-start/.test(clean) &&
        cap !== undefined &&
        parseFloat(cap) <= 75
    );
};

const hasFailureActionsAndGuidance = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        !clean.includes('class="card-foot"') &&
        /class="cluster"/.test(clean) &&
        /class="btn btn-ghost" href="\/contact"/.test(clean) &&
        /Try again/.test(clean) &&
        /payment ID/.test(clean)
    );
};

const hasCareersEmptyState = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /import EmptyState/.test(clean) &&
        /title="No open roles yet"/.test(clean) &&
        /Future roles will be published here/.test(clean)
    );
};

const hasReportEmptyPanel = (cssSrc: string): boolean => {
    const rule = extractCssRuleBlocks(cssSrc, /^\.report-empty$/)[0] ?? '';
    return (
        /border:\s*1px solid/.test(rule) &&
        /border-radius:\s*var\(--radius-lg\)/.test(rule) &&
        /background:\s*var\(--color-bg-alt\)/.test(rule)
    );
};

describe('M14: legal H1 paints solid and clears the fixed nav on all three pages', () => {
    it('resets the gradient text fill and stacks at least 6rem of clearance', () => {
        assert.strictEqual(hasSolidLegalH1(css), true);
    });

    it('negative control: omitting -webkit-text-fill-color reset fails the legal H1 guard', () => {
        assert.strictEqual(
            hasSolidLegalH1(css.replace('-webkit-text-fill-color: var(--color-text)', 'color: var(--color-text)')),
            false,
        );
    });

    it('H1 sits above the Last-updated line in source order on all three legal pages', () => {
        for (const file of ['privacy-policy.astro', 'terms-of-service.astro', 'cookie-policy.astro']) {
            assert.strictEqual(hasH1BeforeLastUpdated(read(file)), true, `${file}: H1 must precede last-updated`);
        }
    });

    it('negative control: placing last-updated above H1 fails the legal source-order guard', () => {
        assert.strictEqual(
            hasH1BeforeLastUpdated('<p class="last-updated">Today</p><h1 class="page-title">Privacy</h1>'),
            false,
        );
    });
});

describe('M12: short pages centre their block (shared stage-center seam)', () => {
    it('layout.css carries the flex centring chain and caps article prose at <= 75ch', () => {
        assert.strictEqual(hasStageCenterChain(layoutCss), true);
    });

    it('negative control: widening prose measure to 90ch fails the stage-center guard', () => {
        assert.strictEqual(hasStageCenterChain(layoutCss.replace(/max-width:\s*[\d.]+ch/, 'max-width: 90ch')), false);
    });

    it('each short page applies stage-center to its content block', () => {
        const cases: Array<[string, RegExp]> = [
            ['screener/scan.astro', /class="scan-shell stage-center"/],
            ['newsletter/confirm.astro', /class="container section stage-center"/],
            ['status.astro', /class="section stage-center"/],
            ['payment/success.astro', /class="container section stage-center"/],
            ['payment/failure.astro', /class="container section stage-center stage-center--bounded"/],
            ['about.astro', /class="section stage-center"/],
            ['careers.astro', /class="section stage-center"/],
            ['contact.astro', /class="section stage-center"/],
            ['feedback.astro', /class="section stage-center"/],
        ];
        const matchesStage = (src: string, pattern: RegExp) => pattern.test(stripAstroComments(src));
        for (const [file, pattern] of cases) {
            assert.strictEqual(matchesStage(read(file), pattern), true, `${file} must centre its short-page block`);
        }
        assert.strictEqual(
            matchesStage(
                '<!-- class="section stage-center" --><section class="section"></section>',
                /class="section stage-center"/,
            ),
            false,
        );
    });
});

describe('M12: payment failure groups its actions and guides the retry', () => {
    const failure = read('payment/failure.astro');

    it('actions are grouped left as primary + quiet secondary with retry guidance', () => {
        assert.strictEqual(hasFailureActionsAndGuidance(failure), true);
    });

    it('negative control: restoring card-foot fails the payment failure guard', () => {
        assert.strictEqual(hasFailureActionsAndGuidance(`${failure}\n<div class="card-foot"></div>`), false);
    });
});

describe('M12: careers carries a designed empty-roles panel from existing copy', () => {
    const careers = read('careers.astro');

    it('renders the shared EmptyState panel for the no-roles state', () => {
        assert.strictEqual(hasCareersEmptyState(careers), true);
    });

    it('negative control: dropping EmptyState fails the careers guard', () => {
        assert.strictEqual(
            hasCareersEmptyState('<p>No open roles yet. Future roles will be published here.</p>'),
            false,
        );
    });
});

describe('M12: screener report empty state is wrapped in the standard panel', () => {
    it('.report-empty carries surface, border and radius', () => {
        assert.strictEqual(hasReportEmptyPanel(screenerCss), true);
    });

    it('negative control: stripping panel border from .report-empty fails the guard', () => {
        assert.strictEqual(hasReportEmptyPanel('.report-empty { background: var(--color-bg-alt); }'), false);
    });
});
