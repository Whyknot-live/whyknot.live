import { describe, it } from 'node:test';
import assert from 'node:assert';
import { makerFacts } from './maker-facts';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const maker = { verified: true, domain: 'maya-chen.dev', joinedAt: day('2025-03-14') };

const mine = [
    { rank: 1, votes: 182, publishedAt: day('2026-12-10'), status: 'live' as const },
    { rank: 3, votes: 128, publishedAt: day('2026-12-09'), status: 'live' as const },
    { rank: 7, votes: 41, publishedAt: day('2026-10-18'), status: 'archived' as const },
];
const all = [
    ...mine,
    { rank: 2, votes: 147, publishedAt: day('2026-12-11'), status: 'live' as const },
    { rank: 4, votes: 96, publishedAt: day('2026-12-10'), status: 'live' as const },
    { rank: 5, votes: 64, publishedAt: day('2026-12-11'), status: 'live' as const },
    { rank: 6, votes: 58, publishedAt: day('2026-12-09'), status: 'live' as const },
];

describe('makerFacts', () => {
    it('derives every figure from the maker’s launches, never a stored count', () => {
        const facts = makerFacts(maker, mine, all);
        assert.strictEqual(facts.launches, 3);
        assert.strictEqual(facts.upvotes, 351);
        assert.strictEqual(facts.bestRankLabel, '#1');
        assert.strictEqual(facts.bestRankSub, 'Of 6 · Week 50, 2026');
        assert.strictEqual(facts.verifiedClaims, 1);
        assert.strictEqual(facts.claimsSub, 'maya-chen.dev domain');
        assert.strictEqual(facts.launchesSub, 'Since March 2025');
    });

    it('empty launches say so honestly instead of inventing a rank', () => {
        const facts = makerFacts({ verified: false, joinedAt: day('2025-01-19') }, [], []);
        assert.strictEqual(facts.launches, 0);
        assert.strictEqual(facts.upvotes, 0);
        assert.strictEqual(facts.bestRank, null);
        assert.strictEqual(facts.bestRankLabel, '—');
        assert.strictEqual(facts.bestRankSub, 'No launches yet');
        assert.strictEqual(facts.verifiedClaims, 0);
        assert.strictEqual(facts.claimsSub, 'No verified domain');
    });

    it('counts the best rank by the lowest number, not list order', () => {
        const facts = makerFacts(maker, [mine[2], mine[1], mine[0]], all);
        assert.strictEqual(facts.bestRank, 1);
    });
});
