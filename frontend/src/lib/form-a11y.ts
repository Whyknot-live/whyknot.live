/* Shared form accessibility & validation helper.
   Implements WCAG 2.2 SC 3.3.1 (ARIA21/ARIA1/G83/SCR32), SC 2.4.3 (G59),
   and SC 4.1.3 (ARIA19/ARIA22/G199) without requiring a client UI framework. */

export interface ElementLike {
    id?: string;
    hidden: boolean;
    textContent: string | null;
    tabIndex?: number;
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    focus?: () => void;
    addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
    removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
    querySelector?: (selector: string) => ElementLike | null;
}

export interface FieldErrorOptions {
    errorId?: string;
    errorEl?: ElementLike | null;
    focus?: boolean;
}

export interface StatusOptions {
    tone?: 'status' | 'alert';
    textEl?: ElementLike | null;
}

export interface ClearOnInputOptions {
    errorId?: string;
    errorEl?: ElementLike | null;
    events?: string[];
    onClear?: () => void;
}

export function addDescribedByToken(current: string | null, token: string): string {
    const clean = token.trim();
    const tokens = (current ?? '')
        .split(/\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
    if (!clean) return tokens.join(' ');
    if (!tokens.includes(clean)) tokens.push(clean);
    return tokens.join(' ');
}

export function removeDescribedByToken(current: string | null, token: string): string | null {
    const clean = token.trim();
    const tokens = (current ?? '')
        .split(/\s+/)
        .map((part) => part.trim())
        .filter((part) => Boolean(part) && part !== clean);
    return tokens.length > 0 ? tokens.join(' ') : null;
}

function resolveErrorTarget(control: ElementLike, options?: { errorId?: string; errorEl?: ElementLike | null }) {
    const errorId = options?.errorId ?? options?.errorEl?.id ?? (control.id ? `${control.id}-error` : '');
    let errorEl = options?.errorEl;
    if (errorEl === undefined && errorId && typeof document !== 'undefined') {
        errorEl = document.getElementById(errorId) as ElementLike | null;
    }
    return { errorId, errorEl: errorEl ?? null };
}

/**
 * Mark a form control invalid (aria-invalid="true"), link its error element via
 * aria-describedby without overwriting existing hint IDs, populate inline error
 * text, and optionally focus the control.
 */
export function setFieldError(
    control: ElementLike | null | undefined,
    message: string,
    options?: FieldErrorOptions,
): void {
    if (!control) return;
    control.setAttribute('aria-invalid', 'true');
    const { errorId, errorEl } = resolveErrorTarget(control, options);
    if (errorId) {
        const merged = addDescribedByToken(control.getAttribute('aria-describedby'), errorId);
        if (merged) control.setAttribute('aria-describedby', merged);
    }
    if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
    }
    if (options?.focus && typeof control.focus === 'function') {
        control.focus();
    }
}

/**
 * Clear a form control's invalid state, remove the error ID from aria-describedby
 * while preserving any hint IDs, and clear/hide the inline error element.
 */
export function clearFieldError(
    control: ElementLike | null | undefined,
    options?: { errorId?: string; errorEl?: ElementLike | null },
): void {
    if (!control) return;
    control.removeAttribute('aria-invalid');
    const { errorId, errorEl } = resolveErrorTarget(control, options);
    if (errorId) {
        const remaining = removeDescribedByToken(control.getAttribute('aria-describedby'), errorId);
        if (remaining) control.setAttribute('aria-describedby', remaining);
        else control.removeAttribute('aria-describedby');
    }
    if (errorEl) {
        errorEl.textContent = '';
        errorEl.hidden = true;
    }
}

/**
 * Move keyboard focus to the first control marked aria-invalid="true" (or the
 * first non-null control if none carry aria-invalid yet).
 */
export function focusFirstInvalid<T extends ElementLike>(
    controls: Array<T | null | undefined>,
): T | null {
    const present = controls.filter((c): c is T => Boolean(c));
    const target = present.find((c) => c.getAttribute('aria-invalid') === 'true') ?? present[0] ?? null;
    if (target && typeof target.focus === 'function') {
        target.focus();
    }
    return target;
}

const FOCUSABLE_STEP_SELECTOR = [
    'input:not([type="hidden"]):not([disabled])',
    'textarea:not([disabled])',
    'select:not([disabled])',
    'button:not([disabled])',
    'a[href]',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Move focus into a newly revealed step panel or completion container so
 * document.activeElement never drops back to document.body.
 */
export function focusStepContainer(container: ElementLike | null | undefined): ElementLike | null {
    if (!container) return null;
    const firstControl = container.querySelector?.(FOCUSABLE_STEP_SELECTOR) ?? null;
    if (firstControl && typeof firstControl.focus === 'function') {
        firstControl.focus();
        return firstControl;
    }
    const heading = container.querySelector?.('legend, h1, h2, h3, [data-step-heading]') ?? null;
    const fallback = heading ?? container;
    if (fallback.getAttribute('tabindex') === null) {
        fallback.setAttribute('tabindex', '-1');
    }
    if (typeof fallback.focus === 'function') {
        fallback.focus();
    }
    return fallback;
}

/**
 * Update a persistent live region with a status or alert message and reveal it.
 */
export function announceStatus(
    region: ElementLike | null | undefined,
    message: string,
    options?: StatusOptions,
): void {
    if (!region) return;
    const tone = options?.tone ?? 'status';
    if (tone === 'alert') {
        region.setAttribute('role', 'alert');
        region.setAttribute('aria-live', 'assertive');
    } else {
        region.setAttribute('role', 'status');
        region.setAttribute('aria-live', 'polite');
    }
    region.hidden = false;
    const target = options?.textEl ?? region;
    target.textContent = message;
}

/**
 * Clear and hide a status or alert banner.
 */
export function clearStatus(
    region: ElementLike | null | undefined,
    options?: { textEl?: ElementLike | null },
): void {
    if (!region) return;
    const target = options?.textEl ?? region;
    target.textContent = '';
    region.hidden = true;
}

/**
 * Automatically clear a field's error state on user input once `isValid()` returns true.
 */
export function bindClearOnInput(
    control: ElementLike | null | undefined,
    isValid: () => boolean,
    options?: ClearOnInputOptions,
): () => void {
    if (!control || typeof control.addEventListener !== 'function') {
        return () => {};
    }
    const events = options?.events ?? ['input', 'change'];
    const handler = () => {
        if (control.getAttribute('aria-invalid') !== 'true') return;
        if (isValid()) {
            clearFieldError(control, { errorId: options?.errorId, errorEl: options?.errorEl });
            options?.onClear?.();
        }
    };
    for (const eventName of events) {
        control.addEventListener(eventName, handler);
    }
    return () => {
        if (typeof control.removeEventListener !== 'function') return;
        for (const eventName of events) {
            control.removeEventListener(eventName, handler);
        }
    };
}
