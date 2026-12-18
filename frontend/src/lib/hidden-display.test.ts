/**
 * The `hidden` attribute means display:none, site-wide, with no per-component copy (F15).
 *
 * Before: five hand-written `X[hidden] { display: none }` rules (accordion, cookie
 * consent, dialog, boost note, tool panel), and the sixth component forgot —
 * `.stats-grid` in stats.astro sets `display: grid`, an author rule beats the UA's
 * `[hidden] { display: none }`, so the grid the page ships `hidden` still rendered
 * (five dash cells beside the error sentence on a failed read).
 *
 * Shape chosen, and why it is the only one that holds: a plain global
 * `[hidden] { display: none }` is specificity (0,1,0) — the same as a class rule, so a
 * later class rule wins on order, and Astro's scoped page style
 * (`.stats-grid[data-astro-cid-…]`, (0,2,0), loaded after the global sheet) wins on
 * specificity too. `display: none !important` on the bare `[hidden]` selector beats
 * every non-!important author display regardless of specificity or load order, and
 * removing the attribute restores the component's own display. Load position then
 * cannot resurrect the trap, which is the point of retiring the copies.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const srcDir = new URL('..', import.meta.url).pathname;

function readRel(rel: string): string {
    return readFileSync(join(srcDir, rel), 'utf8');
}

function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function walk(dir: string, suffix: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full, suffix));
        else if (entry.name.endsWith(suffix)) out.push(full);
    }
    return out.sort();
}

/** The body of the bare `[hidden] { … }` rule in a stylesheet, comments stripped. */
function bareHiddenBody(css: string): string | null {
    const clean = stripComments(css);
    const match = /(?:^|[\s}])\[hidden\]\s*\{([^}]*)\}/.exec(clean);
    return match ? match[1].trim() : null;
}

/**
 * What an element carrying `hidden` plus a display-setting fixture class computes,
 * under a given base-rule body. The fixture stands for the built page's scoped rule:
 * later than the global sheet and higher specificity, non-!important. Only an
 * !important base display:none beats it; a plain `[hidden]` rule and the UA rule both lose.
 */
function displayWhenHidden(body: string | null, fixtureDisplay = 'grid'): string {
    if (body !== null && /display\s*:\s*none\s*!important/.test(body)) return 'none';
    return fixtureDisplay;
}

const globalCss = readRel('styles/global.css');
const baseBody = bareHiddenBody(globalCss);

describe('one base rule carries the platform meaning of hidden', () => {
    it('global.css (loaded by every page through Layout) has a bare [hidden] display:none !important rule', () => {
        const layout = readRel('layouts/Layout.astro');
        assert.match(layout, /styles\/global\.css\?url/, 'Layout must load the sheet carrying the base rule');
        assert.ok(baseBody, 'global.css must carry a bare [hidden] rule');
        assert.match(baseBody, /display\s*:\s*none\s*!important/, 'the base rule must be display:none !important');
    });

    it('beats a later, higher-specificity class display rule — the stats-grid shadow fed as a fixture', () => {
        for (const fixture of ['grid', 'flex', 'inline-flex', 'block']) {
            assert.strictEqual(
                displayWhenHidden(baseBody, fixture),
                'none',
                `hidden + display:${fixture} must compute none`,
            );
        }
    });

    it('negative control: without the !important (or without the rule) the fixture class wins', () => {
        assert.strictEqual(displayWhenHidden(null), 'grid', 'no base rule: the UA rule loses to the class rule');
        assert.strictEqual(
            displayWhenHidden('display: none;'),
            'grid',
            'a plain same-specificity [hidden] loaded first loses to the later class rule',
        );
    });

    it('the real trap is present to be beaten: stats.astro ships the grid hidden under display:grid', () => {
        const page = readRel('pages/stats.astro');
        assert.match(page, /<div class="stats-grid" id="stats-grid" hidden>/);
        assert.match(
            page,
            /\.stats-grid\s*\{[^}]*display:\s*grid/,
            'the scoped display:grid shadow must still be there',
        );
    });
});

