import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    addDescribedByToken,
    announceStatus,
    bindClearOnInput,
    clearFieldError,
    clearStatus,
    focusFirstInvalid,
    focusStepContainer,
    removeDescribedByToken,
    setFieldError,
    type ElementLike,
} from './form-a11y';

interface FakeElement extends ElementLike {
    attrs: Map<string, string>;
    focused: number;
    listeners: Map<string, Array<() => void>>;
    emit(eventName: string): void;
}

function makeFakeElement(opts: {
    id?: string;
    hidden?: boolean;
    attrs?: Record<string, string>;
    children?: Record<string, FakeElement>;
} = {}): FakeElement {
    const attrs = new Map<string, string>(Object.entries(opts.attrs ?? {}));
    const listeners = new Map<string, Array<() => void>>();
    const el: FakeElement = {
        id: opts.id,
        hidden: opts.hidden ?? false,
        textContent: '',
        attrs,
        focused: 0,
        listeners,
        getAttribute(name: string) {
            return attrs.get(name) ?? null;
        },
        setAttribute(name: string, value: string) {
            attrs.set(name, value);
        },
        removeAttribute(name: string) {
            attrs.delete(name);
        },
        focus() {
            el.focused += 1;
        },
        addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
            const fn = typeof listener === 'function' ? () => listener({} as Event) : () => listener.handleEvent({} as Event);
            const list = listeners.get(type) ?? [];
            list.push(fn);
            listeners.set(type, list);
        },
        removeEventListener(type: string) {
            listeners.delete(type);
        },
        querySelector(selector: string) {
            if (!opts.children) return null;
            for (const [key, child] of Object.entries(opts.children)) {
                if (selector.includes(key)) return child;
            }
            return null;
        },
        emit(eventName: string) {
            for (const fn of listeners.get(eventName) ?? []) fn();
        },
    };
    return el;
}

describe('aria-describedby token helpers', () => {
    it('adds a token without duplicating or overwriting existing hints', () => {
        assert.strictEqual(addDescribedByToken(null, 'url-error'), 'url-error');
        assert.strictEqual(addDescribedByToken('url-hint', 'url-error'), 'url-hint url-error');
        assert.strictEqual(addDescribedByToken('url-hint url-error', 'url-error'), 'url-hint url-error');
    });

    it('removes only the error token and preserves remaining hints', () => {
        assert.strictEqual(removeDescribedByToken('url-hint url-error', 'url-error'), 'url-hint');
        assert.strictEqual(removeDescribedByToken('url-error', 'url-error'), null);
        assert.strictEqual(removeDescribedByToken('a b c', 'b'), 'a c');
    });
});

describe('setFieldError and clearFieldError', () => {
    it('sets aria-invalid, merges aria-describedby, reveals inline error, and focuses when requested', () => {
        const input = makeFakeElement({ id: 'email-input', attrs: { 'aria-describedby': 'email-help' } });
        const errorEl = makeFakeElement({ id: 'email-input-error', hidden: true });

        setFieldError(input, 'Please enter a valid email address.', { errorEl, focus: true });

        assert.strictEqual(input.getAttribute('aria-invalid'), 'true');
        assert.strictEqual(input.getAttribute('aria-describedby'), 'email-help email-input-error');
        assert.strictEqual(errorEl.textContent, 'Please enter a valid email address.');
        assert.strictEqual(errorEl.hidden, false);
        assert.strictEqual(input.focused, 1);
    });

    it('clears aria-invalid and error token while keeping hint IDs intact', () => {
        const input = makeFakeElement({ id: 'email-input', attrs: { 'aria-describedby': 'email-help' } });
        const errorEl = makeFakeElement({ id: 'email-input-error', hidden: true });

        setFieldError(input, 'Invalid email', { errorEl });
        clearFieldError(input, { errorEl });

        assert.strictEqual(input.getAttribute('aria-invalid'), null);
        assert.strictEqual(input.getAttribute('aria-describedby'), 'email-help');
        assert.strictEqual(errorEl.textContent, '');
        assert.strictEqual(errorEl.hidden, true);
    });

    it('removes aria-describedby completely when no hint tokens remain', () => {
        const input = makeFakeElement({ id: 'submit-url' });
        const errorEl = makeFakeElement({ id: 'submit-url-error', hidden: true });

        setFieldError(input, 'Paste your product URL first.', { errorEl });
        assert.strictEqual(input.getAttribute('aria-describedby'), 'submit-url-error');

        clearFieldError(input, { errorEl });
        assert.strictEqual(input.getAttribute('aria-describedby'), null);
    });
});

describe('focus helpers', () => {
    it('focusFirstInvalid focuses the first control with aria-invalid="true"', () => {
        const first = makeFakeElement({ id: 'name' });
        const second = makeFakeElement({ id: 'tagline', attrs: { 'aria-invalid': 'true' } });
        const third = makeFakeElement({ id: 'handle', attrs: { 'aria-invalid': 'true' } });

        const target = focusFirstInvalid([first, second, third]);

        assert.strictEqual(target, second);
        assert.strictEqual(first.focused, 0);
        assert.strictEqual(second.focused, 1);
        assert.strictEqual(third.focused, 0);
    });

    it('focusStepContainer focuses the first control when present', () => {
        const input = makeFakeElement({ id: 'submit-name' });
        const panel = makeFakeElement({ children: { input } });

        const target = focusStepContainer(panel);

        assert.strictEqual(target, input);
        assert.strictEqual(input.focused, 1);
    });

    it('focusStepContainer falls back to legend or container with tabindex="-1"', () => {
        const legend = makeFakeElement({});
        const panel = makeFakeElement({ children: { legend } });

        const target = focusStepContainer(panel);

        assert.strictEqual(target, legend);
        assert.strictEqual(legend.getAttribute('tabindex'), '-1');
        assert.strictEqual(legend.focused, 1);
    });
});

describe('live region helpers', () => {
    it('switches role between status and alert and updates visibility', () => {
        const region = makeFakeElement({ hidden: true });

        announceStatus(region, 'Saved.', { tone: 'status' });
        assert.strictEqual(region.getAttribute('role'), 'status');
        assert.strictEqual(region.getAttribute('aria-live'), 'polite');
        assert.strictEqual(region.hidden, false);
        assert.strictEqual(region.textContent, 'Saved.');

        announceStatus(region, 'Offline.', { tone: 'alert' });
        assert.strictEqual(region.getAttribute('role'), 'alert');
        assert.strictEqual(region.getAttribute('aria-live'), 'assertive');
        assert.strictEqual(region.textContent, 'Offline.');

        clearStatus(region);
        assert.strictEqual(region.hidden, true);
        assert.strictEqual(region.textContent, '');
    });
});

describe('bindClearOnInput', () => {
    it('clears field error automatically when input becomes valid', () => {
        let currentValue = '';
        let cleared = false;
        const input = makeFakeElement({ id: 'claim-handle' });
        const errorEl = makeFakeElement({ id: 'claim-handle-error', hidden: true });

        setFieldError(input, 'Enter your maker handle.', { errorEl });
        bindClearOnInput(input, () => currentValue.trim().length > 0, {
            errorEl,
            onClear: () => {
                cleared = true;
            },
        });

        input.emit('input');
        assert.strictEqual(input.getAttribute('aria-invalid'), 'true');
        assert.strictEqual(cleared, false);

        currentValue = 'ada';
        input.emit('input');
        assert.strictEqual(input.getAttribute('aria-invalid'), null);
        assert.strictEqual(errorEl.hidden, true);
        assert.strictEqual(cleared, true);
    });
});
