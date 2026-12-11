import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'

// T-080 (11 Dec 2026): the report page carries a screenshot-ready receipt card drawn
// from the scan, and its copy no longer claims reports expire. Source guards, house
// pattern. The card math itself is tested in screener-receipt.test.ts; the retention
// mechanism is tested in backend/src/tests/screener-reports.test.ts.

const root = new URL('../', import.meta.url)
const read = (rel: string) => (existsSync(new URL(rel, root)) ? readFileSync(new URL(rel, root), 'utf8') : '')

const report = read('pages/screener/report/[id].astro')
const receiptLib = read('lib/screener-receipt.ts')

describe('screener report page | receipt card', () => {
    it('renders the receipt canvas at the shared 1200x630 frame', () => {
        assert.ok(report.includes('data-receipt-canvas'), 'receipt canvas exists')
        assert.ok(report.includes('width="1200"'), 'canvas width is 1200')
        assert.ok(report.includes('height="630"'), 'canvas height is 630')
    })

    it('wires the download and the card-theme toggle to the receipt lib', () => {
        assert.ok(report.includes("from '../../../lib/screener-receipt'"), 'page imports the receipt lib')
        assert.ok(report.includes('data-receipt-download'), 'download button exists')
        assert.ok(report.includes('data-receipt-theme="light"'), 'light card theme button exists')
        assert.ok(report.includes('data-receipt-theme="dark"'), 'dark card theme button exists')
        assert.ok(report.includes('buildReceiptInput(receiptAudit'), 'card input is built from the rendered audit')
        assert.ok(receiptLib.includes('drawReceiptCard'), 'lib draws the card')
    })

    it('says the report link does not expire', () => {
        assert.ok(report.includes('does not expire'), 'non-expiring copy present')
    })

    // NC: restore the old expiry claim and this guard must fail.
    it('never claims a short retention window or an expired report', () => {
        assert.strictEqual(report.includes('short window'), false, 'no short-window copy')
        assert.strictEqual(report.includes('has expired'), false, 'no expired-report title')
        assert.strictEqual(report.includes('kept for a short'), false, 'no kept-for-a-short copy')
    })

    it('names the unknown-link state without calling it expired', () => {
        assert.ok(report.includes('No report at this link'), 'empty state title exists')
        assert.ok(report.includes('There is no saved scan with this link'), 'empty state desc exists')
    })
})
