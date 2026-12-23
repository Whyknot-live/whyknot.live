// Mirror of VerifyBadge META (6 states only — no new badge states per C4).
export const CLAIM_BADGES: Record<string, { svg: string; label: string }> = {
    verified: {
        svg: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>',
        label: 'Verified',
    },
    pending: {
        svg: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>',
        label: 'Pending',
    },
    unverified: {
        svg: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle></svg>',
        label: 'Unverified',
    },
    expired: {
        svg: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>',
        label: 'Expired',
    },
    stale: {
        svg: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>',
        label: 'Stale',
    },
    failed: {
        svg: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
        label: 'Failed',
    },
};

export const TERMINAL_CLAIM_STATUSES = new Set(['approved', 'rejected']);

export function isTerminalClaimStatus(status: string | null): boolean {
    return status !== null && TERMINAL_CLAIM_STATUSES.has(status);
}

export function claimToBadge(status: string | null): string {
    if (status === 'approved') return 'verified';
    if (status === 'rejected') return 'failed';
    if (status === 'pending' || status === 'verified') return 'pending';
    if (status === 'failed') return 'failed';
    return 'unverified';
}

export function claimLabel(status: string | null, dateText?: string, dom?: string): string {
    if (status === 'approved') {
        return dom && dateText
            ? `Domain ${dom} · approved ${dateText}`
            : dom
              ? `Domain ${dom} · approved`
              : 'Maker-owned: claim approved.';
    }
    if (status === 'rejected') return 'Claim not approved.';
    if (status === 'verified') return 'Token verified: in manual review (within 48 hours).';
    if (status === 'pending') return 'Claim pending: place the token, then verify.';
    if (status === 'failed') return 'Token not resolving: re-check after placing it.';
    return 'Unclaimed: editor-maintained.';
}

export function fmtDate(value: unknown): string | undefined {
    if (!value) return undefined;
    const d = new Date(String(value));
    return Number.isNaN(d.valueOf()) ? undefined : d.toISOString().slice(0, 10);
}

export function isLocalhostOrigin(origin: string): boolean {
    try {
        const url = new URL(origin);
        if (url.hostname === 'localhost') return true;
        return url.hostname.startsWith('127.') || url.hostname === '[::1]';
    } catch {
        return false;
    }
}

export function resolveApiBaseUrl(envApiBase = '', origin = ''): string | null {
    const fromEnv = envApiBase.trim();
    if (fromEnv) return fromEnv;
    if (origin && isLocalhostOrigin(origin)) return 'http://localhost:10000';
    return null;
}

export interface ClaimStatusNodeLike {
    hasAttribute(name: string): boolean;
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    querySelector(selector: string): ClaimStatusSlotLike | null;
}

export interface ClaimStatusSlotLike {
    innerHTML: string;
    textContent: string | null;
    className?: string;
    title?: string;
    setAttribute(name: string, value: string): void;
    appendChild(child: unknown): unknown;
}

export interface ClaimStatusDocumentLike {
    readonly visibilityState: DocumentVisibilityState | string;
    querySelectorAll(selector: string): Iterable<ClaimStatusNodeLike>;
    createElement(tagName: string): ClaimStatusSlotLike;
    createTextNode(data: string): unknown;
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
}

export interface ClaimStatusWindowLike {
    setTimeout(callback: () => void, ms: number): number;
    clearTimeout(id: number): void;
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
}

export interface ClaimStatusPayload {
    claim?: { status?: string | null } | null;
}

export interface ClaimStatusFetchResponse {
    ok: boolean;
    json(): Promise<ClaimStatusPayload>;
}

export interface ClaimStatusEnvironment {
    document: ClaimStatusDocumentLike;
    window: ClaimStatusWindowLike;
    fetch: (input: string) => Promise<ClaimStatusFetchResponse>;
}

export interface ClaimStatusManager {
    initClaimStatus(apiBase: string | null): Promise<void>;
    mountPolling(
        el: ClaimStatusNodeLike,
        pollMs: number,
        runPoll: (isStopped: () => boolean) => Promise<string | null>,
    ): Promise<void>;
    disposeAll(): void;
    getActiveCount(): number;
    registerLifecycleListeners(onInit: () => void): () => void;
}

function getDefaultEnvironment(): ClaimStatusEnvironment {
    return {
        document: document as unknown as ClaimStatusDocumentLike,
        window: {
            setTimeout: (cb, ms) => window.setTimeout(cb, ms),
            clearTimeout: (id) => window.clearTimeout(id),
            addEventListener: (type, listener) => window.addEventListener(type, listener),
            removeEventListener: (type, listener) => window.removeEventListener(type, listener),
        },
        fetch: (input: string) => fetch(input) as Promise<ClaimStatusFetchResponse>,
    };
}

