/**
 * AUDIT-1213 B1 (SCR-37): /search painted Pagefind excerpts raw.
 *
 * Pagefind excerpts carry `<mark>` highlights around the matched words. The
 * search page assigned that string via `textContent`
 * (search/index.astro old :105-106), so every result showed literal
 * `<mark>…</mark>` tag text. The fix parses the excerpt into segments in the
 * page itself: text is painted with createTextNode, matched words with a real
 * <mark> element, every other tag is dropped (script/style content with it).
 * Nothing from the excerpt ever reaches the DOM as HTML.
 *
 * This suite extracts that helper from the page script between its markers
 * and runs it (the launch-board-tabs.test.ts extraction pattern), then
 * simulates the paint: joined segment text is what a reader sees, and a
 * `mark: true` segment is the only thing painted as an element. A mutant
 * that mimics the old textContent behaviour must fail the same assertions —
 * that is the negative control.
 *
 * Also pinned: the readable row structure (title / excerpt / meta)
 * in the page's scoped styles, on existing tokens. (The excerpt clamp was
 * one line at B1; SCR-37 R4 raised it to two lines — deliberate update
 * below, rescore3-partB.)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PAGE = new URL('../pages/search/index.astro', import.meta.url);
const source = readFileSync(PAGE, 'utf8');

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

const excerptSegments = loadExcerptSegments(source);

/** What the reader sees, when segments are painted as text nodes / <mark>. */
function paintedText(segments: Segment[]): string {
    return segments.map((seg) => seg.text).join('');
}

function assertCleanPaint(segments: Segment[], label: string): void {
    const painted = paintedText(segments);
    assert.ok(
        !painted.includes('<mark>'),
        `${label}: painted output must not show literal <mark> text, saw: ${painted}`,
    );
    assert.ok(!painted.includes('</mark>'), `${label}: painted output must not show a literal close-mark tag`);
    assert.ok(
        !/<\/?[a-zA-Z][\w-]*\b[^>]*>/.test(painted),
        `${label}: no tag-shaped text may be painted, saw: ${painted}`,
    );
    assert.ok(!painted.includes('<script'), `${label}: no script tag text may be painted`);
    assert.ok(!painted.includes('alert('), `${label}: script content must not be painted`);
    assert.ok(!painted.includes('onerror'), `${label}: tag attributes must not be painted`);
}

/** The old behaviour, as a mutant: the whole excerpt as one text node. */
function mutantSegments(raw: unknown): Segment[] {
    return [{ text: String(raw ?? ''), mark: false }];
}

const HOSTILE = 'Acme <script>alert(1)</script> <b>bold</b> <img src=x onerror=alert(2)> <mark>Acme</mark> &amp; co';

describe('search excerpt segments (AUDIT-1213 B1)', () => {
    it('keeps <mark> as a highlight segment and drops every other tag', () => {
        const segments = excerptSegments(HOSTILE);
        assert.deepEqual(segments, [
            { text: 'Acme  bold  ', mark: false },
            { text: 'Acme', mark: true },
            { text: ' & co', mark: false },
        ]);
        assertCleanPaint(segments, 'hostile excerpt');
    });

    it('never paints a literal tag or script content', () => {
        assert.equal(paintedText(excerptSegments(HOSTILE)), 'Acme  bold  Acme & co');
        assert.equal(
            paintedText(excerptSegments('<style>body{display:none}</style>Visible')),
            'Visible',
            'style content is dropped with its tag',
        );
        assert.equal(paintedText(excerptSegments('<img src=x onerror=alert(1)>Acme')), 'Acme');
    });

    it('fails the old textContent behaviour (negative control)', () => {
        assert.throws(() => assertCleanPaint(mutantSegments(HOSTILE), 'mutant'), /literal <mark>/);
    });

    it('tolerates mark variants Pagefind and hostile input can carry', () => {
        assert.deepEqual(excerptSegments('<MARK class="x">Acme</MARK> rocks'), [
            { text: 'Acme', mark: true },
            { text: ' rocks', mark: false },
        ]);
        assert.deepEqual(excerptSegments('before <mark>Acme'), [
            { text: 'before ', mark: false },
            { text: 'Acme', mark: true },
        ]);
        assert.deepEqual(excerptSegments('</mark>plain <b>bold</b>'), [{ text: 'plain bold', mark: false }]);
    });

    it('keeps a lone "<" and plain text as text', () => {
        assert.deepEqual(excerptSegments('a < b and 50 > 40'), [{ text: 'a < b and 50 > 40', mark: false }]);
        assert.deepEqual(excerptSegments(''), []);
        assert.deepEqual(excerptSegments(undefined), []);
        assert.deepEqual(excerptSegments(null), []);
    });

    it('decodes entities once, in text only', () => {
        assert.equal(paintedText(excerptSegments('Fish &amp; Chips &lt;3')), 'Fish & Chips <3');
        assert.equal(
            paintedText(excerptSegments('&amp;lt;')),
            '&lt;',
            'double-encoded input decodes once, never into live markup text',
        );
    });
});

