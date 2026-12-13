import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    classifyHttpError,
    renderStateBanner,
    setButtonLoading,
} from './form-async-state';

/* Minimal DOM mock for testing client DOM helpers under bun test without
   pulling in a third-party DOM library. */
class MockClassList {
    private set = new Set<string>();
    constructor(initial = '') {
        for (const token of initial.split(/\s+/).filter(Boolean)) this.set.add(token);
    }
    add(...tokens: string[]) {
        for (const t of tokens) this.set.add(t);
    }
    remove(...tokens: string[]) {
        for (const t of tokens) this.set.delete(t);
    }
    toggle(token: string, force?: boolean): boolean {
        if (force === undefined) {
            if (this.set.has(token)) {
                this.set.delete(token);
                return false;
            }
            this.set.add(token);
            return true;
        }
        if (force) this.set.add(token);
        else this.set.delete(token);
        return force;
    }
    contains(token: string): boolean {
        return this.set.has(token);
    }
    toString(): string {
        return [...this.set].join(' ');
    }
}

class MockElement {
    tagName: string;
    ownerDocument: MockDocument;
    children: MockElement[] = [];
    attributes = new Map<string, string>();
    dataset: Record<string, string | undefined> = {};
    listeners = new Map<string, Array<() => void>>();
    classList = new MockClassList();
    disabled = false;
    hidden = false;
    type = '';
    private _textContent = '';

    constructor(tagName: string, doc: MockDocument) {
        this.tagName = tagName.toLowerCase();
        this.ownerDocument = doc;
    }

    get className(): string {
        return this.classList.toString();
    }

    set className(value: string) {
        this.classList = new MockClassList(value);
    }

    get textContent(): string {
        if (this.children.length === 0) return this._textContent;
        return this._textContent + this.children.map((c) => c.textContent).join('');
    }

    set textContent(value: string) {
        this._textContent = value;
        this.children = [];
    }

    setAttribute(name: string, value: string) {
        this.attributes.set(name, value);
        if (name === 'class') this.className = value;
    }

    getAttribute(name: string): string | null {
        return this.attributes.get(name) ?? null;
    }

    removeAttribute(name: string) {
        this.attributes.delete(name);
    }

    appendChild<T extends MockElement>(child: T): T {
        this.children.push(child);
        return child;
    }

    addEventListener(event: string, fn: () => void) {
        const list = this.listeners.get(event) ?? [];
        list.push(fn);
        this.listeners.set(event, list);
    }

    click() {
        for (const fn of this.listeners.get('click') ?? []) fn();
    }

    querySelector(selector: string): MockElement | null {
        const cls = selector.startsWith('.') ? selector.slice(1) : null;
        for (const child of this.children) {
            if (cls && child.classList.contains(cls)) return child;
            if (!cls && child.tagName === selector.toLowerCase()) return child;
            const nested = child.querySelector(selector);
            if (nested) return nested;
        }
        return null;
    }
}

class MockDocument {
    createElement(tag: string): MockElement {
        return new MockElement(tag, this);
    }
    createElementNS(_ns: string, tag: string): MockElement {
        return new MockElement(tag, this);
    }
}

describe('setButtonLoading', () => {
    it('toggles disabled, aria-busy, .btn-text and .btn-loader visibility', () => {
        const doc = new MockDocument();
        const btn = doc.createElement('button');
        const text = doc.createElement('span');
        text.className = 'btn-text';
        text.textContent = 'Submit launch';
        const loader = doc.createElement('span');
        loader.className = 'btn-loader is-hidden';
        const loaderLabel = doc.createElement('span');
        loaderLabel.className = 'btn-loader-label';
        loader.appendChild(loaderLabel);
        btn.appendChild(text);
        btn.appendChild(loader);

        setButtonLoading(btn as unknown as HTMLButtonElement, true, 'Submitting...');
        assert.equal(btn.disabled, true);
        assert.equal(btn.getAttribute('aria-busy'), 'true');
        assert.equal(btn.classList.contains('is-loading'), true);
        assert.equal(text.classList.contains('is-hidden'), true);
        assert.equal(loader.classList.contains('is-hidden'), false);
        assert.equal(loaderLabel.textContent, 'Submitting...');

        setButtonLoading(btn as unknown as HTMLButtonElement, false);
        assert.equal(btn.disabled, false);
        assert.equal(btn.getAttribute('aria-busy'), 'false');
        assert.equal(btn.classList.contains('is-loading'), false);
        assert.equal(text.classList.contains('is-hidden'), false);
        assert.equal(loader.classList.contains('is-hidden'), true);
    });

    it('falls back to preserving and restoring textContent on plain buttons', () => {
        const doc = new MockDocument();
        const btn = doc.createElement('button');
        btn.textContent = 'Save changes';

        setButtonLoading(btn as unknown as HTMLButtonElement, true, 'Saving...');
        assert.equal(btn.disabled, true);
        assert.equal(btn.textContent, 'Saving...');

        setButtonLoading(btn as unknown as HTMLButtonElement, false);
        assert.equal(btn.disabled, false);
        assert.equal(btn.textContent, 'Save changes');
        assert.equal(btn.dataset.origLabel, undefined);
    });

    it('handles null buttons safely', () => {
        assert.doesNotThrow(() => setButtonLoading(null, true));
        assert.doesNotThrow(() => setButtonLoading(undefined, false));
    });
});

