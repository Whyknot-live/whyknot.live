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
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PAGE = new URL('../pages/search/index.astro', import.meta.url)
const source = readFileSync(PAGE, 'utf8')

interface Segment {
    text: string
    mark: boolean
}

function loadExcerptSegments(pageSource: string): (raw: unknown) => Segment[] {
    const start = pageSource.indexOf('/* excerptSegments:start */')
    const end = pageSource.indexOf('/* excerptSegments:end */')
    assert.ok(start >= 0 && end > start, 'search page must keep the excerptSegments helper between its markers')
    const body = pageSource.slice(start, end)
    const fn = new Function(`${body}\nreturn excerptSegments;`)() as (raw: unknown) => Segment[]
    assert.equal(typeof fn, 'function', 'extracted excerptSegments must be a function')
    return fn
}

const excerptSegments = loadExcerptSegments(source)

/** What the reader sees, when segments are painted as text nodes / <mark>. */
function paintedText(segments: Segment[]): string {
    return segments.map((seg) => seg.text).join('')
}

function assertCleanPaint(segments: Segment[], label: string): void {
    const painted = paintedText(segments)
    assert.ok(!painted.includes('<mark>'), `${label}: painted output must not show literal <mark> text, saw: ${painted}`)
    assert.ok(!painted.includes('</mark>'), `${label}: painted output must not show a literal close-mark tag`)
    assert.ok(!/<\/?[a-zA-Z][\w-]*\b[^>]*>/.test(painted), `${label}: no tag-shaped text may be painted, saw: ${painted}`)
    assert.ok(!painted.includes('<script'), `${label}: no script tag text may be painted`)
    assert.ok(!painted.includes('alert('), `${label}: script content must not be painted`)
    assert.ok(!painted.includes('onerror'), `${label}: tag attributes must not be painted`)
}

/** The old behaviour, as a mutant: the whole excerpt as one text node. */
function mutantSegments(raw: unknown): Segment[] {
    return [{ text: String(raw ?? ''), mark: false }]
}

const HOSTILE = 'Acme <script>alert(1)</script> <b>bold</b> <img src=x onerror=alert(2)> <mark>Acme</mark> &amp; co'

describe('search excerpt segments (AUDIT-1213 B1)', () => {
    it('keeps <mark> as a highlight segment and drops every other tag', () => {
        const segments = excerptSegments(HOSTILE)
        assert.deepEqual(segments, [
            { text: 'Acme  bold  ', mark: false },
            { text: 'Acme', mark: true },
            { text: ' & co', mark: false },
        ])
        assertCleanPaint(segments, 'hostile excerpt')
    })

    it('never paints a literal tag or script content', () => {
        assert.equal(paintedText(excerptSegments(HOSTILE)), 'Acme  bold  Acme & co')
        assert.equal(
            paintedText(excerptSegments('<style>body{display:none}</style>Visible')),
            'Visible',
            'style content is dropped with its tag',
        )
        assert.equal(paintedText(excerptSegments('<img src=x onerror=alert(1)>Acme')), 'Acme')
    })

    it('fails the old textContent behaviour (negative control)', () => {
        assert.throws(() => assertCleanPaint(mutantSegments(HOSTILE), 'mutant'), /literal <mark>/)
    })

    it('tolerates mark variants Pagefind and hostile input can carry', () => {
        assert.deepEqual(excerptSegments('<MARK class="x">Acme</MARK> rocks'), [
            { text: 'Acme', mark: true },
            { text: ' rocks', mark: false },
        ])
        assert.deepEqual(excerptSegments('before <mark>Acme'), [
            { text: 'before ', mark: false },
            { text: 'Acme', mark: true },
        ])
        assert.deepEqual(excerptSegments('</mark>plain <b>bold</b>'), [{ text: 'plain bold', mark: false }])
    })

    it('keeps a lone "<" and plain text as text', () => {
        assert.deepEqual(excerptSegments('a < b and 50 > 40'), [{ text: 'a < b and 50 > 40', mark: false }])
        assert.deepEqual(excerptSegments(''), [])
        assert.deepEqual(excerptSegments(undefined), [])
        assert.deepEqual(excerptSegments(null), [])
    })

    it('decodes entities once, in text only', () => {
        assert.equal(paintedText(excerptSegments('Fish &amp; Chips &lt;3')), 'Fish & Chips <3')
        assert.equal(
            paintedText(excerptSegments('&amp;lt;')),
            '&lt;',
            'double-encoded input decodes once, never into live markup text',
        )
    })
})

