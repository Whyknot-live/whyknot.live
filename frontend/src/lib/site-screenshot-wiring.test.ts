/**
 * Guards GOAL-03 wiring: the site profile must show the site's screenshot.
 *
 * `FlatSite.screenshot` (store-backed sites only, from the scan row's
 * og:image) is wired on the launch page (`launches/[slug].astro` passes
 * `desktopSrc={site?.screenshot ?? undefined}`) but the site profile itself
 * rendered `<ScreenshotViewer>` with no sources, so every profile fell back
 * to the monogram placeholder. This guard reads the real page source
 * (comments stripped) and asserts the sites page passes its screenshot
 * through, and that the viewer's no-source placeholder branch still exists
 * so a site without a screenshot keeps an honest placeholder.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '');

/** True when the source's ScreenshotViewer tag passes `desktopSrc={site.screenshot…}`. */
function passesScreenshot(source: string): boolean {
    const tag = source.match(/<ScreenshotViewer\b[^>]*>/)?.[0] ?? '';
    return /desktopSrc=\{\s*site\.screenshot\b/.test(tag);
}

const pageSource = withoutComments(readFileSync(new URL('../pages/sites/[slug].astro', import.meta.url), 'utf8'));
const viewerSource = withoutComments(
    readFileSync(new URL('../components/ScreenshotViewer.astro', import.meta.url), 'utf8'),
);

describe('the site profile screenshot wiring', () => {
    it('passes the site screenshot to ScreenshotViewer as desktopSrc', () => {
        assert.ok(
            passesScreenshot(pageSource),
            'sites/[slug] must pass desktopSrc={site.screenshot …} to ScreenshotViewer (twin of launches/[slug])',
        );
    });

    it('negative control: a page source without desktopSrc fails the same extraction', () => {
        const fixture = '<ScreenshotViewer name={site.name} accent={site.accent} />';
        assert.strictEqual(passesScreenshot(fixture), false, 'a bare ScreenshotViewer must not count as wired');
    });

    it('negative control: similarly-named props do not count as the screenshot wiring', () => {
        assert.strictEqual(
            passesScreenshot('<ScreenshotViewer desktopSrc={site.screenshotXYZ ?? undefined} />'),
            false,
            'site.screenshotXYZ is a different prop and must not pass',
        );
        assert.strictEqual(
            passesScreenshot('<ScreenshotViewer desktopSrc={site.screenshots[0]} />'),
            false,
            'site.screenshots[0] is a different prop and must not pass',
        );
        assert.strictEqual(
            passesScreenshot('<ScreenshotViewer desktopSrc={other.screenshot ?? undefined} />'),
            false,
            'another object\u2019s screenshot must not pass',
        );
    });

    it('keeps the honest monogram placeholder for sites with no screenshot', () => {
        assert.match(viewerSource, /desktopSrc \|\| mobileSrc/, 'the viewer must branch on having a source');
        assert.match(viewerSource, /class="shot-mono"/, 'the no-source branch must render the monogram placeholder');
    });
});
