import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    DEFAULT_OG_IMAGE,
    DEFAULT_OG_IMAGE_ALT,
    DEFAULT_OG_IMAGE_HEIGHT,
    DEFAULT_OG_IMAGE_WIDTH,
    resolveOgMeta,
    validHttpsImageUrl,
} from './og-meta';
import { isPng } from './og-card';

const SITE = 'https://www.whyknot.live';

describe('public/images/og-image.png', () => {
    it('is a 1200x630 PNG well below the legacy 1.31 MB square duplicate', () => {
        const assetPath = resolve(import.meta.dirname, '../../public/images/og-image.png');
        const bytes = readFileSync(assetPath);

        assert.strictEqual(isPng(bytes), true, 'og-image.png must start with the PNG signature');
        // IHDR chunk starts at byte 8: 4-byte length, 4-byte type ("IHDR"), 4-byte width, 4-byte height.
        assert.strictEqual(bytes.subarray(12, 16).toString('ascii'), 'IHDR');
        const width = bytes.readUInt32BE(16);
        const height = bytes.readUInt32BE(20);
        assert.strictEqual(width, DEFAULT_OG_IMAGE_WIDTH);
        assert.strictEqual(height, DEFAULT_OG_IMAGE_HEIGHT);
        assert.ok(bytes.length < 500_000, `expected optimized PNG < 500 KB, got ${bytes.length} bytes`);
    });
});

describe('validHttpsImageUrl', () => {
    it('accepts valid https URLs and normalizes whitespace', () => {
        assert.strictEqual(
            validHttpsImageUrl('  https://cdn.example.com/preview.png  '),
            'https://cdn.example.com/preview.png',
        );
    });

    it('rejects null, empty, non-HTTPS, protocol-relative, and malformed values', () => {
        for (const bad of [
            undefined,
            null,
            '',
            '   ',
            'http://example.com/preview.png',
            '//example.com/preview.png',
            'javascript:alert(1)',
            'data:image/png;base64,AAAA',
            'not a url',
        ]) {
            assert.strictEqual(validHttpsImageUrl(bad), undefined, `expected rejection for ${String(bad)}`);
        }
    });
});

describe('resolveOgMeta', () => {
    it('emits 1200x630 dimensions and title-derived alt text for default routes', () => {
        const meta = resolveOgMeta({
            site: SITE,
            title: 'WhyKnot - Discover websites worth finding',
        });
        assert.deepStrictEqual(meta, {
            imageUrl: `${SITE}${DEFAULT_OG_IMAGE}`,
            imageAlt: 'WhyKnot - Discover websites worth finding',
            imageWidth: 1200,
            imageHeight: 630,
        });
    });

    it('falls back to declarative default alt when neither imageAlt nor title is provided', () => {
        const meta = resolveOgMeta({ site: SITE });
        assert.strictEqual(meta.imageUrl, `${SITE}${DEFAULT_OG_IMAGE}`);
        assert.strictEqual(meta.imageAlt, DEFAULT_OG_IMAGE_ALT);
        assert.strictEqual(meta.imageWidth, 1200);
        assert.strictEqual(meta.imageHeight, 630);
    });

    it('omits hardcoded dimensions for custom external https screenshots', () => {
        const meta = resolveOgMeta({
            site: SITE,
            title: 'Linear: Issue tracking | WhyKnot',
            image: 'https://linear.app/static/og.png',
            imageAlt: 'Linear website preview on WhyKnot',
        });
        assert.deepStrictEqual(meta, {
            imageUrl: 'https://linear.app/static/og.png',
            imageAlt: 'Linear website preview on WhyKnot',
        });
        assert.strictEqual('imageWidth' in meta, false);
        assert.strictEqual('imageHeight' in meta, false);
    });

    it('preserves explicit dimensions when both width and height are positive integers', () => {
        const meta = resolveOgMeta({
            site: SITE,
            image: 'https://cdn.example.com/card.png',
            imageAlt: 'Custom card preview',
            imageWidth: 1600,
            imageHeight: 900,
        });
        assert.deepStrictEqual(meta, {
            imageUrl: 'https://cdn.example.com/card.png',
            imageAlt: 'Custom card preview',
            imageWidth: 1600,
            imageHeight: 900,
        });
    });

    it('falls back to the default 1200x630 asset for non-HTTPS, protocol-relative, or empty images', () => {
        for (const bad of ['', null, 'http://example.com/og.png', '//evil.example/og.png', 'javascript:alert(1)']) {
            const meta = resolveOgMeta({
                site: SITE,
                title: 'Fallback test',
                image: bad,
            });
            assert.strictEqual(meta.imageUrl, `${SITE}${DEFAULT_OG_IMAGE}`);
            assert.strictEqual(meta.imageWidth, 1200);
            assert.strictEqual(meta.imageHeight, 630);
        }
    });
});
