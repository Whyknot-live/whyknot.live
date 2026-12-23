/**
 * Guards admin numeric typography: KPI counters, result ranges, interest counts,
 * pagination labels, and numeric/timestamp table cells must use var(--font-mono)
 * with tabular-nums, matching admin/src/styles/mail.css.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const adminCssPath = resolve(here, '../src/styles/admin.css')
const adminCss = readFileSync(adminCssPath, 'utf8')

function findRuleBody(css: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm')
    const match = css.match(re)
    assert.ok(match, `expected CSS rule for "${selector}" in admin/src/styles/admin.css`)
    return match[1]
}

const NUMERIC_SELECTORS = [
    '.stat-value',
    '.result-count',
    '.interest-summary',
    '.interest-label span:last-child',
    '.cell-num',
    '.pagination-info',
]

describe('admin numeric typography', () => {
    for (const selector of NUMERIC_SELECTORS) {
        it(`${selector} uses var(--font-mono) and tabular-nums`, () => {
            const body = findRuleBody(adminCss, selector)
            assert.match(
                body,
                /font-family\s*:\s*var\(--font-mono\)\s*;/,
                `${selector} must declare font-family: var(--font-mono);`,
            )
            assert.match(
                body,
                /font-variant-numeric\s*:\s*tabular-nums\s*;/,
                `${selector} must declare font-variant-numeric: tabular-nums;`,
            )
        })
    }

    it('.stat-value does not use Bebas Neue', () => {
        const body = findRuleBody(adminCss, '.stat-value')
        assert.doesNotMatch(body, /Bebas Neue/i, '.stat-value must not use Bebas Neue')
    })

    it('.cell-num prevents wrapping on numeric and timestamp cells', () => {
        const body = findRuleBody(adminCss, '.cell-num')
        assert.match(
            body,
            /white-space\s*:\s*nowrap\s*;/,
            '.cell-num must declare white-space: nowrap;',
        )
    })

    it('admin table pages tag numeric and timestamp cells with cell-num', () => {
        const pages = [
            '../src/pages/dashboard.astro',
            '../src/pages/claims.astro',
            '../src/pages/submissions.astro',
            '../src/pages/reviews.astro',
        ]
        for (const rel of pages) {
            const source = readFileSync(resolve(here, rel), 'utf8')
            const matches = source.match(/cell-num/g) ?? []
            assert.ok(
                matches.length >= 2,
                `${rel} should apply cell-num to at least 2 numeric/timestamp cells (found ${matches.length})`,
            )
        }
    })
})
