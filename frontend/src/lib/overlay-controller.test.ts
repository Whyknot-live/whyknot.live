import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    BACKGROUND_LANDMARK_SELECTOR,
    FOCUSABLE_SELECTOR,
    lockOverlayScroll,
    setBackgroundInert,
    unlockOverlayScroll,
} from './overlay-controller';

class FakeElement {
    private attrs = new Map<string, string>();
    style: { overflow: string } = { overflow: '' };

    getAttribute(name: string): string | null {
        return this.attrs.has(name) ? this.attrs.get(name)! : null;
    }

    setAttribute(name: string, value: string): void {
        this.attrs.set(name, value);
    }

    removeAttribute(name: string): void {
        this.attrs.delete(name);
    }

    hasAttribute(name: string): boolean {
        return this.attrs.has(name);
    }
}

function createFakeDoc() {
    const documentElement = new FakeElement();
    const landmarks = {
        skipLink: new FakeElement(),
        nav: new FakeElement(),
        main: new FakeElement(),
        footer: new FakeElement(),
    };

    const doc = {
        documentElement,
        querySelectorAll(selector: string) {
            assert.strictEqual(selector, BACKGROUND_LANDMARK_SELECTOR);
            return Object.values(landmarks);
        },
    } as unknown as Document;

    return { doc, documentElement, landmarks };
}

describe('overlay-controller constants', () => {
    it('includes anchor links in FOCUSABLE_SELECTOR', () => {
        assert.ok(FOCUSABLE_SELECTOR.includes('a[href]'));
        assert.ok(FOCUSABLE_SELECTOR.includes('button:not([disabled])'));
        assert.ok(FOCUSABLE_SELECTOR.includes('input:not([disabled])'));
    });

    it('covers skip-link, main-nav, main, and site-footer in BACKGROUND_LANDMARK_SELECTOR', () => {
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('.skip-link'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('nav.main-nav'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('main'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('footer.site-footer'));
    });
});

describe('overlay-controller scroll lock & inert ref-counting', () => {
    it('reference-counts data-wk-locks and keeps landmarks inert until the last overlay closes', () => {
        const { doc, documentElement, landmarks } = createFakeDoc();

        assert.strictEqual(lockOverlayScroll(doc), 1);
        setBackgroundInert(true, doc);
        assert.strictEqual(documentElement.getAttribute('data-wk-locks'), '1');
        assert.strictEqual(documentElement.style.overflow, 'hidden');
        for (const el of Object.values(landmarks)) {
            assert.strictEqual(el.hasAttribute('inert'), true);
        }

        // Open a second stacked overlay
        assert.strictEqual(lockOverlayScroll(doc), 2);
        setBackgroundInert(true, doc);
        assert.strictEqual(documentElement.getAttribute('data-wk-locks'), '2');

        // Close first overlay: lock count drops to 1, landmarks remain inert
        assert.strictEqual(unlockOverlayScroll(doc), 1);
        setBackgroundInert(false, doc);
        assert.strictEqual(documentElement.getAttribute('data-wk-locks'), '1');
        assert.strictEqual(documentElement.style.overflow, 'hidden');
        for (const el of Object.values(landmarks)) {
            assert.strictEqual(el.hasAttribute('inert'), true);
        }

        // Close last overlay: lock attribute removed, overflow restored, inert cleared
        assert.strictEqual(unlockOverlayScroll(doc), 0);
        setBackgroundInert(false, doc);
        assert.strictEqual(documentElement.hasAttribute('data-wk-locks'), false);
        assert.strictEqual(documentElement.style.overflow, '');
        for (const el of Object.values(landmarks)) {
            assert.strictEqual(el.hasAttribute('inert'), false);
        }
    });
});
