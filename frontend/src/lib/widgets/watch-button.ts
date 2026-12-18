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

type Parts = {
    button: HTMLButtonElement;
    label: HTMLElement | null;
    count: HTMLElement | null;
    note: HTMLElement | null;
};

function partsOf(wrap: HTMLElement): Parts | null {
    const button = wrap.querySelector<HTMLButtonElement>('[data-watch-btn]');
    if (!button) return null;
    return {
        button,
        label: button.querySelector<HTMLElement>('.watch-label'),
        count: button.querySelector<HTMLElement>('[data-watch-count]'),
        note: wrap.querySelector<HTMLElement>('[data-watch-note]'),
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

    parts.button.disabled = true;
    const read = await readWatch({ apiBase, slug, deviceKey, fetchImpl: options.fetchImpl });
    if (read.kind !== 'ok') {
        say(
            parts,
            read.kind === 'unavailable'
                ? 'Watchers could not be loaded just now. Reload the page to try again.'
                : 'Watchers could not be loaded.'
        );
        return;
    }

    paint(parts, read.state);
    parts.button.disabled = false;
    wrap.dispatchEvent(
        new CustomEvent('wk-watch-state', {
            bubbles: true,
            detail: { slug, state: read.state },
        })
    );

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
