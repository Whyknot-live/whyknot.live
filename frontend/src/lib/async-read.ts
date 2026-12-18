/**
 * Shared client-side async read controller and safe compact error renderer.
 *
 * Every live read and search surface follows four honest states:
 *   - loading: a request is in flight (stale error panels are cleared first)
 *   - ready:   the server or index returned usable data
 *   - empty:   the request succeeded and returned zero items / expired record
 *   - error:   the request failed (network, timeout, non-OK, or malformed body)
 *
 * Superseded requests are aborted via AbortController and ignored by sequence id,
 * so fast typing or rapid retries can never paint an older response over a newer one.
 */

export type AsyncReadStatus = 'loading' | 'ready' | 'empty' | 'error';

export type AsyncReadResult<T> =
    | { status: 'ready'; data: T }
    | { status: 'empty' }
    | { status: 'error'; message?: string; code?: string };

export type AsyncReadState<T> =
    | { status: 'loading' }
    | AsyncReadResult<T>;

export interface RetryButtonLike {
    disabled: boolean;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    addEventListener?(type: string, listener: () => void): void;
    removeEventListener?(type: string, listener: () => void): void;
}

export interface AsyncReadOptions<T> {
    /** Perform the async read. Receives an AbortSignal that fires if superseded or cancelled. */
    read: (signal: AbortSignal) => Promise<AsyncReadResult<T>>;
    /** Called on every state transition (always called with `{ status: 'loading' }` before a read starts). */
    onState: (state: AsyncReadState<T>) => void;
    /** Optional retry button whose disabled / aria-busy state is managed during flight. */
    retryButton?: RetryButtonLike | null;
    /** Optional getter for retry buttons that may be mounted dynamically. */
    getRetryButton?: () => RetryButtonLike | null | undefined;
}

export interface AsyncReadController<T> {
    /** Start a fresh read, cancelling any in-flight request and resetting stale error state. */
    run: () => Promise<AsyncReadState<T> | null>;
    /** Alias for `run()` intended for retry button handlers. */
    retry: () => Promise<AsyncReadState<T> | null>;
    /** Abort any in-flight request without invoking `onState`. */
    cancel: () => void;
    /** Return the latest settled or active status. */
    getStatus: () => AsyncReadStatus;
    /** Abort any in-flight request and remove click listener if one was attached. */
    destroy: () => void;
}

/** Toggle disabled and aria-busy on a retry control while a request is in flight. */
export function setRetryBusy(button: RetryButtonLike | null | undefined, busy: boolean): void {
    if (!button) return;
    button.disabled = busy;
    if (busy) {
        button.setAttribute('aria-busy', 'true');
    } else {
        button.removeAttribute('aria-busy');
    }
}

export function createAsyncRead<T>(options: AsyncReadOptions<T>): AsyncReadController<T> {
    let seq = 0;
    let currentAbort: AbortController | null = null;
    let status: AsyncReadStatus = 'loading';

    const resolveButton = (): RetryButtonLike | null | undefined =>
        options.getRetryButton ? options.getRetryButton() : options.retryButton;

    const cancel = (): void => {
        seq += 1;
        if (currentAbort) {
            currentAbort.abort();
            currentAbort = null;
        }
        setRetryBusy(resolveButton(), false);
    };

    const run = async (): Promise<AsyncReadState<T> | null> => {
        if (currentAbort) {
            currentAbort.abort();
        }
        const mySeq = ++seq;
        const controller = new AbortController();
        currentAbort = controller;
        status = 'loading';

        const button = resolveButton();
        setRetryBusy(button, true);
        options.onState({ status: 'loading' });

        let outcome: AsyncReadResult<T>;
        try {
            outcome = await options.read(controller.signal);
        } catch (err) {
            if (mySeq !== seq || controller.signal.aborted) {
                return null;
            }
            const message = err instanceof Error && err.message ? err.message : undefined;
            outcome = { status: 'error', message };
        }

        if (mySeq !== seq || controller.signal.aborted) {
            return null;
        }

        currentAbort = null;
        status = outcome.status;
        setRetryBusy(resolveButton() ?? button, false);
        options.onState(outcome);
        return outcome;
    };

    const onRetryClick = (): void => {
        void run();
    };

    if (options.retryButton && options.retryButton.addEventListener) {
        options.retryButton.addEventListener('click', onRetryClick);
    }

    const destroy = (): void => {
        cancel();
        if (options.retryButton && options.retryButton.removeEventListener) {
            options.retryButton.removeEventListener('click', onRetryClick);
        }
    };

    return {
        run,
        retry: run,
        cancel,
        getStatus: () => status,
        destroy,
    };
}

export interface CompactErrorOptions {
    message: string;
    title?: string;
    retryLabel?: string;
    onRetry: () => void | Promise<void>;
}

/**
 * Render a compact inline error panel with a 44px pill `Try again` button using `textContent` only.
 * Never parses HTML strings, so server or error messages cannot inject markup.
 */
export function renderCompactError(
    container: HTMLElement,
    options: CompactErrorOptions
): HTMLButtonElement {
    const doc = container.ownerDocument ?? document;
    const panel = doc.createElement('div');
    panel.className = 'error-state state-card error-state--compact';
    panel.setAttribute('role', 'alert');

    if (options.title) {
        const heading = doc.createElement('h3');
        heading.textContent = options.title;
        panel.appendChild(heading);
    }

    const body = doc.createElement('p');
    body.textContent = options.message;
    panel.appendChild(body);

    const actions = doc.createElement('div');
    actions.className = 'error-state-actions';

    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary error-state-retry';
    button.textContent = options.retryLabel ?? 'Try again';

    button.addEventListener('click', () => {
        if (button.disabled) return;
        setRetryBusy(button, true);
        void Promise.resolve(options.onRetry()).finally(() => {
            if (button.isConnected) {
                setRetryBusy(button, false);
            }
        });
    });

    actions.appendChild(button);
    panel.appendChild(actions);
    container.replaceChildren(panel);
    container.hidden = false;
    return button;
}
