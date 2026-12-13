/* Ranking weights and decay.
 *
 * Jay's picks Q22 = A and Q23 = A (4 Dec 2026): "makers vote, a verified domain carries full
 * weight", and decayed velocity. The plan this implements, including why the half-life is 14 days
 * and not 7 or 30, is lane/plans/ranking-weights-decay-2026-12-04.md in the project books.
 *
 * Two rules, kept in one place so the published methodology page and the board cannot disagree:
 *   1. a vote is worth its source's weight - a verified maker's vote is the only identity we can
 *      prove, so it is the only full one;
 *   2. a launch's velocity contribution halves every milepost, so a live launch can outrank last
 *      month's bigger spike without anyone editing the board.
 */

/**
 * What one vote is worth, by whether the voter proved a domain.
 *
 * Jay's words, 4 Dec: "makers vote, a verified domain carries full weight", and his re-steer the
 * same day: "verified full, unverified a quarter". Two tiers, not three - an earlier draft of this
 * file invented a third tier at 0.1 for anonymous visitors, which was my number and not his. It is
 * gone; a source he did not name does not get a weight he did not give.
 */
export const VOTE_WEIGHTS = {
    /** A maker whose domain an editor approved. The only identity we can prove, so the full vote. */
    verified: 1,
    /** A vote we cannot tie to a domain. Worth a quarter: present, and never equal. */
    unverified: 0.25,
} as const;

export type VoteSource = keyof typeof VOTE_WEIGHTS;

/** How many votes of each kind a launch collected, when we know. */
export type VotesBySource = Partial<Record<VoteSource, number>>;

/**
 * A launch's velocity contribution halves over this many days.
 *
 * Fourteen because the launch board turns over weekly: it keeps ~50% of its rate at day 14 and
 * ~6% at day 56, so a genuinely live launch beats a stale spike, while a launch still being voted
 * on is not punished. Seven makes the board a one-week memory; thirty barely changes today's order.
 */
export const VELOCITY_HALF_LIFE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

function isSource(value: string): value is VoteSource {
    return Object.prototype.hasOwnProperty.call(VOTE_WEIGHTS, value);
}

/**
 * Sum a launch's votes by weight.
 *
 * Falls back to the stored integer at full weight when the record carries no breakdown, so the board
 * keeps working on every launch already in the store. A count that is negative, fractional-negative
 * or attributed to a source we do not know is refused loudly: silently counting it as zero would
 * make the published weights a lie.
 */
export function weightedVotes(votes: number, bySource?: VotesBySource | null): number {
    if (!bySource) {
        if (!Number.isFinite(votes) || votes < 0) {
            throw new RangeError(`weightedVotes: vote count must be a finite number >= 0, got ${votes}`);
        }
        return votes * VOTE_WEIGHTS.verified;
    }

    let total = 0;
    for (const [source, count] of Object.entries(bySource)) {
        if (count === undefined) continue;
        if (!isSource(source)) {
            throw new RangeError(`weightedVotes: unknown vote source "${source}"`);
        }
        if (!Number.isFinite(count) || count < 0) {
            throw new RangeError(`weightedVotes: ${source} count must be a finite number >= 0, got ${count}`);
        }
        total += count * VOTE_WEIGHTS[source];
    }
    return total;
}

/**
 * Real age in days, never negative.
 *
 * Decay uses this, not `daysLive`: a launch published this morning has no age to decay, and giving
 * it a one-day floor would quietly shave ~5% off a brand-new launch's velocity.
 */
export function ageInDays(publishedAt: Date, now: number): number {
    return Math.max(0, (now - publishedAt.valueOf()) / DAY_MS);
}

/** Days a launch has been live, never less than one, so a same-day launch cannot divide by zero. */
export function daysLive(publishedAt: Date, now: number): number {
    return Math.max(1, ageInDays(publishedAt, now));
}

/**
 * Velocity with decay: the undecayed per-day rate, multiplied by a half-life falloff.
 *
 * `rate` is passed in rather than recomputed so this stays the one place decay is defined, and
 * nothing that reads it should change by accident.
 */
export function decayedVelocity(rate: number, publishedAt: Date, now: number): number {
    return rate * Math.pow(0.5, ageInDays(publishedAt, now) / VELOCITY_HALF_LIFE_DAYS);
}

/**
 * The undecayed backing rate the boards sort on: weighted votes plus triple-weighted discussion,
 * per day live.
 *
 * This lives here, beside the weights, because the published rule and the sum must be the same
 * function. It used to live in `content.ts` reading raw `votes`, which meant `/legal/methodology`
 * told a reader a verified vote counts double an unverified one while no page applied either
 * number. `content.ts` and `launch-events.ts` now both delegate to this.
 *
 * Discussion is weighted three because a reply costs a person more than a click; it is an
 * editorial multiplier, not a vote, so it is not in `VOTE_WEIGHTS`.
 */
export function backingVelocity(
    launch: {
        votes: number;
        comments: number;
        votesBySource?: VotesBySource | null;
        publishedAt: Date;
    },
    now: number,
): number {
    return (
        (weightedVotes(launch.votes, launch.votesBySource) + launch.comments * 3) / daysLive(launch.publishedAt, now)
    );
}

/** One board row: the launch with the position it holds on the board. */
export interface RankedLaunch<T> {
    rank: number;
    launch: T;
}

/**
 * Order a board by velocity and number the rows.
 *
 * The rank a reader sees and the order the board holds must be one thing, so the
 * number is derived from the sorted array rather than counted in the markup.
 * Sorting a copy leaves the store's own order untouched.
 */
export function rankedBoard<
    T extends { votes: number; comments: number; votesBySource?: VotesBySource | null; publishedAt: Date },
>(launches: readonly T[], now: number): RankedLaunch<T>[] {
    return [...launches]
        .sort((a, b) => backingVelocity(b, now) - backingVelocity(a, now))
        .map((launch, index) => ({ rank: index + 1, launch }));
}
