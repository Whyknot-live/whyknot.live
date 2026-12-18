/**
 * Guards the home rank rail against the sideways scroll it caused on 6 Dec 2026 (F12).
 *
 * `.sr-only` (tokens.css) positions its text `absolute`. The six "WhyKnot score " labels inside
 * `.rank-list` therefore take their containing block from the nearest positioned ancestor. The row
 * rule `.rank-list > li` set no position, so that ancestor was `body`, which sits outside the rail's
 * `overflow-x: auto`: each label kept its static x across the 1540 px row strip and dragged the
 * document to 1521 px at a 390 window (1537 at 1140). Measured, not assumed - the receipt is
 * lane/research/f12-home-overflow-2026-12-06.md.
 *
 * Two guards, both reading the real files from disk with CSS comments stripped, so a comment quoting
 * the old rule cannot satisfy or fail them:
 *
 * 1. the row itself establishes a containing block for its absolutely positioned children;
 * 2. the class of bug, not just this instance: any rail that scrolls horizontally and carries a
 *    visually hidden absolute label must have a containing block somewhere inside it, found by
 *    reading the markup for the rail's own classes. Point 2 is what catches the next rail that
 *    gains a hidden label.
 *
 * Each guard is one function taking source text, called with the real files and with a fixture that
 * still has the defect: those second calls are the negative controls proving a guard can fail.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

interface CssRule {
    selector: string
    body: string
}

const SOURCE = new URL('..', import.meta.url)
const COMPONENTS_CSS = new URL('../styles/components/primitives.css', import.meta.url)
const TOKENS_CSS = new URL('../styles/legacy.css', import.meta.url)

/** A property only establishes a containing block for absolute children in these forms. */
const POSITIONED = /(?:^|[;{\s])position\s*:\s*(?:relative|absolute|fixed|sticky)\b/
/** Paint/layout containment, or any of the properties that make a box a containing block. */
const CONTAINED =
    /(?:^|[;{\s])contain\s*:\s*[^;]*\b(?:paint|layout|strict|content)\b|(?:^|[;{\s])(?:transform|filter|perspective)\s*:[^;]*[a-z]|will-change\s*:\s*[^;]*transform/

function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

// Top-level rules only; a rule nested in @media stays inside its parent's body. Both rules this
// guards live at the top level, and a nested position would still be visible in the parent body.
function topLevelRules(css: string): CssRule[] {
    const rules: CssRule[] = []
    let depth = 0
    let headerStart = 0
    let openIndex = -1
    for (let i = 0; i < css.length; i += 1) {
        const char = css[i]
        if (char === '{') {
            if (depth === 0) openIndex = i
            depth += 1
        } else if (char === '}') {
            depth -= 1
            if (depth === 0 && openIndex >= 0) {
                rules.push({
                    selector: css.slice(headerStart, openIndex).trim(),
                    body: css.slice(openIndex + 1, i),
                })
                headerStart = i + 1
                openIndex = -1
            }
        }
    }
    return rules
}

function selectorParts(selector: string): string[] {
    return selector
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
}

function classesIn(text: string): string[] {
    return text
        .split(/\s+/)
        .map((token) => token.replace(/^\./, '').replace(/[^\w-].*$/, ''))
        .filter(Boolean)
}

/** Every `class="..."` value inside a slice of markup, as class tokens. */
function classTokens(markup: string): Set<string> {
    const tokens = new Set<string>()
    for (const match of markup.matchAll(/class=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
        for (const token of classesIn(match[1] ?? match[2] ?? '')) tokens.add(token)
    }
    return tokens
}

/**
 * Rail blocks in markup: an element whose class attribute carries the `rail` token, and everything
 * up to its matching close tag. Balanced by tag name, so a `<div class="rail">` may hold `<ol>`,
 * `<a>` and nested `<div>`s without ending early.
 */
export function railBlocks(markup: string): string[] {
    const blocks: string[] = []
    const open = /<([a-z][\w-]*)\b[^>]*class=(?:"[^"]*\brail\b[^"]*"|\{`[^`]*\brail\b[^`]*`\})[^>]*>/g
    for (const match of markup.matchAll(open)) {
        const tag = match[1]
        const start = match.index ?? 0
        const from = start + match[0].length
        let depth = 1
        let at = from
        const tags = new RegExp(`<(/?)${tag}\\b`, 'g')
        tags.lastIndex = from
        for (let step = tags.exec(markup); step; step = tags.exec(markup)) {
            // A self-closing same-name tag opens and closes at once.
            const selfClosing = /\/>\s*$/.test(
                markup.slice(step.index, markup.indexOf('>', step.index) + 1),
            )
            if (step[1] === '/') depth -= 1
            else if (!selfClosing) depth += 1
            if (depth === 0) {
                at = step.index
                break
            }
        }
        blocks.push(markup.slice(start, at))
    }
    return blocks
}

/** Guard 1: the rank row is the containing block for the labels it holds. */
export function assertRankRowContainingBlock(css: string): void {
    const rules = topLevelRules(stripComments(css))
    const rows = rules.filter((rule) => selectorParts(rule.selector).includes('.rank-list > li'))
    assert.ok(rows.length > 0, 'primitives.css must keep the .rank-list > li rule that sizes a rank row')
    for (const row of rows) {
        assert.match(
            row.body,
            POSITIONED,
            '.rank-list > li must establish a containing block (position: relative): its .sr-only ' +
                'labels are position: absolute, and without this they escape the rail\'s ' +
                'overflow-x: auto and widen the document (F12, 6 Dec 2026)',
        )
    }
}

/**
 * Guard 2, the class: any rail that scrolls sideways and carries a visually hidden absolute label
 * needs a containing block inside that rail. "Inside" is decided from the markup - a positioned
 * rule for any class the rail block itself uses, or containment on the rail.
 */
export function assertRailsHoldTheirHiddenLabels(css: string, tokensCss: string, markup: string): void {
    const rules = topLevelRules(stripComments(css))
    const tokens = topLevelRules(stripComments(tokensCss))

    const hidden = tokens.filter((rule) =>
        selectorParts(rule.selector).some((part) => part === '.sr-only'),
    )
    assert.ok(hidden.length > 0, 'tokens.css must keep a .sr-only rule')
    assert.match(
        hidden[0].body,
        /(?:^|[;{\s])position\s*:\s*absolute\b/,
        '.sr-only must stay position: absolute - it is the clipped 1 px label screen readers read',
    )

    const scrollers = rules.filter((rule) =>
        selectorParts(rule.selector).some((part) => /\.rail\b/.test(part)),
    ).filter((rule) => /(?:^|[;{\s])overflow-x\s*:\s*(?:auto|scroll)\b/.test(rule.body))
    assert.ok(scrollers.length > 0, 'primitives.css must keep a rail that scrolls horizontally')

    const railWithLabel = railBlocks(markup).filter((block) => /sr-only/.test(block))
    assert.ok(
        railWithLabel.length > 0,
        'no rail carries a .sr-only label any more, so this guard checks nothing - update it',
    )

    for (const block of railWithLabel) {
        const tokensInBlock = classTokens(block)
        const railSelectors = scrollers
            .flatMap((rule) => selectorParts(rule.selector))
            .filter((part) => classesIn(part).some((name) => tokensInBlock.has(name)))

        // Containment on the rail itself is enough (measured 6 Dec: contain: paint returns the
        // document to exactly the viewport).
        const railContained = scrollers.some(
            (rule) =>
                selectorParts(rule.selector).some((part) =>
                    classesIn(part).some((name) => tokensInBlock.has(name)),
                ) && CONTAINED.test(rule.body),
        )
        if (railContained) continue

        const positionedInside = rules.some(
            (rule) =>
                POSITIONED.test(rule.body) &&
                selectorParts(rule.selector).some((part) =>
                    classesIn(part.replace(/[>+~]/g, ' ')).some((name) => tokensInBlock.has(name)),
                ),
        )
        assert.ok(
            positionedInside,
            `a rail carrying a .sr-only label has no containing block inside it (rail rules: ${
                railSelectors.join(', ') || 'none matched its markup'
            }). Its absolute labels will escape the rail's overflow-x: auto and widen the document ` +
                '- the F12 defect of 6 Dec 2026',
        )
    }
}

function readAllAstro(dir: string): string {
    let text = ''
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry)
        if (statSync(path).isDirectory()) text += readAllAstro(path)
        else if (path.endsWith('.astro')) text += readFileSync(path, 'utf8')
    }
    return text
}

const componentsCss = readFileSync(COMPONENTS_CSS, 'utf8')
const tokensCss = readFileSync(TOKENS_CSS, 'utf8')
const markup = readAllAstro(join(SOURCE.pathname, 'pages')) + readAllAstro(join(SOURCE.pathname, 'components'))

// The defect as it stood: the row sets no position.
const ROW_WITHOUT_CONTAINMENT = `.rank-list > li { flex: none; width: min(72vw, 15rem); scroll-snap-align: start; }`
const ROW_WITH_CONTAINMENT = `.rank-list > li { flex: none; width: min(72vw, 15rem); scroll-snap-align: start; position: relative; }`

const RAIL_WITH_LABEL = (row: string): string => `
.rail {
    display: grid;
    overflow-x: auto;
}
${row}
`
const LABEL_MARKUP = '<div class="rail rank-rail"><ol class="rank-list"><li><a class="rank-item"><span class="sr-only">WhyKnot score </span>88</a></li></ol></div>'

describe('the home rank rail containment', () => {
    it('gives the rank row a containing block for its absolute labels', () => {
        assertRankRowContainingBlock(componentsCss)
    })

    it('fails when the row loses its containing block', () => {
        assert.throws(
            () => assertRankRowContainingBlock(RAIL_WITH_LABEL(ROW_WITHOUT_CONTAINMENT)),
            /must establish a containing block/,
        )
    })

    it('passes once the row declares it', () => {
        assert.doesNotThrow(() => assertRankRowContainingBlock(RAIL_WITH_LABEL(ROW_WITH_CONTAINMENT)))
    })

    it('holds every horizontally scrolling rail that carries a hidden label', () => {
        assertRailsHoldTheirHiddenLabels(componentsCss, tokensCss, markup)
    })

    it('fails the class when a rail with a hidden label has no containing block inside', () => {
        assert.throws(
            () =>
                assertRailsHoldTheirHiddenLabels(
                    RAIL_WITH_LABEL(ROW_WITHOUT_CONTAINMENT),
                    tokensCss,
                    LABEL_MARKUP,
                ),
            /no containing block inside it/,
        )
    })

    it('accepts the row, and accepts paint containment on the rail instead', () => {
        assert.doesNotThrow(() =>
            assertRailsHoldTheirHiddenLabels(
                RAIL_WITH_LABEL(ROW_WITH_CONTAINMENT),
                tokensCss,
                LABEL_MARKUP,
            ),
        )
        assert.doesNotThrow(() =>
            assertRailsHoldTheirHiddenLabels(
                `.rail { overflow-x: auto; contain: paint; }\n${ROW_WITHOUT_CONTAINMENT}`,
                tokensCss,
                LABEL_MARKUP,
            ),
        )
    })

    it('stays a clipped 1 px label for screen readers', () => {
        const rules = topLevelRules(stripComments(tokensCss))
        const hidden = rules.find((rule) => selectorParts(rule.selector).includes('.sr-only'))
        assert.ok(hidden, 'tokens.css must keep .sr-only')
        assert.match(hidden.body, /width\s*:\s*1px/, '.sr-only must stay 1 px wide')
        assert.match(hidden.body, /clip\s*:\s*rect\(0,\s*0,\s*0,\s*0\)/, '.sr-only must stay clipped')
    })
})
