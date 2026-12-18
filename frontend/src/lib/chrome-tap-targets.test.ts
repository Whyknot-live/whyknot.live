/**
 * Guards the 44px shared-chrome tap-target floor at or below 768px.
 *
 * Shared header, footer, and storage notice controls must meet the 44px
 * (`--input-height-lg`) touch-target minimum at or below 768px without
 * changing desktop `.btn-sm` sizing (`--input-height-sm`).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function readCss(relPath: string): string {
    return readFileSync(new URL(relPath, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

function mediaBody(css: string, maxWidthPx: number): string {
    const re = new RegExp(`@media\\s*\\(\\s*max-width\\s*:\\s*${maxWidthPx}px\\s*\\)\\s*\\{`, 'g');
    const bodies: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(css)) !== null) {
        let depth = 1;
        let i = match.index + match[0].length;
        const start = i;
        while (i < css.length && depth > 0) {
            if (css[i] === '{') depth += 1;
            else if (css[i] === '}') depth -= 1;
            i += 1;
        }
        bodies.push(css.slice(start, i - 1));
    }
    return bodies.join('\n');
}

describe('shared chrome 44px tap targets at <= 768px', () => {
    const navigationCss = readCss('../styles/components/navigation.css');
    const footerCss = readCss('../styles/components/footer.css');
    const cookieCss = readCss('../styles/components/cookie-consent.css');
    const tokensCss = readCss('../styles/tokens.css');

    it('expands .nav-logo to --input-height-lg at <= 768px while keeping the image at 36px', () => {
        const tablet = mediaBody(navigationCss, 768);
        assert.match(tablet, /\.nav-logo\s*\{[^}]*min-width\s*:\s*var\(--input-height-lg\)/);
        assert.match(tablet, /\.nav-logo\s*\{[^}]*min-height\s*:\s*var\(--input-height-lg\)/);
        assert.match(navigationCss, /\.whyknot-logo-img\s*\{[^}]*height\s*:\s*36px/);
    });

    it('expands .footer-logo and .footer-social a to --input-height-lg', () => {
        assert.match(footerCss, /\.footer-logo\s*\{[^}]*min-width\s*:\s*var\(--input-height-lg\)/);
        assert.match(footerCss, /\.footer-logo\s*\{[^}]*min-height\s*:\s*var\(--input-height-lg\)/);
        assert.match(footerCss, /\.footer-social a\s*\{[^}]*width\s*:\s*var\(--input-height-lg\)/);
        assert.match(footerCss, /\.footer-social a\s*\{[^}]*height\s*:\s*var\(--input-height-lg\)/);
    });

    it('enforces --input-height-lg on footer links and meta buttons at <= 768px', () => {
        const tablet = mediaBody(footerCss, 768);
        assert.match(
            tablet,
            /\.link-group\s+\.footer-link,\s*\.footer-meta-link\s*\{[^}]*min-height\s*:\s*var\(--input-height-lg\)/,
        );
        assert.match(tablet, /\.link-group\s+\.footer-link,\s*\.footer-meta-link\s*\{[^}]*display\s*:\s*inline-flex/);
        assert.match(tablet, /\.footer-meta\s+\.btn\s*\{[^}]*min-height\s*:\s*var\(--input-height-lg\)/);
        assert.match(tablet, /\.link-group\s+nav\s*\{[^}]*gap\s*:\s*(?:0|var\(--space-1\))/);
    });

    it('enforces --input-height-lg on cookie consent buttons at <= 768px without changing desktop .btn-sm', () => {
        const tablet = mediaBody(cookieCss, 768);
        assert.match(tablet, /\.cookie-consent\s+\.btn\s*\{[^}]*min-height\s*:\s*var\(--input-height-lg\)/);
        assert.match(tokensCss, /^\.btn-sm\s*\{[^}]*height\s*:\s*var\(--input-height-sm\)/m);
    });
});
