import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    createAsyncRead,
    renderCompactError,
    setRetryBusy,
    type AsyncReadState,
    type RetryButtonLike,
} from './async-read';

function makeFakeButton(): RetryButtonLike & {
    attrs: Map<string, string>;
    click: () => void;
    listenerCount: () => number;
} {
    const attrs = new Map<string, string>();
    const listeners = new Set<() => void>();
    return {
        disabled: false,
        attrs,
        setAttribute(name: string, value: string) {
            attrs.set(name, value);
        },
        removeAttribute(name: string) {
            attrs.delete(name);
        },
        addEventListener(type: string, listener: () => void) {
            if (type === 'click') listeners.add(listener);
        },
        removeEventListener(type: string, listener: () => void) {
            if (type === 'click') listeners.delete(listener);
        },
        click() {
            for (const fn of listeners) fn();
        },
        listenerCount() {
            return listeners.size;
        },
    };
}

describe('createAsyncRead', () => {
    it('transitions from loading to ready on initial load', async () => {
        const states: AsyncReadState<number>[] = [];
        const controller = createAsyncRead<number>({
            read: async () => ({ status: 'ready', data: 42 }),
            onState: (s) => states.push(s),
        });

        await controller.run();

        assert.deepStrictEqual(states, [
            { status: 'loading' },
            { status: 'ready', data: 42 },
        ]);
        assert.strictEqual(controller.getStatus(), 'ready');
    });

    it('transitions from loading to empty when the read returns empty', async () => {
        const states: AsyncReadState<string[]>[] = [];
        const controller = createAsyncRead<string[]>({
            read: async () => ({ status: 'empty' }),
            onState: (s) => states.push(s),
        });

        await controller.run();

        assert.deepStrictEqual(states, [{ status: 'loading' }, { status: 'empty' }]);
        assert.strictEqual(controller.getStatus(), 'empty');
    });

    it('transitions to error on both returned error results and thrown exceptions', async () => {
        const returnedStates: AsyncReadState<number>[] = [];
        const c1 = createAsyncRead<number>({
            read: async () => ({ status: 'error', message: 'API down', code: 'STATS_UNAVAILABLE' }),
            onState: (s) => returnedStates.push(s),
        });
        await c1.run();
        assert.deepStrictEqual(returnedStates, [
            { status: 'loading' },
            { status: 'error', message: 'API down', code: 'STATS_UNAVAILABLE' },
        ]);

        const thrownStates: AsyncReadState<number>[] = [];
        const c2 = createAsyncRead<number>({
            read: async () => {
                throw new Error('network timeout');
            },
            onState: (s) => thrownStates.push(s),
        });
        await c2.run();
        assert.deepStrictEqual(thrownStates, [
            { status: 'loading' },
            { status: 'error', message: 'network timeout' },
        ]);
    });

    it('resets stale error state on retry, marks retry button busy during flight, and recovers', async () => {
        const states: AsyncReadState<string>[] = [];
        const button = makeFakeButton();
        let attempt = 0;
        let busyDuringFlight = false;
        let ariaBusyDuringFlight: string | undefined;

        const controller = createAsyncRead<string>({
            retryButton: button,
            read: async () => {
                attempt += 1;
                busyDuringFlight = button.disabled;
                ariaBusyDuringFlight = button.attrs.get('aria-busy');
                if (attempt === 1) {
                    return { status: 'error', message: 'Temporary outage' };
                }
                return { status: 'ready', data: 'recovered' };
            },
            onState: (s) => states.push(s),
        });

        await controller.run();
        assert.strictEqual(controller.getStatus(), 'error');
        assert.strictEqual(button.disabled, false);
        assert.strictEqual(button.attrs.has('aria-busy'), false);

        await controller.retry();
        assert.strictEqual(busyDuringFlight, true);
        assert.strictEqual(ariaBusyDuringFlight, 'true');
        assert.strictEqual(button.disabled, false);
        assert.strictEqual(button.attrs.has('aria-busy'), false);
        assert.deepStrictEqual(states, [
            { status: 'loading' },
            { status: 'error', message: 'Temporary outage' },
            { status: 'loading' },
            { status: 'ready', data: 'recovered' },
        ]);

        controller.destroy();
        assert.strictEqual(button.listenerCount(), 0);
    });

    it('aborts and ignores superseded requests when a newer run starts', async () => {
        const states: AsyncReadState<string>[] = [];
        const signals: AbortSignal[] = [];
        let resolveFirst!: (value: { status: 'ready'; data: string }) => void;
        let resolveSecond!: (value: { status: 'ready'; data: string }) => void;

        let call = 0;
        const controller = createAsyncRead<string>({
            read: (signal) => {
                signals.push(signal);
                call += 1;
                if (call === 1) {
                    return new Promise((resolve) => {
                        resolveFirst = resolve;
                    });
                }
                return new Promise((resolve) => {
                    resolveSecond = resolve;
                });
            },
            onState: (s) => states.push(s),
        });

        const p1 = controller.run();
        const p2 = controller.run();

        assert.strictEqual(signals[0].aborted, true);
        assert.strictEqual(signals[1].aborted, false);

        // Even if the first request resolves after the second starts, it must be ignored.
        resolveFirst({ status: 'ready', data: 'stale' });
        const r1 = await p1;
        assert.strictEqual(r1, null);

        resolveSecond({ status: 'ready', data: 'fresh' });
        const r2 = await p2;
        assert.deepStrictEqual(r2, { status: 'ready', data: 'fresh' });

        assert.deepStrictEqual(states, [
            { status: 'loading' },
            { status: 'loading' },
            { status: 'ready', data: 'fresh' },
        ]);
        assert.strictEqual(controller.getStatus(), 'ready');
    });

    it('aborts in-flight work on cancel() and ignores its settlement', async () => {
        const states: AsyncReadState<string>[] = [];
        let capturedSignal!: AbortSignal;
        let rejectPending!: (err: Error) => void;

        const controller = createAsyncRead<string>({
            read: (signal) => {
                capturedSignal = signal;
                return new Promise((_resolve, reject) => {
                    rejectPending = reject;
                });
            },
            onState: (s) => states.push(s),
        });

        const pending = controller.run();
        controller.cancel();
        assert.strictEqual(capturedSignal.aborted, true);

        rejectPending(new Error('aborted'));
        const res = await pending;
        assert.strictEqual(res, null);
        assert.deepStrictEqual(states, [{ status: 'loading' }]);
    });
});

