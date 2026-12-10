import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    claimLabel,
    claimToBadge,
    createClaimStatusManager,
    isTerminalClaimStatus,
    resolveApiBaseUrl,
    type ClaimStatusEnvironment,
    type ClaimStatusFetchResponse,
    type ClaimStatusNodeLike,
    type ClaimStatusSlotLike,
} from './claim-status';

interface FakeElement extends ClaimStatusSlotLike {
    tagName: string;
    attributes: Map<string, string>;
    children: unknown[];
}

function createFakeSlot(tagName = 'span'): FakeElement {
    const attributes = new Map<string, string>();
    const children: unknown[] = [];
    const el: FakeElement = {
        tagName,
        attributes,
        children,
        innerHTML: '',
        textContent: null,
        className: '',
        title: '',
        setAttribute(name: string, value: string) {
            attributes.set(name, value);
        },
        appendChild(child: unknown) {
            children.push(child);
            return child;
        },
    };
    return el;
}

function createFakeClaimNode(handle: string, pollMs = 15000): {
    node: ClaimStatusNodeLike;
    attributes: Map<string, string>;
    badgeSlot: FakeElement;
    labelSlot: FakeElement;
} {
    const attributes = new Map<string, string>([
        ['data-claim-status', handle],
        ['data-poll-ms', String(pollMs)],
    ]);
    const badgeSlot = createFakeSlot('span');
    const labelSlot = createFakeSlot('span');
    labelSlot.textContent = 'Checking claim status…';

    const node: ClaimStatusNodeLike = {
        hasAttribute: (name) => attributes.has(name),
        getAttribute: (name) => attributes.get(name) ?? null,
        setAttribute: (name, value) => {
            attributes.set(name, value);
        },
        removeAttribute: (name) => {
            attributes.delete(name);
        },
        querySelector: (selector) => {
            if (selector === '[data-claim-badge]') return badgeSlot;
            if (selector === '[data-claim-label]') return labelSlot;
            return null;
        },
    };

    return { node, attributes, badgeSlot, labelSlot };
}

interface ScheduledTimer {
    id: number;
    runAt: number;
    callback: () => void;
    cleared: boolean;
}

function createTestHarness(
    nodes: ClaimStatusNodeLike[],
    fetchImpl: (input: string) => Promise<ClaimStatusFetchResponse>,
) {
    let now = 0;
    let nextTimerId = 1;
    let visibilityState: DocumentVisibilityState = 'visible';
    const timers = new Map<number, ScheduledTimer>();
    const docListeners = new Map<string, Set<() => void>>();
    const winListeners = new Map<string, Set<() => void>>();

    const addListener = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
        let set = map.get(type);
        if (!set) {
            set = new Set();
            map.set(type, set);
        }
        set.add(fn);
    };

    const removeListener = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
        map.get(type)?.delete(fn);
    };

    const env: ClaimStatusEnvironment = {
        document: {
            get visibilityState() {
                return visibilityState;
            },
            querySelectorAll: () => nodes,
            createElement: (tagName) => createFakeSlot(tagName),
            createTextNode: (data) => ({ text: data }),
            addEventListener: (type, listener) => addListener(docListeners, type, listener),
            removeEventListener: (type, listener) => removeListener(docListeners, type, listener),
        },
        window: {
            setTimeout(callback, ms) {
                const id = nextTimerId++;
                timers.set(id, { id, runAt: now + ms, callback, cleared: false });
                return id;
            },
            clearTimeout(id) {
                const entry = timers.get(id);
                if (entry) {
                    entry.cleared = true;
                    timers.delete(id);
                }
            },
            addEventListener: (type, listener) => addListener(winListeners, type, listener),
            removeEventListener: (type, listener) => removeListener(winListeners, type, listener),
        },
        fetch: fetchImpl,
    };

    async function flushMicrotasks() {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve();
        }
    }

    async function advanceTime(ms: number) {
        const target = now + ms;
        while (true) {
            let next: ScheduledTimer | undefined;
            for (const timer of timers.values()) {
                if (!timer.cleared && timer.runAt <= target) {
                    if (!next || timer.runAt < next.runAt) {
                        next = timer;
                    }
                }
            }
            if (!next) break;
            now = next.runAt;
            timers.delete(next.id);
            next.callback();
            await flushMicrotasks();
        }
        now = target;
    }

    function dispatchDocumentEvent(type: string) {
        for (const fn of Array.from(docListeners.get(type) ?? [])) {
            fn();
        }
    }

    function dispatchWindowEvent(type: string) {
        for (const fn of Array.from(winListeners.get(type) ?? [])) {
            fn();
        }
    }

    function setVisibility(state: DocumentVisibilityState) {
        visibilityState = state;
        dispatchDocumentEvent('visibilitychange');
    }

    return {
        env,
        timers,
        docListeners,
        winListeners,
        advanceTime,
        flushMicrotasks,
        dispatchDocumentEvent,
        dispatchWindowEvent,
        setVisibility,
        setNodes(nextNodes: ClaimStatusNodeLike[]) {
            nodes = nextNodes;
        },
    };
}

