/**
 * AUDIT-1213 final re-score cluster B round 3 (SCR-37, 41, 42, 50):
 *
 * - SCR-37 search: Pagefind windows open mid-phrase, so excerpts lead with
 *   chrome tails the R2 exact-lead strip never matched — "yet
 *   Website·Design·Verified·2026-12-10 Acme…" (placeholder tail + badge/date
 *   run) and "screenshot captured yet New Dec 13, 2026 Acme…" (captures-b
 *   frames). The strip must remove those measured leads at segment level,
 *   keep <mark> segments, and never eat genuine sentence starts. The
 *   duplicate-title URL printed twice (title suffix + meta line); it now
 *   prints once, in the meta line. Query input and Search button heights
 *   differed on screen; both are pinned to the shared input-height token.
 * - SCR-41 archive: one issue in a capped single column left the right
 *   ~55% and lower ~50% void; the single-issue state now centres its
 *   column (multi-issue unchanged), the 5-3-1 counts fact is stated once,
 *   and "Read issue" is a text link, not a button slab.
 * - SCR-42 issue: deal cards carried a large default card padding plus an
 *   empty meta row, so name/tagline floated in a tall box; cards now hug
 *   content (compact padding, height auto, no empty row). The sponsored
 *   card compacts the same way, and the underdog name/tagline stack on
 *   one baseline instead of sitting in a flex row.
 * - SCR-50 failure: unbounded full-viewport centring traded one void for
 *   two; a bounded stage zone (layout.css .stage-center--bounded, used by
 *   this page only) caps the centring height. The note block gains a
 *   token breathing gap, and the verify runtime swap also swaps the
 *   charge bullet to the existing payment-ID sentence.
 *
 * RED first per seam; mutants (R2 behaviour) must fail the same checks.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const search = read('pages/search/index.astro');
const newsletterIndex = read('pages/newsletter/index.astro');
const newsletterSlug = read('pages/newsletter/[slug].astro');
const failure = read('pages/payment/failure.astro');
const layoutCss = read('styles/components/layout.css');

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
const marks = (segments: Segment[]) => segments.filter((seg) => seg.mark).map((seg) => seg.text);

describe('SCR-37 search: measured chrome tails stripped at segment level', () => {
    it('strips placeholder tail + badge/date run before the marked match', () => {
        // Auditor frame row 1: "yet Website·Design·Verified·2026-12-10 Acme Studio…"
        const segments = excerptSegments(
            'yet Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio. A tiny studio site',
        );
        assert.equal(painted(segments), 'Acme Studio. A tiny studio site');
        assert.deepEqual(marks(segments), ['Acme'], 'the matched word stays a mark segment');
    });

    it('strips "screenshot captured yet" + dated "New" lead before the marked match', () => {
        // Auditor frame row 2: "screenshot captured yet New Dec 13, 2026 Acme Studio…"
        const segments = excerptSegments('screenshot captured yet New Dec 13, 2026 <mark>Acme</mark> Studio launches');
        assert.equal(painted(segments), 'Acme Studio launches');
        assert.deepEqual(marks(segments), ['Acme']);
    });

    it('strips the full placeholder sentence and a bare badge run when they lead', () => {
        assert.equal(painted(excerptSegments('No screenshot captured yet <mark>Acme</mark> Studio')), 'Acme Studio');
        assert.equal(
            painted(excerptSegments('captured yet Verified·2026-12-10 <mark>Acme</mark> Studio')),
            'Acme Studio',
        );
        assert.equal(painted(excerptSegments('New Dec 13, 2026 <mark>Acme</mark> Studio')), 'Acme Studio');
    });

    it('never eats genuine sentence starts, including "yet" later in the excerpt', () => {
        assert.equal(
            painted(excerptSegments('Yet another <mark>launch</mark> ships weekly')),
            'Yet another launch ships weekly',
            'capital-Yet sentence start is real content',
        );
        assert.equal(
            painted(excerptSegments('Acme <mark>Studio</mark> yet again wins the week')),
            'Acme Studio yet again wins the week',
            '"yet" mid-sentence later in the excerpt survives',
        );
        assert.equal(
            painted(excerptSegments('New tools for <mark>makers</mark> who ship')),
            'New tools for makers who ship',
            '"New" without a following date is a genuine start',
        );
        // DELIBERATE R4 UPDATE (rescore3-partB SCR-37): the R3 pin held the
        // placeholder phrase mid-excerpt as content; R4 measured that exact
        // shape mid-window on real cards ("…A acme.test Website·Design·
        // Verified·2026-12-10 Acme Studio…", rows 5-12) and now strips
        // measured placeholder phrases wherever they occur, while genuine
        // sentences continuing into lowercase prose still survive
        // (fix-r4-final2.test.ts). The genuine lead still survives intact.
        assert.equal(
            painted(excerptSegments('the web was fun. All picks A No screenshot yet <mark>Acme</mark> Studio')),
            'the web was fun. All picks A Acme Studio',
            'placeholder tile text mid-window is stripped (R4 deliberate update); genuine lead words survive',
        );
        assert.equal(
            painted(excerptSegments('Website design trends for <mark>2026</mark> makers')),
            'Website design trends for 2026 makers',
            'a spaced category phrase without the badge/date run is content',
        );
    });

    it('negative control: the R2 exact-lead strip leaves the measured tails painted', () => {
        const r2Leads = [/^skip to main content\b[.\s…·—-]*/i, /^main content\b[.\s…·—-]*/i, /^content\s+/];
        const stripR2 = (text: string) => {
            let out = text;
            for (const lead of r2Leads) out = out.replace(lead, '');
            return out.replace(/^[\s·—…]+/, '');
        };
        assert.ok(
            stripR2('yet Website·Design·Verified·2026-12-10 Acme').startsWith('yet'),
            'R2 strip leaves the tail (the defect)',
        );
        assert.ok(
            !painted(excerptSegments('yet Website·Design·Verified·2026-12-10 <mark>Acme</mark>')).startsWith('yet'),
        );
    });
});

