import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_DISCOVER_STATE,
    compareDiscoverItems,
    countActiveFilters,
    hasNonDefaultState,
    matchesDiscoverFilters,
    parseDiscoverParams,
    serializeDiscoverParams,
    type DiscoverFilterOptions,
    type DiscoverSiteMeta,
} from './discover-filters';

const OPTIONS: DiscoverFilterOptions = {
    categories: ['AI', 'Culture', 'Design', 'Development', 'Productivity', 'Research'],
    stacks: ['Astro', 'Cloudflare', 'Next.js', 'Remix', 'Svelte', 'WebGL'],
    types: ['Directory', 'Experience', 'Library', 'Portfolio', 'Publication', 'Tool'],
};

const SITES: (DiscoverSiteMeta & { slug: string })[] = [
    {
        slug: 'arcade-atlas',
        category: 'Culture',
        type: 'Experience',
        stack: ['Astro', 'WebGL'],
        verified: true,
        score: 96,
        performance: 94,
        publishedAt: Date.parse('2026-09-01'),
    },
    {
        slug: 'northstar-studio',
        category: 'Design',
        type: 'Portfolio',
        stack: ['Next.js', 'Vercel'],
        verified: true,
        score: 94,
        performance: 91,
        publishedAt: Date.parse('2026-08-29'),
    },
    {
        slug: 'open-almanac',
        category: 'Development',
        type: 'Directory',
        stack: ['Remix', 'GitHub'],
        verified: false,
        score: 87,
        performance: 96,
        publishedAt: Date.parse('2026-08-14'),
    },
];

describe('discover-filters URL parsing & serialization', () => {
    it('returns default state for empty query string', () => {
        const state = parseDiscoverParams('', OPTIONS);
        assert.deepEqual(state, DEFAULT_DISCOVER_STATE);
        assert.equal(serializeDiscoverParams(state), '');
        assert.equal(countActiveFilters(state), 0);
        assert.equal(hasNonDefaultState(state), false);
    });

    it('parses and normalizes multi-facet query parameters case-insensitively', () => {
        const state = parseDiscoverParams(
            '?category=development&stack=astro&type=directory&verified=1&sort=performance',
            OPTIONS,
        );
        assert.deepEqual(state, {
            category: 'Development',
            stack: 'Astro',
            type: 'Directory',
            verified: true,
            sort: 'performance',
        });
        assert.equal(
            serializeDiscoverParams(state),
            '?category=Development&stack=Astro&type=Directory&verified=1&sort=performance',
        );
        assert.equal(countActiveFilters(state), 4);
        assert.equal(hasNonDefaultState(state), true);
    });

    it('falls back to defaults for unknown or invalid query values', () => {
        const state = parseDiscoverParams(
            '?category=Unknown&stack=PHP&type=Blog&verified=0&sort=sponsored',
            OPTIONS,
        );
        assert.deepEqual(state, DEFAULT_DISCOVER_STATE);
    });

    it('omits default sort=score from serialized query string', () => {
        const qs = serializeDiscoverParams({
            category: 'Design',
            stack: 'all',
            type: 'all',
            verified: false,
            sort: 'score',
        });
        assert.equal(qs, '?category=Design');
    });

    it('treats non-default sort as non-default state even with zero active filters', () => {
        const state = parseDiscoverParams('?sort=newest', OPTIONS);
        assert.equal(countActiveFilters(state), 0);
        assert.equal(hasNonDefaultState(state), true);
        assert.equal(serializeDiscoverParams(state), '?sort=newest');
    });
});

describe('discover-filters matching & sorting', () => {
    it('filters by category, stack, type, and verified status', () => {
        const state = parseDiscoverParams('?category=Design&stack=Next.js&type=Portfolio&verified=1', OPTIONS);
        const matched = SITES.filter((site) => matchesDiscoverFilters(site, state));
        assert.deepEqual(
            matched.map((s) => s.slug),
            ['northstar-studio'],
        );
    });

    it('excludes unverified sites when verified=1 (C2)', () => {
        const state = parseDiscoverParams('?verified=1', OPTIONS);
        const matched = SITES.filter((site) => matchesDiscoverFilters(site, state));
        assert.deepEqual(
            matched.map((s) => s.slug),
            ['arcade-atlas', 'northstar-studio'],
        );
    });

    it('sorts by score, performance, and newest (C3)', () => {
        const byScore = [...SITES].sort((a, b) => compareDiscoverItems(a, b, 'score')).map((s) => s.slug);
        assert.deepEqual(byScore, ['arcade-atlas', 'northstar-studio', 'open-almanac']);

        const byPerf = [...SITES].sort((a, b) => compareDiscoverItems(a, b, 'performance')).map((s) => s.slug);
        assert.deepEqual(byPerf, ['open-almanac', 'arcade-atlas', 'northstar-studio']);

        const byNewest = [...SITES].sort((a, b) => compareDiscoverItems(a, b, 'newest')).map((s) => s.slug);
        assert.deepEqual(byNewest, ['arcade-atlas', 'northstar-studio', 'open-almanac']);
    });

    it('keeps lapsed verification sites behind current rows in every sort', () => {
        const withLapsed: (DiscoverSiteMeta & { slug: string })[] = [
            {
                ...SITES[0],
                slug: 'lapsed-high-score',
                score: 99,
                performance: 100,
                publishedAt: Date.parse('2026-12-01'),
                lapsed: true,
            },
            ...SITES,
        ];
        for (const sort of ['score', 'performance', 'newest'] as const) {
            const ordered = [...withLapsed].sort((a, b) => compareDiscoverItems(a, b, sort)).map((s) => s.slug);
            assert.equal(ordered[ordered.length - 1], 'lapsed-high-score', `lapsed row must be last in ${sort} sort`);
        }
    });
});
