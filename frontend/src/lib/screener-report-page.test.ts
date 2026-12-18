import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { extractBlock, isGuardedByCondition, stripAstroComments, stripJsComments } from './guard-helpers';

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

const hasReceiptCanvas = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return clean.includes('data-receipt-canvas') && clean.includes('width="1200"') && clean.includes('height="630"');
};

const hasReceiptWiring = (reportSrc: string, libSrc: string): boolean => {
    const cleanReport = stripAstroComments(reportSrc);
    const cleanLib = stripJsComments(libSrc);
    return (
        cleanReport.includes("from '../../../lib/screener-receipt'") &&
        cleanReport.includes('data-receipt-download') &&
        cleanReport.includes('data-receipt-theme="light"') &&
        cleanReport.includes('data-receipt-theme="dark"') &&
        cleanReport.includes('buildReceiptInput(receiptAudit') &&
        cleanLib.includes('drawReceiptCard')
    );
};

const hasNonExpiringCopy = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        clean.includes('does not expire') &&
        !clean.includes('short window') &&
        !clean.includes('has expired') &&
        !clean.includes('kept for a short') &&
        clean.includes('No report at this link') &&
        clean.includes('There is no saved scan with this link')
    );
};

const hasPersistedReceiptDescBranches = (src: string): boolean => {
    const clean = stripAstroComments(src);
    if (!clean.includes('id="report-receipt-desc"')) return false;
    const block = extractBlock(clean, /if\s*\(\s*receiptDescEl\s*\)/);
    if (!block) return false;
    return (
        block.includes('receiptDescEl.textContent') &&
        /persisted\s*\?/.test(block) &&
        block.includes('does not expire') &&
        block.includes('may vanish')
    );
};

const wiresPersistedSessionFlag = (scanSrc: string, reportSrc: string): boolean => {
    const cleanScan = stripAstroComments(scanSrc);
    const cleanReport = stripAstroComments(reportSrc);
    return (
        cleanScan.includes('data.persisted') && cleanScan.includes('_persisted') && cleanReport.includes('_persisted')
    );
};

const hasUnavailableState = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        clean.includes('report-unavailable') &&
        clean.includes('temporarily unavailable') &&
        clean.includes('report_unavailable')
    );
};

const guardsRenderWithIsRenderableAudit = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return isGuardedByCondition(clean, 'isRenderableAudit(parsed, scanId)', /\brender\s*\(\s*parsed\b/);
};

const clampsOverallWithSharedHelper = (reportSrc: string, libSrc: string): boolean =>
    stripAstroComments(reportSrc).includes('clampScore(audit.scores.overall)') &&
    stripJsComments(libSrc).includes('export function clampScore');

describe('screener report page | receipt card', () => {
    it('renders the receipt canvas at the shared 1200x630 frame', () => {
        assert.strictEqual(hasReceiptCanvas(report), true);
    });

    it('negative control: missing canvas dimensions fails the receipt canvas guard', () => {
        assert.strictEqual(hasReceiptCanvas('<canvas data-receipt-canvas width="600" height="315"></canvas>'), false);
    });

    it('wires the download and the card-theme toggle to the receipt lib', () => {
        assert.strictEqual(hasReceiptWiring(report, receiptLib), true);
    });

    it('negative control: dropping the download control fails the receipt wiring guard', () => {
        assert.strictEqual(
            hasReceiptWiring(report.replace(/data-receipt-download/g, 'data-removed'), receiptLib),
            false,
        );
    });

    it('says the report link does not expire and never claims expiration (comments stripped)', () => {
        assert.strictEqual(hasNonExpiringCopy(report), true);
    });

    it('negative control: expired copy or comment-only non-expiring promise fails the copy guard', () => {
        assert.strictEqual(hasNonExpiringCopy(`${report}\n<p>This report has expired</p>`), false);
        assert.strictEqual(
            hasNonExpiringCopy(
                '<!-- does not expire --><p>No report at this link</p><p>There is no saved scan with this link</p>',
            ),
            false,
        );
    });
});

describe('screener report page | review fix (M1: honest persistence copy)', () => {
    it('carries both receipt-desc copy branches behind a persisted conditional', () => {
        assert.strictEqual(hasPersistedReceiptDescBranches(report), true);
    });

    it('negative control: dropping the not-persisted branch fails the receipt-desc guard', () => {
        const alwaysPermanent = `
            <p id="report-receipt-desc"></p>
            <script>
                if (receiptDescEl) {
                    receiptDescEl.textContent = 'This report link does not expire.';
                }
            </script>
        `;
        assert.strictEqual(hasPersistedReceiptDescBranches(alwaysPermanent), false);
    });

    it('lands the scan persisted flag in sessionStorage and reads it back', () => {
        assert.strictEqual(wiresPersistedSessionFlag(scan, report), true);
    });

    it('negative control: omitting _persisted from scan page fails the session flag guard', () => {
        assert.strictEqual(wiresPersistedSessionFlag(scan.replace(/_persisted/g, '_dropped'), report), false);
    });

    it('shows a distinct temporarily-unavailable state for a store outage', () => {
        assert.strictEqual(hasUnavailableState(report), true);
    });

    it('negative control: removing report_unavailable branch fails the unavailable guard', () => {
        assert.strictEqual(hasUnavailableState(report.replace(/report_unavailable/g, 'not_found')), false);
    });
});

describe('screener report page | review fix (m3/m4: clamped + guarded render)', () => {
    it('validates the cached audit shape before casting/rendering it', () => {
        assert.strictEqual(
            guardsRenderWithIsRenderableAudit(report),
            true,
            'render(parsed, ...) must sit inside a conditional branch guarded by isRenderableAudit(parsed, scanId)',
        );
    });

    it('negative control: calling render(parsed) outside the isRenderableAudit branch fails the guard', () => {
        const unbranched = `
            <script>
                async function load() {
                    if (cached) {
                        const parsed = JSON.parse(cached);
                        if (isRenderableAudit(parsed, scanId)) {
                            console.log('checked');
                        }
                        render(parsed, persisted);
                    }
                }
            </script>
        `;
        assert.strictEqual(guardsRenderWithIsRenderableAudit(unbranched), false, 'unbranched render(parsed) must fail');

        const missingReturn = `
            <script>
                async function load() {
                    if (cached) {
                        const parsed = JSON.parse(cached);
                        if (!isRenderableAudit(parsed, scanId)) {
                            showEmpty();
                        }
                        render(parsed, persisted);
                    }
                }
            </script>
        `;
        assert.strictEqual(guardsRenderWithIsRenderableAudit(missingReturn), false, 'guard without return must fail');
    });

    it('clamps the overall print and ring with the receipt clamp', () => {
        assert.strictEqual(clampsOverallWithSharedHelper(report, receiptLib), true);
    });

    it('negative control: using raw audit.scores.overall without clampScore fails the guard', () => {
        assert.strictEqual(
            clampsOverallWithSharedHelper(
                report.replace('clampScore(audit.scores.overall)', 'audit.scores.overall'),
                receiptLib,
            ),
            false,
        );
    });
});
