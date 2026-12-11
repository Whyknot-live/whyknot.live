/**
 * Regression guards for pure-token split and route-scoped CSS architecture.
 *
 * 1. `frontend/src/styles/tokens.css` stays under 16 KB raw and contains only
 *    `:root` / dark theme custom properties (zero class or element rules).
 * 2. `frontend/src/styles/components/index.css` never re-imports route-only
 *    stylesheets (`design-system.css`, `screener.css`, `blog.css`, `waitlist.css`,
 *    `hero.css`, `pages.css`, `tools.css`, `confirm.css`).
 * 3. `frontend/src/styles/global.css` preserves cascade order:
 *    `tokens.css` -> `legacy.css` -> `components/index.css`.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const STYLES_DIR = join(import.meta.dir, '..', 'src', 'styles');
const readStyle = (rel: string) =>
    readFileSync(join(STYLES_DIR, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const ALLOWED_ROOT_SEL = /^:root(?:\[[^\]]*\]|:not\(\[[^\]]*\]\))*$/;

function findNonTokenSelectors(css: string): string[] {
    const bad: string[] = [];
    let i = 0;
    while (i < css.length) {
        while (i < css.length && /\s/.test(css[i])) i += 1;
        if (i >= css.length) break;
        const open = css.indexOf('{', i);
        if (open === -1) break;
        const selector = css.slice(i, open).trim();
        let depth = 1;
        let j = open + 1;
        while (j < css.length && depth > 0) {
            if (css[j] === '{') depth += 1;
            else if (css[j] === '}') depth -= 1;
            j += 1;
        }
        const body = css.slice(open + 1, j - 1);
        if (selector.startsWith('@media')) {
            bad.push(...findNonTokenSelectors(body));
        } else {
            for (const part of selector.split(',').map((s) => s.trim()).filter(Boolean)) {
                if (!ALLOWED_ROOT_SEL.test(part)) bad.push(part);
            }
        }
        i = j;
    }
    return bad;
}

describe('pure tokens & route-scoped CSS guards', () => {
    test('tokens.css is under 16 KB raw and contains only :root / dark custom properties', () => {
        const raw = readFileSync(join(STYLES_DIR, 'tokens.css'));
        expect(raw.byteLength).toBeLessThan(16 * 1024);
        expect(findNonTokenSelectors(readStyle('tokens.css'))).toEqual([]);
    });

    test('negative control: findNonTokenSelectors catches reintroduced class or element rules', () => {
        expect(findNonTokenSelectors(':root { --a: 1; } .btn { color: red; }')).toEqual(['.btn']);
        expect(findNonTokenSelectors('@media (prefers-color-scheme: dark) { body { margin: 0; } }')).toEqual(['body']);
    });

    test('components/index.css does not globally import route-only stylesheets', () => {
        const indexCss = readStyle('components/index.css');
        for (const sheet of [
            'design-system.css',
            'screener.css',
            'blog.css',
            'waitlist.css',
            'hero.css',
            'pages.css',
            'tools.css',
            'confirm.css',
        ]) {
            expect(indexCss).not.toContain(sheet);
        }
    });

    test('global.css loads tokens.css before legacy.css before components/index.css', () => {
        const globalCss = readStyle('global.css');
        const iTokens = globalCss.indexOf('./tokens.css');
        const iLegacy = globalCss.indexOf('./legacy.css');
        const iIndex = globalCss.indexOf('./components/index.css');
        expect(iTokens).toBeGreaterThanOrEqual(0);
        expect(iLegacy).toBeGreaterThan(iTokens);
        expect(iIndex).toBeGreaterThan(iLegacy);
    });
});
