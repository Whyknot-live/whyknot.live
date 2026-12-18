/**
 * Launch-board navigation chrome contract (roadmap 15 / launch-board parity):
 * /search, /launches/week and /launches/winners must be reachable from the
 * shared navigation on desktop and in the mobile drawer, and every target
 * must resolve to a real page route (no dead links).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { stripAstroComments } from '../src/lib/guard-helpers';

const NAV_URL = new URL('../src/components/Navigation.astro', import.meta.url);
const PAGES_URL = new URL('../src/pages/', import.meta.url);

const CHROME_TARGETS = [
    { label: 'Search', href: '/search', page: 'search/index.astro' },
    { label: 'This week', href: '/launches/week', page: 'launches/week.astro' },
    { label: 'Winners', href: '/launches/winners', page: 'launches/winners/index.astro' },
] as const;

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasChromeTarget(source: string, href: string): boolean {
    const clean = stripAstroComments(source);
    return new RegExp(`href\\s*[:=]\\s*['"]${escapeRegExp(href)}['"]`).test(clean);
}

function chromeTargets(source: string): string[] {
    return CHROME_TARGETS.filter((target) => hasChromeTarget(source, target.href)).map((target) => target.href);
}

describe('launch-board navigation chrome', () => {
    const source = readFileSync(NAV_URL, 'utf8');

    it('exposes /search, /launches/week and /launches/winners from Navigation.astro', () => {
        assert.deepStrictEqual(
            chromeTargets(source),
            CHROME_TARGETS.map((target) => target.href),
            'Navigation.astro must link all three launch-board destinations',
        );
    });

    it('renders the items and their children on both desktop links and the mobile drawer', () => {
        const clean = stripAstroComments(source);
        const desktopStart = clean.indexOf('class="nav-links"');
        const mobileStart = clean.indexOf('data-mobile-nav');
        assert.ok(desktopStart !== -1, 'desktop .nav-links region must exist');
        assert.ok(mobileStart !== -1, 'mobile drawer region must exist');
        assert.ok(desktopStart < mobileStart, '.nav-links must precede the mobile drawer');
        const desktop = clean.slice(desktopStart, mobileStart);
        const mobile = clean.slice(mobileStart);
        assert.match(desktop, /ITEMS\.map/, 'desktop links must render the shared ITEMS list');
        assert.match(desktop, /children/, 'desktop links must render nested launch-board items');
        assert.match(mobile, /ITEMS\.map/, 'mobile drawer must render the shared ITEMS list');
        assert.match(mobile, /children/, 'mobile drawer must render nested launch-board items');
    });

    it('keeps every target a real page route (no dead links)', () => {
        for (const target of CHROME_TARGETS) {
            assert.ok(
                existsSync(new URL(target.page, PAGES_URL)),
                `${target.href} must map to src/pages/${target.page}`,
            );
        }
    });

    it('negative control: the pre-fix navigation source fails the target check', () => {
        const preFix = `<nav><a href="/discover">Discover</a><a href="/launches">Launches</a><a href="/pricing">Pricing</a></nav>`;
        assert.deepStrictEqual(chromeTargets(preFix), []);
    });
});
