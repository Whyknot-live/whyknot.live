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
