import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    matchesDiscoverView,
    normalizeDiscoverSort,
    normalizeDiscoverView,
    parseDiscoverParams,
    serializeDiscoverParams,
} from './discover';

const VALID_TOPICS = new Set([
    'artificial-intelligence',
    'culture',
    'design',
    'development',
    'productivity',
    'research',
]);

describe('discover state helpers', () => {
    it('normalizes legacy view aliases to canonical presets', () => {
        assert.equal(normalizeDiscoverView('editors-picks'), 'picks');
        assert.equal(normalizeDiscoverView('new'), 'newest');
        assert.equal(normalizeDiscoverView('rising'), 'newest');
        assert.equal(normalizeDiscoverView('trending'), 'all');
        assert.equal(normalizeDiscoverView('verified'), 'verified');
        assert.equal(normalizeDiscoverView('unknown'), 'all');
    });

    it('parses query parameters and defaults sort to newest for newest view', () => {
        assert.deepEqual(parseDiscoverParams('?view=newest', VALID_TOPICS), {
            view: 'newest',
            topic: 'all',
            sort: 'newest',
        });
        assert.deepEqual(parseDiscoverParams('?view=verified&topic=design&sort=performance', VALID_TOPICS), {
            view: 'verified',
            topic: 'design',
            sort: 'performance',
        });
        assert.deepEqual(parseDiscoverParams('?topic=nonexistent', VALID_TOPICS), {
            view: 'all',
            topic: 'all',
            sort: 'score',
        });
    });

    it('serializes clean query strings omitting default values', () => {
        assert.equal(serializeDiscoverParams({ view: 'all', topic: 'all', sort: 'score' }), '');
        assert.equal(serializeDiscoverParams({ view: 'newest', topic: 'all', sort: 'newest' }), '?view=newest');
        assert.equal(
            serializeDiscoverParams({ view: 'picks', topic: 'culture', sort: 'performance' }),
            '?view=picks&topic=culture&sort=performance',
        );
    });

    it('filters cards accurately for each view preset', () => {
        const highUnverified = { score: 91, verified: false };
        const lowVerified = { score: 88, verified: true };
        assert.equal(matchesDiscoverView(highUnverified, 'picks'), true);
        assert.equal(matchesDiscoverView(lowVerified, 'picks'), false);
        assert.equal(matchesDiscoverView(highUnverified, 'verified'), false);
        assert.equal(matchesDiscoverView(lowVerified, 'verified'), true);
        assert.equal(matchesDiscoverView(lowVerified, 'all'), true);
        assert.equal(matchesDiscoverView(lowVerified, 'newest'), true);
        assert.equal(normalizeDiscoverSort(undefined, 'picks'), 'score');
    });
});
