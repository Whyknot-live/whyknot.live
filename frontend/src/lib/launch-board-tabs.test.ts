/**
 * One launch-board tab bar for all six boards (review F9, 6 Dec 2026).
 *
 * /launches/month listed only four destinations (Today, This week, Month,
 * Rising) while index, week and rising listed six, so a reader on the month
 * board - the board a week's reader lands on next - could not leave for
 * Upcoming or Winners, and had to go back to Today first. The bar was copied
 * into every page, so the copies drifted. They now render one component,
 * LaunchBoardTabs; these guards read the page sources so a copy cannot grow
 * back and a destination cannot go missing from one board again.
 *
 * Reads source on purpose: a wrong tab bar renders fine, so only the source
 * (or a browser walk) can see it, and this file imports nothing from the app so
 * the same guard can be run against a mutated copy of src/ as its negative
 * control.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** The source minus its comments, so explanatory prose can never satisfy a markup check. */
const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')

/** The boards, in the order the bar shows them: label and destination. */
const CANONICAL: Array<[label: string, href: string]> = [
    ['Today', '/launches'],
    ['This week', '/launches/week'],
    ['Month', '/launches/month'],
    ['Rising', '/launches/rising'],
    ['Upcoming', '/launches/upcoming'],
    ['Winners', '/launches/winners'],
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

/** The tab list the shared component declares, in source order. */
function componentTabs(): Array<[string, string]> {
    const src = withoutComments(read('../components/LaunchBoardTabs.astro'))
    const rows = [...src.matchAll(/\{\s*key:\s*'([^']+)',\s*label:\s*'([^']+)',\s*href:\s*'([^']+)'\s*\}/g)]
    return rows.map((row) => [row[2], row[3]])
}

/** The tab list a page prints itself, in source order (empty once it uses the component). */
function inlineTabs(src: string): Array<[string, string]> {
    const bar = src.match(/<div class="tabs" role="navigation" aria-label="Launch boards">([\s\S]*?)<\/div>/)
    if (!bar) return []
    return [...bar[1].matchAll(/<a class="tab" href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((row) => [
        row[2].trim(),
        row[1],
    ])
}

const page = (file: string) => withoutComments(read(`../pages/launches/${file}.astro`))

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

/** What a reader on this board actually sees: the page's own bar, else the shared one. */
function renderedTabs(file: string): Array<[string, string]> {
    const own = inlineTabs(page(file))
    if (own.length > 0) return own
    assert.match(page(file), /<LaunchBoardTabs current="[a-z]+" \/>/, `${file} renders the shared bar`)
    return componentTabs()
}

describe('the launch-board tab bar', () => {
    it('is declared once, with six boards in order', () => {
        assert.deepStrictEqual(componentTabs(), CANONICAL)
    })

    for (const [file, current] of BOARDS) {
        it(`${file} shows the same six destinations in the same order`, () => {
            assert.deepStrictEqual(renderedTabs(file), CANONICAL)
        })

        it(`${file} marks only its own tab as current`, () => {
            const src = page(file)
            assert.match(src, new RegExp(`<LaunchBoardTabs current="${current}" />`))
            const shared = withoutComments(read('../components/LaunchBoardTabs.astro'))
            // One key per board, and the marker is an equality: exactly one tab is current.
            const keys = [...shared.matchAll(/key:\s*'([a-z]+)'/g)].map((row) => row[1])
            assert.strictEqual(new Set(keys).size, keys.length, 'every board key is distinct')
            assert.match(shared, /aria-current=\{board\.key === current \? 'page' : undefined\}/)
        })
    }

    it('sends a month reader to Upcoming and Winners (review F9)', () => {
        const destinations = renderedTabs('month').map(([, href]) => href)
        assert.ok(destinations.includes('/launches/upcoming'), 'month reaches Upcoming')
        assert.ok(destinations.includes('/launches/winners'), 'month reaches Winners')
    })

    it('leaves no board page with a handwritten copy of the bar', () => {
        const dir = new URL('../pages/launches/', import.meta.url)
        const pages = astroFiles(dir)
        assert.ok(pages.length >= 6, `found ${pages.length} launch pages`)
        for (const file of pages) {
            const src = withoutComments(readFileSync(file, 'utf8'))
            assert.doesNotMatch(
                src,
                /role="navigation" aria-label="Launch boards"/,
                `${file.pathname} renders its own tab bar instead of LaunchBoardTabs`
            )
        }
    })
})
