import { describe, it } from 'node:test';
import assert from 'node:assert';
import { checkLlmsTxt } from './llms-check';

const VALID = `# WhyKnot

> A hand-curated directory of websites worth finding, with the evidence behind every score.

Base URL: https://www.whyknot.live

## Sites
- [Linear](https://linear.app): Project tracking, built for speed.
- [Resend](https://resend.com): Email for developers.

## Optional
- [Changelog](https://www.whyknot.live/changelog): What shipped and when.
`;

function stateOf(report: ReturnType<typeof checkLlmsTxt>, code: string): string {
    const check = report.checks.find((entry) => entry.code === code);
    assert.ok(check, `missing check ${code}`);
    return check.state;
}

describe('checkLlmsTxt', () => {
    it('runs exactly eight checks and passes a file in the spec shape', () => {
        const report = checkLlmsTxt(VALID);
        assert.strictEqual(report.checks.length, 8);
        assert.deepStrictEqual(report.counts, { pass: 8, warn: 0, fail: 0 });
        assert.strictEqual(report.title, 'WhyKnot');
        assert.strictEqual(report.linkCount, 3);
    });

    it('fails an HTML page served at /llms.txt (soft 404 or SPA catch-all)', () => {
        const report = checkLlmsTxt(
            '<!doctype html>\n<html lang="en"><head><title>Not found</title></head><body></body></html>',
        );
        assert.strictEqual(stateOf(report, 'NOT_HTML'), 'fail');
        assert.strictEqual(report.checks.find((c) => c.code === 'NOT_HTML')?.line, 1);
        assert.strictEqual(stateOf(report, 'H1_REQUIRED'), 'fail');
    });

    it('fails a file with no H1, which is the one required section', () => {
        const report = checkLlmsTxt('A directory of sites.\n\n## Sites\n- [Linear](https://linear.app)\n');
        assert.strictEqual(stateOf(report, 'H1_REQUIRED'), 'fail');
        assert.strictEqual(report.title, null);
    });

    it('warns, not fails, on a missing optional summary and section', () => {
        const report = checkLlmsTxt('# WhyKnot\n\nJust prose, no list.\n');
        assert.strictEqual(stateOf(report, 'BLOCKQUOTE_SUMMARY'), 'warn');
        assert.strictEqual(stateOf(report, 'SECTIONS'), 'warn');
        assert.strictEqual(stateOf(report, 'LINKS_PRESENT'), 'fail');
    });

    it('fails a bullet that is prose instead of a link, and names its line', () => {
        const report = checkLlmsTxt(
            '# WhyKnot\n\n> Summary.\n\n## Sites\n- [Linear](https://linear.app)\n- Just some prose\n',
        );
        assert.strictEqual(stateOf(report, 'LINK_FORM'), 'fail');
        assert.strictEqual(report.checks.find((c) => c.code === 'LINK_FORM')?.line, 7);
    });

    it('fails a relative Base URL', () => {
        assert.strictEqual(stateOf(checkLlmsTxt('# X\n\nBase URL: /docs\n'), 'BASE_URL'), 'fail');
        assert.strictEqual(stateOf(checkLlmsTxt('# X\n\nBase URL: https://x.dev\n'), 'BASE_URL'), 'pass');
    });

    it('fails a placeholder target and warns on a repeated one', () => {
        assert.strictEqual(stateOf(checkLlmsTxt('# X\n\n## Sites\n- [Nowhere](#)\n'), 'LINK_TARGET'), 'fail');
        const repeated = checkLlmsTxt('# X\n\n## Sites\n- [A](https://a.dev)\n- [B](https://a.dev)\n');
        assert.strictEqual(stateOf(repeated, 'LINK_TARGET'), 'warn');
    });

    it('fails an empty paste instead of reporting a clean file', () => {
        const report = checkLlmsTxt('   \n');
        assert.strictEqual(stateOf(report, 'NOT_HTML'), 'fail');
        assert.strictEqual(report.counts.pass < 8, true);
    });
});