export function createClaimStatusManager(
    env: ClaimStatusEnvironment = getDefaultEnvironment(),
): ClaimStatusManager {
    const activeDisposers = new Set<() => void>();

    function renderNode(
        badgeSlot: ClaimStatusSlotLike | null,
        label: ClaimStatusSlotLike | null,
        status: string | null,
    ) {
        const state = claimToBadge(status);
        const meta = CLAIM_BADGES[state] ?? CLAIM_BADGES.unverified;
        if (badgeSlot) {
            badgeSlot.innerHTML = '';
            const badge = env.document.createElement('span');
            badge.className = 'verify-badge';
            badge.setAttribute('data-state', state);
            badge.title = `Claim status: ${meta.label}`;
            const dot = env.document.createElement('span');
            dot.className = 'verify-dot';
            dot.setAttribute('aria-hidden', 'true');
            dot.innerHTML = meta.svg;
            badge.appendChild(dot);
            badge.appendChild(env.document.createTextNode(meta.label));
            badgeSlot.appendChild(badge);
        }
        if (label) {
            label.textContent = claimLabel(status);
        }
    }

    async function mountPolling(
        el: ClaimStatusNodeLike,
        pollMs: number,
        runPoll: (isStopped: () => boolean) => Promise<string | null>,
    ): Promise<void> {
        let timerId: number | undefined;
        let inFlight = false;
        let stopped = false;

        const isStopped = () => stopped;

        const clearTimer = () => {
            if (timerId !== undefined) {
                env.window.clearTimeout(timerId);
                timerId = undefined;
            }
        };

        const dispose = (resetDoneAttr: boolean) => {
            if (stopped) return;
            stopped = true;
            clearTimer();
            env.document.removeEventListener('visibilitychange', handleVisibilityChange);
            activeDisposers.delete(disposeFromLifecycle);
            if (resetDoneAttr) {
                el.removeAttribute('data-claim-done');
            }
        };

        const disposeFromLifecycle = () => {
            dispose(true);
        };

        const scheduleNext = () => {
            if (stopped || env.document.visibilityState !== 'visible') {
                return;
            }
            clearTimer();
            timerId = env.window.setTimeout(() => {
                timerId = undefined;
                void poll();
            }, pollMs);
        };

        const poll = async (): Promise<void> => {
            if (stopped || inFlight || env.document.visibilityState !== 'visible') {
                return;
            }

            inFlight = true;
            clearTimer();

            try {
                const status = await runPoll(isStopped);
                if (!stopped && isTerminalClaimStatus(status)) {
                    dispose(false);
                }
            } finally {
                inFlight = false;
                if (!stopped) {
                    scheduleNext();
                }
            }
        };

        const handleVisibilityChange = () => {
            if (stopped) return;
            if (env.document.visibilityState !== 'visible') {
                clearTimer();
                return;
            }
            clearTimer();
            void poll();
        };

        activeDisposers.add(disposeFromLifecycle);
        env.document.addEventListener('visibilitychange', handleVisibilityChange);

        if (env.document.visibilityState === 'visible') {
            await poll();
        }
    }

    async function mountNode(el: ClaimStatusNodeLike, apiBase: string | null): Promise<void> {
        if (el.hasAttribute('data-claim-done')) return;
        el.setAttribute('data-claim-done', 'true');

        const handle = (el.getAttribute('data-claim-status') ?? '').trim();
        const pollMs = Number(el.getAttribute('data-poll-ms') ?? '15000') || 15000;
        const badgeSlot = el.querySelector('[data-claim-badge]');
        const label = el.querySelector('[data-claim-label]');

        if (!apiBase || !handle) {
            renderNode(badgeSlot, label, null);
            return;
        }

        await mountPolling(el, pollMs, async (isStopped) => {
            try {
                const response = await env.fetch(
                    `${apiBase}/api/claim/status?makerHandle=${encodeURIComponent(handle)}`,
                );
                const data: ClaimStatusPayload = await response.json().catch(() => ({}));
                const status = response.ok ? (data.claim?.status ?? null) : null;

                if (!isStopped()) {
                    renderNode(badgeSlot, label, status);
                }
                return status;
            } catch {
                if (!isStopped()) {
                    renderNode(badgeSlot, label, null);
                }
                return null;
            }
        });
    }

    async function initClaimStatus(apiBase: string | null): Promise<void> {
        const nodes = Array.from(env.document.querySelectorAll('[data-claim-status]'));
        await Promise.allSettled(nodes.map((node) => mountNode(node, apiBase)));
    }

    function disposeAll(): void {
        const disposers = Array.from(activeDisposers);
        activeDisposers.clear();
        for (const dispose of disposers) {
            dispose();
        }
    }

    function getActiveCount(): number {
        return activeDisposers.size;
    }

    function registerLifecycleListeners(onInit: () => void): () => void {
        const handleCleanup = () => {
            disposeAll();
        };
        env.document.addEventListener('astro:page-load', onInit);
        env.document.addEventListener('astro:before-swap', handleCleanup);
        env.window.addEventListener('pagehide', handleCleanup);

        return () => {
            env.document.removeEventListener('astro:page-load', onInit);
            env.document.removeEventListener('astro:before-swap', handleCleanup);
            env.window.removeEventListener('pagehide', handleCleanup);
            disposeAll();
        };
    }

    return {
        initClaimStatus,
        mountPolling,
        disposeAll,
        getActiveCount,
        registerLifecycleListeners,
    };
}
