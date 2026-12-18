import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const notFoundPage = readFileSync(new URL('../pages/404.astro', import.meta.url), 'utf8');
const headComponent = readFileSync(new URL('../components/Head.astro', import.meta.url), 'utf8');

describe('404 page metadata and copy', () => {
    it('marks the 404 page as noindex', () => {
        const layoutTag = notFoundPage.match(/<Layout\b[^>]*>/);
        assert.ok(layoutTag, '404.astro should render a Layout tag');
        assert.match(layoutTag[0], /\bnoindex\b/, '404.astro must pass noindex to Layout');
    });

    it('uses plain declarative copy without cryptic phrases', () => {
        assert.match(notFoundPage, /title="Page Not Found \| WhyKnot"/);
        assert.match(notFoundPage, /<h1 class="error-title">Page Not Found<\/h1>/);

        for (const cryptic of [
            'Signal Lost',
            'signal lost',
            'Coordinates Unresolved',
            'coordinates do not resolve',
            'Recalibrate',
            'verified territory',
            'trajectory',
            'decoupled',
        ]) {
            assert.strictEqual(
                notFoundPage.includes(cryptic),
                false,
                `404.astro should not contain cryptic copy: ${cryptic}`,
            );
        }
    });

    it('keeps http 404 in the HeroKnot caption and avoids raw arrow glyphs', () => {
        assert.match(notFoundPage, /<HeroKnot\b[^>]*caption="http 404"/);
        assert.strictEqual(notFoundPage.includes('↓'), false, '404.astro must not render a raw ↓ glyph');
    });

    it('preserves the primary navigation links', () => {
        assert.ok(notFoundPage.includes('href="/"'), 'keeps Home link');
        assert.ok(notFoundPage.includes('href="/discover"'), 'keeps Discovery Library link');
        assert.ok(notFoundPage.includes('href="/search"'), 'keeps Search Index link');
    });
});

describe('Head.astro noindex guards', () => {
    it('omits the canonical link on noindex pages', () => {
        assert.match(
            headComponent,
            /\{!noindex\s*&&\s*<link\s+rel="canonical"\s+href=\{currentUrl\}\s*\/>\}/,
            'canonical link must be guarded by !noindex',
        );
    });

    it('suppresses defaultSchema on noindex pages while preserving explicit schema props', () => {
        assert.match(
            headComponent,
            /const\s+finalSchema\s*=\s*schema\s*\?\?\s*\(noindex\s*\?\s*null\s*:\s*defaultSchema\)/,
            'finalSchema should skip defaultSchema when noindex is true and no explicit schema is passed',
        );
        assert.match(
            headComponent,
            /\{\s*finalSchema\s*&&\s*\(?\s*<script[\s\S]*?type="application\/ld\+json"[\s\S]*?\/>\s*\)?\s*\}/,
            'JSON-LD script must only render when finalSchema is present',
        );
    });

    it('still uses currentUrl for Open Graph and Twitter URLs', () => {
        assert.ok(headComponent.includes('<meta property="og:url" content={currentUrl} />'));
        assert.ok(headComponent.includes('<meta name="twitter:url" content={currentUrl} />'));
    });
});