describe('search page wiring pins (AUDIT-1213 B1)', () => {
    it('never assigns the raw excerpt to the DOM', () => {
        assert.doesNotMatch(
            source,
            /excerpt\.textContent\s*=\s*item\.excerpt/,
            'the SCR-37 defect: raw Pagefind excerpt assigned via textContent',
        )
        assert.doesNotMatch(source, /\.innerHTML\s*=[^;\n]*(excerpt|item\.)/, 'excerpt data must never be painted as HTML')
        assert.match(source, /excerptSegments\(item\.excerpt/, 'the row paints parsed segments')
        assert.match(source, /createTextNode\(seg\.text\)/, 'plain segments are text nodes')
        assert.match(source, /createElement\('mark'\)/, 'highlight segments are real <mark> elements')
    })

    it('gives each row a title, excerpt and meta line at readable sizes', () => {
        for (const cls of ['search-result-title', 'search-result-excerpt', 'search-result-meta']) {
            assert.match(source, new RegExp(`className = '${cls}'`), `row script must build .${cls}`)
        }
        assert.match(source, /\.search-result-title\s*\{[^}]*font-size:\s*var\(--text-lg\)/, 'title at --text-lg')
        assert.match(
            source,
            /\.search-result-excerpt\s*\{[^}]*font-size:\s*var\(--text-base\)[^}]*-webkit-line-clamp:\s*2/,
            'excerpt at --text-base, clamped to two lines (SCR-37 R4 deliberate update: one line truncated the deciding text on every row)',
        )
        assert.match(source, /\.search-result-meta\s*\{[^}]*font-family:\s*var\(--font-mono\)/, 'meta line in mono')
    })

    it('styles the kept highlight from existing tokens, so both themes carry it', () => {
        assert.match(
            source,
            /\.search-mark\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--color-accent-400\)/,
            'mark wash derived from the accent token (defined in light and dark)',
        )
        assert.match(source, /\.search-mark\s*\{[^}]*color:\s*inherit/, 'mark text keeps the row text colour')
    })
})

