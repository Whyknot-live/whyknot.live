import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    clampScore,
    formatScoreValueText,
    getScoreBand,
    getScoreBandLabel,
} from './score-band';

describe('clampScore', () => {
    it('preserves boundary scores within 0 to 100', () => {
        assert.strictEqual(clampScore(0), 0);
        assert.strictEqual(clampScore(49), 49);
        assert.strictEqual(clampScore(50), 50);
        assert.strictEqual(clampScore(89), 89);
        assert.strictEqual(clampScore(90), 90);
        assert.strictEqual(clampScore(100), 100);
    });

    it('clamps out-of-range and non-finite values', () => {
        assert.strictEqual(clampScore(-5), 0);
        assert.strictEqual(clampScore(120), 100);
        assert.strictEqual(clampScore(Number.NaN), 0);
        assert.strictEqual(clampScore(Number.POSITIVE_INFINITY), 0);
        assert.strictEqual(clampScore(Number.NEGATIVE_INFINITY), 0);
        assert.ok(Object.is(clampScore(-0.1), 0));
    });

    it('rounds fractional scores consistently', () => {
        assert.strictEqual(clampScore(89.6), 90);
        assert.strictEqual(clampScore(49.4), 49);
    });
});

describe('getScoreBand', () => {
    it('maps boundary scores to poor, soso, and good bands', () => {
        assert.strictEqual(getScoreBand(0), 'poor');
        assert.strictEqual(getScoreBand(49), 'poor');
        assert.strictEqual(getScoreBand(50), 'soso');
        assert.strictEqual(getScoreBand(89), 'soso');
        assert.strictEqual(getScoreBand(90), 'good');
        assert.strictEqual(getScoreBand(100), 'good');
    });

    it('clamps out-of-range scores before classifying', () => {
        assert.strictEqual(getScoreBand(-5), 'poor');
        assert.strictEqual(getScoreBand(120), 'good');
    });
});

describe('getScoreBandLabel', () => {
    it('returns visible text labels for each band', () => {
        assert.strictEqual(getScoreBandLabel('good'), 'Good');
        assert.strictEqual(getScoreBandLabel('soso'), 'Needs work');
        assert.strictEqual(getScoreBandLabel('poor'), 'Poor');
    });
});

describe('formatScoreValueText', () => {
    it('formats score, scale, and band label for assistive technology', () => {
        assert.strictEqual(formatScoreValueText(94), '94 out of 100, Good');
        assert.strictEqual(formatScoreValueText(88), '88 out of 100, Needs work');
        assert.strictEqual(formatScoreValueText(42), '42 out of 100, Poor');
    });

    it('clamps out-of-range scores in formatted value text', () => {
        assert.strictEqual(formatScoreValueText(-5), '0 out of 100, Poor');
        assert.strictEqual(formatScoreValueText(120), '100 out of 100, Good');
    });
});
