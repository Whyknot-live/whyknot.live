/**
 * AUDIT-1213 M1 pins: every card image was the same letter-tile placeholder.
 *
 * Screenshot data exists end to end (scan og:image -> store -> merge ->
 * FlatSite.screenshot, content.ts:37-38; site-merge.ts:141,173,217), and the
 * profile hero already renders it (site-screenshot-wiring.test.ts, GOAL-03) —
 * but SiteCard dropped the field, so every grid card showed the loud wireframe
 * tile even when a real capture was present, and the home featured card never
 * looked at it either. These pins require:
 *
 * - SiteCard renders a real <img> from site.screenshot when present, with no
 *   placeholder elements in that branch;
 * - the no-screenshot branch renders the quiet `is-placeholder` variant
 *   (shorter tile, grid off, smaller mono) and keeps the honest label;
 * - ScreenshotViewer carries the same quiet variant on its no-source branch;
 * - the home featured card branches the same way on feature.screenshot.
 *
 * Source-text pins in the house style (site-screenshot-wiring.test.ts).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '');

/** True when the source renders a real img whose src is `site.screenshot…`. */
function cardRendersShotImg(source: string): boolean {
    return /<img[^>]*\bsrc=\{site\.screenshot\}/.test(source);
}

/** The rule body of the first `<selector> { … }` match, or '' when absent. */
function ruleBody(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

const cardSource = withoutComments(readFileSync(new URL('../components/SiteCard.astro', import.meta.url), 'utf8'));
const viewerSource = withoutComments(
    readFileSync(new URL('../components/ScreenshotViewer.astro', import.meta.url), 'utf8'),
);
const indexSource = withoutComments(readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8'));
const cssSource = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');

describe('SiteCard screenshot wiring (AUDIT-1213 M1)', () => {
    it('declares screenshot on SiteCardData', () => {
        assert.match(
            cardSource,
            /screenshot\?: string \| null/,
            'SiteCardData must carry the FlatSite screenshot field it currently drops',
        );
    });

    it('renders a real img from site.screenshot when present', () => {
        assert.ok(
            cardRendersShotImg(cardSource),
            'SiteCard must render <img src={site.screenshot…}> when the scan supplied one',
        );
        assert.match(cardSource, /class="site-shot has-shot"/, 'the real-capture branch needs its own class');
    });

    it('keeps placeholder elements out of the real-capture branch', () => {
        const [realBranch = '', placeholderBranch = ''] = cardSource.split('is-placeholder');
        assert.ok(realBranch.includes('<img'), 'the branch before the placeholder must hold the img');
        assert.strictEqual(realBranch.includes('shot-mono'), false, 'no monogram in the real branch');
        assert.strictEqual(realBranch.includes('shot-domain'), false, 'no domain caption in the real branch');
        assert.ok(placeholderBranch.includes('shot-mono'), 'the placeholder branch keeps the monogram');
        assert.strictEqual(placeholderBranch.includes('<img'), false, 'no img in the placeholder branch');
    });

    it('renders the quiet is-placeholder variant, honestly labelled, when absent', () => {
        assert.match(
            cardSource,
            /class="site-shot is-placeholder"/,
            'the no-screenshot branch must carry is-placeholder',
        );
        assert.match(cardSource, /No screenshot yet/, 'the honest no-screenshot label must survive');
    });

    it('negative control: the pre-fix always-placeholder card fails the img pin', () => {
        const fixture =
            '<div class="site-shot"><span class="shot-mono">A</span><span class="shot-domain">a.example</span></div>';
        assert.strictEqual(cardRendersShotImg(fixture), false, 'a placeholder-only card must not pass');
    });

    it('negative control: similarly-named sources do not count as the screenshot', () => {
        assert.strictEqual(cardRendersShotImg('<img src={site.screenshotXYZ} />'), false);
        assert.strictEqual(cardRendersShotImg('<img src={other.screenshot} />'), false);
        assert.strictEqual(cardRendersShotImg('<img src={site.screenshots[0]} />'), false);
    });
});

describe('ScreenshotViewer quiet placeholder (AUDIT-1213 M1)', () => {
    it('carries is-placeholder on the no-source branch and keeps the real branch', () => {
        assert.match(viewerSource, /site-shot is-placeholder/, 'the no-source branch must carry is-placeholder');
        assert.match(viewerSource, /desktopSrc \|\| mobileSrc/, 'the viewer must still branch on having a source');
        assert.match(viewerSource, /<img[^>]*data-frame-img/, 'the real branch must still render frame imgs');
    });

    it('negative control: a viewer div without the variant class fails', () => {
        assert.strictEqual(/site-shot is-placeholder/.test('<div class="site-shot">x</div>'), false);
    });
});

describe('home featured card screenshot (AUDIT-1213 M1)', () => {
    it('renders feature.screenshot as a real img, else the quiet variant', () => {
        assert.ok(
            /<img[^>]*\bsrc=\{feature\.screenshot\}/.test(indexSource),
            'the featured card must render <img src={feature.screenshot…}> when present',
        );
        assert.match(
            indexSource,
            /class="site-shot is-placeholder"/,
            'the featured no-screenshot branch must be quiet',
        );
    });

    it('negative control: a featured card without the img pin fails', () => {
        const fixture = '<span class="shot-mono">F</span>';
        assert.strictEqual(/<img[^>]*\bsrc=\{feature\.screenshot\}/.test(fixture), false);
    });
});

describe('quiet placeholder CSS (AUDIT-1213 M1)', () => {
    it('makes the placeholder tile shorter than the capture tile (16/6 vs 16/9)', () => {
        assert.match(ruleBody(cssSource, '.site-shot'), /aspect-ratio:\s*16 \/ 9/, 'the capture tile stays 16/9');
        assert.match(
            ruleBody(cssSource, '.site-shot.is-placeholder'),
            /aspect-ratio:\s*16 \/ 6/,
            'the placeholder tile must be shorter than the capture tile',
        );
    });

    it('turns the wireframe grid off on the placeholder only', () => {
        assert.match(
            ruleBody(cssSource, '.site-shot.is-placeholder::before'),
            /display:\s*none/,
            'the placeholder must not carry the letter-grid',
        );
        assert.strictEqual(
            /repeating-linear-gradient/.test(ruleBody(cssSource, '.site-shot::before')),
            true,
            'the base tile keeps its designed surface (grid removal is placeholder-scoped)',
        );
    });

    it('shrinks and mutes the placeholder monogram', () => {
        assert.match(ruleBody(cssSource, '.site-shot .shot-mono'), /font-size:\s*var\(--text-md\)/);
        assert.match(
            ruleBody(cssSource, '.site-shot.is-placeholder .shot-mono'),
            /font-size:\s*var\(--text-sm\)/,
            'the placeholder monogram must be smaller than the capture-tile monogram',
        );
    });

    it('covers real captures inside any site-shot (card, featured, viewer)', () => {
        assert.match(ruleBody(cssSource, '.site-shot img'), /object-fit:\s*cover/);
    });

    it('negative control: base-only CSS fails the quiet-variant extraction', () => {
        const fixture = '.site-shot { aspect-ratio: 16 / 9; }';
        assert.strictEqual(/aspect-ratio:\s*16 \/ 6/.test(ruleBody(fixture, '.site-shot.is-placeholder')), false);
    });
});