describe('search excerpts R5: spaced badge joins + measured non-pilcrow chrome (rescore4 corpus)', () => {
    const marksOf = (segments: Segment[]) => segments.filter((seg) => seg.mark).map((seg) => seg.text)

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
            raw: 'editors\' highest recommendation. Written by editor Bar: 90+ overall score A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on',
            painted:
                'editors\' highest recommendation. Written by editor Bar: 90+ overall score A acme.test Acme Studio. A tiny studio site for makers who ship on',
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: 'WhyKnot. Stack detection is heuristic; confidence is shown per profile. A <mark>acme.test</mark> Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on',
            painted:
                'WhyKnot. Stack detection is heuristic; confidence is shown per profile. A acme.test Acme Studio. A tiny studio site for makers who ship on',
            marks: ['acme.test', 'Acme'],
        },
        {
            raw: 'the web was fun. All picks A No screenshot yet Editor\'s Pick Verified · 2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers who ship on weekends. Overall Perf PulseboardBoards',
            painted: 'the web was fun. All picks A Acme Studio. A tiny studio site for makers who ship on weekends.',
            marks: ['Acme'],
        },
        {
            raw: 'backers faster than any launch this week. +1 30 6 comments 2 New by jayson <mark>Acme</mark> Studio. A tiny studio site for makers who ship on weekends. +1 12 3',
            painted: 'backers faster than any launch this week. Acme Studio. A tiny studio site for makers who ship on weekends.',
            marks: ['Acme'],
        },
    ]

    it('paints the rescore4 corpus rows with no badge run or measured chrome left', () => {
        for (const row of CORPUS) {
            const segments = excerptSegments(row.raw)
            assert.equal(paintedText(segments), row.painted, `corpus paint for: ${row.raw.slice(0, 60)}…`)
            assert.deepEqual(marksOf(segments), row.marks, 'marks intact on corpus rows')
            assert.ok(!/Verified\s*·\s*\d{4}-\d{2}-\d{2}/.test(row.painted), 'expectation itself carries no badge run')
        }
    })

    it('strips spaced joins at the lead and mid-window, tight joins still stripped', () => {
        assert.equal(
            paintedText(excerptSegments('Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio')),
            'Acme Studio',
            'leading spaced badge run',
        )
        assert.equal(
            paintedText(excerptSegments('…A acme.test Website · Design · Verified · 2026-12-10 <mark>Acme</mark> Studio')),
            '…A acme.test Acme Studio',
            'mid-window spaced badge run',
        )
        assert.equal(
            paintedText(excerptSegments('…A acme.test Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio')),
            '…A acme.test Acme Studio',
            'tight join still stripped (R4 behaviour kept)',
        )
        assert.equal(
            paintedText(excerptSegments('Editor\'s Pick Verified · 2026-12-10 <mark>Acme</mark> Studio')),
            'Acme Studio',
            'leading Editor\'s Pick + spaced Verified run',
        )
    })

    it('keeps genuine prose survivors: spaced verified/date prose, marker-free pilcrow runs, chrome words in sentences', () => {
        assert.equal(
            paintedText(excerptSegments('Independent checks <mark>verified</mark> this studio on 2026-12-10 and rated it highly')),
            'Independent checks verified this studio on 2026-12-10 and rated it highly',
            'spaced "verified" + bare ISO date in prose is content (no pilcrow join)',
        )
        assert.equal(
            paintedText(excerptSegments('Filed under Picks · Design · Illustration for <mark>makers</mark> everywhere')),
            'Filed under Picks · Design · Illustration for makers everywhere',
            'spaced pilcrow run without Verified/date/Editor marker survives',
        )
        assert.equal(
            paintedText(excerptSegments('Our editors say no screenshot yet for brand-new sites, which is fine')),
            'Our editors say no screenshot yet for brand-new sites, which is fine',
            '"no screenshot yet" into lowercase prose survives',
        )
        assert.equal(
            paintedText(excerptSegments('Readers added 12 votes and 3 comments in a single day')),
            'Readers added 12 votes and 3 comments in a single day',
            'prose numbers + "comments" without the +1 count-run form survives',
        )
        assert.equal(
            paintedText(excerptSegments('The final tally was +1 12 3 points after review')),
            'The final tally was +1 12 3 points after review',
            'trailing-count form needs the segment end; words after the digits survive',
        )
        assert.equal(
            paintedText(excerptSegments('The Editor\'s Pick section lists favourite tools every week')),
            'The Editor\'s Pick section lists favourite tools every week',
            '"Editor\'s Pick" into prose survives',
        )
        assert.equal(
            paintedText(excerptSegments('Detected by WhyKnot on 2026-12-10, the Visit website guide explains every scan')),
            'Detected by WhyKnot on 2026-12-10, the Visit website guide explains every scan',
            'detected-by prose without the measured chrome tail survives',
        )
        assert.equal(
            paintedText(excerptSegments('Visit website today for the full pricing table')),
            'Visit website today for the full pricing table',
            '"Visit website" + prose survives (maker tail needs initial/handle form at segment end)',
        )
        assert.equal(
            paintedText(excerptSegments('New by popular demand, the little studio returned')),
            'New by popular demand, the little studio returned',
            '"New by" into lowercase prose survives',
        )
        assert.equal(
            paintedText(excerptSegments('The Overall Perf score ranked highly this week')),
            'The Overall Perf score ranked highly this week',
            '"Overall Perf" with prose following survives',
        )
        assert.equal(
            paintedText(excerptSegments('Overall performance is strong on this little site')),
            'Overall performance is strong on this little site',
            '"Overall performance" is never the clipped "Perf" label',
        )
        assert.equal(
            paintedText(excerptSegments('@jayson ships weekly, verified by readers since 2026-12-10')),
            '@jayson ships weekly, verified by readers since 2026-12-10',
            'handle lead without the Verified · ISO chrome form survives',
        )
    })
})