describe('search page wiring pins (AUDIT-1213 B1)', () => {
    it('never assigns the raw excerpt to the DOM', () => {
        assert.doesNotMatch(
            source,
            /excerpt\.textContent\s*=\s*item\.excerpt/,
            'the SCR-37 defect: raw Pagefind excerpt assigned via textContent',
        );
        assert.doesNotMatch(
            source,
            /\.innerHTML\s*=[^;\n]*(excerpt|item\.)/,
            'excerpt data must never be painted as HTML',
        );
        assert.match(source, /excerptSegments\(item\.excerpt/, 'the row paints parsed segments');
        assert.match(source, /createTextNode\(seg\.text\)/, 'plain segments are text nodes');
        assert.match(source, /createElement\('mark'\)/, 'highlight segments are real <mark> elements');
    });

    it('gives each row a title, excerpt and meta line at readable sizes', () => {
        for (const cls of ['search-result-title', 'search-result-excerpt', 'search-result-meta']) {
            assert.match(source, new RegExp(`className = '${cls}'`), `row script must build .${cls}`);
        }
        assert.match(source, /\.search-result-title\s*\{[^}]*font-size:\s*var\(--text-lg\)/, 'title at --text-lg');
        assert.match(
            source,
            /\.search-result-excerpt\s*\{[^}]*font-size:\s*var\(--text-base\)[^}]*-webkit-line-clamp:\s*2/,
            'excerpt at --text-base, clamped to two lines (SCR-37 R4 deliberate update: one line truncated the deciding text on every row)',
        );
        assert.match(source, /\.search-result-meta\s*\{[^}]*font-family:\s*var\(--font-mono\)/, 'meta line in mono');
    });

    it('styles the kept highlight from existing tokens, so both themes carry it', () => {
        assert.match(
            source,
            /\.search-mark\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--color-accent-400\)/,
            'mark wash derived from the accent token (defined in light and dark)',
        );
        assert.match(source, /\.search-mark\s*\{[^}]*color:\s*inherit/, 'mark text keeps the row text colour');
    });
});

