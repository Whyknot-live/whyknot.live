import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAsyncState, type AsyncElement, type TextTarget } from './async-state';

function makeElement(hidden = false, children: Record<string, TextTarget> = {}): AsyncElement {
    return {
        hidden,
        textContent: '',
        querySelector(selector: string) {
            return children[selector] ?? null;
        },
    };
}

function makeFixture() {
    const errorTitle: TextTarget = { textContent: 'Initial title' };
    const errorBody: TextTarget = { textContent: 'Initial body' };
    const errorCode: TextTarget = { textContent: 'INITIAL_CODE' };

    const loading = makeElement(false);
    const ready = makeElement(true);
    const empty = makeElement(true);
    const error = makeElement(true, {
        '[data-error-title]': errorTitle,
        '[data-error-body]': errorBody,
        '[data-error-code]': errorCode,
    });
    const stale = makeElement(true);
    const staleText: TextTarget = { textContent: '' };
    const status: TextTarget = { textContent: '' };

    const controller = createAsyncState({
        loading,
        ready,
        empty,
        error,
        stale,
        staleText,
        status,
    });

    return { controller, loading, ready, empty, error, stale, staleText, status, errorTitle, errorBody, errorCode };
}

describe('createAsyncState', () => {
    it('transitions into loading and clears error, stale, empty, and ready surfaces', () => {
        const f = makeFixture();
        f.error.hidden = false;
        f.stale.hidden = false;
        f.empty.hidden = false;
        f.ready.hidden = false;

        f.controller.setLoading({ statusText: 'Reading the numbers…' });

        assert.strictEqual(f.loading.hidden, false);
        assert.strictEqual(f.ready.hidden, true);
        assert.strictEqual(f.empty.hidden, true);
        assert.strictEqual(f.error.hidden, true);
        assert.strictEqual(f.stale.hidden, true);
        assert.strictEqual(f.status.textContent, 'Reading the numbers…');
    });

    it('preserves ready figures when refetching with preserveReady: true', () => {
        const f = makeFixture();
        f.ready.hidden = false;
        f.stale.hidden = false;

        f.controller.setLoading({ preserveReady: true });

        assert.strictEqual(f.loading.hidden, true);
        assert.strictEqual(f.ready.hidden, false);
        assert.strictEqual(f.stale.hidden, true);
        assert.strictEqual(f.error.hidden, true);
    });

    it('transitions into ready and toggles empty based on the empty flag', () => {
        const f = makeFixture();
        f.controller.setReady({ statusText: 'Counted today.' });

        assert.strictEqual(f.loading.hidden, true);
        assert.strictEqual(f.ready.hidden, false);
        assert.strictEqual(f.empty.hidden, true);
        assert.strictEqual(f.error.hidden, true);
        assert.strictEqual(f.stale.hidden, true);
        assert.strictEqual(f.status.textContent, 'Counted today.');

        f.controller.setReady({ empty: true });
        assert.strictEqual(f.ready.hidden, false);
        assert.strictEqual(f.empty.hidden, false);
    });

    it('transitions into empty and hides ready by default', () => {
        const f = makeFixture();
        f.ready.hidden = false;

        f.controller.setEmpty({ statusText: 'No matching results.' });

        assert.strictEqual(f.loading.hidden, true);
        assert.strictEqual(f.ready.hidden, true);
        assert.strictEqual(f.empty.hidden, false);
        assert.strictEqual(f.error.hidden, true);
        assert.strictEqual(f.stale.hidden, true);
        assert.strictEqual(f.status.textContent, 'No matching results.');
    });

    it('transitions into error and updates data-error-* copy hooks dynamically', () => {
        const f = makeFixture();
        f.ready.hidden = false;

        f.controller.setError({
            title: 'Could not read the numbers',
            body: 'The numbers could not be read just now.',
            code: 'STATS_UNAVAILABLE',
            statusText: '',
        });

        assert.strictEqual(f.loading.hidden, true);
        assert.strictEqual(f.ready.hidden, true);
        assert.strictEqual(f.empty.hidden, true);
        assert.strictEqual(f.stale.hidden, true);
        assert.strictEqual(f.error.hidden, false);
        assert.strictEqual(f.errorTitle.textContent, 'Could not read the numbers');
        assert.strictEqual(f.errorBody.textContent, 'The numbers could not be read just now.');
        assert.strictEqual(f.errorCode.textContent, 'STATS_UNAVAILABLE');
        assert.strictEqual(f.status.textContent, '');
    });

    it('transitions into stale while keeping ready figures visible', () => {
        const f = makeFixture();
        f.controller.setReady({ statusText: 'Counted today.' });

        f.controller.setStale({
            text: 'Showing the last totals we could read (Counted today). They may no longer be current.',
        });

        assert.strictEqual(f.loading.hidden, true);
        assert.strictEqual(f.ready.hidden, false);
        assert.strictEqual(f.error.hidden, true);
        assert.strictEqual(f.stale.hidden, false);
        assert.strictEqual(
            f.staleText.textContent,
            'Showing the last totals we could read (Counted today). They may no longer be current.',
        );
    });

    it('deduplicates concurrent retries and resets in-flight state even on throw', async () => {
        const f = makeFixture();
        let calls = 0;
        let release: (() => void) | undefined;

        const first = f.controller.run(
            () =>
                new Promise<string>((resolve) => {
                    calls += 1;
                    release = () => resolve('ok');
                }),
        );

        assert.strictEqual(f.controller.isLoading(), true);

        const second = await f.controller.run(async () => {
            calls += 1;
            return 'duplicate';
        });

        assert.strictEqual(second, undefined);
        assert.strictEqual(calls, 1);

        release?.();
        assert.strictEqual(await first, 'ok');
        assert.strictEqual(f.controller.isLoading(), false);

        await assert.rejects(
            () =>
                f.controller.run(async () => {
                    calls += 1;
                    throw new Error('boom');
                }),
            /boom/,
        );

        assert.strictEqual(f.controller.isLoading(), false);

        const third = await f.controller.run(async () => {
            calls += 1;
            return 'recovered';
        });
        assert.strictEqual(third, 'recovered');
        assert.strictEqual(calls, 3);
    });
});