// Joined from fix-r4-final2.test.ts
;(() => {
/**
 * AUDIT-1213 step-6 confirmation round 4 — final two screens (SCR-37, SCR-41):
 * source `screen-audits/rescore3-partB.md`.
 *
 * - SCR-37 search excerpts (5/10): measured page chrome now lands MID-window
 *   ("…A acme.test Website·Design·Verified·2026-12-10 Acme Studio. A tiny
 *   studio site…", rows 5–12) where the R3 leading-segment strip never
 *   reaches, and every excerpt is clamped to one line. The strip must
 *   remove measured chrome segments (badge runs carrying Verified / an ISO
 *   date / Editor's Pick, screenshot-placeholder phrases, "New <date>"
 *   stamps) wherever they occur in a plain segment — marks untouched —
 *   while genuine sentences containing those words survive. Excerpts clamp
 *   to two lines; titles still never truncate. The home row's meta line was
 *   a bare "/" — the root path takes an honest data-derived label instead.
 * - SCR-41 newsletter archive (5/10): the R3 centred 36rem column is the
 *   designed single-issue state and leaves ~55% of the width void, with the
 *   heading on a different edge. With exactly one issue the card becomes a
 *   full-width feature (existing fields only), subscribe aligns to the same
 *   container edge as heading and card; multi-issue grid unchanged. The
 *   "Read issue" link used --color-accent-600 in both themes (2.31:1 on the
 *   dark surface, computed below); it takes a dark twin passing >= 4.5:1.
 *
 * RED first per seam; negative controls mimic the R3 behaviour and must
 * fail the same assertions.
 */

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

const search = read('pages/search/index.astro')
const newsletterIndex = read('pages/newsletter/index.astro')
const tokens = read('styles/tokens.css')

interface Segment {
    text: string
    mark: boolean
}

function loadExcerptSegments(pageSource: string): (raw: unknown) => Segment[] {
    const start = pageSource.indexOf('/* excerptSegments:start */')
    const end = pageSource.indexOf('/* excerptSegments:end */')
    assert.ok(start >= 0 && end > start, 'search page must keep the excerptSegments helper between its markers')
    const body = pageSource.slice(start, end)
    const fn = new Function(`${body}\nreturn excerptSegments;`)() as (raw: unknown) => Segment[]
    assert.equal(typeof fn, 'function', 'extracted excerptSegments must be a function')
    return fn
}

const excerptSegments = loadExcerptSegments(search)
const painted = (segments: Segment[]) => segments.map((seg) => seg.text).join('')
const marks = (segments: Segment[]) => segments.filter((seg) => seg.mark).map((seg) => seg.text)

describe('SCR-37 search: measured chrome stripped mid-window, marks preserved', () => {
    it('strips the auditor rows-5–12 badge run mid-window before the marked match', () => {
        // rescore3 frame text: "…A acme.test Website·Design·Verified·2026-12-10 Acme Studio. A tiny studio site…"
        const segments = excerptSegments('…A acme.test Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers')
        assert.equal(painted(segments), '…A acme.test Acme Studio. A tiny studio site for makers')
        assert.deepEqual(marks(segments), ['Acme'], 'the matched word stays a mark segment')
    })

    it('strips a badge run in the trailing plain segment after genuine prose and a mark', () => {
        const segments = excerptSegments('A tiny <mark>studio</mark> site. Website·Design·Verified·2026-12-10 Acme Studio reopens')
        assert.equal(painted(segments), 'A tiny studio site. Acme Studio reopens')
        assert.deepEqual(marks(segments), ['studio'])
    })

    it('strips placeholder phrases and "New <date>" stamps mid-window in chain', () => {
        assert.equal(
            painted(excerptSegments('Our board this week. No screenshot captured yet <mark>Acme</mark> Studio joins the list')),
            'Our board this week. Acme Studio joins the list',
            'full placeholder phrase before the mark is tile chrome, not prose',
        )
        assert.equal(
            painted(excerptSegments('…week No screenshot captured yet Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio')),
            '…week Acme Studio',
            'placeholder phrase + badge run chained mid-window both go',
        )
        assert.equal(
            painted(excerptSegments('previous card ends here captured yet New Dec 13, 2026 <mark>Acme</mark> Studio')),
            'previous card ends here Acme Studio',
            'placeholder tail + dated stamp before the next card name go mid-window',
        )
    })

    it('never touches mark segments, even when the mark itself is a chrome word', () => {
        const segments = excerptSegments('<mark>Verified</mark> picks updated weekly on our board')
        assert.equal(painted(segments), 'Verified picks updated weekly on our board')
        assert.deepEqual(marks(segments), ['Verified'], 'a genuine matched word stays painted as a mark')
    })

    it('leaves genuine sentences containing the chrome words untouched mid-excerpt', () => {
        assert.equal(
            painted(excerptSegments('Independent checks <mark>verified</mark> this studio on 2026-12-10 and rated it highly')),
            'Independent checks verified this studio on 2026-12-10 and rated it highly',
            'spaced "verified" + a bare ISO date in prose is content, not a badge run',
        )
        assert.equal(
            painted(excerptSegments('Our editors say no screenshot yet for brand-new sites, which is fine')),
            'Our editors say no screenshot yet for brand-new sites, which is fine',
            '"no screenshot yet" continuing into lowercase prose is a genuine sentence',
        )
        assert.equal(
            painted(excerptSegments('The preview was captured yet the colours still felt flat to us')),
            'The preview was captured yet the colours still felt flat to us',
            '"captured yet" continuing into lowercase prose survives',
        )
        assert.equal(
            painted(excerptSegments('Filed under Picks·Design·Illustration for <mark>makers</mark> everywhere')),
            'Filed under Picks·Design·Illustration for makers everywhere',
            'a pilcrow run without Verified/date/Editor marker is content',
        )
    })

    it('keeps the R3 genuine-start pins green (capital-Yet, New-without-date, yet later)', () => {
        assert.equal(painted(excerptSegments('Yet another <mark>launch</mark> ships weekly')), 'Yet another launch ships weekly')
        assert.equal(painted(excerptSegments('New tools for <mark>makers</mark> who ship')), 'New tools for makers who ship')
        assert.equal(painted(excerptSegments('Acme <mark>Studio</mark> yet again wins the week')), 'Acme Studio yet again wins the week')
    })

    it('negative control: the R3 leading-only strip leaves the mid-window run painted', () => {
        const r3Leads = [/^skip to main content\b[.\s…·—-]*/i, /^main content\b[.\s…·—-]*/i, /^content\s+/]
        const stripR3 = (text: string) => {
            let out = text
            for (const lead of r3Leads) out = out.replace(lead, '')
            const run = /^[\p{L}0-9][\p{L}0-9'’-]*(?:·[\p{L}0-9][\p{L}0-9'’-]*)+[.\s]*/u.exec(out)
            if (run && /\bVerified\b|\d{4}-\d{2}-\d{2}/.test(run[0])) out = out.slice(run[0].length)
            return out
        }
        const midWindow = '…A acme.test Website·Design·Verified·2026-12-10 Acme Studio'
        assert.ok(stripR3(midWindow).includes('Website·Design·Verified'), 'R3 strip leaves the mid-window run (the defect)')
        assert.ok(!painted(excerptSegments(`${midWindow.replace('Acme', '<mark>Acme</mark>')}`)).includes('Verified·2026'))
    })
})

describe('SCR-37 search: two-line excerpts, root-path meta label', () => {
    it('clamps excerpts to two lines so the deciding text survives', () => {
        assert.match(
            search,
            /\.search-result-excerpt\s*\{[^}]*-webkit-line-clamp:\s*2/,
            'excerpt clamp is two lines (SCR-37 R4 deliberate update of the R3/B1 one-line pin)',
        )
        assert.doesNotMatch(
            search,
            /\.search-result-excerpt\s*\{[^}]*-webkit-line-clamp:\s*1[;\s}]/,
            'the one-line clamp truncating every result is gone',
        )
    })

    it('never clamps the title (names still cannot truncate)', () => {
        const titleRule = /\.search-result-title\s*\{[^}]*\}/.exec(search)?.[0] ?? ''
        assert.ok(titleRule.length > 0, 'title rule present')
        assert.ok(!titleRule.includes('line-clamp'), 'title rule carries no clamp')
    })

    it('gives the root path an honest meta label instead of a bare "/"', () => {
        assert.match(
            search,
            /meta\.textContent\s*=\s*item\.url === '\/' \? 'Home · \/' : item\.url/,
            'root path meta is labelled from the path itself (never an invented title); other rows keep their URL',
        )
        assert.doesNotMatch(search, /meta\.textContent = item\.url;/, 'bare URL assignment paints "/" for the home row')
    })
})

