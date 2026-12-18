import { describe, it } from 'node:test';
import assert from 'node:assert';
import { isoDay, score, text } from './coerce';

describe('text', () => {
    it('returns trimmed non-empty strings', () => {
        assert.strictEqual(text('hello'), 'hello');
        assert.strictEqual(text('  hello world  '), 'hello world');
    });

    it('returns null for blank strings and non-strings', () => {
        assert.strictEqual(text(''), null);
        assert.strictEqual(text('   \t\n  '), null);
        assert.strictEqual(text(null), null);
        assert.strictEqual(text(undefined), null);
        assert.strictEqual(text(42), null);
        assert.strictEqual(text(true), null);
        assert.strictEqual(text({}), null);
        assert.strictEqual(text(['hello']), null);
    });
});

describe('isoDay', () => {
    it('accepts plain YYYY-MM-DD strings with optional surrounding whitespace', () => {
        assert.strictEqual(isoDay('2026-12-03'), '2026-12-03');
        assert.strictEqual(isoDay('  2026-01-09  '), '2026-01-09');
    });

    it('rejects timestamps, non-ISO formats, and non-strings', () => {
        assert.strictEqual(isoDay('2026-12-03T00:00:00Z'), null);
        assert.strictEqual(isoDay('03/12/2026'), null);
        assert.strictEqual(isoDay('2026-1-3'), null);
        assert.strictEqual(isoDay(''), null);
        assert.strictEqual(isoDay(new Date('2026-12-03T00:00:00Z')), null);
        assert.strictEqual(isoDay(20261203), null);
        assert.strictEqual(isoDay(null), null);
    });
});

describe('score', () => {
    it('rounds finite numbers and clamps them to [0, 100]', () => {
        assert.strictEqual(score(0), 0);
        assert.strictEqual(score(100), 100);
        assert.strictEqual(score(87.4), 87);
        assert.strictEqual(score(87.5), 88);
        assert.strictEqual(score(-12), 0);
        assert.strictEqual(score(145.9), 100);
    });

    it('returns null for non-finite or non-numeric values', () => {
        assert.strictEqual(score(Number.NaN), null);
        assert.strictEqual(score(Number.POSITIVE_INFINITY), null);
        assert.strictEqual(score(Number.NEGATIVE_INFINITY), null);
        assert.strictEqual(score('90'), null);
        assert.strictEqual(score(null), null);
        assert.strictEqual(score(undefined), null);
        assert.strictEqual(score({}), null);
    });
});
