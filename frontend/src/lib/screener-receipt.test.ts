import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    buildReceiptInput,
    formatScanDate,
    layoutReceiptCard,
    receiptFilename,
    type ReceiptAuditLike,
} from './screener-receipt'
import { CARD_HEIGHT, CARD_PADDING, CARD_WIDTH, type Measure } from './og-card'

/** Deterministic stand-in for ctx.measureText: 0.55em per character. */
const measure: Measure = (text, fontPx, weight) => text.length * fontPx * (weight >= 700 ? 0.56 : 0.52)

/** A scan payload as the report page renders it; every receipt field must trace to this. */
function fixtureAudit(overrides: Partial<ReceiptAuditLike> = {}): ReceiptAuditLike {
    return {
        scanId: 'scan_abcdefghjkmn',
        domain: 'linear.app',
        url: 'https://linear.app/',
        timestamp: '2026-12-03T09:00:00.000Z',
        scores: { overall: 91, performance: 88, accessibility: 94, bestPractices: 90, seo: 92 },
        security: {
            headers: [
                { status: 'pass' },
                { status: 'pass' },
                { status: 'warning' },
                { status: 'fail' },
                { status: 'pass' },
            ],
        },
        findings: [
            { severity: 'medium' },
            { severity: 'low' },
            { severity: 'pass' },
        ],
        ...overrides,
    } as ReceiptAuditLike
}

describe('buildReceiptInput', () => {
    it('takes every field from the scan payload and nothing else', () => {
        const input = buildReceiptInput(fixtureAudit(), 'whyknot.live/screener/report/scan_abcdefghjkmn')
        assert.strictEqual(input.domain, 'linear.app')
        assert.strictEqual(input.dateLabel, '3 Dec 2026')
        assert.strictEqual(input.overall, 91)
        assert.deepStrictEqual(input.pillars, [
            { label: 'Performance', value: 88 },
            { label: 'Accessibility', value: 94 },
            { label: 'Best Practices', value: 90 },
            { label: 'SEO', value: 92 },
        ])
        assert.deepStrictEqual(input.headerCounts, { pass: 3, warning: 1, fail: 1 })
        assert.strictEqual(input.findingsCount, 3)
        assert.strictEqual(input.reportUrl, 'whyknot.live/screener/report/scan_abcdefghjkmn')
        assert.deepStrictEqual(input.summaryLines, [
            'Security headers: 3 pass · 1 warning · 1 fail',
            'Findings: 3',
        ])
    })

    // Negative control against a card with invented or hardcoded numbers: change the
    // fixture and the receipt must follow the fixture, not the first fixture.
    it('follows a different scan instead of repeating the first one', () => {
        const input = buildReceiptInput(
            fixtureAudit({
                domain: 'astro.build',
                timestamp: '2026-01-15T23:30:00.000Z',
                scores: { overall: 42, performance: 10, accessibility: 20, bestPractices: 30, seo: 40 },
                security: { headers: [{ status: 'pass' }] },
                findings: [],
            }),
            'whyknot.live/screener/report/scan_other',
        )
        assert.strictEqual(input.domain, 'astro.build')
        assert.strictEqual(input.dateLabel, '15 Jan 2026')
        assert.strictEqual(input.overall, 42)
        assert.deepStrictEqual(input.headerCounts, { pass: 1, warning: 0, fail: 0 })
        assert.strictEqual(input.findingsCount, 0)
        assert.deepStrictEqual(input.summaryLines, [
            'Security headers: 1 pass · 0 warning · 0 fail',
            'Findings: 0',
        ])
    })

    it('clamps a stray out-of-range score instead of drawing past the bar', () => {
        const input = buildReceiptInput(
            fixtureAudit({ scores: { overall: 140, performance: -5, accessibility: 94, bestPractices: 90, seo: 92 } }),
            'whyknot.live/screener/report/scan_x',
        )
        assert.strictEqual(input.overall, 100)
        assert.strictEqual(input.pillars[0].value, 0)
    })
})

describe('formatScanDate', () => {
    it('formats in UTC so the card date never shifts by timezone', () => {
        assert.strictEqual(formatScanDate('2026-12-03T09:00:00.000Z'), '3 Dec 2026')
        assert.strictEqual(formatScanDate('2026-01-15T23:30:00.000Z'), '15 Jan 2026')
    })

    it('answers empty for a timestamp it cannot read, never a guessed date', () => {
        assert.strictEqual(formatScanDate('not-a-date'), '')
        assert.strictEqual(formatScanDate(''), '')
    })
})

describe('layoutReceiptCard', () => {
    it('keeps every line inside the card width and the 630 height', () => {
        const layout = layoutReceiptCard(buildReceiptInput(fixtureAudit(), 'whyknot.live/screener/report/scan_abcdefghjkmn'), measure)
        const contentWidth = CARD_WIDTH - CARD_PADDING * 2
        for (const line of layout.domain.lines) {
            assert.ok(measure(line, layout.domain.size, 700) <= contentWidth, `domain line fits: ${line}`)
            assert.strictEqual(line, line.trim())
        }
        assert.strictEqual(layout.overall.value, '91')
        for (const row of layout.pillars) {
            const expected = (row.value / 100) * row.trackWidth
            assert.ok(Math.abs(row.fillWidth - expected) < 0.001, `${row.label} fill matches its score`)
            assert.ok(row.y + row.height <= CARD_HEIGHT, `${row.label} row inside the card`)
        }
        assert.ok(layout.footer.top + layout.footer.size <= CARD_HEIGHT, 'footer inside the card')
        for (const line of layout.footer.lines) {
            assert.ok(measure(line, layout.footer.size, 400) <= contentWidth, `footer line fits: ${line}`)
        }
        for (const line of layout.summary.lines) {
            assert.ok(measure(line, layout.summary.size, 400) <= contentWidth, `summary line fits: ${line}`)
        }
    })

    it('shrinks a long domain to fit instead of overflowing the card', () => {
        const long = 'a-very-long-subdomain-name-for-a-very-long-domain-name.example.com'
        const layout = layoutReceiptCard(
            buildReceiptInput(fixtureAudit({ domain: long }), 'whyknot.live/screener/report/scan_abcdefghjkmn'),
            measure,
        )
        const contentWidth = CARD_WIDTH - CARD_PADDING * 2
        assert.ok(layout.domain.lines.length >= 1)
        assert.ok(layout.domain.lines.length <= 2)
        for (const line of layout.domain.lines) {
            assert.ok(measure(line, layout.domain.size, 700) <= contentWidth, `long domain line fits: ${line}`)
        }
    })
})

describe('receiptFilename', () => {
    it('names the download after the scanned domain, sanitized', () => {
        assert.strictEqual(receiptFilename('linear.app'), 'whyknot-receipt-linear.app.png')
        assert.strictEqual(receiptFilename('  EXAMPLE.com/path '), 'whyknot-receipt-example.com.png')
    })
})
