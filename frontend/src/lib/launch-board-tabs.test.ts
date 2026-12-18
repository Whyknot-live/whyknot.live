/**
 * One launch-board tab bar for all six boards (review F9, 6 Dec 2026).
 *
 * /launches/month listed only four destinations (Today, This week, Month,
 * Rising) while index, week and rising listed six, so a reader on the month
 * board - the board a week's reader lands on next - could not leave for
 * Upcoming, and had to go back to Today first; Winners was already reachable
 * from the page's own "Past winners" note, so Upcoming was the only destination
 * missing there. The bar was copied into every page, so the copies drifted, and
 * the two boards a month reader is now sent toward had each dropped one of
 * their own (upcoming had no Winners, winners had no Upcoming) - which is why
 * the fix covered all six boards rather than the month page alone. They now
 * render one component, LaunchBoardTabs; these guards read the page sources and
 * the component's own board table so a copy cannot grow back and a destination
 * cannot go missing from one board again.
 *
 * Reads source on purpose: a wrong tab bar renders fine, so only the source
 * (or a browser walk) can see it, and this file imports nothing from the app so
 * the same guard can be run against a mutated copy of src/ as its negative
 * control.
 *
 * The current-tab check is not a source-string match: it evaluates the
 * component's own href/aria-current expressions over its own board table, the
 * way the template would, so an equivalent rewrite of the marker still passes
 * and only the emitted markers are judged (review fix 4, N-0402).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { readSource, stripAstroComments } from './guard-helpers'

const read = (rel: string) => readSource(import.meta.url, rel)

/** The source minus its comments, so explanatory prose can never satisfy a markup check. */
const withoutComments = (source: string) => stripAstroComments(source)

const COMPONENT = '../components/LaunchBoardTabs.astro'
const COMPONENT_STYLES = '../styles/components/launch-board-tabs.css'
const componentSource = () => withoutComments(read(COMPONENT))
const componentStyleSource = () => withoutComments(read(COMPONENT_STYLES))

const hasScopedTabCountStyles = (source: string): boolean => {
    const clean = stripAstroComments(source)
    return (
        /\.tab-count\s*\{[^}]*font-family:\s*var\(--font-mono\)/.test(clean) &&
        /\.tab-count\s*\{[^}]*font-variant-numeric:\s*tabular-nums/.test(clean) &&
        /\.tab-count\s*\{[^}]*color:\s*var\(--color-text-muted\)/.test(clean) &&
        /\.tab\s*\{[^}]*white-space:\s*nowrap/.test(clean)
    )
}

/** The boards, in the order the bar shows them: key, label and destination. */
const CANONICAL: Array<{ key: string; label: string; href: string }> = [
    { key: 'today', label: 'Today', href: '/launches' },
    { key: 'week', label: 'This week', href: '/launches/week' },
    { key: 'month', label: 'Month', href: '/launches/month' },
    { key: 'rising', label: 'Rising', href: '/launches/rising' },
    { key: 'upcoming', label: 'Upcoming', href: '/launches/upcoming' },
    { key: 'winners', label: 'Winners', href: '/launches/winners' },
]

/** Every board page, and the key it must mark as the current tab. */
const BOARDS: Array<[file: string, current: string]> = [
    ['index', 'today'],
    ['week', 'week'],
    ['month', 'month'],
    ['rising', 'rising'],
    ['upcoming', 'upcoming'],
    ['winners/index', 'winners'],
]

/**
 * Launch pages that deliberately carry no tab bar (detail and archive pages).
 * Adding a page under pages/launches means listing it in BOARDS or here —
 * classifying a new page is a deliberate act, never an accident of the walk.
 */
const NON_BOARD_PAGES: string[] = ['[slug]', 'winners/[week]', 'years/[year]']

/**
 * Archived week boards (GOAL-15): `week/[week]` is neither a BOARDS page (not one of
 * the six destinations) nor a bar-less NON_BOARD page — it renders the shared bar,
 * so it is classified by shape: every page matching this pattern must render the
 * exact archive bar line below. SCR-31 (AUDIT-1213 re-score round 2): the archive
 * page marks NO live board current — highlighting "This week" contradicted its own
 * heading — and carries an explicit Archive state chip instead.
 */
const ARCHIVE_WEEK_RE = /^week\/\[.+\]$/
const ARCHIVE_BAR = '<LaunchBoardTabs current={null} counts={counts} archiveLabel={`Archive · ${week}`} />'

