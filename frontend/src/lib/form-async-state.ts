/* Shared client form-state helpers for loading buttons, semantic state banners,
   and HTTP error classification. Pure DOM APIs (no innerHTML with untrusted
   strings) so every maker and sponsor form shares one accessible pattern. */

export type FormBannerKind = 'idle' | 'loading' | 'empty' | 'error' | 'success';

export interface FormStateBanner {
    kind: FormBannerKind;
    message?: string;
    detail?: string;
    retryLabel?: string;
    onRetry?: () => void;
}

export type HttpErrorKind =
    | 'network'
    | 'rate-limit'
    | 'server'
    | 'auth'
    | 'not-found'
    | 'conflict'
    | 'client';

export interface ClassifiedHttpError {
    retryable: boolean;
    kind: HttpErrorKind;
    status: number | null;
    message: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgIcon(
    doc: Document,
    size: number,
    className: string,
    elements: Array<{ tag: string; attrs: Record<string, string> }>,
): SVGElement {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', className);
    for (const el of elements) {
        const node = doc.createElementNS(SVG_NS, el.tag);
        for (const [k, v] of Object.entries(el.attrs)) {
            node.setAttribute(k, v);
        }
        svg.appendChild(node);
    }
    return svg;
}

function createBannerIcon(doc: Document, kind: Exclude<FormBannerKind, 'idle'>): SVGElement {
    if (kind === 'loading') {
        return createSvgIcon(doc, 18, 'spinner form-loading-spinner', [
            { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9', opacity: '0.25' } },
            { tag: 'path', attrs: { d: 'M12 3a9 9 0 0 1 9 9' } },
        ]);
    }
    if (kind === 'error') {
        return createSvgIcon(doc, 20, 'form-state-banner-icon', [
            { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9.5' } },
            { tag: 'line', attrs: { x1: '12', y1: '8', x2: '12', y2: '12.5' } },
            { tag: 'line', attrs: { x1: '12', y1: '16', x2: '12.01', y2: '16' } },
        ]);
    }
    if (kind === 'success') {
        return createSvgIcon(doc, 20, 'form-state-banner-icon', [
            { tag: 'path', attrs: { d: 'M4.5 12.5 10 18 19.5 6.5' } },
        ]);
    }
    // empty / neutral status
    return createSvgIcon(doc, 20, 'form-state-banner-icon', [
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
        { tag: 'path', attrs: { d: 'M12 7.5V12l3 2.5' } },
    ]);
}

function createRefreshIcon(doc: Document): SVGElement {
    return createSvgIcon(doc, 16, 'form-alert-retry-icon', [
        { tag: 'polyline', attrs: { points: '22 4 22 10 16 10' } },
        { tag: 'path', attrs: { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L22 10' } },
    ]);
}

/**
 * Toggles button loading state in a consistent, accessible way.
 * Supports the Waitlist.astro `.btn-text` + `.btn-loader` markup pattern when
 * present, and falls back to preserving/restoring `textContent` on plain buttons.
 */
export function setButtonLoading(
    button: HTMLButtonElement | null | undefined,
    isLoading: boolean,
    loadingLabel?: string,
): void {
    if (!button) return;
    button.disabled = isLoading;
    button.setAttribute('aria-busy', String(isLoading));
    button.classList.toggle('is-loading', isLoading);

    const textEl = button.querySelector('.btn-text');
    const loaderEl = button.querySelector('.btn-loader');

    if (textEl && loaderEl) {
        if (isLoading) {
            textEl.classList.add('is-hidden');
            loaderEl.classList.remove('is-hidden');
            const loaderLabel = loaderEl.querySelector('.btn-loader-label');
            if (loaderLabel && loadingLabel) {
                loaderLabel.textContent = loadingLabel;
            }
        } else {
            textEl.classList.remove('is-hidden');
            loaderEl.classList.add('is-hidden');
        }
        return;
    }

    if (isLoading) {
        if (button.dataset.origLabel === undefined) {
            button.dataset.origLabel = button.textContent ?? '';
        }
        if (loadingLabel) {
            button.textContent = loadingLabel;
        }
    } else if (button.dataset.origLabel !== undefined) {
        button.textContent = button.dataset.origLabel;
        delete button.dataset.origLabel;
    }
}

/**
 * Renders a semantic inline state banner (loading row, neutral empty status,
 * success status, or bordered error alert with optional 44px pill Retry button).
 */
export function renderStateBanner(
    container: HTMLElement | null | undefined,
    state: FormStateBanner,
): void {
    if (!container) return;
    const doc = container.ownerDocument ?? document;

    if (state.kind === 'idle') {
        container.textContent = '';
        container.hidden = true;
        container.removeAttribute('role');
        container.removeAttribute('aria-live');
        container.removeAttribute('data-state');
        return;
    }

    container.textContent = '';
    container.hidden = false;
    container.setAttribute('data-state', state.kind);

    if (state.kind === 'loading') {
        container.setAttribute('role', 'status');
        container.setAttribute('aria-live', 'polite');

        const row = doc.createElement('div');
        row.className = 'form-loading-row';
        row.appendChild(createBannerIcon(doc, 'loading'));

        const label = doc.createElement('span');
        label.className = 'form-loading-text';
        label.textContent = state.message ?? 'Loading...';
        row.appendChild(label);

        container.appendChild(row);
        return;
    }

    if (state.kind === 'error') {
        container.setAttribute('role', 'alert');
        container.removeAttribute('aria-live');
    } else {
        container.setAttribute('role', 'status');
        container.setAttribute('aria-live', 'polite');
    }

    const banner = doc.createElement('div');
    banner.className = 'form-state-banner';
    banner.setAttribute('data-tone', state.kind);

    const body = doc.createElement('div');
    body.className = 'form-state-banner-body';
    body.appendChild(createBannerIcon(doc, state.kind));

    const copy = doc.createElement('div');
    copy.className = 'form-state-banner-copy';

    const title = doc.createElement('p');
    title.className = 'form-state-banner-title';
    title.textContent = state.message ?? '';
    copy.appendChild(title);

    if (state.detail) {
        const detail = doc.createElement('p');
        detail.className = 'form-state-banner-detail';
        detail.textContent = state.detail;
        copy.appendChild(detail);
    }

    body.appendChild(copy);
    banner.appendChild(body);

    if (typeof state.onRetry === 'function') {
        const retryBtn = doc.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'form-alert-retry';
        retryBtn.appendChild(createRefreshIcon(doc));

        const retryText = doc.createElement('span');
        retryText.textContent = state.retryLabel ?? 'Retry';
        retryBtn.appendChild(retryText);

        retryBtn.addEventListener('click', state.onRetry);
        banner.appendChild(retryBtn);
    }

    container.appendChild(banner);
}

/**
 * Classifies an HTTP status code (or null/0 for network failures) into a
 * retryable versus fatal error descriptor with calm, declarative copy.
 */
export function classifyHttpError(
    status: number | null | undefined,
    fallbackMessage?: string,
): ClassifiedHttpError {
    if (status == null || status === 0) {
        return {
            retryable: true,
            kind: 'network',
            status: null,
            message: fallbackMessage ?? 'Network error. Check your connection and retry.',
        };
    }

    if (status === 429) {
        return {
            retryable: true,
            kind: 'rate-limit',
            status,
            message: fallbackMessage ?? 'Too many requests. Wait a moment and retry.',
        };
    }

    if (status === 408 || status >= 500) {
        return {
            retryable: true,
            kind: 'server',
            status,
            message: fallbackMessage ?? 'Service is temporarily unavailable. Please retry.',
        };
    }

    if (status === 401 || status === 403) {
        return {
            retryable: false,
            kind: 'auth',
            status,
            message: fallbackMessage ?? 'Authorization failed for this action.',
        };
    }

    if (status === 404) {
        return {
            retryable: false,
            kind: 'not-found',
            status,
            message: fallbackMessage ?? 'The requested record was not found.',
        };
    }

    if (status === 409) {
        return {
            retryable: false,
            kind: 'conflict',
            status,
            message: fallbackMessage ?? 'This record can no longer be changed.',
        };
    }

    return {
        retryable: false,
        kind: 'client',
        status,
        message: fallbackMessage ?? 'Request could not be completed. Check your input and try again.',
    };
}