describe('search excerpts R5: spaced badge joins + measured non-pilcrow chrome (rescore4 corpus)', () => {
    const marksOf = (segments: Segment[]) => segments.filter((seg) => seg.mark).map((seg) => seg.text);

    // Verbatim raw Pagefind excerpts for q=Acme on the rescore4 seeded corpus
    // (12 of 38). rescore4 measured: badges join SPACED ("Website · Design ·
    // Verified · 2026-12-10") while the R4 matchers required tight joins, so
    // 9/12 rows painted the run. Expectations are the hand-derived paint.
    const CORPUS: Array<{ raw: string; painted: string; marks: string[] }> = [
        {
            raw: 'yet Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on weekends. Detected by WhyKnot 2026-12-10 Visit website Watch WhyKnot score. Overall',
            painted: 'Acme Studio. A tiny studio site for makers who ship on weekends.',
            marks: ['Acme'],
        },
        {
            raw: 'main content Alternatives <mark>Acme</mark> Studio alternatives. Alternatives. Browse all sites → Loomwork WhyKnot score Design Astro Also built with Astro. Beacon Docs WhyKnot score Development Astro Also built with Astro.',
            painted:
                'Alternatives Acme Studio alternatives. Alternatives. Browse all sites → Loomwork WhyKnot score Design Astro Also built with Astro. Beacon Docs WhyKnot score Development Astro Also built with Astro.',
            marks: ['Acme'],
        },
        {
            raw: 'screenshot captured yet New Dec 13, 2026 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on weekends. +1 12 3 comments Visit website J jayson Verified · 2026-12-10',
            painted: 'Acme Studio. A tiny studio site for makers who ship on weekends.',
            marks: ['Acme'],
        },
        {
            raw: '@jayson Verified · 2026-12-10 Maker-owned — domain <mark>acme.test</mark> verified 2026-12-10. Claim this profile → Owner of <mark>acme.test.</mark> Launches (2). New by jayson <mark>Acme</mark> Studio. A tiny studio site for makers',
            painted:
                'Maker-owned — domain acme.test verified 2026-12-10. Claim this profile → Owner of acme.test. Launches (2). Acme Studio. A tiny studio site for makers',
            marks: ['acme.test', 'acme.test.', 'Acme'],
        },
        {
            raw: 'Skip to main content Topic Design. Curated websites and tools for people shaping how things feel. A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio',
            painted:
                'Topic Design. Curated websites and tools for people shaping how things feel. A acme.test Acme Studio. A tiny studio',
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: 'Skip to main content Category Design websites. Exceptional design websites, tools, and digital experiences: curated and scored by WhyKnot. A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio.',
            painted:
                'Category Design websites. Exceptional design websites, tools, and digital experiences: curated and scored by WhyKnot. A acme.test Acme Studio.',
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: 'Verified means controlled by its owner: nothing more, nothing less. A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on',
            painted:
                'Verified means controlled by its owner: nothing more, nothing less. A acme.test Acme Studio. A tiny studio site for makers who ship on',
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: "editors' highest recommendation. Written by editor Bar: 90+ overall score A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on",
            painted:
                "editors' highest recommendation. Written by editor Bar: 90+ overall score A acme.test Acme Studio. A tiny studio site for makers who ship on",
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: 'WhyKnot. Stack detection is heuristic; confidence is shown per profile. A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on',
            painted:
                'WhyKnot. Stack detection is heuristic; confidence is shown per profile. A acme.test Acme Studio. A tiny studio site for makers who ship on',
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: "the web was fun. All picks A No screenshot yet Editor's Pick Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on weekends. Overall Perf PulseboardBoards",
            painted: 'the web was fun. All picks A Acme Studio. A tiny studio site for makers who ship on weekends.',
            marks: ['Acme'],
        },
        {
            raw: 'backers faster than any launch this week. +1 30 6 comments 2 New by jayson <mark>Acme</mark> Studio. A tiny studio site for makers who ship on weekends. +1 12 3',
            painted:
                'backers faster than any launch this week. Acme Studio. A tiny studio site for makers who ship on weekends.',
            marks: ['Acme'],
        },
    ];

    it('paints the rescore4 corpus rows with no badge run or measured chrome left', () => {
        for (const row of CORPUS) {
            const segments = excerptSegments(row.raw);
            assert.equal(paintedText(segments), row.painted, `corpus paint for: ${row.raw.slice(0, 60)}…`);
            assert.deepEqual(marksOf(segments), row.marks, 'marks intact on corpus rows');
            assert.ok(!/Verified\s*·\s*\d{4}-\d{2}-\d{2}/.test(row.painted), 'expectation itself carries no badge run');
        }
    });

    it('strips spaced joins at the lead and mid-window, tight joins still stripped', () => {
        assert.equal(
            paintedText(excerptSegments('Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio')),
            'Acme Studio',
            'leading spaced badge run',
        );
        assert.equal(
            paintedText(
                excerptSegments('…A acme.test Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio'),
            ),
            '…A acme.test Acme Studio',
            'mid-window spaced badge run',
        );
        assert.equal(
            paintedText(excerptSegments('…A acme.test Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio')),
            '…A acme.test Acme Studio',
            'tight join still stripped (R4 behaviour kept)',
        );
        assert.equal(
            paintedText(excerptSegments("Editor's Pick Verified · 2026-12-10 <mark>Acme</mark> Studio")),
            'Acme Studio',
            "leading Editor's Pick + spaced Verified run",
        );
    });

    it('keeps genuine prose survivors: spaced verified/date prose, marker-free pilcrow runs, chrome words in sentences', () => {
        assert.equal(
            paintedText(
                excerptSegments(
                    'Independent checks <mark>verified</mark> this studio on 2026-12-10 and rated it highly',
                ),
            ),
            'Independent checks verified this studio on 2026-12-10 and rated it highly',
            'spaced "verified" + bare ISO date in prose is content (no pilcrow join)',
        );
        assert.equal(
            paintedText(
                excerptSegments('Filed under Picks · Design · Illustration for <mark>makers</mark> everywhere'),
            ),
            'Filed under Picks · Design · Illustration for makers everywhere',
            'spaced pilcrow run without Verified/date/Editor marker survives',
        );
        assert.equal(
            paintedText(excerptSegments('Our editors say no screenshot yet for brand-new sites, which is fine')),
            'Our editors say no screenshot yet for brand-new sites, which is fine',
            '"no screenshot yet" into lowercase prose survives',
        );
        assert.equal(
            paintedText(excerptSegments('Readers added 12 votes and 3 comments in a single day')),
            'Readers added 12 votes and 3 comments in a single day',
            'prose numbers + "comments" without the +1 count-run form survives',
        );
        assert.equal(
            paintedText(excerptSegments('The final tally was +1 12 3 points after review')),
            'The final tally was +1 12 3 points after review',
            'trailing-count form needs the segment end; words after the digits survive',
        );
        assert.equal(
            paintedText(excerptSegments("The Editor's Pick section lists favourite tools every week")),
            "The Editor's Pick section lists favourite tools every week",
            '"Editor\'s Pick" into prose survives',
        );
        assert.equal(
            paintedText(
                excerptSegments('Detected by WhyKnot on 2026-12-10, the Visit website guide explains every scan'),
            ),
            'Detected by WhyKnot on 2026-12-10, the Visit website guide explains every scan',
            'detected-by prose without the measured chrome tail survives',
        );
        assert.equal(
            paintedText(excerptSegments('Visit website today for the full pricing table')),
            'Visit website today for the full pricing table',
            '"Visit website" + prose survives (maker tail needs initial/handle form at segment end)',
        );
        assert.equal(
            paintedText(excerptSegments('New by popular demand, the little studio returned')),
            'New by popular demand, the little studio returned',
            '"New by" into lowercase prose survives',
        );
        assert.equal(
            paintedText(excerptSegments('The Overall Perf score ranked highly this week')),
            'The Overall Perf score ranked highly this week',
            '"Overall Perf" with prose following survives',
        );
        assert.equal(
            paintedText(excerptSegments('Overall performance is strong on this little site')),
            'Overall performance is strong on this little site',
            '"Overall performance" is never the clipped "Perf" label',
        );
        assert.equal(
            paintedText(excerptSegments('@jayson ships weekly, verified by readers since 2026-12-10')),
            '@jayson ships weekly, verified by readers since 2026-12-10',
            'handle lead without the Verified · ISO chrome form survives',
        );
    });
});
