import { describe, it } from 'node:test';
import assert from 'node:assert';
import { computeWatchCount, resolveInitialWatching } from './watch-state';

describe('watch-state', () => {
    it('restoring watched state from localStorage increments count and unwatching restores exact initialCount', () => {
        const initialCount = 128;
        const initialWatching = false;

        // First load, no stored value
        const firstWatching = resolveInitialWatching(initialWatching, null);
        assert.strictEqual(firstWatching, false);
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, firstWatching), 128);

        // User toggles on
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, true), 129);

        // Page reloads with localStorage = 'true'
        const reloadedWatching = resolveInitialWatching(initialWatching, 'true');
        assert.strictEqual(reloadedWatching, true);
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, reloadedWatching), 129);

        // User toggles off after reload -> returns to exact initialCount (never 127)
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, false), 128);
    });

    it('handles initialWatching=true across reload and unwatch/rewatch cycles', () => {
        const initialCount = 42;
        const initialWatching = true;

        assert.strictEqual(computeWatchCount(initialCount, initialWatching, resolveInitialWatching(initialWatching, null)), 42);
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, resolveInitialWatching(initialWatching, 'true')), 42);
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, resolveInitialWatching(initialWatching, 'false')), 41);
        assert.strictEqual(computeWatchCount(initialCount, initialWatching, true), 42);
    });

    it('never drops below zero', () => {
        assert.strictEqual(computeWatchCount(0, true, false), 0);
        assert.strictEqual(computeWatchCount(0, false, true), 1);
        assert.strictEqual(computeWatchCount(0, false, false), 0);
    });
});
