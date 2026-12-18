/**
 * Maker profile facts — the TrustMRR-style header grid, derived only from
 * records the page already holds (launches linked to this maker and the
 * whole launch list for the week denominator). No stored counters, no
 * invented figures: an empty profile says so honestly.
 */
import { weekKey } from './launch-events';

export interface MakerFactLaunch {
    rank: number;
    votes: number;
    publishedAt: Date | string;
}

export interface MakerFactMaker {
    verified: boolean;
    domain?: string;
    joinedAt: Date | string;
}

export interface MakerFacts {
    launches: number;
    launchesSub: string;
    bestRank: number | null;
    bestRankLabel: string;
    bestRankSub: string;
    upvotes: number;
    upvotesSub: string;
    verifiedClaims: number;
    claimsSub: string;
}

function monthYear(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.valueOf())) return '';
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function weekLabel(key: string): string {
    const match = /^(\d{4})-W(\d{2})$/.exec(key);
    return match ? `Week ${Number(match[2])}, ${match[1]}` : key;
}

export function makerFacts(
    maker: MakerFactMaker,
    mine: readonly MakerFactLaunch[],
    allLaunches: readonly MakerFactLaunch[],
): MakerFacts {
    const best = mine.reduce<MakerFactLaunch | null>(
        (lowest, launch) => (lowest === null || launch.rank < lowest.rank ? launch : lowest),
        null,
    );
    const bestWeek = best ? weekKey(best.publishedAt) : null;
    const weekTotal = bestWeek ? allLaunches.filter((launch) => weekKey(launch.publishedAt) === bestWeek).length : 0;
    const since = monthYear(maker.joinedAt);
    return {
        launches: mine.length,
        launchesSub: since ? `Since ${since}` : 'All time',
        bestRank: best ? best.rank : null,
        bestRankLabel: best ? `#${best.rank}` : '—',
        bestRankSub: best && bestWeek ? `Of ${weekTotal} · ${weekLabel(bestWeek)}` : 'No launches yet',
        upvotes: mine.reduce((sum, launch) => sum + (Number.isFinite(launch.votes) ? launch.votes : 0), 0),
        upvotesSub: 'Across all launches',
        verifiedClaims: maker.verified ? 1 : 0,
        claimsSub: maker.verified
            ? maker.domain
                ? `${maker.domain} domain`
                : 'Verified domain'
            : 'No verified domain',
    };
}
