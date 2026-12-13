import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    VELOCITY_HALF_LIFE_DAYS,
    VOTE_WEIGHTS,
    ageInDays,
    backingVelocity,
    daysLive,
    decayedVelocity,
    weightedVotes,
} from './ranking';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-04T12:00:00Z').valueOf();
const daysAgo = (n: number) => new Date(NOW - n * DAY);

describe('weightedVotes', () => {
    it('treats a record with no breakdown as full weight per vote', () => {
        assert.strictEqual(weightedVotes(12), 12 * VOTE_WEIGHTS.verified);
        assert.strictEqual(weightedVotes(0), 0);
    });

    it('sums a mixed set by weight', () => {
        const total = weightedVotes(0, { verified: 10, unverified: 20 });
        assert.strictEqual(total, 10 * 1 + 20 * 0.25);
    });

    it('refuses a negative count instead of counting it as zero', () => {
        assert.throws(() => weightedVotes(-1), RangeError);
        assert.throws(() => weightedVotes(0, { unverified: -3 }), RangeError);
    });

    it('refuses a source it does not know', () => {
        assert.throws(() => weightedVotes(0, { stranger: 1 } as never), RangeError);
    });

    it('skips an undefined source rather than treating it as zero-weighted votes', () => {
        assert.strictEqual(weightedVotes(0, { unverified: 5, verified: undefined }), 5 * 0.25);
    });
});

describe('daysLive', () => {
    it('never reports less than one day, so a same-day launch cannot divide by zero', () => {
        assert.strictEqual(daysLive(daysAgo(0), NOW), 1);
        assert.strictEqual(daysLive(new Date(NOW + DAY), NOW), 1);
    });

    it('counts real days once they exist', () => {
        assert.strictEqual(daysLive(daysAgo(7), NOW), 7);
    });
});

describe('ageInDays', () => {
    it('is zero for a launch published now and never negative for a future stamp', () => {
        assert.strictEqual(ageInDays(daysAgo(0), NOW), 0);
        assert.strictEqual(ageInDays(new Date(NOW + DAY), NOW), 0);
    });
});

describe('decayedVelocity', () => {
    it('leaves a brand-new launch at its rate', () => {
        assert.strictEqual(decayedVelocity(100, daysAgo(0), NOW), 100);
    });

    it('halves the rate at exactly the half-life', () => {
        const half = decayedVelocity(100, daysAgo(VELOCITY_HALF_LIFE_DAYS), NOW);
        assert.ok(Math.abs(half - 50) < 1e-9, `expected ~50, got ${half}`);
    });

    it('is zero for a launch nobody voted on, and never NaN', () => {
        const zero = decayedVelocity(0, daysAgo(30), NOW);
        assert.strictEqual(zero, 0);
        assert.ok(!Number.isNaN(zero));
    });

    it('falls further the older a launch is', () => {
        const week = decayedVelocity(100, daysAgo(7), NOW);
        const month = decayedVelocity(100, daysAgo(30), NOW);
        assert.ok(week > month);
    });
});

describe('the order the board shows', () => {
    const oldSpike = { rate: 50, publishedAt: daysAgo(56) };
    const newModest = { rate: 20, publishedAt: daysAgo(1) };

    it('puts a live modest launch above an old big spike', () => {
        const old = decayedVelocity(oldSpike.rate, oldSpike.publishedAt, NOW);
        const fresh = decayedVelocity(newModest.rate, newModest.publishedAt, NOW);
        assert.ok(fresh > old, `fresh ${fresh} should beat old ${old}`);
    });

    it('proves the constant is what does the work: at a 60-day half-life the old spike wins', () => {
        // The negative control. Same two launches, same code, a slower falloff - and the order
        // flips. If this ever passes with the shipped half-life, decay has stopped mattering.
        const slow = (rate: number, publishedAt: Date) => rate * Math.pow(0.5, daysLive(publishedAt, NOW) / 60);
        const old = slow(oldSpike.rate, oldSpike.publishedAt);
        const fresh = slow(newModest.rate, newModest.publishedAt);
        assert.ok(old > fresh, `with a slow falloff the old spike ${old} should beat the fresh ${fresh}`);
    });
});

describe('the published weights', () => {
    it('keeps every weight between 0 and 1 inclusive', () => {
        for (const [source, weight] of Object.entries(VOTE_WEIGHTS)) {
            assert.ok(weight > 0 && weight <= 1, `${source} weight ${weight} outside (0, 1]`);
        }
    });

    it('gives a verified domain the full vote and an unverified one a quarter', () => {
        assert.strictEqual(VOTE_WEIGHTS.verified, 1);
        assert.strictEqual(VOTE_WEIGHTS.unverified, 0.25);
        assert.ok(VOTE_WEIGHTS.verified > VOTE_WEIGHTS.unverified);
    });

    it('has exactly the two tiers Jay named, so no invented third weight can creep back in', () => {
        assert.deepStrictEqual(Object.keys(VOTE_WEIGHTS).sort(), ['unverified', 'verified']);
    });
});

describe('backingVelocity (the number both boards sort on)', () => {
    // The failure this replaces: `content.ts` computed `(votes + comments * 3) / days` on the raw
    // count, so /legal/methodology published a weight nothing applied. Same raw total, different
    // makeup, and the weighted row must win or the published rule is still a lie.
    it('ranks two launches with the same raw total by the tally, not the total', () => {
        const verified = backingVelocity(
            { votes: 20, comments: 0, votesBySource: { verified: 20 }, publishedAt: daysAgo(4) },
            NOW,
        );
        const unverified = backingVelocity(
            { votes: 20, comments: 0, votesBySource: { unverified: 20 }, publishedAt: daysAgo(4) },
            NOW,
        );
        assert.ok(verified > unverified, `verified ${verified} should beat unverified ${unverified}`);
        assert.strictEqual(verified, 5);
        assert.strictEqual(unverified, 1.25);
    });

    // Negative control: with no breakdown the stored integer is taken at full weight, so a store
    // that has not written a tally yet still produces a usable board instead of zeros.
    it('falls back to the stored count when there is no tally', () => {
        const plain = backingVelocity({ votes: 10, comments: 0, publishedAt: daysAgo(2) }, NOW);
        assert.strictEqual(plain, 5);
        assert.strictEqual(
            plain,
            backingVelocity({ votes: 10, comments: 0, votesBySource: null, publishedAt: daysAgo(2) }, NOW),
        );
    });

    it('still counts discussion at triple weight, per day live', () => {
        const rate = backingVelocity({ votes: 0, comments: 4, publishedAt: daysAgo(2) }, NOW);
        assert.strictEqual(rate, (4 * 3) / 2);
        // A same-day launch divides by one day, never by zero.
        assert.strictEqual(backingVelocity({ votes: 0, comments: 3, publishedAt: new Date(NOW) }, NOW), 9);
    });

    it('refuses a negative tally rather than ranking it', () => {
        assert.throws(
            () =>
                backingVelocity(
                    { votes: 0, comments: 0, votesBySource: { verified: -1 }, publishedAt: daysAgo(1) },
                    NOW,
                ),
            RangeError,
        );
    });
});