/** A board key's own destination, from the canonical table (the truth, not the component's copy). */
function destination(key: string): string {
    const board = CANONICAL.find((row) => row.key === key)
    assert.ok(board, `"${key}" is one of the six board keys`)
    return board.href
}

/** The board rows the component declares, read from its own table. */
function componentRows(
    source: string = componentSource(),
): Array<{ key: string; label: string; href: string }> {
    const table = source.match(/const boards[\s\S]*?=\s*\[([\s\S]*?)\];/)
    assert.ok(table, 'LaunchBoardTabs declares one boards table')
    const rows = [...table[1].matchAll(/\{([^{}]*)\}/g)].map((row) => {
        const field = (name: string) => row[1].match(new RegExp(`${name}:\\s*'([^']+)'`))?.[1]
        return { key: field('key'), label: field('label'), href: field('href') }
    })
    assert.ok(rows.length > 0, 'LaunchBoardTabs declares at least one board')
    for (const row of rows) {
        assert.ok(
            row.key && row.label && row.href,
            `board row is missing key, label or href: ${JSON.stringify(row)}`,
        )
    }
    return rows as Array<{ key: string; label: string; href: string }>
}

/** The tab list the shared component declares, in source order. */
const componentTabs = (source = componentSource()): Array<[string, string]> =>
    componentRows(source).map((row) => [row.label, row.href])

/** The tab list a page prints itself, in source order (empty once it uses the component). */
function inlineTabs(src: string): Array<[string, string]> {
    const bar = src.match(/<(?:nav|div)\b[^>]*aria-label="Launch boards"[^>]*>([\s\S]*?)<\/(?:nav|div)>/)
    if (!bar) return []
    return [...bar[1].matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map((row) => [
        row[2].trim(),
        row[1].match(/href="([^"]+)"/)?.[1] ?? '',
    ])
}

/**
 * The anchor the component emits per board, from the `<a` to the `>` that
 * closes the tag. `>` ends the tag only outside `{...}`, so a comparison such
 * as `board.votes > 0` in an attribute cannot cut the tag short.
 */
function tabTemplate(source: string): string {
    const map = source.indexOf('boards.map(')
    assert.ok(map >= 0, 'LaunchBoardTabs renders the bar from one boards.map() block')
    const start = source.indexOf('<a', map)
    assert.ok(start >= 0, 'the boards.map() block renders one anchor per board')
    let depth = 0
    for (let i = start; i < source.length; i += 1) {
        const char = source[i]
        if (char === '{') depth += 1
        else if (char === '}') depth -= 1
        else if (char === '>' && depth === 0) return source.slice(start, i + 1)
    }
    assert.fail('the tab anchor is not closed')
}

/** One anchor's attributes for one board row, its expressions evaluated the way the template runs them. */
function renderAttributes(
    template: string,
    board: { key: string; label: string; href: string },
    current: string,
    counts: Record<string, number> = {},
): Record<string, string> {
    const out: Record<string, string> = {}
    const body = template.slice(template.indexOf('<a') + 2, -1)
    for (const [, name, double, single, expression] of body.matchAll(
        /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\}))?/g,
    )) {
        if (!name) continue
        let value: unknown = double ?? single ?? true
        if (expression !== undefined) {
            // The component's own expression, run as written: an equivalent rewrite evaluates too.
            value = new Function('board', 'current', 'counts', `return (${expression})`)(board, current, counts)
        }
        // Astro drops an attribute whose value is undefined, null or false.
        if (value === undefined || value === null || value === false) continue
        out[name] = value === true ? '' : String(value)
    }
    return out
}

/** A count per board, in the order the bar shows them, so a count can be traced to its label. */
function countFixture(source: string = componentSource()): Record<string, number> {
    return Object.fromEntries(componentRows(source).map((row, index) => [row.key, index + 1]))
}

/** What the component emits for each board when a page passes `current`. */
function renderTabs(current: string, source: string = componentSource()): Array<{ href: string; isCurrent: boolean }> {
    const template = tabTemplate(source)
    const counts = countFixture(source)
    return componentRows(source).map((board) => {
        const attributes = renderAttributes(template, board, current, counts)
        return { href: attributes.href ?? '', isCurrent: attributes['aria-current'] === 'page' }
    })
}

