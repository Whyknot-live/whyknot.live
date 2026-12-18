/**
 * The page-view figure on /stats.
 *
 * Jay's pick, 5 Dec 2026: the site's traffic is a **public total on `/stats`**, and nothing per
 * launch. These tests read the page source rather than rendering it, the way the other page
 * guards in this folder do: the failure they catch is a page that quietly stops reading the
 * number the API publishes, or one that starts showing traffic beside a launch.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readSource, stripAstroComments } from './guard-helpers';

const page = (rel: string) => readSource(import.meta.url, rel);

const rendersDynamicViewsTotal = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /data-stat="views"/.test(clean) &&
        /Page views/.test(clean) &&
        /'views'/.test(clean) &&
        !/data-stat="views">\d/.test(clean)
    );
};

const explainsCounterHonesty = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return /our own counter/.test(clean) && /No cookies/.test(clean);
};

const computesAllZeroWithoutViews = (src: string): boolean => {
    const clean = stripAstroComments(src);
    const block = /const allZero =([\s\S]*?);/.exec(clean)?.[1];
    if (!block) return false;
    for (const key of ['launches', 'sites', 'votes', 'claims']) {
        if (!new RegExp(`stats\\.${key} === 0`).test(block)) return false;
    }
    return !/stats\.views/.test(block);
};

const hasPerCellViewZeroCase = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return /data-stat-zero="views"/.test(clean) && /stats\.views === 0/.test(clean);
};

const launchPageOmitsTraffic = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return !/data-stat="views"/.test(clean) && !/page ?views?/i.test(clean);
};

describe('the /stats page', () => {
    const src = page('../pages/stats.astro');

    it('renders the page-view total the API now publishes', () => {
        assert.strictEqual(rendersDynamicViewsTotal(src), true);
    });

    it('negative control: hardcoding a digit inside data-stat="views" fails the guard', () => {
        assert.strictEqual(rendersDynamicViewsTotal('<span data-stat="views">42</span> Page views \'views\''), false);
    });

    it('says what the number counts, in the same words the backend means', () => {
        assert.strictEqual(explainsCounterHonesty(src), true);
    });

    it('negative control: omitting "No cookies" fails the counter honesty guard', () => {
        assert.strictEqual(explainsCounterHonesty('<p>Counted by our own counter.</p>'), false);
    });

    it('reads the empty state from the four library figures, never from page views', () => {
        assert.strictEqual(computesAllZeroWithoutViews(src), true);
    });

    it('negative control: adding stats.views === 0 into allZero fails the empty-state guard', () => {
        const broken =
            'const allZero = stats.launches === 0 && stats.sites === 0 && stats.votes === 0 && stats.claims === 0 && stats.views === 0;';
        assert.strictEqual(computesAllZeroWithoutViews(broken), false);
    });

    it('gives the view cell its own zero case, one figure at a time', () => {
        assert.strictEqual(hasPerCellViewZeroCase(src), true);
    });

    it('negative control: removing data-stat-zero="views" fails the view zero-case guard', () => {
        assert.strictEqual(hasPerCellViewZeroCase('if (stats.views === 0) {}'), false);
    });
});

describe('nothing shows traffic per launch', () => {
    it('the launch page does not print a view count', () => {
        assert.strictEqual(launchPageOmitsTraffic(page('../pages/launches/[slug].astro')), true);
    });

    it('negative control: printing page views on a launch page fails the guard', () => {
        assert.strictEqual(launchPageOmitsTraffic('<p>128 page views</p>'), false);
        assert.strictEqual(launchPageOmitsTraffic('<!-- page views intentionally omitted --><p>Launch</p>'), true);
    });
});
