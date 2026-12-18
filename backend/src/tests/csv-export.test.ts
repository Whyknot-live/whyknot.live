import { describe, it } from 'node:test';
import assert from 'node:assert';
import { toCsvField } from '../routes/admin';

describe('toCsvField CSV neutralization', () => {
    it('returns empty quoted field for null, undefined, and empty string', () => {
        assert.strictEqual(toCsvField(null), '""');
        assert.strictEqual(toCsvField(undefined), '""');
        assert.strictEqual(toCsvField(''), '""');
    });

    it('preserves normal strings, emails, ISO timestamps, and numbers', () => {
        assert.strictEqual(toCsvField('test@example.com'), '"test@example.com"');
        assert.strictEqual(toCsvField('user+tag@example.com'), '"user+tag@example.com"');
        assert.strictEqual(toCsvField('2026-12-09T23:23:48.000Z'), '"2026-12-09T23:23:48.000Z"');
        assert.strictEqual(toCsvField('AI tools; Productivity'), '"AI tools; Productivity"');
        assert.strictEqual(toCsvField(42), '"42"');
        assert.strictEqual(toCsvField('   '), '"   "');
    });

    it('escapes embedded double quotes', () => {
        assert.strictEqual(toCsvField('say "hello"'), '"say ""hello"""');
    });

    it('neutralizes values starting with formula trigger characters', () => {
        assert.strictEqual(toCsvField('=1+1'), `"'=1+1"`);
        assert.strictEqual(toCsvField('+1+1'), `"'+1+1"`);
        assert.strictEqual(toCsvField('-1+1'), `"'-1+1"`);
        assert.strictEqual(toCsvField('@SUM(1+1)'), `"'@SUM(1+1)"`);
        assert.strictEqual(toCsvField('\tfoo'), `"'\tfoo"`);
        assert.strictEqual(toCsvField('\rfoo'), `"'\rfoo"`);
    });

    it('neutralizes formula trigger characters preceded by spaces or tabs', () => {
        assert.strictEqual(toCsvField(' =1+1'), `"' =1+1"`);
        assert.strictEqual(toCsvField('   +cmd'), `"'   +cmd"`);
        assert.strictEqual(toCsvField('  -2+3'), `"'  -2+3"`);
        assert.strictEqual(toCsvField(' @SUM(A1)'), `"' @SUM(A1)"`);
        assert.strictEqual(toCsvField('\t=1+1'), `"'\t=1+1"`);
        assert.strictEqual(toCsvField(' \t=1+1'), `"' \t=1+1"`);
        assert.strictEqual(toCsvField(' \r=1+1'), `"' \r=1+1"`);
    });

    it('neutralizes formulas containing embedded quotes', () => {
        assert.strictEqual(
            toCsvField('=HYPERLINK("http://example.com","click")'),
            `"'=HYPERLINK(""http://example.com"",""click"")"`,
        );
    });

    it('checks multi-interest strings on the final serialized field', () => {
        assert.strictEqual(toCsvField(['=1+1', 'AI'].join('; ')), `"'=1+1; AI"`);
        assert.strictEqual(toCsvField(['AI', '=1+1'].join('; ')), '"AI; =1+1"');
    });
});
