import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'

// REVERSE-ENGINEER §10 step 3 (11 Dec 2026), board-frame slice: a stat frame on the
// launch boards fed by the existing first-party GET /stats totals, and aligned dual
// counters. The week-window chip was static while the board window was trailing-7-days
// anchored on the newest launch (no honest close); decider ruling #6a (12 Dec 2026)
// re-anchored the week board on the wall-clock calendar week, so the pill is now a
// live 1s countdown to the real close — next Monday 00:00 UTC, rendered at build as
// data-target. Source guards, house pattern.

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

    it('reads GET /api/stats with no cache and a timeout, like /stats itself', () => {
        assert.match(frame, /fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/)
        assert.match(frame, /cache:\s*'no-store'/)
        assert.match(frame, /AbortSignal\.timeout\(10000\)/)
    })

    it('negative control: the suffix-less /stats path (J-21 production 404) fails', () => {
        // PUBLIC_API_BASE_URL is suffix-less (render.yaml) and the backend mounts
        // the stats router under /api, so `${base}/stats` 404s in production.
        // A fetcher with the bare path must fail this guard.
        const bare = 'await fetch(`${getApiBaseUrl()}/stats`, {'
        assert.doesNotMatch(frame, /fetch\(`\$\{getApiBaseUrl\(\)\}\/stats`/, 'frame must not fetch the bare /stats path')
        assert.strictEqual(/fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/.test(bare), false, 'the bare-path fixture fails the /api/stats pin')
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

    it('pending is honest (J-23): the error sentence can only appear from the catch, never during load', () => {
        // Slow-stub probe (6s delay, past the 3000ms BundleFallback tripwire):
        // alive flag set pre-DCL, skeleton visible + readat "Reading…" throughout
        // the pending window, error stays hidden until the fetch settles. The
        // tripwire checks the alive flag, not fetch progress, so a slow fetch
        // can never trip it. Pin that shape in source:
        const unhides = [...frame.matchAll(/error\.hidden\s*=\s*false/g)]
        assert.strictEqual(unhides.length, 1, 'exactly one place unhides the error sentence')
        const catchAt = frame.indexOf('} catch {')
        assert.ok(unhides[0].index > catchAt, 'the sole error unhide sits inside the catch (real failure / 10s timeout abort only)')
        assert.match(frame, /id="board-stats-error"[^>]*hidden/, 'error ships hidden')
        assert.match(frame, /id="board-stats-skeleton">\s*<KnotSkeleton/, 'skeleton ships visible for the pending window')
    })

    it('negative control: an error unhide outside the catch fails the pending check', () => {
        const fixture = "if (error) error.hidden = false;\n} catch { error.hidden = false }"
        const catchAt = fixture.indexOf('} catch {')
        const first = fixture.indexOf('error.hidden = false')
        assert.ok(first < catchAt, 'the fixture unhides during pending, so the J-23 pin above rejects it')
        assert.strictEqual((fixture.match(/error\.hidden\s*=\s*false/g) ?? []).length, 2, 'two unhides fail the exactly-one pin')
    })

    it('sparkline paints only from the served viewsByDay series, inside the success path (pick A)', () => {
        assert.match(frame, /id="board-stats-spark"/, 'sparkline host ships in the frame')
        assert.match(frame, /dailyViewsSeries\(body\.stats\.viewsByDay\)/, 'points come from the payload series')
        assert.match(frame, /aria-label="Daily page views, last 14 days"/, 'text alternative names the daily series honestly (no hourly claim)')
        const reveal = frame.indexOf('grid.hidden = false')
        const spark = frame.indexOf('dailyViewsSeries(body.stats.viewsByDay)')
        assert.ok(spark > -1 && spark > reveal, 'sparkline paints only after the grid reveals (success path, never pending/error)')
        assert.doesNotMatch(frame, /\[82, ?84, ?83/, 'no demo constants in the board frame')
    })

    it('negative control: a frame painting constants fails the series pin', () => {
        const fixture = `const pts = sparklinePoints([82, 84, 83, 87, 89, 91])`
        assert.doesNotMatch(fixture, /dailyViewsSeries\(body\.stats\.viewsByDay\)/)
    })

    it('holds the F15 hidden rule: grid display comes from a class the global rule beats', () => {
        assert.match(globalCss, /\[hidden\]\s*\{\s*display:\s*none !important;/, 'global [hidden] !important rule present')
        assert.match(rule(primitives, '.board-stats-grid'), /display:\s*grid/)
    })
})

describe('live week countdown to the real Monday close', () => {
    const pillAt = week.indexOf('week-window-pill')

    /**
     * True only when the page derives its countdown target from the calendar-week
     * helper at build AND renders the ticking span. A hardcoded future date would
     * count down to a lie once the week turns, so it must fail.
     */
    const hasRealCountdown = (source: string): boolean =>
        /nextWeekStart\(Date\.now\(\)\)/.test(source) &&
        /data-target=\{closeTarget\}/.test(source) &&
        source.includes('data-week-countdown')

    it('renders under the tabs only when the board has rows', () => {
        assert.ok(pillAt > -1, 'the chip markup exists on the week board')
        const before = week.slice(Math.max(0, pillAt - 300), pillAt)
        assert.match(before, /board\.length > 0/, 'chip is guarded on rows existing (no 1970 window)')
    })

    it('states the real close: Closes Monday, target rendered from nextWeekStart(Date.now())', () => {
        const scope = week.slice(Math.max(0, pillAt - 200), pillAt + 600)
        assert.match(scope, /Closes Monday/)
        assert.match(scope, /data-target=\{closeTarget\}/)
        assert.match(scope, /data-week-countdown/)
        assert.match(week, /const closeTarget = new Date\(nextWeekStart\(Date\.now\(\)\)\)\.toISOString\(\)/)
        assert.doesNotMatch(scope, /Trailing 7 days|newest launch/)
    })

    it('ticks every second with tabular numbers and stops at zero', () => {
        assert.match(week, /setInterval\(tick, 1000\)/)
        assert.match(week, /clearInterval\(/)
        const scope = week.slice(Math.max(0, pillAt - 200), pillAt + 600)
        assert.match(scope, /font-variant-numeric:\s*tabular-nums/, 'fixed-width digits so the tick cannot shift layout')
    })

    it('negative control: a hardcoded target date fails the real-countdown check', () => {
        const fixture = '<p class="week-window-pill">Closes Monday <span data-week-countdown data-target="2099-01-04T00:00:00.000Z">3d 00:00:00</span></p>'
        assert.strictEqual(hasRealCountdown(fixture), false, 'the fixture has a countdown look but no derived target')
        assert.strictEqual(hasRealCountdown(week), true, 'the real page derives its target from nextWeekStart(Date.now())')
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

describe('right rail (decider #10 option B): stacked below 1024, two-column at/above', () => {
    const layout = read('styles/components/layout.css')
    const rail = read('components/BoardRail.astro')

    const hasRailGrid = (source: string) =>
        /@media \(min-width:\s*1024px\)[\s\S]{0,400}\.board-layout\s*\{[^}]*grid-template-columns:/.test(source) &&
        /\.board-layout\s*\{[^}]*display:\s*grid/.test(source)

    it('pins the ≥1024px two-column grid with a single-column default (stacked)', () => {
        assert.strictEqual(hasRailGrid(layout), true, 'layout.css carries the rail grid + breakpoint')
    })

    it('today and week mount the rail after the rows (stacks below on narrow screens)', () => {
        for (const [name, page] of [['today', today], ['week', week]] as const) {
            assert.match(page, /<BoardRail[\s>]/, `${name} board mounts BoardRail`)
            const rowsAt = page.indexOf('<ol class="launch-rows"')
            const railAt = page.indexOf('<BoardRail')
            assert.ok(railAt > rowsAt, `${name}: rail markup follows the rows in DOM order`)
        }
    })

    it('winner card renders only when a winner exists (quiet-week NC at source level)', () => {
        assert.match(rail, /winner &&/, 'rail guards the winner card on a resolved winner')
        assert.doesNotMatch(rail, /King of the week/, 'no crown/gold treatment language (C3-taste)')
    })

    it('slot chips never claim open without a payload (honest unavailable path)', () => {
        assert.match(rail, /Availability unavailable/, 'failure copy exists and claims no open slots')
        assert.match(rail, /sponsorSlotAvailabilityLabel/, 'chip copy comes from the sponsor honesty helper')
        assert.doesNotMatch(rail, /open slots|spots open|available now/i, 'no invented availability copy')
    })

    it('negative control: single-column-only CSS fails the rail grid check', () => {
        const fixture = '.board-layout { display: grid; grid-template-columns: 1fr; }'
        assert.strictEqual(hasRailGrid(fixture), false)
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