describe('SCR-41 newsletter archive: single issue is a full-width feature, one edge', () => {
    it('drops the centred 36rem column and the centred subscribe block at count=1', () => {
        assert.doesNotMatch(newsletterIndex, /max-width:\s*36rem/, 'the capped centred column (the designed void) is gone')
        assert.doesNotMatch(newsletterIndex, /margin-inline:\s*auto/, 'nothing centres inside the container, so heading, card and subscribe share the container edge')
    })

    it('renders the one issue as a full-width feature card laid out across', () => {
        assert.match(newsletterIndex, /issues\.length === 1/, 'single-issue branch stays explicit')
        assert.match(newsletterIndex, /newsletter-feature-card/, 'the single card carries the feature treatment')
        assert.match(
            newsletterIndex,
            /\.newsletter-feature-card\s*\{[^}]*flex-direction:\s*row/,
            'feature card lays meta/intro across against the Read issue link (existing fields only)',
        )
    })

    it('keeps the multi-issue grid and subscribe branch unchanged', () => {
        assert.match(newsletterIndex, /data-cols=\{issues\.length === 1 \? '1' : '2'\}/, 'multi-issue columns still follow the count')
        assert.match(newsletterIndex, /style="margin-top: var\(--space-8\); max-width: 440px"/, 'subscribe block keeps its measure on the shared container edge (multi-issue unchanged)')
        assert.match(newsletterIndex, /issue\.intro/, 'the issue intro (its own content) still renders')
    })

    it('keeps heading, card and subscribe on one alignment edge at count=1', () => {
        const headingAt = newsletterIndex.indexOf('<SectionHeader')
        const seamAt = newsletterIndex.indexOf('issues.length === 1')
        assert.ok(headingAt >= 0 && seamAt > headingAt, 'heading block sits at the container edge before the archive seam')
        const subscribeAt = newsletterIndex.indexOf('id="subscribe"')
        const subscribeStyle = newsletterIndex.slice(Math.max(0, subscribeAt - 200), subscribeAt)
        assert.match(subscribeStyle, /style="margin-top: var\(--space-8\); max-width: 440px"/, 'subscribe keeps its top gap at count=1')
        assert.ok(!subscribeStyle.includes('margin-inline'), 'single-issue subscribe is not centred off the shared edge')
    })
})