function jsonResponse(status: string | null, ok = true): ClaimStatusFetchResponse {
    return {
        ok,
        json: async () => ({ claim: status === null ? null : { status } }),
    };
}

describe('claim-status helpers', () => {
    it('maps statuses to the 6 existing badge states and labels', () => {
        assert.strictEqual(claimToBadge('approved'), 'verified');
        assert.strictEqual(claimToBadge('rejected'), 'failed');
        assert.strictEqual(claimToBadge('pending'), 'pending');
        assert.strictEqual(claimToBadge('verified'), 'pending');
        assert.strictEqual(claimToBadge('failed'), 'failed');
        assert.strictEqual(claimToBadge(null), 'unverified');
        assert.strictEqual(claimLabel('approved'), 'Maker-owned: claim approved.');
        assert.strictEqual(claimLabel('rejected'), 'Claim not approved.');
    });

    it('identifies approved and rejected as terminal states', () => {
        assert.strictEqual(isTerminalClaimStatus('approved'), true);
        assert.strictEqual(isTerminalClaimStatus('rejected'), true);
        assert.strictEqual(isTerminalClaimStatus('pending'), false);
        assert.strictEqual(isTerminalClaimStatus('verified'), false);
        assert.strictEqual(isTerminalClaimStatus('failed'), false);
        assert.strictEqual(isTerminalClaimStatus(null), false);
    });

    it('resolves API base URL from env or localhost origin', () => {
        assert.strictEqual(resolveApiBaseUrl('https://api.example.com', 'https://whyknot.live'), 'https://api.example.com');
        assert.strictEqual(resolveApiBaseUrl('', 'http://localhost:4321'), 'http://localhost:10000');
        assert.strictEqual(resolveApiBaseUrl('', 'https://whyknot.live'), null);
    });
});

