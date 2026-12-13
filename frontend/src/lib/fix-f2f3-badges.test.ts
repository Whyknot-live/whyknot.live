/**
 * F2F3-1 (AUDIT-1213 F2/F3 evidence, 13 Dec 2026): the /badges unknown-slug
 * warning could never paint. The page read `?slug=`/`?launch=` from
 * `Astro.url.searchParams` in frontmatter, but the site builds
 * `output: 'static'`, so at prerender there is no query string and both
 * slugs were always '' — every real deep link silently showed the example
 * gallery instead of the maker's own badges (same defect class as SCR-50,
 * fixed there by a runtime swap).
 *
 * Fix shape pinned here, SCR-50 pattern: the example gallery stays the
 * server-rendered no-JS default; a bundled runtime script reads the params
 * client-side, unhides the warning when a slug is present-but-unknown, and
 * swaps in the known entity's own cards when the slug resolves.
 *
 * Source guards + one extracted-helper behaviour pin, house pattern.
 * Mutants (build-time read / warning never unhidden) must fail the same checks.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../pages/badges.astro', import.meta.url), 'utf8');

interface SlugDecision {
    siteUnknown: boolean;
    launchUnknown: boolean;
}

function loadBadgeSlugDecision(
    pageSource: string,
): (siteSlug: string, launchSlug: string, siteSlugs: string[], launchSlugs: string[]) => SlugDecision {
    const start = pageSource.indexOf('/* badgeSlugDecision:start */');
    const end = pageSource.indexOf('/* badgeSlugDecision:end */');
    assert.ok(start >= 0 && end > start, 'badges page must keep the badgeSlugDecision helper between its markers');
    const body = pageSource.slice(start, end);
    const fn = new Function(`${body}\nreturn badgeSlugDecision;`)() as (
        siteSlug: string,
        launchSlug: string,
        siteSlugs: string[],
        launchSlugs: string[],
    ) => SlugDecision;
    assert.equal(typeof fn, 'function', 'extracted badgeSlugDecision must be a function');
    return fn;
}

const decision = loadBadgeSlugDecision(page);

describe('F2F3-1 badges: slug is read at runtime, never at build time', () => {
    it('never reads slug/launch from Astro.url in frontmatter (static build)', () => {
        assert.ok(
            !/Astro\.url\.searchParams\.get\('slug'\)/.test(page),
            'build-time slug read is the dead-warning defect',
        );
        assert.ok(
            !/Astro\.url\.searchParams\.get\('launch'\)/.test(page),
            'build-time launch read is the dead-warning defect',
        );
    });

    it('reads both params from the live URL in the runtime script', () => {
        assert.match(page, /new URLSearchParams\(window\.location\.search\)/, 'runtime param read (SCR-50 pattern)');
        assert.match(page, /\.get\('slug'\)/, 'runtime ?slug= read present');
        assert.match(page, /\.get\('launch'\)/, 'runtime ?launch= read present');
    });

    it('negative control: the pre-fix frontmatter reads fail the build-time pin', () => {
        const oldLines = [
            "const siteSlug = Astro.url.searchParams.get('slug') ?? '';",
            "const launchSlug = Astro.url.searchParams.get('launch') ?? '';",
        ].join('\n');
        assert.match(oldLines, /Astro\.url\.searchParams\.get\('slug'\)/);
        assert.match(oldLines, /Astro\.url\.searchParams\.get\('launch'\)/);
        assert.ok(
            !/new URLSearchParams\(window\.location\.search\)/.test(oldLines),
            'pre-fix page had no runtime read',
        );
    });
});

describe('F2F3-1 badges: unknown-vs-known decision (extracted helper)', () => {
    const siteSlugs = ['fixture.example.com', 'arcade-atlas'];
    const launchSlugs = ['fixture-launch'];

    it('flags a present-but-unknown launch slug (the ?launch=bogus case)', () => {
        assert.deepEqual(decision('', 'bogus', siteSlugs, launchSlugs), {
            siteUnknown: false,
            launchUnknown: true,
        });
    });

    it('flags a present-but-unknown site slug', () => {
        assert.deepEqual(decision('bogus', '', siteSlugs, launchSlugs), {
            siteUnknown: true,
            launchUnknown: false,
        });
    });

    it('leaves known slugs on the preview path (no warning)', () => {
        assert.deepEqual(decision('arcade-atlas', 'fixture-launch', siteSlugs, launchSlugs), {
            siteUnknown: false,
            launchUnknown: false,
        });
    });

    it('leaves the plain page (no params) on the example gallery', () => {
        assert.deepEqual(decision('', '', siteSlugs, launchSlugs), {
            siteUnknown: false,
            launchUnknown: false,
        });
    });

    it('negative control: an always-false decision would swallow the bogus slug', () => {
        const alwaysFalse: typeof decision = () => ({ siteUnknown: false, launchUnknown: false });
        assert.equal(
            alwaysFalse('', 'bogus', siteSlugs, launchSlugs).launchUnknown,
            false,
            'mutant hides the warning the pin requires',
        );
    });
});

describe('F2F3-1 badges: warning paints at runtime, gallery stays the no-JS default', () => {
    it('server-renders both warnings hidden (no-JS paints no false warning)', () => {
        assert.match(page, /data-unknown-site[^>]*\bhidden\b/, 'site warning ships hidden for the runtime swap');
        assert.match(page, /data-unknown-launch[^>]*\bhidden\b/, 'launch warning ships hidden for the runtime swap');
        assert.match(page, /No site with that slug/, 'site warning copy present');
        assert.match(page, /No launch with that slug/, 'launch warning copy present');
    });

    it('the runtime script unhides the warning the decision flags', () => {
        assert.match(page, /badgeSlugDecision\(/, 'script consults the decision helper');
        assert.match(page, /data-unknown-site/, 'script targets the site warning');
        assert.match(page, /data-unknown-launch/, 'script targets the launch warning');
        assert.match(page, /\.hidden = false/, 'script unhides the flagged warning');
    });

    it('server-renders the example gallery as the default (no-JS honest)', () => {
        assert.match(page, /Showing an <strong>example<\/strong>/, 'example note stays in the SSR HTML');
        assert.match(page, /data-badge-card/, 'example cards stay server-rendered');
        // The pre-fix page showed the example for EVERY deep link; the fix
        // must still default to it when no slug is given.
        assert.deepEqual(decision('', '', ['arcade-atlas'], ['fixture-launch']), {
            siteUnknown: false,
            launchUnknown: false,
        });
    });
});

describe('F2F3-1 badges: known slug swaps in its own cards at runtime', () => {
    it('ships the entity descriptors the runtime lookup resolves against', () => {
        assert.match(page, /id="badge-entities"/, 'descriptor payload ships with the page');
        assert.match(page, /isCurrentlyVerified\(s\)/, 'verified state is baked per site descriptor');
    });

    it('builds known-entity snippets client-side with the shared builders', () => {
        const scriptAt = page.lastIndexOf('<script');
        assert.ok(scriptAt > 0, 'runtime script present');
        const script = page.slice(scriptAt);
        assert.match(script, /buildScoreBadgeHtml/, 'score snippets built in the runtime path');
        assert.match(script, /buildRankBadgeHtml/, 'rank snippets built in the runtime path');
        assert.match(script, /data-context-note/, 'known path paints the Badges-for note');
    });
});
