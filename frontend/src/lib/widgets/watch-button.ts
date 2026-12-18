import {
    DEFAULT_ALERTS,
    ensureDeviceKey,
    readWatch,
    watchCountLabel,
    writeWatch,
    type WatchAlerts,
    type WatchState,
} from '../watches';
import { resolveApiBaseUrl } from '../api-base';
import { createAsyncRead, renderCompactError } from '../async-read';

type Parts = {
    button: HTMLButtonElement;
    label: HTMLElement | null;
    count: HTMLElement | null;
    note: HTMLElement | null;
    error: HTMLElement | null;
};

function partsOf(wrap: HTMLElement): Parts | null {
    const button = wrap.querySelector<HTMLButtonElement>('[data-watch-btn]');
    if (!button) return null;
    return {
        button,
        label: button.querySelector<HTMLElement>('.watch-label'),
        count: button.querySelector<HTMLElement>('[data-watch-count]'),
        note: wrap.querySelector<HTMLElement>('[data-watch-note]'),
        error: wrap.querySelector<HTMLElement>('[data-watch-error]'),
    };
}

function paint(parts: Parts, state: WatchState): void {
    parts.button.classList.toggle('is-watching', state.watching);
    parts.button.setAttribute('aria-pressed', state.watching ? 'true' : 'false');
    if (parts.label) parts.label.textContent = state.watching ? 'Watching' : 'Watch';
    if (parts.count) {
        const text = watchCountLabel(state.count);
        parts.count.textContent = text ?? '';
        parts.count.hidden = text === null;
    }
}

function say(parts: Parts, message: string): void {
    if (parts.note) parts.note.textContent = message;
}

function currentAlerts(slug: string): WatchAlerts {
    // The prefs card owns the alert switches; the button only needs to send something valid.
    // The server replaces the whole set, so it must never be an empty object.
    const card = document.querySelector<HTMLElement>(
        `[data-alert-prefs][data-slug="${CSS.escape(slug)}"]`
    );
    if (!card) return { ...DEFAULT_ALERTS };
    const alerts: WatchAlerts = { ...DEFAULT_ALERTS };
    for (const toggle of Array.from(card.querySelectorAll<HTMLElement>('[data-switch][data-pref-id]'))) {
        const key = toggle.dataset.prefId as keyof WatchAlerts | undefined;
        if (!key) continue;
        alerts[key] = toggle.getAttribute('aria-checked') === 'true';
    }
    return alerts;
}

export interface WatchInitOptions {
    apiBase?: string;
    fetchImpl?: typeof fetch;
    ensureKey?: () => string | null;
}

export async function initWatchWrap(wrap: HTMLElement, options: WatchInitOptions = {}): Promise<void> {
    if (wrap.dataset.watchWired === '1') return;
    wrap.dataset.watchWired = '1';

    const parts = partsOf(wrap);
    if (!parts) return;
    const slug = wrap.dataset.slug ?? '';
    if (!slug) return;

    const apiBase = options.apiBase ?? resolveApiBaseUrl();
    const deviceKey = (options.ensureKey ?? ensureDeviceKey)();
    if (!deviceKey) {
        parts.button.disabled = true;
        say(parts, 'This browser cannot save a watch.');
        return;
    }

    const applyLoadedState = (state: WatchState, broadcast: boolean): void => {
        if (parts.error) parts.error.hidden = true;
        paint(parts, state);
        parts.button.disabled = false;
        say(parts, '');
        if (broadcast) {
            wrap.dispatchEvent(
                new CustomEvent('wk-watch-state', {
                    bubbles: true,
                    detail: { slug, state },
                })
            );
        }
    };

    const controller = createAsyncRead<WatchState>({
        read: async () => {
            const read = await readWatch({ apiBase, slug, deviceKey, fetchImpl: options.fetchImpl });
            if (read.kind === 'ok') {
                return { status: 'ready', data: read.state };
            }
            return {
                status: 'error',
                message:
                    read.kind === 'unavailable'
                        ? parts.error
                            ? 'Watchers are unavailable right now.'
                            : 'Watchers could not be loaded just now. Reload the page to try again.'
                        : 'Watchers could not be loaded.',
            };
        },
        onState: (state) => {
            if (state.status === 'loading') {
                parts.button.disabled = true;
                if (parts.error) parts.error.hidden = true;
                say(parts, 'Loading watch status…');
                return;
            }
            if (state.status === 'ready') {
                applyLoadedState(state.data, true);
                return;
            }
            parts.button.disabled = true;
            const message =
                state.status === 'error' && state.message
                    ? state.message
                    : 'Watchers could not be loaded.';
            if (parts.error) {
                say(parts, '');
                renderCompactError(parts.error, {
                    message,
                    onRetry: () => {
                        void controller.retry();
                    },
                });
            } else {
                say(parts, message);
            }
        },
    });

    document.addEventListener('wk-watch-state', (event) => {
        if (!document.contains(wrap) || event.target === wrap) return;
        const detail = (event as CustomEvent<{ slug: string; state: WatchState }>).detail;
        if (!detail || detail.slug !== slug) return;
        applyLoadedState(detail.state, false);
    });

    parts.button.addEventListener('click', async () => {
        if (parts.button.disabled) return;
        const next = !parts.button.classList.contains('is-watching');
        parts.button.disabled = true;
        say(parts, '');

        const result = await writeWatch({
            apiBase,
            slug,
            deviceKey,
            watching: next,
            alerts: next ? currentAlerts(slug) : { ...DEFAULT_ALERTS },
            fetchImpl: options.fetchImpl,
        });

        parts.button.disabled = false;
        if (result.kind !== 'ok') {
            // The button was never painted optimistically, so there is nothing to revert; the
            // visitor is told why the click did nothing.
            say(
                parts,
                result.kind === 'unavailable'
                    ? 'The watchlist is unavailable just now. Try again in a moment.'
                    : result.kind === 'invalid'
                        ? result.reason
                        : 'That watch could not be saved.'
            );
            return;
        }

        paint(parts, result.state);
        wrap.dispatchEvent(
            new CustomEvent('wk-watch-state', {
                bubbles: true,
                detail: { slug, state: result.state },
            })
        );
        say(parts, result.state.watching ? 'Saved to your watchlist.' : 'Removed from your watchlist.');
    });

    await controller.run();
}

export function initWatchButtons(options: WatchInitOptions = {}): Promise<void[]> {
    const tasks: Array<Promise<void>> = [];
    for (const wrap of Array.from(document.querySelectorAll<HTMLElement>('[data-watch-wrap]'))) {
        tasks.push(initWatchWrap(wrap, options));
    }
    return Promise.all(tasks);
}

export function bootWatchButtons(): void {
    const run = () => {
        void initWatchButtons();
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
    document.addEventListener('astro:page-load', run);
}
