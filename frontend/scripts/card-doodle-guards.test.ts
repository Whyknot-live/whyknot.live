// Guards the two rules this pass bought: a card is a large surface at the
// DESIGN.md radius (12-16px) with a colour-only hover, and a hand-drawn mark
// degrades to a finished stroke instead of vanishing.
//
// These read the stylesheets and components as text on purpose — the failure
// they guard against is a declaration creeping back in, not a runtime bug — so
// each assertion names the shape that would break it.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const STYLES = new URL('../src/styles/', import.meta.url);
const SRC = new URL('../src/', import.meta.url);

function read(path: string, base: URL = STYLES): string {
    return readFileSync(new URL(path, base), 'utf8');
}

/** The declaration body of the first top-level rule whose selector matches exactly. */
function rule(css: string, selector: string): string | null {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, 'm').exec(css);
    return match ? match[1] : null;
}

/** Every rule in a stylesheet whose selector part contains a fragment. */
function rulesMatching(css: string, fragment: string): { selector: string, body: string }[] {
    const out: { selector: string, body: string }[] = [];
    const pattern = /(?:^|\n)([^{}@;]+?)\{([\s\S]*?)\s*\}/g;
    let found: RegExpExecArray | null = pattern.exec(css);
    while (found) {
        if (found[1].includes(fragment)) out.push({ selector: found[1].trim(), body: found[2] });
        found = pattern.exec(css);
    }
    return out;
}

/** Largest concrete size in a length value, in px. vw/vh/clamp minimums are ignored. */
function maxPx(value: string): number {
    let max = 0;
    for (const [, number, unit] of value.matchAll(/([\d.]+)(rem|px|em)/g)) {
        const px = unit === 'px' ? Number(number) : Number(number) * 16;
        max = Math.max(max, px);
    }
    return max;
}

const tokens = read('legacy.css');
const primitives = read('components/primitives.css');
const hero = read('components/hero.css');

describe('Card base: DESIGN.md large-surface law', () => {
    const card = rule(tokens, '.card');

    test('the base card rule is where we think it is', () => {
        expect(card).not.toBeNull();
        expect(card).toContain('border-radius');
    });

    test('radius stays inside the 12-16px large-surface range', () => {
        const radius = /border-radius:\s*([^;]+);/.exec(card ?? '');
        expect(radius).not.toBeNull();
        const value = (radius?.[1] ?? '').trim();
        // A fluid clamp is exactly how 19-35px shipped before.
        expect(value).not.toContain('clamp(');
        expect(['var(--radius-lg)', 'var(--radius-xl)']).toContain(value);
        expect(maxPx(value)).toBeLessThanOrEqual(16);
    });

    test('padding is a --space-* step, never a clamp or a literal', () => {
        const padding = /padding:\s*([^;]+);/.exec(card ?? '');
        expect(padding).not.toBeNull();
        const value = (padding?.[1] ?? '').trim();
        expect(value).not.toContain('clamp(');
        for (const part of value.split(/\s+/)) {
            expect(part).toMatch(/^var\(--space-[\w-]+\)$/);
        }
    });

    test('hover does not lift or scale the card', () => {
        const hover = rule(tokens, '.card:hover');
        expect(hover).not.toBeNull();
        expect(hover).not.toContain('transform');
        expect(hover).not.toContain('scale(');
        // ...and no other .card rule may reintroduce it.
        for (const { selector, body } of rulesMatching(tokens, '.card')) {
            const lastLine = selector.split('\n').pop()?.trim() ?? '';
            // Match the card surface and its state selectors, never .card-* parts
            // like .card-thumbnail or .card-foot, whose gradients are their own.
            if (!/^\.card(?![-\w])/.test(lastLine)) continue;
            expect(`${lastLine} ${body}`).not.toContain('scale(');
            expect(`${lastLine} ${body}`).not.toContain('translateY');
        }
    });

    test('transition names its properties instead of animating `all`', () => {
        const transition = /transition:\s*([^;]+);/.exec(card ?? '');
        expect(transition).not.toBeNull();
        const value = (transition?.[1] ?? '').trim();
        expect(value).not.toMatch(/\ball\b/);
        expect(value).toContain('box-shadow');
        expect(value).toContain('border-color');
    });

    test('the gradient hairline is gone; only the accent tone keeps a wash', () => {
        for (const { selector, body } of rulesMatching(tokens, '.card')) {
            const lastLine = selector.split('\n').pop()?.trim() ?? '';
            // Match the card surface and its state selectors, never .card-* parts
            // like .card-thumbnail or .card-foot, whose gradients are their own.
            if (!/^\.card(?![-\w])/.test(lastLine)) continue;
            expect(`${lastLine} ${body}`).not.toContain('linear-gradient');
        }
    });
});

