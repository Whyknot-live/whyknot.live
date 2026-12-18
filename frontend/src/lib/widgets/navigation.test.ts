import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootProductNav, initProductNav } from './navigation';

function navHtml(): string {
    return `
        <nav class="main-nav" aria-label="Main navigation">
            <div class="nav-container">
                <button type="button" data-theme-toggle aria-pressed="false" aria-label="Switch to dark theme">Theme</button>
                <button
                    type="button"
                    class="mobile-menu-btn"
                    aria-expanded="false"
                    aria-controls="mobile-nav"
                    aria-label="Open menu"
                    data-menu-btn
                >Menu</button>
            </div>
            <div class="mobile-nav" id="mobile-nav" aria-hidden="true" data-mobile-nav>
                <a href="/discover" class="mobile-nav-link">Discover</a>
                <a href="/soon" class="mobile-nav-link" aria-disabled="true">Soon</a>
                <button type="button" data-theme-toggle aria-pressed="false" aria-label="Switch to dark theme">Theme</button>
            </div>
        </nav>
    `;
}

describe('Navigation controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('toggles mobile menu ARIA states, closes on Escape with focus return, and closes on live link click only', () => {
        env = setupDom({ html: navHtml() });
        initProductNav();

        const btn = document.querySelector('[data-menu-btn]') as HTMLButtonElement;
        const panel = document.querySelector('[data-mobile-nav]') as HTMLElement;
        const liveLink = panel.querySelector('a[href="/discover"]') as HTMLAnchorElement;
        const disabledLink = panel.querySelector('a[aria-disabled="true"]') as HTMLAnchorElement;

        // Open
        btn.click();
        assert.strictEqual(btn.getAttribute('aria-expanded'), 'true');
        assert.strictEqual(btn.getAttribute('aria-label'), 'Close menu');
        assert.strictEqual(panel.getAttribute('aria-hidden'), 'false');

        // Disabled link does not close
        disabledLink.click();
        assert.strictEqual(panel.getAttribute('aria-hidden'), 'false');

        // Live link closes
        liveLink.click();
        assert.strictEqual(btn.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(btn.getAttribute('aria-label'), 'Open menu');
        assert.strictEqual(panel.getAttribute('aria-hidden'), 'true');

        // Re-open and close with Escape -> focus returns to menu button
        btn.click();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.strictEqual(panel.getAttribute('aria-hidden'), 'true');
        assert.strictEqual(document.activeElement, btn);
    });

    it('toggles .nav-scrolled based on window.scrollY and syncs theme toggles + localStorage', () => {
        env = setupDom({ html: navHtml() });
        document.documentElement.setAttribute('data-theme', 'light');
        initProductNav();

        const nav = document.querySelector('.main-nav') as HTMLElement;
        assert.strictEqual(nav.classList.contains('nav-scrolled'), false);

        Object.defineProperty(window, 'scrollY', { value: 40, configurable: true, writable: true });
        window.dispatchEvent(new Event('scroll'));
        assert.strictEqual(nav.classList.contains('nav-scrolled'), true);

        Object.defineProperty(window, 'scrollY', { value: 10, configurable: true, writable: true });
        window.dispatchEvent(new Event('scroll'));
        assert.strictEqual(nav.classList.contains('nav-scrolled'), false);

        const toggles = [...document.querySelectorAll('[data-theme-toggle]')] as HTMLButtonElement[];
        assert.strictEqual(toggles.length, 2);
        assert.strictEqual(toggles[0].getAttribute('aria-pressed'), 'false');
        assert.strictEqual(toggles[1].getAttribute('aria-pressed'), 'false');

        toggles[0].click();
        assert.strictEqual(document.documentElement.getAttribute('data-theme'), 'dark');
        assert.strictEqual(localStorage.getItem('theme'), 'dark');
        assert.strictEqual(toggles[0].getAttribute('aria-pressed'), 'true');
        assert.strictEqual(toggles[1].getAttribute('aria-pressed'), 'true');
        assert.strictEqual(toggles[1].getAttribute('aria-label'), 'Switch to light theme');
    });

    it('is idempotent on astro:page-load and keeps theme toggles synced', () => {
        env = setupDom({ html: navHtml() });
        document.documentElement.setAttribute('data-theme', 'light');
        bootProductNav();

        document.documentElement.setAttribute('data-theme', 'dark');
        env.dispatchPageLoad();

        const toggles = [...document.querySelectorAll('[data-theme-toggle]')] as HTMLButtonElement[];
        assert.strictEqual(toggles[0].getAttribute('aria-pressed'), 'true');

        // Clicking menu button once should toggle open (not double-toggle back to closed)
        const btn = document.querySelector('[data-menu-btn]') as HTMLButtonElement;
        btn.click();
        assert.strictEqual(btn.getAttribute('aria-expanded'), 'true');
    });
});
