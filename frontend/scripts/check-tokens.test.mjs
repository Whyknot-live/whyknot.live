import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runTokenLinter } from '../../scripts/design-tokens/cli.mjs';
import { registerSharedTokenLinterTests } from '../../scripts/design-tokens/shared-tests.mjs';

registerSharedTokenLinterTests('frontend');

describe('frontend token baseline integration', () => {
    it('passes against frontend/scripts/token-baseline.json with zero strict regressions', () => {
        const packageRoot = fileURLToPath(new URL('../', import.meta.url));
        const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
        const baselinePath = fileURLToPath(new URL('./token-baseline.json', import.meta.url));

        const result = runTokenLinter({
            srcDir,
            packageRoot,
            baselinePath,
            packageName: 'frontend',
            argv: [],
        });

        assert.equal(result.exitCode, 0, result.report.join('\n'));
        assert.equal(result.evaluation.unbaselinedFailures.length, 0);
        assert.equal(result.evaluation.exceeded.length, 0);
        assert.equal(result.evaluation.stale.length, 0);
    });
});