describe('Listing card: same language as the ranked board', () => {
    test('link cards answer hover with an accent edge', () => {
        expect(primitives).toContain('.site-card:hover');
        expect(primitives).toContain('border-color: var(--color-accent-400)');
    });

    test('the site card is one kicker, one name, one line, one foot', () => {
        const markup = readFileSync(new URL('components/SiteCard.astro', SRC), 'utf8');
        expect(markup).toContain('class="card site-card spot-card"');
        expect(markup).toContain('class="card-kicker"');
        expect(markup).toContain('class="card-foot-stats"');
        // Two meta rows bracketing the name is what read as a template.
        expect(markup).not.toContain('card-meta-row');
    });

    test('the listing tagline is clamped, and the full text stays in the label', () => {
        expect(primitives).toContain('-webkit-line-clamp: 2');
        const markup = readFileSync(new URL('components/SiteCard.astro', SRC), 'utf8');
        expect(markup).toContain('aria-label={`${site.name}: ${site.tagline}`}');
    });

    test('card numbers are mono and tabular', () => {
        const foot = rulesMatching(primitives, '.card-foot .perf-note');
        expect(foot.length).toBeGreaterThan(0);
        const text = foot.map((entry) => `${entry.selector} ${entry.body}`).join('\n');
        expect(text).toContain('font-variant-numeric: tabular-nums');
        expect(text).toContain('var(--font-mono)');
    });
});

describe('Doodles: drawn on sight, and painted whole under reduced motion', () => {
    test('a mark waits for its observer, then runs once', () => {
        expect(rule(primitives, '.doodle.is-pending path') ?? '').toContain('animation-play-state: paused');
        expect(rule(primitives, '.doodle.is-drawn path') ?? '').toContain('animation-play-state: running');
        expect(rule(primitives, '.doodle.is-static path') ?? '').toContain('animation: none');
    });

    test('the observer watches the marks and draws each one once', () => {
        const layout = readFileSync(new URL('layouts/Layout.astro', SRC), 'utf8');
        expect(layout).toContain("'.doodle:not(.is-drawn)'");
        expect(layout).toContain("classList.add('is-pending')");
        expect(layout).toContain("classList.add('is-drawn')");
        expect(layout).toContain('observer.unobserve');
    });

    test('the markup actually carries the class the observer looks for', () => {
        const header = readFileSync(new URL('components/SectionHeader.astro', SRC), 'utf8');
        const crumbs = readFileSync(new URL('components/Breadcrumbs.astro', SRC), 'utf8');
        const home = readFileSync(new URL('pages/index.astro', SRC), 'utf8');
        expect(header).toContain('class="knot-tick doodle"');
        expect(crumbs).toContain('class="knot-tick doodle"');
        expect(home).toContain('class="doodle-arrow doodle"');
    });

    test('reduced motion paints the finished stroke, not an empty path', () => {
        // The undrawn state lives only inside @keyframes, so `animation: none`
        // means "fully drawn". A static stroke-dashoffset in the base rule would
        // invert that and leave the mark invisible — that is the regression.
        const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/g;
        let block = '';
        for (const match of primitives.matchAll(reduced)) {
            if (match[1].includes('.knot-tick path') || match[1].includes('.doodle path')) block = match[1];
        }
        expect(block).toContain('animation: none');
        expect(block).toContain('.knot-tick path');
        expect(block).toContain('.doodle path');
        expect(hero).toMatch(/\.doodle-arrow path\s*\{\s*animation: none;?\s*\}/);

        for (const source of [primitives, hero]) {
            for (const { selector, body } of rulesMatching(source, 'path')) {
                if (!selector.includes('knot-tick') && !selector.includes('doodle-arrow')) continue;
                if (selector.includes(':hover')) continue;
                expect(`${selector} ${body}`).not.toContain('stroke-dashoffset');
            }
        }
    });

    test('the arrow draws shaft first, head after, and ends holding still', () => {
        expect(hero).toContain('.doodle-arrow path + path');
        expect(hero).toMatch(/animation: doodle-arrow-draw 700ms/);
        expect(hero).toMatch(/animation-delay: 600ms/);
        expect(hero).toContain('@keyframes doodle-arrow-draw');
        // `both` keeps the finished stroke after the run and is the reason the
        // undrawn state is safe to keep inside the keyframes.
        expect(hero).toMatch(/animation: doodle-arrow-draw[^;]*both/);
        expect(primitives).toMatch(/animation: knot-tick-draw[^;]*both/);
        // One shot: no infinite doodle may be introduced by this pass.
        expect(hero).not.toContain('animation-iteration-count: infinite');
    });
});
