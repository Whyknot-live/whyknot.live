import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';

// T-080 (11 Dec 2026): the report page carries a screenshot-ready receipt card drawn
// from the scan, and its copy no longer claims reports expire. Review fix (11 Dec):
// the positive-copy guard is scoped to the user-copy region (comments stripped
// first, house style), the persisted/not-persisted copy branches are both guarded,
// the sessionStorage audit is shape-checked before render, and the page clamps
// the overall score with the receipt lib's shared clamp. Source guards, house
// pattern. The card math itself is tested in screener-receipt.test.ts; the retention
// mechanism is tested in backend/src/tests/screener-reports.test.ts.

const root = new URL('../', import.meta.url);
const read = (rel: string) => (existsSync(new URL(rel, root)) ? readFileSync(new URL(rel, root), 'utf8') : '');

const report = read('pages/screener/report/[id].astro');
const scan = read('pages/screener/scan.astro');
const receiptLib = read('lib/screener-receipt.ts');

/** Comments stripped (house style), so a comment quoting copy can never pass a guard. */
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const userReport = stripComments(report);

describe('screener report page | receipt card', () => {
    it('renders the receipt canvas at the shared 1200x630 frame', () => {
        assert.ok(report.includes('data-receipt-canvas'), 'receipt canvas exists');
        assert.ok(report.includes('width="1200"'), 'canvas width is 1200');
        assert.ok(report.includes('height="630"'), 'canvas height is 630');
    });

    it('wires the download and the card-theme toggle to the receipt lib', () => {
        assert.ok(report.includes("from '../../../lib/screener-receipt'"), 'page imports the receipt lib');
        assert.ok(report.includes('data-receipt-download'), 'download button exists');
        assert.ok(report.includes('data-receipt-theme="light"'), 'light card theme button exists');
        assert.ok(report.includes('data-receipt-theme="dark"'), 'dark card theme button exists');
        assert.ok(report.includes('buildReceiptInput(receiptAudit'), 'card input is built from the rendered audit');
        assert.ok(receiptLib.includes('drawReceiptCard'), 'lib draws the card');
    });

    // m1: positive copy guarded in the stripped user-copy region, not the
    // file-top comment.
    it('says the report link does not expire (user copy, comments stripped)', () => {
        assert.ok(userReport.includes('does not expire'), 'non-expiring copy present in user copy');
    });

    it('never claims a short retention window or an expired report', () => {
        assert.strictEqual(report.includes('short window'), false, 'no short-window copy');
        assert.strictEqual(report.includes('has expired'), false, 'no expired-report title');
        assert.strictEqual(report.includes('kept for a short'), false, 'no kept-for-a-short copy');
    });

    it('names the unknown-link state without calling it expired', () => {
        assert.ok(report.includes('No report at this link'), 'empty state title exists');
        assert.ok(report.includes('There is no saved scan with this link'), 'empty state desc exists');
    });
});

describe('screener report page | review fix (M1: honest persistence copy)', () => {
    it('carries both receipt-desc copy branches behind a persisted conditional', () => {
        assert.ok(
            userReport.includes('id="report-receipt-desc"'),
            'receipt desc element carries an id the script sets',
        );
        const at = userReport.indexOf('receiptDescEl.textContent');
        assert.ok(at > 0, 'script sets the receipt desc copy');
        const region = userReport.slice(at, at + 700);
        assert.ok(region.includes('does not expire'), 'persisted branch keeps the non-expiring copy');
        assert.ok(region.includes('may vanish'), 'not-persisted branch says the report may vanish');
        assert.match(userReport, /persisted\s*\?/, 'copy is chosen by the persisted flag');
    });

    it('lands the scan persisted flag in sessionStorage and reads it back', () => {
        assert.ok(scan.includes('data.persisted'), 'scan page reads persisted from the scan response');
        assert.ok(scan.includes('_persisted'), 'scan page stores the persisted flag beside the audit');
        assert.ok(userReport.includes('_persisted'), 'report page reads the persisted flag');
    });

    it('shows a distinct temporarily-unavailable state for a store outage', () => {
        assert.ok(report.includes('report-unavailable'), 'unavailable state exists');
        assert.ok(report.includes('temporarily unavailable'), 'unavailable copy exists');
        assert.ok(report.includes('report_unavailable'), 'fetch path branches on the 503 error code');
    });
});

describe('screener report page | review fix (m3/m4: clamped + guarded render)', () => {
    it('validates the cached audit shape before casting/rendering it', () => {
        assert.ok(
            userReport.includes('isRenderableAudit(parsed, scanId)'),
            'sessionStorage parse is checked by the predicate',
        );
        const guardAt = userReport.indexOf('isRenderableAudit(parsed, scanId)');
        const renderAt = userReport.indexOf('render(parsed', guardAt);
        assert.ok(renderAt > guardAt, 'render happens only after the guard');
    });

    it('clamps the overall print and ring with the receipt clamp', () => {
        assert.ok(userReport.includes('clampScore(audit.scores.overall)'), 'page clamps overall via the shared helper');
        assert.ok(receiptLib.includes('export function clampScore'), 'receipt lib exports the clamp');
    });
});
