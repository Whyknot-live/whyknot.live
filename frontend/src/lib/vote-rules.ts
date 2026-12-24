/**
 * The voting rules the page states and the server enforces (Jay, 24 Dec 2026).
 *
 * This file is the same, byte for byte, in backend/src/utils and frontend/src/lib: the two are
 * deployed apart and cannot import each other. `frontend/src/lib/sale-files.test.ts` fails when
 * they differ.
 *
 * One equal vote per person per launch. Voting on a launch runs from its launch day to the end of
 * that week, Monday 00:00 UTC. Most votes wins, and the launch that was submitted first wins a tie.
 */

/** New votes one account can cast in a UTC day. A vote taken back still counts towards it. */
export const VOTES_PER_DAY = 10

const DAY_MS = 24 * 60 * 60 * 1000

type When = Date | string | number

/** From the launch day until the next Monday, 00:00 UTC. The closing moment itself is closed. */
export function voteWindow(launchDay: When): { opensAt: Date; closesAt: Date } {
    const opensAt = new Date(launchDay)
    const midnight = Date.UTC(opensAt.getUTCFullYear(), opensAt.getUTCMonth(), opensAt.getUTCDate())
    const daysSinceMonday = (opensAt.getUTCDay() + 6) % 7
    return { opensAt, closesAt: new Date(midnight + (7 - daysSinceMonday) * DAY_MS) }
}

export function voteState(launchDay: When, now: When): 'not_open' | 'open' | 'closed' {
    const { opensAt, closesAt } = voteWindow(launchDay)
    const at = new Date(now).getTime()
    if (at < opensAt.getTime()) return 'not_open'
    return at < closesAt.getTime() ? 'open' : 'closed'
}

export interface VotedLaunch {
    slug: string
    votes: number
    publishedAt: When
    /** When the maker sent it in. A launch without one falls back to its launch day. */
    submittedAt?: When | null
}

/** Most votes first, then the launch submitted first. The name in the link settles the rest. */
export function byVotes(a: VotedLaunch, b: VotedLaunch): number {
    const submitted = (launch: VotedLaunch) => new Date(launch.submittedAt ?? launch.publishedAt).getTime()
    return b.votes - a.votes || submitted(a) - submitted(b) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)
}

/** `Monday 28 December 2026, 00:00 UTC` */
export function utcMoment(when: When): string {
    const date = new Date(when)
    const day = new Intl.DateTimeFormat('en-GB', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(date).replace(',', '')
    return `${day}, ${date.toISOString().slice(11, 16)} UTC`
}