/** Exactly one tab is the current page, and it points at this page's own destination. */
function assertOneCurrent(tabs: Array<{ href: string; isCurrent: boolean }>, ownHref: string, where: string): void {
    const current = tabs.filter((tab) => tab.isCurrent)
    assert.strictEqual(
        current.length,
        1,
        `${where}: exactly one tab carries aria-current="page" (found ${current.length})`,
    )
    assert.strictEqual(current[0].href, ownHref, `${where}: the current tab points at its own page`)
}

/** No launch page may print the bar itself: the bar's accessible name, whatever the tag or attribute order. */
function assertNoHandwrittenBar(pages: Array<[file: string, source: string]>): void {
    for (const [file, source] of pages) {
        assert.doesNotMatch(
            source,
            /aria-label\s*=\s*["']Launch boards["']/,
            `${file} renders its own tab bar instead of LaunchBoardTabs`,
        )
    }
}

/**
 * Every page that renders the bar hands it one of the six keys. A misspelled
 * key renders zero current tabs and no other gate sees it: `typecheck` is
 * `astro sync && tsc --noEmit` and tsc does not read .astro files.
 */
function assertBoardCurrents(pages: Array<[file: string, source: string]>): void {
    const keys = componentRows().map((row) => row.key)
    let seen = 0
    for (const [file, source] of pages) {
        for (const [, value] of source.matchAll(/<LaunchBoardTabs\b[^>]*\bcurrent="([^"]*)"/g)) {
            seen += 1
            assert.ok(
                keys.includes(value),
                `${file} passes current="${value}", which is not one of the six board keys (${keys.join(', ')})`,
            )
        }
    }
    assert.ok(seen >= 6, `found ${seen} launch pages rendering the shared bar`)
}

const page = (file: string) => withoutComments(read(`../pages/launches/${file}.astro`))

/** A walked launch page's registry name: strip through `/pages/launches/`, strip `.astro`. */
function normalizeLaunchPage(file: string): string {
    const marker = '/pages/launches/'
    const at = file.lastIndexOf(marker)
    const rel = at >= 0 ? file.slice(at + marker.length) : file
    return rel.replace(/\.astro$/, '')
}

/**
 * Every page under pages/launches must be classified, deliberately, as a board
 * (BOARDS) or a non-board detail/archive page (NON_BOARD_PAGES) — and every
 * registry entry must still exist in the walk. A future board page added
 * without a bar (the hole `pages.length >= 6` could not see), a renamed or
 * deleted page, and a bar appearing on a non-board page all red here until a
 * human reclassifies the page on purpose.
 */
function assertEveryLaunchPageClassified(pages: Array<[file: string, source: string]>): void {
    const boardFiles = BOARDS.map(([file]) => file)
    const classified = new Set([...boardFiles, ...NON_BOARD_PAGES])
    const registries = `boards: ${boardFiles.join(', ')}; non-board: ${NON_BOARD_PAGES.join(', ')}`
    const seen = new Map<string, string>()
    for (const [file, source] of pages) {
        const name = normalizeLaunchPage(file)
        seen.set(name, source)
        if (ARCHIVE_WEEK_RE.test(name)) {
            assert.ok(
                source.includes(ARCHIVE_BAR),
                `${name} is a week-archive page: it must render ${ARCHIVE_BAR} (the week tab, with the module's counts)`,
            )
            continue
        }
        if (!classified.has(name)) {
            assert.fail(
                `${name} (from ${file}) is not classified: add it to BOARDS or NON_BOARD_PAGES in ` +
                    `launch-board-tabs.test.ts — every launch page must be classified deliberately (${registries})`,
            )
        }
        if (NON_BOARD_PAGES.includes(name) && source.includes('<LaunchBoardTabs')) {
            assert.fail(
                `${name} is a non-board page but renders <LaunchBoardTabs: reclassify it in BOARDS ` +
                    `or remove the bar (${registries})`,
            )
        }
    }
    for (const name of classified) {
        if (!seen.has(name)) {
            assert.fail(
                `missing classified launch page ${name}: every BOARDS and NON_BOARD_PAGES entry must ` +
                    `be present in the walk (${registries})`,
            )
        }
    }
}

/** Every .astro file under a directory, walked by hand so no runtime flag is needed. */
function astroFiles(dir: URL): URL[] {
    const out: URL[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir)
        if (entry.isDirectory()) out.push(...astroFiles(child))
        else if (entry.name.endsWith('.astro')) out.push(child)
    }
    return out
}

/** Every launch page with its source minus comments, for the bar-level checks. */
const launchPages = (): Array<[file: string, source: string]> =>
    astroFiles(new URL('../pages/launches/', import.meta.url)).map((file) => [
        file.pathname,
        withoutComments(readFileSync(file, 'utf8')),
    ])