describe('ClaimStatus polling manager', () => {
    it('initializes multiple nodes in parallel instead of sequentially', async () => {
        const first = createFakeClaimNode('maker-a');
        const second = createFakeClaimNode('maker-b');
        const third = createFakeClaimNode('maker-c');

        const started: string[] = [];
        const resolvers: Array<() => void> = [];

        const harness = createTestHarness([first.node, second.node, third.node], (url) => {
            started.push(url);
            return new Promise<ClaimStatusFetchResponse>((resolve) => {
                resolvers.push(() => resolve(jsonResponse('pending')));
            });
        });

        const manager = createClaimStatusManager(harness.env);
        const initPromise = manager.initClaimStatus('https://api.whyknot.live');

        // All 3 fetches must have started before the first one resolves.
        assert.strictEqual(started.length, 3);
        assert.ok(started[0].includes('makerHandle=maker-a'));
        assert.ok(started[1].includes('makerHandle=maker-b'));
        assert.ok(started[2].includes('makerHandle=maker-c'));

        for (const resolve of resolvers) {
            resolve();
        }
        await initPromise;

        assert.strictEqual(first.labelSlot.textContent, claimLabel('pending'));
        assert.strictEqual(second.labelSlot.textContent, claimLabel('pending'));
        assert.strictEqual(third.labelSlot.textContent, claimLabel('pending'));
        assert.strictEqual(harness.timers.size, 3);

        manager.disposeAll();
        assert.strictEqual(harness.timers.size, 0);
    });

    it('pauses polling while hidden and refreshes once when visible again', async () => {
        const widget = createFakeClaimNode('maker-pending', 15000);
        let requestCount = 0;

        const harness = createTestHarness([widget.node], async () => {
            requestCount += 1;
            return jsonResponse('pending');
        });

        const manager = createClaimStatusManager(harness.env);
        await manager.initClaimStatus('https://api.whyknot.live');

        assert.strictEqual(requestCount, 1);
        assert.strictEqual(harness.timers.size, 1);

        // Hide the tab: pending timer must be cleared and 5 minutes elapsed sends 0 requests.
        harness.setVisibility('hidden');
        assert.strictEqual(harness.timers.size, 0);

        await harness.advanceTime(5 * 60 * 1000);
        assert.strictEqual(requestCount, 1);

        // Return to visible: triggers one immediate refresh and resumes 15s chained polling.
        harness.setVisibility('visible');
        await harness.flushMicrotasks();
        assert.strictEqual(requestCount, 2);
        assert.strictEqual(harness.timers.size, 1);

        await harness.advanceTime(15000);
        assert.strictEqual(requestCount, 3);

        manager.disposeAll();
        assert.strictEqual(harness.timers.size, 0);
    });

    it('stops permanently on approved and rejected terminal states', async () => {
        const approvedWidget = createFakeClaimNode('maker-approved', 15000);
        const rejectedWidget = createFakeClaimNode('maker-rejected', 15000);
        let approvedCalls = 0;
        let rejectedCalls = 0;

        const harness = createTestHarness([approvedWidget.node, rejectedWidget.node], async (url) => {
            if (url.includes('maker-approved')) {
                approvedCalls += 1;
                return jsonResponse(approvedCalls === 1 ? 'pending' : 'approved');
            }
            rejectedCalls += 1;
            return jsonResponse('rejected');
        });

        const manager = createClaimStatusManager(harness.env);
        await manager.initClaimStatus('https://api.whyknot.live');

        // rejectedWidget stops immediately on initial load; approvedWidget still pending.
        assert.strictEqual(rejectedCalls, 1);
        assert.strictEqual(approvedCalls, 1);
        assert.strictEqual(rejectedWidget.labelSlot.textContent, claimLabel('rejected'));
        assert.strictEqual(harness.timers.size, 1);
        assert.strictEqual(manager.getActiveCount(), 1);

        // Next poll transitions approvedWidget to approved -> stops permanently.
        await harness.advanceTime(15000);
        assert.strictEqual(approvedCalls, 2);
        assert.strictEqual(approvedWidget.labelSlot.textContent, claimLabel('approved'));
        assert.strictEqual(harness.timers.size, 0);
        assert.strictEqual(manager.getActiveCount(), 0);
        assert.strictEqual(harness.docListeners.get('visibilitychange')?.size ?? 0, 0);

        // Advancing further or toggling visibility sends zero requests.
        await harness.advanceTime(5 * 60 * 1000);
        harness.setVisibility('hidden');
        harness.setVisibility('visible');
        await harness.flushMicrotasks();
        assert.strictEqual(approvedCalls, 2);
        assert.strictEqual(rejectedCalls, 1);
    });

    it('does not schedule timers or listeners when apiBase or handle is missing', async () => {
        const missingHandle = createFakeClaimNode('', 15000);
        const validHandle = createFakeClaimNode('maker-x', 15000);
        let calls = 0;

        const harness = createTestHarness([missingHandle.node, validHandle.node], async () => {
            calls += 1;
            return jsonResponse('pending');
        });

        const manager = createClaimStatusManager(harness.env);
        await manager.initClaimStatus(null);

        assert.strictEqual(calls, 0);
        assert.strictEqual(harness.timers.size, 0);
        assert.strictEqual(manager.getActiveCount(), 0);
        assert.strictEqual(missingHandle.labelSlot.textContent, claimLabel(null));
        assert.strictEqual(validHandle.labelSlot.textContent, claimLabel(null));

        // Even with a valid apiBase, an empty handle must not poll.
        missingHandle.attributes.delete('data-claim-done');
        harness.setNodes([missingHandle.node]);
        await manager.initClaimStatus('https://api.whyknot.live');
        assert.strictEqual(calls, 0);
        assert.strictEqual(harness.timers.size, 0);
        assert.strictEqual(manager.getActiveCount(), 0);
    });

    it('never overlaps slow in-flight requests', async () => {
        const widget = createFakeClaimNode('maker-slow', 15000);
        let inFlight = 0;
        let maxInFlight = 0;
        let totalCalls = 0;
        let resolveSlowFetch: (() => void) | null = null;

        const harness = createTestHarness([widget.node], () => {
            totalCalls += 1;
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            return new Promise<ClaimStatusFetchResponse>((resolve) => {
                resolveSlowFetch = () => {
                    inFlight -= 1;
                    resolve(jsonResponse('pending'));
                };
            });
        });

        const manager = createClaimStatusManager(harness.env);
        const initPromise = manager.initClaimStatus('https://api.whyknot.live');

        // Advance well past 15s while the first request is still pending.
        await harness.advanceTime(45000);
        harness.setVisibility('hidden');
        harness.setVisibility('visible');
        await harness.flushMicrotasks();

        assert.strictEqual(totalCalls, 1);
        assert.strictEqual(maxInFlight, 1);
        assert.strictEqual(harness.timers.size, 0);

        resolveSlowFetch!();
        await initPromise;
        assert.strictEqual(harness.timers.size, 1);

        manager.disposeAll();
    });

    it('cleans up all timers and listeners on astro:before-swap and pagehide without stacking', async () => {
        let widget = createFakeClaimNode('maker-nav-1', 15000);
        let calls = 0;

        const harness = createTestHarness([widget.node], async () => {
            calls += 1;
            return jsonResponse('pending');
        });

        const manager = createClaimStatusManager(harness.env);
        const unregister = manager.registerLifecycleListeners(() => {
            void manager.initClaimStatus('https://api.whyknot.live');
        });

        await manager.initClaimStatus('https://api.whyknot.live');
        assert.strictEqual(calls, 1);
        assert.strictEqual(harness.timers.size, 1);
        assert.strictEqual(harness.docListeners.get('visibilitychange')?.size, 1);

        // Simulate Astro view transition swap -> zero timers/listeners remain.
        harness.dispatchDocumentEvent('astro:before-swap');
        assert.strictEqual(harness.timers.size, 0);
        assert.strictEqual(manager.getActiveCount(), 0);
        assert.strictEqual(harness.docListeners.get('visibilitychange')?.size ?? 0, 0);

        // Mount new page via astro:page-load -> only 1 timer active (no stacking).
        widget = createFakeClaimNode('maker-nav-2', 15000);
        harness.setNodes([widget.node]);
        harness.dispatchDocumentEvent('astro:page-load');
        await harness.flushMicrotasks();

        assert.strictEqual(calls, 2);
        assert.strictEqual(harness.timers.size, 1);
        assert.strictEqual(manager.getActiveCount(), 1);

        // Simulate pagehide -> zero timers/listeners remain.
        harness.dispatchWindowEvent('pagehide');
        assert.strictEqual(harness.timers.size, 0);
        assert.strictEqual(manager.getActiveCount(), 0);
        assert.strictEqual(harness.docListeners.get('visibilitychange')?.size ?? 0, 0);

        await harness.advanceTime(60000);
        assert.strictEqual(calls, 2);

        unregister();
    });
});
