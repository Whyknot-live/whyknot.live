/**
 * AUDIT-1213 step-6 re-score, cluster B (SCR-37, 40, 41, 42, 50):
 *
 * - SCR-37 search: the status line printed the full Pagefind count while only
 *   12 rows render, with no showing cue; excerpts leaked raw page chrome
 *   ("Skip to main content…") because excerpt text is the built-page text;
 *   three rows titled identically "Acme Studio" were indistinguishable.
 *   Pagefind meta carries only {title, image, image_alt} (verified in the
 *   built index), so no description/meta title can be invented — the real
 *   URL already in the data is the disambiguator.
 * - SCR-40 screener report: breadcrumb flush on the report card border (no
 *   `.breadcrumbs + .report-shell` spacing rule exists), and the audited
 *   domain / URL break mid-word in the narrow header cell beside the score
 *   ring (`.report-title` word-break: break-word, `.report-url` break-all).
 * - SCR-41 newsletter archive: a 2-column grid with one issue leaves a void
 *   right column; the subscribe description centres while its form sits left
 *   (inline margin: 0); the card date renders raw ISO.
 * - SCR-42 newsletter issue: deal cards stretch equal-height with dead
 *   bottoms; the subscribe block mixes left heading, centred description
 *   and left form.
 * - SCR-50 payment failure: `reason` was read from Astro.url at build time
 *   on a static build, so ?reason=verify could never paint its copy. The
 *   house pattern (payment/success.astro) reads the param at runtime.
 *
 * Source guards + one extracted-helper behaviour pin, house pattern.
 * Mutants (old copy / old CSS / build-time read) must fail the same checks.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const search = read('pages/search/index.astro');
const screenerCss = read('styles/components/screener.css');
const report = read('pages/screener/report/[id].astro');
const newsletterIndex = read('pages/newsletter/index.astro');
const newsletterSlug = read('pages/newsletter/[slug].astro');
const failure = read('pages/payment/failure.astro');

interface Segment {
    text: string;
    mark: boolean;
}

function loadExcerptSegments(pageSource: string): (raw: unknown) => Segment[] {
    const start = pageSource.indexOf('/* excerptSegments:start */');
    const end = pageSource.indexOf('/* excerptSegments:end */');
    assert.ok(start >= 0 && end > start, 'search page must keep the excerptSegments helper between its markers');
    const body = pageSource.slice(start, end);
    const fn = new Function(`${body}\nreturn excerptSegments;`)() as (raw: unknown) => Segment[];
    assert.equal(typeof fn, 'function', 'extracted excerptSegments must be a function');
    return fn;
}

const excerptSegments = loadExcerptSegments(search);
const painted = (segments: Segment[]) => segments.map((seg) => seg.text).join('');