/** What a reader on this board actually sees: the page's own bar, else the shared one. */
function renderedTabs(file: string): Array<[string, string]> {
    const own = inlineTabs(page(file))
    if (own.length > 0) return own
    assert.match(page(file), /<LaunchBoardTabs current="(?:today|week|month|rising|upcoming|winners)" counts=\{counts\} \/>/, `${file} renders the shared bar with its counts`)
    return componentTabs()
}

describe('the launch-board tab bar', () => {
    it('is declared once, with six boards in order', () => {
        assert.deepStrictEqual(
            componentTabs(),
            CANONICAL.map((board) => [board.label, board.href]),
        )
    })

    it('names the six real board keys, and no other', () => {
        assert.deepStrictEqual(
            componentRows().map((row) => row.key),
            CANONICAL.map((row) => row.key),
        )
    })

    it('carries each board count in its accessible name, exactly once', () => {
        const source = componentSource()
        const template = tabTemplate(source)
        const counts = countFixture(source)
        for (const board of componentRows(source)) {
            const attributes = renderAttributes(template, board, board.key, counts)
            assert.strictEqual(
                attributes['aria-label'],
                `${board.label}, ${counts[board.key]} launches`,
                `${board.label} reads as a label and a count together`,
            )
        }
        // The visible number is hidden from assistive tech: the link's name already carries it.
        assert.match(source, /<span class="tab-count" aria-hidden="true">\{counts\[board\.key\]\}<\/span>/)
        assert.match(source, /<span class="tab-label">\{board\.label\}<\/span>/)
    })

    it('styles the count as mono secondary ink, in its own scoped block', () => {
        assert.strictEqual(hasScopedTabCountStyles(componentStyleSource()), true)
    })

    it('negative control: dropping tabular-nums from .tab-count fails the style guard', () => {
        assert.strictEqual(
            hasScopedTabCountStyles(componentStyleSource().replace('tabular-nums', 'normal')),
            false,
        )
    })

    for (const [file, current] of BOARDS) {
        it(`${file} shows the same six destinations in the same order`, () => {
            assert.deepStrictEqual(
                renderedTabs(file),
                CANONICAL.map((board) => [board.label, board.href]),
            )
        })

        it(`${file} marks only its own tab as current`, () => {
            const src = page(file)
            assert.match(src, new RegExp(`<LaunchBoardTabs current="${current}" counts=\\{counts\\} />`))
            // One key per board, and the marker is an equality: exactly one tab is current.
            const keys = componentRows().map((row) => row.key)
            assert.strictEqual(new Set(keys).size, keys.length, 'every board key is distinct')
            assertOneCurrent(renderTabs(current), destination(current), file)
        })
    }

    it('sends a month reader to Upcoming and Winners (review F9)', () => {
        const destinations = renderedTabs('month').map(([, href]) => href)
        assert.ok(destinations.includes('/launches/upcoming'), 'month reaches Upcoming')
        assert.ok(destinations.includes('/launches/winners'), 'month reaches Winners')
    })

    it('leaves no board page with a handwritten copy of the bar', () => {
        const pages = launchPages()
        assertEveryLaunchPageClassified(pages)
        assertNoHandwrittenBar(pages)
    })

    it('names a real board on every page that renders the bar', () => {
        assertBoardCurrents(launchPages())
    })
})

