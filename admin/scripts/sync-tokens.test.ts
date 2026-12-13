/**
 * Guards the token-drift report against saying zero while the check fails.
 *
 * 5 Dec 2026: a card-radius fix touched only frontend/src/styles/tokens.css, so the
 * admin copy drifted inside the .card rule body while every custom property still
 * matched. The check exited 1 but its summary counted only custom-property
 * declarations and printed "tokens with other values: 0", telling a reviewer
 * nothing was different.
 *
 * These fixtures are identical in every custom property and differ only inside the
 * .card rule, so the declaration counts are all zero; the report must still name a
 * non-zero rule-line count.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HEADER, checkTokens, compareTokens } from './sync-tokens-lib';

const frontendSource = `:root {
    --color-accent-500: #189386;
    --radius-lg: 12px;
}

.card {
    border-radius: var(--radius-lg);
    padding: var(--space-6);
    gap: var(--space-3);
}
`;

const adminDriftedBody = `:root {
    --color-accent-500: #189386;
    --radius-lg: 12px;
}

.card {
    border-radius: clamp(1.2rem, 3vw, 2.2rem);
    padding: clamp(1.8rem, 2vw, 2.5rem) clamp(1.6rem, 2vw, 2rem);
    gap: 1rem;
}
`;

describe('sync-tokens drift report', () => {
    it('names rule-body drift when every custom property matches', () => {
        const actual = HEADER + adminDriftedBody;
        const diff = compareTokens(frontendSource, actual);
        assert.equal(diff.declarationCount, 0, 'fixtures must differ only in rule bodies');
        assert.ok(diff.ruleLineCount > 0, 'rule-line count must be non-zero for rule-body drift');

        const result = checkTokens(frontendSource, actual);
        assert.equal(result.exitCode, 1, 'drifted files must exit 1');

        const report = result.report.join('\n');
        assert.match(report, /rule lines that differ: [1-9]\d*/, 'report must print a non-zero rule-line count');
        assert.match(
            report,
            /the difference is in rule bodies, not custom properties/,
            'report must say the drift is in rule bodies',
        );
        const ruleLine = result.report.find((line) => line.includes('rule lines that differ:'));
        assert.ok(ruleLine && !ruleLine.trim().endsWith(': 0'), 'report must never print a zero rule-line count');
    });

    it('reports zero and exits 0 for identical files', () => {
        const actual = HEADER + frontendSource;
        const diff = compareTokens(frontendSource, actual);
        assert.equal(diff.declarationCount, 0);
        assert.equal(diff.ruleLineCount, 0);

        const result = checkTokens(frontendSource, actual);
        assert.equal(result.exitCode, 0, 'identical files must exit 0');
        assert.deepEqual(result.report, []);
    });
});