describe('SCR-37 search: URL prints once, controls share one height', () => {
    it('prints the URL only in the meta line, never as a title suffix', () => {
        assert.doesNotMatch(search, /— \$\{item\.url\}/, 'title suffix duplicates the meta-line URL (SCR-37 minor)');
        assert.match(
            search,
            /name\.textContent = baseTitle/,
            'title paints plain; the meta line below it carries the URL',
        );
        // DELIBERATE R4 UPDATE: the root path takes the labelled fallback
        // ('Home · /') instead of a bare "/"; every other row still paints
        // item.url in the meta line (fix-r4-final2.test.ts).
        assert.match(
            search,
            /meta\.textContent = item\.url === '\/' \? 'Home · \/' : item\.url/,
            'meta line paints item.url, with the root-path label fallback',
        );
    });

    it('pins Query input and Search button to the same input-height token', () => {
        assert.match(
            search,
            /\.filter-bar input\[type=["']search["']\][^{]*\{[^}]*height:\s*var\(--input-height\)/,
            'search input height pinned on this page',
        );
        assert.match(
            search,
            /\.filter-bar \.btn\s*\{[^}]*height:\s*var\(--input-height\)/,
            'search button height pinned to the same token on this page',
        );
    });

    it('strengthens the Query micro-label with the text token at a readable size', () => {
        assert.match(search, /\.filter-bar \.filter-label\s*\{[^}]*color:\s*var\(--color-text\)/);
        assert.match(
            search,
            /\.filter-bar \.filter-label\s*\{[^}]*font-size:\s*var\(--text-sm\)/,
            'label steps off the pale micro size',
        );
    });
});

describe('SCR-41 newsletter archive: single-issue state fills its frame honestly', () => {
    // DELIBERATE R4 UPDATE (rescore3-partB SCR-41): the R3 centred column
    // was itself scored as the designed single-issue void (~55% side void,
    // heading on a different edge), so the centre rule is replaced by the
    // full-width feature presentation — see fix-r4-final2.test.ts.
    it('gives the one issue a full-width feature instead of a capped column (R4 supersedes the R3 centre)', () => {
        assert.match(newsletterIndex, /issues\.length === 1/, 'single-issue branch stays explicit');
        assert.doesNotMatch(
            newsletterIndex,
            /margin-inline:\s*auto/,
            'no centred column: heading, card and subscribe share the container edge',
        );
        assert.doesNotMatch(newsletterIndex, /max-width:\s*36rem/, 'the R3 capped column is gone');
        assert.match(newsletterIndex, /newsletter-feature-card/, 'the single card takes the feature treatment');
        assert.match(newsletterIndex, /data-cols=\{[^}]*issues\.length/, 'multi-issue columns still follow the count');
    });

    it('states the 5-3-1 counts fact once on the card screen', () => {
        assert.ok(!newsletterIndex.includes('rising.length} rising'), 'card counts line (the restatement) is gone');
        assert.ok(
            /description="Written from our data, every Sunday\."/.test(newsletterIndex) ||
                newsletterIndex.includes('5 fastest-rising · 3 editor deals · 1 underdog. Written from our data'),
            'header keeps its format line once',
        );
        assert.match(newsletterIndex, /issue\.intro/, 'the issue intro (its own content) still renders');
    });

    it('renders Read issue as a text link, not a full-width button slab', () => {
        assert.doesNotMatch(
            newsletterIndex,
            /class="btn btn-ghost"[^>]*>Read issue/,
            'pale slab button must not carry Read issue',
        );
        assert.match(newsletterIndex, /class="card-read-link"[^>]*>Read issue/, 'Read issue is a link treatment');
    });
});

describe('SCR-42 newsletter issue: cards hug their content', () => {
    it('deal cards size to content with compact padding and no empty meta row', () => {
        assert.match(newsletterSlug, /\.deal-card\s*\{[^}]*height:\s*auto/, 'deal card height is content-driven');
        assert.match(
            newsletterSlug,
            /\.deal-card\s*\{[^}]*padding:\s*var\(--space-4\)/,
            'deal card padding compacts from the default card pad',
        );
        const dealsAt = newsletterSlug.indexOf('id="issue-deals"');
        const region = newsletterSlug.slice(dealsAt, newsletterSlug.indexOf('id="issue-underdog"'));
        assert.match(
            region,
            /\(entry\.sponsored \|\| typeof entry\.score/,
            'meta row renders only when it carries a tag or a score',
        );
        assert.match(region, /deal-card/, 'deal cards carry the compact class');
    });

    it('sponsored card compacts to content instead of a cavernous slab', () => {
        assert.match(
            newsletterSlug,
            /\.sponsor-card\s*\{[^}]*padding:\s*var\(--space-4\)/,
            'sponsored card padding compacts to its content',
        );
    });

    it('underdog name and tagline stack on one baseline', () => {
        assert.match(
            newsletterSlug,
            /\.underdog-callout\s*\{[^}]*flex-direction:\s*column/,
            'underdog stacks vertically (no flex-row baseline mismatch)',
        );
        assert.match(newsletterSlug, /underdog-callout/, 'underdog callout carries the stacking class');
    });
});

describe('SCR-50 payment failure: bounded stage, breathing gap, variant bullet', () => {
    it('bounds the centring zone instead of centring in the full viewport', () => {
        assert.match(layoutCss, /\.stage-center--bounded\s*\{[^}]*max-height:\s*min\(/, 'bounded zone caps its height');
        assert.match(
            layoutCss,
            /\.stage-center--bounded\s*\{[^}]*justify-content:\s*center/,
            'content still centres inside the cap',
        );
        assert.match(
            failure,
            /class="container section stage-center stage-center--bounded"/,
            'failure page opts into the bounded zone',
        );
    });

    it('gives the note block a token breathing gap under the buttons', () => {
        const noteAt = failure.indexOf('class="method-note"');
        assert.ok(noteAt >= 0, 'note block present');
        assert.match(
            failure.slice(noteAt, noteAt + 120),
            /margin-top:\s*var\(--space-5\)/,
            'gap token between buttons and note',
        );
    });

    it('swaps the charge bullet on the verify variant using existing copy only', () => {
        assert.match(failure, /data-failure-charge-bullet/, 'charge bullet is addressable by the runtime swap');
        assert.match(failure, /Contact us with your payment ID\./, 'verify bullet reuses the verify sentence verbatim');
        assert.match(
            failure,
            /If a charge still looks wrong, contact support with your payment ID\./,
            'default (cancelled) bullet unchanged',
        );
    });

    it('negative control: the unbounded shared stage alone fails the bound check', () => {
        const sharedOnly = '.stage-center { flex: 1; display: flex; justify-content: center; }';
        assert.ok(!/max-height/.test(sharedOnly), 'the pre-fix rule carries no bound');
    });
});
