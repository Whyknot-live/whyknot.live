import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'

// REVERSE-ENGINEER §10 step 3 (11 Dec 2026), board-frame slice: a stat frame on the
// launch boards fed by the existing first-party GET /stats totals, an honest static
// week-window chip stating the board's real anchor, and aligned dual counters.
// The live week countdown is NOT built (the board window is trailing-7-days anchored
// on the newest launch — launch-boards.ts CLOCKS — so there is no honest close to
// count to; that sub-slice is ASKING in the lane books). Source guards, house pattern.

const root = new URL('../', import.meta.url)
const read = (rel: string) => (existsSync(new URL(rel, root)) ? readFileSync(new URL(rel, root), 'utf8') : '')

const frame = read('components/BoardStatFrame.astro')
const today = read('pages/launches/index.astro')
const week = read('pages/launches/week.astro')
const primitives = read('styles/components/primitives.css')
const globalCss = read('styles/global.css')

const rule = (source: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`))
    assert.ok(match, `${selector} rule exists`)
    return match![1]
}

describe('board stat frame (§10 step 3)', () => {
    it('exists and renders exactly once on the today and week boards', () => {
        assert.ok(frame.length > 0, 'BoardStatFrame.astro exists')
        for (const [name, page] of [['today', today], ['week', week]] as const) {
            assert.match(page, /import BoardStatFrame from/, `${name} board imports the frame`)
            assert.strictEqual((page.match(/<BoardStatFrame \/>/g) ?? []).length, 1, `${name} board renders the frame once`)
        }
    })

    it('ships hidden grid + hidden error, a status read-at line and a noscript note', () => {
        assert.match(frame, /class="board-stats-grid" id="board-stats-grid" hidden/)
        assert.match(frame, /id="board-stats-error"[^>]*hidden/)
        assert.match(frame, /id="board-stats-error"[^>]*role="status"/, 'error sentence carries its own live region')
        assert.match(frame, /id="board-stats-readat"[^>]*role="status"/)
        assert.match(frame, /<noscript>/)
    })

    it('labels the figures as site totals with the three board counts, read not written', () => {
        assert.match(frame, /Site totals/)
        for (const key of ['launches', 'votes', 'views']) {
            assert.match(frame, new RegExp(`data-board-stat="${key}">(\\s*—\\s*<)`), `${key} cell ships a dash, filled by script`)
        }
        assert.match(frame, /Launches live/)
        assert.match(frame, /Maker votes cast/)
        assert.match(frame, /Page views/)
        assert.match(frame, /href="\/stats"/, 'the full figures live on /stats')
        assert.strictEqual(/this week/i.test(frame), false, 'lifetime totals never claim to be week totals')
    })

    it('reads GET /stats with no cache and a timeout, like /stats itself', () => {
        assert.match(frame, /fetch\(`\$\{getApiBaseUrl\(\)\}\/stats`/)
        assert.match(frame, /cache:\s*'no-store'/)
        assert.match(frame, /AbortSignal\.timeout\(10000\)/)
    })

    it('paints nothing until every displayed figure is a readable count', () => {
        const gate = frame.indexOf('isReadableCount(stats[key])')
        const paint = frame.indexOf('formatCount(stats[key])')
        const reveal = frame.indexOf('grid.hidden = false')
        assert.ok(gate > -1, 'the readability gate exists')
        assert.ok(paint > gate, 'counts are formatted only after the gate')
        assert.ok(reveal > paint, 'the grid is revealed only after every cell is painted')
        assert.match(frame, /keys\.every\(\(key\) => isReadableCount\(stats\[key\]\)\)/, 'every shown figure gates the paint (not some)')
        assert.match(frame, /const keys = \['launches', 'votes', 'views'\] as const/)
    })

    it('fails honestly: error sentence, no fallback zeros, grid stays hidden', () => {
        const caught = frame.slice(frame.indexOf('} catch {'))
        assert.ok(caught.length > 0, 'a catch branch exists')
        assert.match(caught, /error\.hidden = false/)
        assert.match(caught, /readAt\.textContent = ''/)
        assert.doesNotMatch(caught, /\|\|\s*0/, 'no || 0 fallback in the catch')
        assert.doesNotMatch(caught, /textContent\s*=\s*['"](?:0|—|–|-)/, 'catch assigns no zero/dash figure')
        assert.doesNotMatch(frame, /\?\?\s*0/, 'no invented zero fallback anywhere')
    })

    it('holds the F15 hidden rule: grid display comes from a class the global rule beats', () => {
        assert.match(globalCss, /\[hidden\]\s*\{\s*display:\s*none !important;/, 'global [hidden] !important rule present')
        assert.match(rule(primitives, '.board-stats-grid'), /display:\s*grid/)
    })
})

describe('honest week-window chip, no fake countdown', () => {
    const pillAt = week.indexOf('week-window-pill')

    it('renders under the tabs only when the board has rows', () => {
        assert.ok(pillAt > -1, 'the chip markup exists on the week board')
        const before = week.slice(Math.max(0, pillAt - 300), pillAt)
        assert.match(before, /board\.length > 0/, 'chip is guarded on rows existing (no 1970 window)')
    })

    it('states the real anchor: trailing 7 days ending on the newest launch', () => {
        const scope = week.slice(Math.max(0, pillAt - 200), pillAt + 400)
        assert.match(scope, /Trailing 7 days/)
        assert.match(scope, /newest launch/)
    })

    it('promises no close: no countdown, Monday, closing or time-left wording', () => {
        const scope = week.slice(Math.max(0, pillAt - 200), pillAt + 400)
        assert.doesNotMatch(scope, /data-countdown|closes|closing|Monday|days? left|time-left/i)
        assert.doesNotMatch(week, /closes|days left|countdown|ends Monday/i, 'no countdown-promise wording anywhere on the week board')
        assert.doesNotMatch(week, /data-countdown/, 'the week board gains no countdown timer')
    })
})

describe('dual counters align down the board', () => {
    it('comments counter is an at-least-7rem tabular column', () => {
        const comments = rule(primitives, '.launch-comments')
        assert.match(comments, /min-width:\s*7rem/)
        assert.match(comments, /font-variant-numeric:\s*tabular-nums/)
        assert.match(comments, /var\(--font-mono\)/)
    })

    it('keeps the stats group right-aligned at row end', () => {
        assert.match(rule(primitives, '.launch-row-stats'), /justify-content:\s*flex-end/)
    })
})

describe('no invented availability on the boards', () => {
    it('no sponsor-availability read or open-slot claim is added', () => {
        for (const [name, src] of [['frame', frame], ['today', today], ['week', week]] as const) {
            assert.doesNotMatch(src, /sponsor\/availability/, `${name}: slot availability is not read on the board`)
            assert.doesNotMatch(src, /open slots|spots open|available now/i, `${name}: no open-slot copy claims availability`)
        }
    })
})