describe('renderStateBanner', () => {
    it('renders a loading row with polite status semantics', () => {
        const doc = new MockDocument();
        const container = doc.createElement('div');
        container.hidden = true;

        renderStateBanner(container as unknown as HTMLElement, {
            kind: 'loading',
            message: 'Scanning launch queue availability...',
        });

        assert.equal(container.hidden, false);
        assert.equal(container.getAttribute('role'), 'status');
        assert.equal(container.getAttribute('aria-live'), 'polite');
        assert.equal(container.getAttribute('data-state'), 'loading');
        assert.ok(container.querySelector('.form-loading-row'));
        assert.ok(container.querySelector('.spinner'));
        assert.match(container.textContent, /Scanning launch queue availability/);
    });

    it('renders a neutral empty state distinct from error alerts', () => {
        const doc = new MockDocument();
        const container = doc.createElement('div');

        renderStateBanner(container as unknown as HTMLElement, {
            kind: 'empty',
            message: 'No free launch days remain.',
            detail: 'Select skip-the-queue below.',
        });

        assert.equal(container.hidden, false);
        assert.equal(container.getAttribute('role'), 'status');
        assert.equal(container.getAttribute('aria-live'), 'polite');
        const banner = container.querySelector('.form-state-banner');
        assert.ok(banner);
        assert.equal(banner.getAttribute('data-tone'), 'empty');
        assert.equal(container.querySelector('.form-alert-retry'), null);
        assert.match(container.textContent, /No free launch days remain/);
    });

    it('renders an alert banner with a retry button bound to onRetry', () => {
        const doc = new MockDocument();
        const container = doc.createElement('div');
        let retries = 0;

        renderStateBanner(container as unknown as HTMLElement, {
            kind: 'error',
            message: 'Queue schedule is temporarily offline.',
            detail: 'Check your connection and retry without losing your launch details.',
            retryLabel: 'Retry availability',
            onRetry: () => {
                retries += 1;
            },
        });

        assert.equal(container.hidden, false);
        assert.equal(container.getAttribute('role'), 'alert');
        assert.equal(container.getAttribute('data-state'), 'error');
        const banner = container.querySelector('.form-state-banner');
        assert.ok(banner);
        assert.equal(banner.getAttribute('data-tone'), 'error');

        const retryBtn = container.querySelector('.form-alert-retry');
        assert.ok(retryBtn);
        assert.equal(retryBtn.type, 'button');
        assert.match(retryBtn.textContent, /Retry availability/);

        retryBtn.click();
        assert.equal(retries, 1);
    });

    it('clears and hides the container on idle state', () => {
        const doc = new MockDocument();
        const container = doc.createElement('div');

        renderStateBanner(container as unknown as HTMLElement, {
            kind: 'error',
            message: 'Temporary error.',
        });
        assert.equal(container.hidden, false);

        renderStateBanner(container as unknown as HTMLElement, { kind: 'idle' });
        assert.equal(container.hidden, true);
        assert.equal(container.textContent, '');
        assert.equal(container.getAttribute('role'), null);
        assert.equal(container.getAttribute('data-state'), null);
    });
});

describe('classifyHttpError', () => {
    it('classifies network, 408, 429, and 5xx errors as retryable', () => {
        assert.equal(classifyHttpError(null).retryable, true);
        assert.equal(classifyHttpError(null).kind, 'network');
        assert.equal(classifyHttpError(0).retryable, true);
        assert.equal(classifyHttpError(408).retryable, true);
        assert.equal(classifyHttpError(429).retryable, true);
        assert.equal(classifyHttpError(429).kind, 'rate-limit');
        assert.equal(classifyHttpError(500).retryable, true);
        assert.equal(classifyHttpError(502).kind, 'server');
        assert.equal(classifyHttpError(503).retryable, true);
    });

    it('classifies 400, 401, 403, 404, and 409 errors as fatal (non-retryable)', () => {
        assert.equal(classifyHttpError(400).retryable, false);
        assert.equal(classifyHttpError(400).kind, 'client');
        assert.equal(classifyHttpError(401).retryable, false);
        assert.equal(classifyHttpError(401).kind, 'auth');
        assert.equal(classifyHttpError(403).retryable, false);
        assert.equal(classifyHttpError(403).kind, 'auth');
        assert.equal(classifyHttpError(404).retryable, false);
        assert.equal(classifyHttpError(404).kind, 'not-found');
        assert.equal(classifyHttpError(409).retryable, false);
        assert.equal(classifyHttpError(409).kind, 'conflict');
    });

    it('preserves custom fallback messages', () => {
        const result = classifyHttpError(503, 'Queue schedule is temporarily offline.');
        assert.equal(result.retryable, true);
        assert.equal(result.message, 'Queue schedule is temporarily offline.');
    });
});