describe('SCR-37 search: honest count and showing line', () => {
    it('announces showing N of M when the cap hides further results', () => {
        assert.match(search, /Showing \$\{/, 'status line must carry a Showing cue');
        assert.match(search, /of \$\{total\} results/, 'the cue names the full Pagefind total');
        assert.match(search, /slice\(0, 12\)/, 'the 12-row cap stays (the cue makes it honest)');
    });

    it('negative control: the old bare total fails the showing check', () => {
        const oldLine = "`${answer.results.length} result${answer.results.length === 1 ? '' : 's'} for “${query}”.`";
        assert.ok(!/Showing \$\{/.test(oldLine), 'the pre-fix status line carries no showing cue');
    });

    it('disambiguates duplicate titles with the real URL from the data', () => {
        // R3 deliberate change (SCR-37 final re-score): R2 suffixed the URL
        // into colliding titles AND printed it in the meta line — the URL
        // twice per row. It now prints once, in the meta line; the title
        // stays plain. The meta-line pin below carries the disambiguation.
        assert.match(search, /meta\?\.title \?\? entry\.url/, 'title comes from meta.title or the URL, never invented');
        assert.match(search, /name\.textContent = baseTitle/, 'title paints plain (no URL suffix)');
        assert.doesNotMatch(search, /— \$\{item\.url\}/, 'no title suffix duplicates the meta-line URL');
    });

    it('keeps the mono URL line under every row', () => {
        assert.match(search, /meta\.textContent = item\.url/, 'meta line paints item.url');
    });

    it('does not leave the Query label at the pale muted role', () => {
        assert.match(
            search,
            /\.filter-bar \.filter-label\s*\{[^}]*color:\s*var\(--color-text\)/,
            'Query label strengthened to the text role on this page',
        );
    });
});

describe('SCR-37 search: excerpt chrome strip', () => {
    it('strips a leading skip-link phrase and keeps the highlight', () => {
        const segments = excerptSegments('Skip to main content Acme <mark>Studio</mark> wins the week');
        assert.equal(painted(segments), 'Acme Studio wins the week');
        assert.deepEqual(
            segments.filter((seg) => seg.mark).map((seg) => seg.text),
            ['Studio'],
            'the matched word stays a mark segment',
        );
    });

    it('strips a mid-phrase window tail of the skip-link text', () => {
        // Measured in the capture build: the window opened after "Skip to",
        // leaving "main content Launch board…" leading the excerpt.
        const segments = excerptSegments('main content Launch board <mark>Today</mark> launches');
        assert.equal(painted(segments), 'Launch board Today launches');
    });

    it('strips a bare lowercase "content" window cut', () => {
        const segments = excerptSegments('content Makers Submit a <mark>launch</mark>');
        assert.equal(painted(segments), 'Makers Submit a launch');
        assert.equal(
            painted(excerptSegments('Content management for makers')),
            'Content management for makers',
            'a capitalised opening word is real content and stays',
        );
    });

    it('strips the cookie-settings boilerplate when it leads an excerpt', () => {
        const raw =
            'Cookie and storage settings. No analytics or advertising tracking is enabled. Acme <mark>Studio</mark> launches';
        assert.ok(!painted(excerptSegments(raw)).includes('Cookie and storage settings'), 'chrome copy must not paint');
        assert.ok(painted(excerptSegments(raw)).includes('Acme'), 'real content after the chrome survives');
    });

    it('leaves ordinary leading content words untouched', () => {
        assert.equal(
            painted(excerptSegments('Acme <mark>Studio</mark> launches weekly')),
            'Acme Studio launches weekly',
        );
    });
});

describe('SCR-40 screener report: breadcrumb clearance and unbroken domain', () => {
    it('spaces the report shell clear of the breadcrumb', () => {
        assert.match(
            screenerCss,
            /\.breadcrumbs \+ \.report-shell\s*\{[^}]*margin-top:\s*var\(--space-4\)/,
            'sibling step between breadcrumb and report card',
        );
    });

    it('negative control: the card-only sibling rule does not clear the report shell', () => {
        const onlyCard = '.breadcrumbs + .card { margin-top: var(--space-4); }';
        assert.ok(!/\.breadcrumbs \+ \.report-shell/.test(onlyCard), 'report-shell needs its own sibling rule');
    });

    it('lets the main header cell claim width before the ring squeezes it', () => {
        assert.match(screenerCss, /\.report-header-main\s*\{[^}]*flex:\s*1 1/, 'main cell flexes with a basis');
    });

    it('breaks the domain and URL only as a last resort, never mid-word by default', () => {
        const title = screenerCss.match(/\.report-title\s*\{([^}]*)\}/)?.[1] ?? '';
        assert.ok(!/word-break:\s*break-(word|all)/.test(title), 'title must not default to mid-word breaks');
        assert.match(title, /overflow-wrap:\s*anywhere/, 'title keeps a last-resort wrap control');
        const url = screenerCss.match(/\.report-url\s*\{([^}]*)\}/)?.[1] ?? '';
        assert.ok(!/word-break:\s*break-all/.test(url), 'URL must not break at every glyph');
        assert.match(url, /overflow-wrap:\s*anywhere/, 'URL keeps a last-resort wrap control');
    });

    it('gives long security-header names a wrap control inside their grid cell', () => {
        const name = screenerCss.match(/\.report-header-name\s*\{([^}]*)\}/)?.[1] ?? '';
        assert.match(name, /min-width:\s*0/, 'header name may shrink inside its cell');
        assert.match(name, /overflow-wrap:\s*anywhere/, 'header name wraps instead of breaking the grid');
    });

    it('gives the empty state a companion route beside the one button', () => {
        const emptyAt = report.indexOf('id="report-empty"');
        const region = report.slice(emptyAt, report.indexOf('id="report-unavailable"'));
        assert.match(
            region,
            /href="\/discover"|href="\/trending"|href="\/"/,
            'empty state offers a companion way onward',
        );
    });
});

describe('SCR-41/42 newsletter: one alignment system, columns follow count', () => {
    it('archive grid columns follow the issue count', () => {
        assert.match(newsletterIndex, /data-cols=\{[^}]*issues\.length/, 'grid cols derive from the issue count');
    });

    it('archive cards humanize their date instead of printing raw ISO', () => {
        assert.match(newsletterIndex, /import TimeStamp/, 'archive reuses the shared TimeStamp');
        assert.ok(!newsletterIndex.includes('>{issue.date}<'), 'raw ISO date text must not paint on the card');
    });

    it('archive subscribe block shares the left edge within a capped wrapper', () => {
        assert.match(newsletterIndex, /max-width:\s*440px/, 'subscribe wrapper caps at the form width');
    });

    it('issue subscribe block shares the left edge within a capped wrapper', () => {
        assert.match(newsletterSlug, /max-width:\s*440px/, 'issue subscribe wrapper caps at the form width');
    });

    it('deal cards size to content instead of stretching equal-height', () => {
        const dealsAt = newsletterSlug.indexOf('id="issue-deals"');
        const region = newsletterSlug.slice(dealsAt, newsletterSlug.indexOf('id="issue-underdog"'));
        assert.match(region, /align-items:\s*start/, 'deals grid must not stretch cards to one height');
    });
});

describe('SCR-50 payment failure: verify variant paints at runtime', () => {
    it('never reads the reason at build time on the static build', () => {
        assert.ok(
            !/Astro\.url\.searchParams\.get\('reason'\)/.test(failure),
            'build-time read is the dead-variant defect',
        );
    });

    it('reads the reason from the live URL like the success page pattern', () => {
        assert.match(failure, /new URLSearchParams\(window\.location\.search\)\.get\('reason'\)/, 'runtime param read');
        assert.match(failure, /We could not verify the payment signature/, 'verify copy present for the runtime swap');
        assert.match(failure, /\.section-description/, 'swap targets the rendered description');
    });

    it('server-renders the cancelled default so no-JS still reads correctly', () => {
        assert.match(
            failure,
            /Checkout was closed before completion\. No charge was made\./,
            'default copy stays in the HTML',
        );
    });

    it('carries what-to-do-next guidance built from the existing copy', () => {
        assert.match(failure, /Try again from pricing/, 'retry step present');
        assert.match(failure, /contact support with your payment ID/, 'payment-ID step present');
    });
});