describe('the five hand-written copies are retired, not duplicated', () => {
    it('no stylesheet or page style carries an X[hidden] rule any more', () => {
        const offenders: string[] = [];
        for (const file of walk(srcDir, '.css')) {
            if (file.endsWith(join('styles', 'global.css'))) continue;
            if (
                bareHiddenBody(stripComments(readFileSync(file, 'utf8'))) !== null ||
                /\[hidden\]/.test(stripComments(readFileSync(file, 'utf8')))
            ) {
                offenders.push(file);
            }
        }
        for (const file of walk(srcDir, '.astro')) {
            const text = readFileSync(file, 'utf8');
            for (const block of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
                if (/\[hidden\]/.test(stripComments(block[1]))) offenders.push(file);
            }
        }
        assert.deepStrictEqual(offenders, [], 'only the one base rule in global.css may mention [hidden]');
    });

    it('no non-none display carries !important, so nothing can outrank the base rule while hidden', () => {
        const offenders: string[] = [];
        const check = (file: string, css: string) => {
            for (const match of stripComments(css).matchAll(/display\s*:\s*([^;]+);/g)) {
                const value = match[1].trim();
                if (value.includes('!important') && value !== 'none !important') offenders.push(`${file}: ${value}`);
            }
        };
        for (const file of walk(srcDir, '.css')) check(file, readFileSync(file, 'utf8'));
        for (const file of walk(srcDir, '.astro')) {
            for (const block of readFileSync(file, 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
                check(file, block[1]);
            }
        }
        assert.deepStrictEqual(offenders, []);
    });
});

describe('sweep: every hidden element whose class sets display is covered by the base rule', () => {
    function displayClasses(): Set<string> {
        const classes = new Set<string>();
        const scan = (css: string) => {
            for (const rule of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
                const display = /(?<![\w-])display\s*:\s*([^;]+);/.exec(rule[2]);
                if (!display || display[1].trim() === 'none' || display[1].trim() === 'none !important') continue;
                for (const cls of rule[1].matchAll(/\.([A-Za-z][\w-]*)/g)) classes.add(cls[1]);
            }
        };
        for (const file of walk(srcDir, '.css')) scan(readFileSync(file, 'utf8'));
        for (const file of walk(srcDir, '.astro')) {
            for (const block of readFileSync(file, 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) scan(block[1]);
        }
        return classes;
    }

    it('finds the risk set (stats-grid included) and the !important base rule covers all of it', () => {
        const risky = displayClasses();
        assert.ok(risky.has('stats-grid'), 'the sweep must see the stats-grid shadow it exists for');
        assert.ok(risky.has('wk-modal-root'), 'the sweep must see the dialog root display:grid');
        assert.ok(risky.has('tool-panel'), 'the sweep must see the tool panel display:flex');
        // Coverage is a cascade fact, not a per-class list: !important display:none on
        // [hidden] beats every non-!important display above (the previous test proves
        // no non-none !important display exists to contest it).
        assert.strictEqual(displayWhenHidden(baseBody), 'none');
        for (const cls of risky) {
            assert.strictEqual(displayWhenHidden(baseBody), 'none', `${cls} while hidden`);
        }
    });

    it('names the hidden-with-class elements the sweep is responsible for', () => {
        const found: string[] = [];
        for (const file of walk(srcDir, '.astro')) {
            const text = readFileSync(file, 'utf8')
                .replace(/<script[\s\S]*?<\/script>/g, '')
                .replace(/<!--[\s\S]*?-->/g, '');
            for (const tag of text.matchAll(/<([A-Za-z][\w-]*)\b([^>]*)>/g)) {
                const attrs = tag[2].replace(/aria-hidden/g, '');
                if (!/(?<![\w-])hidden(?![\w-])|(?<![\w-])hidden\s*=/.test(attrs)) continue;
                const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? '';
                if (cls.trim()) found.push(`${file.split('/src/')[1]} <${tag[1]} class="${cls.trim()}">`);
            }
        }
        assert.ok(
            found.some((line) => line.includes('stats.astro')),
            'stats grid must be in the sweep',
        );
        assert.ok(
            found.some((line) => line.includes('wk-acc-panel')),
            'accordion panel must be in the sweep',
        );
        assert.ok(found.length >= 20, `sweep found only ${found.length} hidden-with-class elements`);
    });
});