describe('setRetryBusy', () => {
    it('sets and clears disabled and aria-busy attributes', () => {
        const button = makeFakeButton();
        setRetryBusy(button, true);
        assert.strictEqual(button.disabled, true);
        assert.strictEqual(button.attrs.get('aria-busy'), 'true');

        setRetryBusy(button, false);
        assert.strictEqual(button.disabled, false);
        assert.strictEqual(button.attrs.has('aria-busy'), false);
    });
});

describe('renderCompactError', () => {
    it('builds a compact alert with textContent only and invokes onRetry on click', async () => {
        type MockNode = {
            tagName: string;
            className: string;
            type: string;
            textContent: string;
            disabled: boolean;
            isConnected: boolean;
            hidden: boolean;
            attrs: Map<string, string>;
            children: MockNode[];
            listeners: Map<string, Array<() => void>>;
            setAttribute: (k: string, v: string) => void;
            removeAttribute: (k: string) => void;
            appendChild: (child: MockNode) => MockNode;
            replaceChildren: (...nodes: MockNode[]) => void;
            addEventListener: (type: string, fn: () => void) => void;
            click: () => void;
            ownerDocument?: { createElement: (tag: string) => MockNode };
        };

        const createEl = (tag: string): MockNode => {
            const node: MockNode = {
                tagName: tag.toUpperCase(),
                className: '',
                type: '',
                textContent: '',
                disabled: false,
                isConnected: true,
                hidden: false,
                attrs: new Map(),
                children: [],
                listeners: new Map(),
                setAttribute(k, v) {
                    node.attrs.set(k, v);
                },
                removeAttribute(k) {
                    node.attrs.delete(k);
                },
                appendChild(child) {
                    node.children.push(child);
                    return child;
                },
                replaceChildren(...nodes) {
                    node.children = [...nodes];
                },
                addEventListener(type, fn) {
                    const list = node.listeners.get(type) ?? [];
                    list.push(fn);
                    node.listeners.set(type, list);
                },
                click() {
                    for (const fn of node.listeners.get('click') ?? []) fn();
                },
            };
            return node;
        };

        const container = createEl('div');
        container.hidden = true;
        container.ownerDocument = { createElement: createEl };

        let retried = 0;
        const btn = renderCompactError(container as unknown as HTMLElement, {
            message: '<img src=x onerror=alert(1)> Could not load.',
            onRetry: () => {
                retried += 1;
            },
        }) as unknown as MockNode;

        assert.strictEqual(container.hidden, false);
        assert.strictEqual(container.children.length, 1);
        const panel = container.children[0];
        assert.strictEqual(panel.attrs.get('role'), 'alert');
        assert.match(panel.className, /error-state--compact/);
        assert.strictEqual(panel.children[0].textContent, '<img src=x onerror=alert(1)> Could not load.');
        assert.strictEqual(btn.type, 'button');
        assert.match(btn.className, /btn-secondary/);
        assert.strictEqual(btn.textContent, 'Try again');

        btn.click();
        await Promise.resolve();
        assert.strictEqual(retried, 1);
    });
});