describe('SCR-41 newsletter archive: Read issue link contrast, computed from tokens', () => {
    const tokenIn = (scope: string, name: string) => {
        const m = new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`).exec(scope)
        assert.ok(m, `${name} must be a plain hex token in scope`)
        return m[1]
    }
    const luminance = (hex: string) => {
        const rgb = [0, 2, 4].map((i) => {
            const c = parseInt(hex.slice(i + 1, i + 3), 16) / 255
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
        })
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    }
    const contrast = (a: string, b: string) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
        return (hi + 0.05) / (lo + 0.05)
    }

    const darkAt = tokens.indexOf(':root[data-theme=dark]')
    assert.ok(darkAt > 0, 'dark token scope present')
    const lightScope = tokens.slice(0, darkAt)
    const darkScope = tokens.slice(darkAt, darkAt + 4000)

    it('light accent-600 on the card surface passes 4.5:1 (unchanged)', () => {
        const ratio = contrast(tokenIn(lightScope, '--color-accent-600'), tokenIn(lightScope, '--color-surface'))
        assert.ok(ratio >= 4.5, `light Read issue link contrast ${ratio.toFixed(2)}:1 must pass 4.5:1`)
    })

    it('dark twin accent-400 on the dark card surface passes 4.5:1, computed', () => {
        // The accent scale is defined once in :root (tokens.css:9-12) and shared
        // by both themes; only the surface is redefined in the dark scope.
        const twin = tokenIn(lightScope, '--color-accent-400')
        const surface = tokenIn(darkScope, '--color-surface')
        const ratio = contrast(twin, surface)
        assert.ok(ratio >= 4.5, `dark Read issue link contrast ${ratio.toFixed(2)}:1 must pass 4.5:1`)
        const old = contrast(tokenIn(lightScope, '--color-accent-600'), surface)
        assert.ok(old < 4.5, `negative control: accent-600 on the dark surface is ${old.toFixed(2)}:1 (the R3 defect)`)
    })

    it('wires the dark twin on the link itself, not a token fork', () => {
        assert.match(
            newsletterIndex,
            /\[data-theme="dark"\][^{]*\.card-read-link\s*\{[^}]*color:\s*var\(--color-accent-400\)/,
            'dark theme lifts the Read issue link to the accent-400 twin',
        )
        assert.match(
            newsletterIndex,
            /\.card-read-link\s*\{[^}]*color:\s*var\(--color-accent-600/,
            'light link colour is unchanged',
        )
    })
})
})()

// Joined from fix-r2-newsletter.test.ts
;(() => {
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

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

const search = read('pages/search/index.astro')
const screenerCss = read('styles/components/screener.css')
const report = read('pages/screener/report/[id].astro')
const newsletterIndex = read('pages/newsletter/index.astro')
const newsletterSlug = read('pages/newsletter/[slug].astro')
const failure = read('pages/payment/failure.astro')

interface Segment {
    text: string
    mark: boolean
}

function loadExcerptSegments(pageSource: string): (raw: unknown) => Segment[] {
    const start = pageSource.indexOf('/* excerptSegments:start */')
    const end = pageSource.indexOf('/* excerptSegments:end */')
    assert.ok(start >= 0 && end > start, 'search page must keep the excerptSegments helper between its markers')
    const body = pageSource.slice(start, end)
    const fn = new Function(`${body}\nreturn excerptSegments;`)() as (raw: unknown) => Segment[]
    assert.equal(typeof fn, 'function', 'extracted excerptSegments must be a function')
    return fn
}

const excerptSegments = loadExcerptSegments(search)
const painted = (segments: Segment[]) => segments.map((seg) => seg.text).join('')

describe('SCR-37 search: honest count and showing line', () => {
    it('announces showing N of M when the cap hides further results', () => {
        assert.match(search, /Showing \$\{/, 'status line must carry a Showing cue')
        assert.match(search, /of \$\{total\} results/, 'the cue names the full Pagefind total')
        assert.match(search, /slice\(0, 12\)/, 'the 12-row cap stays (the cue makes it honest)')
    })

    it('negative control: the old bare total fails the showing check', () => {
        const oldLine = '`${answer.results.length} result${answer.results.length === 1 ? \'\' : \'s\'} for “${query}”.`'
        assert.ok(!/Showing \$\{/.test(oldLine), 'the pre-fix status line carries no showing cue')
    })

    it('disambiguates duplicate titles with the real URL from the data', () => {
        // R3 deliberate change (SCR-37 final re-score): R2 suffixed the URL
        // into colliding titles AND printed it in the meta line — the URL
        // twice per row. It now prints once, in the meta line; the title
        // stays plain. The meta-line pin below carries the disambiguation.
        assert.match(search, /meta\?\.title \?\? entry\.url/, 'title comes from meta.title or the URL, never invented')
        assert.match(search, /name\.textContent = baseTitle/, 'title paints plain (no URL suffix)')
        assert.doesNotMatch(search, /— \$\{item\.url\}/, 'no title suffix duplicates the meta-line URL')
    })

    it('keeps the mono URL line under every row', () => {
        assert.match(search, /meta\.textContent = item\.url/, 'meta line paints item.url')
    })

    it('does not leave the Query label at the pale muted role', () => {
        assert.match(
            search,
            /\.filter-bar \.filter-label\s*\{[^}]*color:\s*var\(--color-text\)/,
            'Query label strengthened to the text role on this page',
        )
    })
})

describe('SCR-37 search: excerpt chrome strip', () => {
    it('strips a leading skip-link phrase and keeps the highlight', () => {
        const segments = excerptSegments('Skip to main content Acme <mark>Studio</mark> wins the week')
        assert.equal(painted(segments), 'Acme Studio wins the week')
        assert.deepEqual(
            segments.filter((seg) => seg.mark).map((seg) => seg.text),
            ['Studio'],
            'the matched word stays a mark segment',
        )
    })

    it('strips a mid-phrase window tail of the skip-link text', () => {
        // Measured in the capture build: the window opened after "Skip to",
        // leaving "main content Launch board…" leading the excerpt.
        const segments = excerptSegments('main content Launch board <mark>Today</mark> launches')
        assert.equal(painted(segments), 'Launch board Today launches')
    })

    it('strips a bare lowercase "content" window cut', () => {
        const segments = excerptSegments('content Makers Submit a <mark>launch</mark>')
        assert.equal(painted(segments), 'Makers Submit a launch')
        assert.equal(
            painted(excerptSegments('Content management for makers')),
            'Content management for makers',
            'a capitalised opening word is real content and stays',
        )
    })

    it('strips the cookie-settings boilerplate when it leads an excerpt', () => {
        const raw =
            'Cookie and storage settings. No analytics or advertising tracking is enabled. Acme <mark>Studio</mark> launches'
        assert.ok(!painted(excerptSegments(raw)).includes('Cookie and storage settings'), 'chrome copy must not paint')
        assert.ok(painted(excerptSegments(raw)).includes('Acme'), 'real content after the chrome survives')
        assert.equal(
            painted(excerptSegments('Cookie and storage settings. No cookies and no advertising. <mark>Acme</mark> launches')),
            'Acme launches',
        )
    })

    it('leaves ordinary leading content words untouched', () => {
        assert.equal(painted(excerptSegments('Acme <mark>Studio</mark> launches weekly')), 'Acme Studio launches weekly')
    })
})

describe('SCR-40 screener report: breadcrumb clearance and unbroken domain', () => {
    it('spaces the report shell clear of the breadcrumb', () => {
        assert.match(
            screenerCss,
            /\.breadcrumbs \+ \.report-shell\s*\{[^}]*margin-top:\s*var\(--space-4\)/,
            'sibling step between breadcrumb and report card',
        )
    })

    it('negative control: the card-only sibling rule does not clear the report shell', () => {
        const onlyCard = '.breadcrumbs + .card { margin-top: var(--space-4); }'
        assert.ok(!/\.breadcrumbs \+ \.report-shell/.test(onlyCard), 'report-shell needs its own sibling rule')
    })

    it('lets the main header cell claim width before the ring squeezes it', () => {
        assert.match(screenerCss, /\.report-header-main\s*\{[^}]*flex:\s*1 1/, 'main cell flexes with a basis')
    })

    it('breaks the domain and URL only as a last resort, never mid-word by default', () => {
        const title = screenerCss.match(/\.report-title\s*\{([^}]*)\}/)?.[1] ?? ''
        assert.ok(!/word-break:\s*break-(word|all)/.test(title), 'title must not default to mid-word breaks')
        assert.match(title, /overflow-wrap:\s*anywhere/, 'title keeps a last-resort wrap control')
        const url = screenerCss.match(/\.report-url\s*\{([^}]*)\}/)?.[1] ?? ''
        assert.ok(!/word-break:\s*break-all/.test(url), 'URL must not break at every glyph')
        assert.match(url, /overflow-wrap:\s*anywhere/, 'URL keeps a last-resort wrap control')
    })

    it('gives long security-header names a wrap control inside their grid cell', () => {
        const name = screenerCss.match(/\.report-header-name\s*\{([^}]*)\}/)?.[1] ?? ''
        assert.match(name, /min-width:\s*0/, 'header name may shrink inside its cell')
        assert.match(name, /overflow-wrap:\s*anywhere/, 'header name wraps instead of breaking the grid')
    })

    it('gives the empty state a companion route beside the one button', () => {
        const emptyAt = report.indexOf('id="report-empty"')
        const region = report.slice(emptyAt, report.indexOf('id="report-unavailable"'))
        assert.match(region, /href="\/discover\/"|href="\/trending\/"|href="\/"/, 'empty state offers a companion way onward')
    })
})

