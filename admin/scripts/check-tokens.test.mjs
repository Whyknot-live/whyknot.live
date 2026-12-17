import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const cliUrl = new URL('../../scripts/design-tokens/cli.mjs', import.meta.url).href;
const sharedTestsUrl = new URL('../../scripts/design-tokens/shared-tests.mjs', import.meta.url).href;
const { runTokenLinter } = await import(cliUrl);
const { registerSharedTokenLinterTests } = await import(sharedTestsUrl);

registerSharedTokenLinterTests('admin');

describe('admin token baseline integration', () => {
    it('passes against admin/scripts/token-baseline.json with zero regressions', () => {
        const packageRoot = fileURLToPath(new URL('../', import.meta.url));
        const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
        const baselinePath = fileURLToPath(new URL('./token-baseline.json', import.meta.url));

        const result = runTokenLinter({
            srcDir,
            packageRoot,
            baselinePath,
            packageName: 'admin',
            argv: [],
        });

        assert.equal(result.exitCode, 0, result.report.join('\n'));
        assert.equal(result.evaluation.unbaselinedFailures.length, 0);
        assert.equal(result.evaluation.exceeded.length, 0);
        assert.equal(result.evaluation.stale.length, 0);
    });
});
