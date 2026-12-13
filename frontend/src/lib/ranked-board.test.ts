import { describe, it } from 'node:test';
import assert from 'node:assert';
import { rankedBoard } from './ranking';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-05T12:00:00Z').valueOf();
const daysAgo = (n: number) => new Date(NOW - n * DAY);

const hot = { slug: 'hot', votes: 30, comments: 0, publishedAt: daysAgo(1) };
const warm = { slug: 'warm', votes: 10, comments: 0, publishedAt: daysAgo(1) };
const cold = { slug: 'cold', votes: 2, comments: 0, publishedAt: daysAgo(1) };

describe('rankedBoard', () => {
    it('numbers rows 1..n in velocity order', () => {
        const board = rankedBoard([cold, hot, warm], NOW);
        assert.deepStrictEqual(
            board.map((row) => row.rank),
            [1, 2, 3],
        );
        assert.deepStrictEqual(
            board.map((row) => row.launch.slug),
            ['hot', 'warm', 'cold'],
        );
    });

    it('leaves the input order untouched', () => {
        const input = [cold, hot];
        const before = [...input];
        rankedBoard(input, NOW);
        assert.deepStrictEqual(input, before);
    });

    it('decays older rows below a live one of the same size', () => {
        const fresh = { slug: 'fresh', votes: 10, comments: 0, publishedAt: daysAgo(0) };
        const stale = { slug: 'stale', votes: 10, comments: 0, publishedAt: daysAgo(28) };
        const board = rankedBoard([stale, fresh], NOW);
        assert.deepStrictEqual(
            board.map((row) => row.launch.slug),
            ['fresh', 'stale'],
        );
    });
});