describe('SCR-41/42 newsletter: one alignment system, columns follow count', () => {
    it('archive grid columns follow the issue count', () => {
        assert.match(newsletterIndex, /data-cols=\{[^}]*issues\.length/, 'grid cols derive from the issue count')
    })

    it('archive cards humanize their date instead of printing raw ISO', () => {
        assert.match(newsletterIndex, /import TimeStamp/, 'archive reuses the shared TimeStamp')
        assert.ok(!newsletterIndex.includes('>{issue.date}<'), 'raw ISO date text must not paint on the card')
    })

    it('archive subscribe block shares the left edge within a capped wrapper', () => {
        assert.match(newsletterIndex, /max-width:\s*440px/, 'subscribe wrapper caps at the form width')
    })

    it('issue subscribe block shares the left edge within a capped wrapper', () => {
        assert.match(newsletterSlug, /max-width:\s*440px/, 'issue subscribe wrapper caps at the form width')
    })

    it('deal cards size to content instead of stretching equal-height', () => {
        const dealsAt = newsletterSlug.indexOf('id="issue-deals"')
        const region = newsletterSlug.slice(dealsAt, newsletterSlug.indexOf('id="issue-underdog"'))
        assert.match(region, /align-items:\s*start/, 'deals grid must not stretch cards to one height')
    })
})

describe('SCR-50 payment failure: verify variant paints at runtime', () => {
    it('never reads the reason at build time on the static build', () => {
        assert.ok(!/Astro\.url\.searchParams\.get\('reason'\)/.test(failure), 'build-time read is the dead-variant defect')
    })

    it('reads the reason from the live URL like the success page pattern', () => {
        assert.match(failure, /new URLSearchParams\(window\.location\.search\)\.get\('reason'\)/, 'runtime param read')
        assert.match(failure, /We could not verify the payment signature/, 'verify copy present for the runtime swap')
        assert.match(failure, /\.section-description/, 'swap targets the rendered description')
    })

    it('server-renders the cancelled default so no-JS still reads correctly', () => {
        assert.match(failure, /Checkout was closed before completion\. No charge was made\./, 'default copy stays in the HTML')
    })

    it('carries what-to-do-next guidance built from the existing copy', () => {
        assert.match(failure, /Try again from pricing/, 'retry step present')
        assert.match(failure, /contact support with your payment ID/, 'payment-ID step present')
    })
})
})()