describe('the tab guards bite', () => {
    it('goes red when a page asks for a board that does not exist', () => {
        // A misspelled key emits no marker at all: the page would render zero current tabs.
        assert.throws(
            () => assertOneCurrent(renderTabs('monht'), destination('month'), 'typo'),
            /exactly one tab carries aria-current="page" \(found 0\)/,
        )
        assert.throws(
            () => assertBoardCurrents([['fixture.astro', '<LaunchBoardTabs current="monht" />']]),
            /fixture\.astro passes current="monht", which is not one of the six board keys/,
        )
    })

    it('goes red when the component marks every tab but the current one', () => {
        const inverted = componentSource().replace('board.key === current', 'board.key !== current')
        assert.notStrictEqual(inverted, componentSource(), 'the fixture changed the comparison')
        assert.throws(
            () => assertOneCurrent(renderTabs('month', inverted), destination('month'), 'inverted'),
            /exactly one tab carries aria-current="page" \(found 5\)/,
        )
    })

    it('passes when the marker expression is rewritten equivalently', () => {
        // The guard judges the emitted attribute, not the literal source that produces it.
        const rewritten = componentSource().replace(
            "board.key === current ? 'page' : undefined",
            "board.key === current && 'page'",
        )
        assert.notStrictEqual(rewritten, componentSource(), 'the fixture rewrote the marker')
        assert.doesNotThrow(() => assertOneCurrent(renderTabs('month', rewritten), destination('month'), 'rewrite'))
    })

    it('catches a handwritten bar whatever its tag or attribute order', () => {
        for (const copy of [
            '<nav class="tabs" aria-label="Launch boards"><a class="tab" href="/launches">Today</a></nav>',
            '<div role="navigation" aria-label="Launch boards"><a class="tab" href="/launches">Today</a></div>',
        ]) {
            assert.throws(() => assertNoHandwrittenBar([['fixture.astro', copy]]), /renders its own tab bar/)
        }
    })

    /** The 10 real launch pages as [path, minimal source] pairs, launchPages()-shaped. */
    function fixtureLaunchPages(): Array<[string, string]> {
        const board = '<LaunchBoardTabs current="today" counts={counts} />'
        const at = (name: string) => `/x/src/pages/launches/${name}.astro`
        return [
            [at('index'), board],
            [at('week'), board],
            [at('month'), board],
            [at('rising'), board],
            [at('upcoming'), board],
            [at('winners/index'), board],
            [at('[slug]'), '<p>detail</p>'],
            [at('winners/[week]'), '<p>archive</p>'],
            [at('week/[week]'), ARCHIVE_BAR],
            [at('years/[year]'), '<p>archive year</p>'],
        ]
    }

    it('goes red when a future launch page is in neither registry', () => {
        assert.doesNotThrow(() => assertEveryLaunchPageClassified(fixtureLaunchPages()))
        const withYear = [...fixtureLaunchPages(), ['/x/src/pages/launches/year.astro', '<p>year</p>'] as [string, string]]
        assert.throws(() => assertEveryLaunchPageClassified(withYear), /year[\s\S]*classif/)
    })

    it('goes red when a non-board page renders the bar', () => {
        const withBar = fixtureLaunchPages().map(
            ([file, source]): [string, string] =>
                file.endsWith('[slug].astro')
                    ? [file, '<LaunchBoardTabs current="today" counts={counts} />']
                    : [file, source],
        )
        assert.throws(() => assertEveryLaunchPageClassified(withBar), /\[slug\][\s\S]*non-board/)
    })

    it('classifies week-archive pages by shape: the archive bar, or red', () => {
        assert.doesNotThrow(() => assertEveryLaunchPageClassified(fixtureLaunchPages()))
        const withoutBar = fixtureLaunchPages().map(
            ([file, source]): [string, string] =>
                file.endsWith('week/[week].astro') ? [file, '<p>archive week, no bar</p>'] : [file, source],
        )
        assert.throws(() => assertEveryLaunchPageClassified(withoutBar), /week\/\[week\][\s\S]*week-archive/)
        const wrongCurrent = fixtureLaunchPages().map(
            ([file, source]): [string, string] =>
                file.endsWith('week/[week].astro')
                    ? [file, '<LaunchBoardTabs current="month" counts={counts} />']
                    : [file, source],
        )
        assert.throws(() => assertEveryLaunchPageClassified(wrongCurrent), /week\/\[week\][\s\S]*week-archive/)
    })

    it('classifies year-archive pages as non-board: a tab bar on one goes red', () => {
        // GOAL-15 year half: years/[year] is an archive page, not a seventh
        // board — no LaunchBoardKey names it, so it must carry no bar (the
        // winners/[week] shape). Rendering one would mark a wrong tab current.
        assert.doesNotThrow(() => assertEveryLaunchPageClassified(fixtureLaunchPages()))
        const withBar = fixtureLaunchPages().map(
            ([file, source]): [string, string] =>
                file.endsWith('years/[year].astro')
                    ? [file, '<LaunchBoardTabs current="week" counts={counts} />']
                    : [file, source],
        )
        assert.throws(() => assertEveryLaunchPageClassified(withBar), /years\/\[year\][\s\S]*non-board/)
    })

    it('goes red when a classified board page disappears from the walk', () => {
        const missingMonth = fixtureLaunchPages().filter(([file]) => !file.endsWith('/month.astro'))
        assert.throws(() => assertEveryLaunchPageClassified(missingMonth), /missing[\s\S]*month/)
    })
})
