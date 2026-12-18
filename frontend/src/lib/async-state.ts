/**
 * Shared client-side async state controller for loading, ready, empty, error,
 * and stale UI surfaces. Coordinates element visibility via the standard
 * `[hidden]` attribute, updates ErrorState dynamic copy hooks
 * (`[data-error-title]`, `[data-error-body]`, `[data-error-code]`), and guards
 * against duplicate concurrent retries.
 */

export interface TextTarget {
    textContent: string | null;
}

export interface AsyncElement extends TextTarget {
    hidden: boolean;
    querySelector?(selector: string): TextTarget | null;
}

export interface AsyncStateElements {
    loading?: AsyncElement | null;
    ready?: AsyncElement | null;
    empty?: AsyncElement | null;
    error?: AsyncElement | null;
    stale?: AsyncElement | null;
    staleText?: TextTarget | null;
    status?: TextTarget | null;
}

export interface LoadingOptions {
    /** Keep the `ready` surface visible (e.g. background refetch after a good load). */
    preserveReady?: boolean;
    statusText?: string;
}

export interface ReadyOptions {
    /** Reveal the `empty` surface alongside `ready` (e.g. all-zero real counts). */
    empty?: boolean;
    statusText?: string;
}

export interface EmptyOptions {
    /** Hide `ready` when showing the empty surface (default: true). */
    hideReady?: boolean;
    statusText?: string;
}

export interface ErrorOptions {
    title?: string;
    body?: string;
    code?: string;
    /** Hide `ready` when showing the error surface (default: true). */
    hideReady?: boolean;
    statusText?: string;
}

export interface StaleOptions {
    /** Updated copy for `staleText` (e.g. including the last read timestamp). */
    text?: string;
    statusText?: string;
}

export interface AsyncStateController {
    setLoading(options?: LoadingOptions): void;
    setReady(options?: ReadyOptions): void;
    setEmpty(options?: EmptyOptions): void;
    setError(options?: ErrorOptions): void;
    setStale(options?: StaleOptions): void;
    isLoading(): boolean;
    /**
     * Runs an async task while deduplicating concurrent invocations (e.g.
     * rapid double-clicks on a `Try again` button). Returns `undefined` if a
     * run is already in flight.
     */
    run<T>(task: () => Promise<T>): Promise<T | undefined>;
}

function setHidden(el: AsyncElement | null | undefined, hidden: boolean): void {
    if (el) el.hidden = hidden;
}

function setText(el: TextTarget | null | undefined, text: string | undefined): void {
    if (el && text !== undefined) el.textContent = text;
}

export function createAsyncState(elements: AsyncStateElements): AsyncStateController {
    let inFlight = false;

    return {
        setLoading(options: LoadingOptions = {}): void {
            const { preserveReady = false, statusText } = options;
            setHidden(elements.error, true);
            setHidden(elements.stale, true);
            setHidden(elements.empty, true);
            if (!preserveReady) {
                setHidden(elements.ready, true);
                setHidden(elements.loading, false);
            } else {
                setHidden(elements.loading, true);
            }
            setText(elements.status, statusText);
        },

        setReady(options: ReadyOptions = {}): void {
            const { empty = false, statusText } = options;
            setHidden(elements.loading, true);
            setHidden(elements.error, true);
            setHidden(elements.stale, true);
            setHidden(elements.ready, false);
            setHidden(elements.empty, !empty);
            setText(elements.status, statusText);
        },

        setEmpty(options: EmptyOptions = {}): void {
            const { hideReady = true, statusText } = options;
            setHidden(elements.loading, true);
            setHidden(elements.error, true);
            setHidden(elements.stale, true);
            if (hideReady) setHidden(elements.ready, true);
            setHidden(elements.empty, false);
            setText(elements.status, statusText);
        },

        setError(options: ErrorOptions = {}): void {
            const { title, body, code, hideReady = true, statusText } = options;
            setHidden(elements.loading, true);
            setHidden(elements.empty, true);
            setHidden(elements.stale, true);
            if (hideReady) setHidden(elements.ready, true);
            if (elements.error?.querySelector) {
                if (title !== undefined) setText(elements.error.querySelector('[data-error-title]'), title);
                if (body !== undefined) setText(elements.error.querySelector('[data-error-body]'), body);
                if (code !== undefined) setText(elements.error.querySelector('[data-error-code]'), code);
            }
            setHidden(elements.error, false);
            setText(elements.status, statusText);
        },

        setStale(options: StaleOptions = {}): void {
            const { text, statusText } = options;
            setHidden(elements.loading, true);
            setHidden(elements.error, true);
            setHidden(elements.empty, true);
            setHidden(elements.ready, false);
            setText(elements.staleText, text);
            setHidden(elements.stale, false);
            setText(elements.status, statusText);
        },

        isLoading(): boolean {
            return inFlight;
        },

        async run<T>(task: () => Promise<T>): Promise<T | undefined> {
            if (inFlight) return undefined;
            inFlight = true;
            try {
                return await task();
            } finally {
                inFlight = false;
            }
        },
    };
}
