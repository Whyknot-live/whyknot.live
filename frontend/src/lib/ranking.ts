/* How the boards are ordered.
 *
 * Every board that names a winner or a rank goes by votes alone (`byVotes` in `vote-rules.ts`).
 * Rising is the one exception: it shows what is moving now, so it reads votes and comments per day
 * and lets old ones fade. It crowns nobody.
 */
import { byVotes, type VotedLaunch } from './vote-rules'

/**
 * On Rising, a launch's momentum halves over this many days.
 *
 * Fourteen because the launch board turns over weekly: it keeps ~50% of its rate at day 14 and
 * ~6% at day 56, so a genuinely live launch beats a stale spike, while a launch still being voted
 * on is not punished. Seven makes the board a one-week memory; thirty barely changes today's order.
 */
export const VELOCITY_HALF_LIFE_DAYS = 14

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Real age in days, never negative.
 *
 * Decay uses this, not `daysLive`: a launch published this morning has no age to decay, and giving
 * it a one-day floor would quietly shave ~5% off a brand-new launch's velocity.
 */
export function ageInDays(publishedAt: Date, now: number): number {
    return Math.max(0, (now - publishedAt.valueOf()) / DAY_MS)
}

/** Days a launch has been live, never less than one, so a same-day launch cannot divide by zero. */
export function daysLive(publishedAt: Date, now: number): number {
    return Math.max(1, ageInDays(publishedAt, now))
}

/** The per-day rate, faded by the half-life. */
export function decayedVelocity(rate: number, publishedAt: Date, now: number): number {
    return rate * Math.pow(0.5, ageInDays(publishedAt, now) / VELOCITY_HALF_LIFE_DAYS)
}

/** Rising's rate: votes plus three times the comments, per day live. */
export function backingVelocity(
    launch: { votes: number; comments: number; publishedAt: Date },
    now: number
): number {
    return (launch.votes + launch.comments * 3) / daysLive(launch.publishedAt, now)
}

/** One board row: the launch with the position it holds on the board. */
export interface RankedLaunch<T> {
    rank: number
    launch: T
}

/**
 * Order a board by votes and number the rows. The rank a reader sees comes from the sorted list,
 * never from a counter in the markup.
 */
export function rankedBoard<T extends VotedLaunch>(launches: readonly T[]): RankedLaunch<T>[] {
    return [...launches].sort(byVotes).map((launch, index) => ({ rank: index + 1, launch }))
}
