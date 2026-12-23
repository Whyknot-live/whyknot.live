import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const src = new URL('../src', import.meta.url).pathname;
const read = (path: string): string => readFileSync(`${src}/${path}`, 'utf8');

/**
 * Every declaration body for one selector, over a sheet whose comments are stripped.
 *
 * It used to return only the first `selector {` block, so a later rule - and there is already a
 * `.launch-row` block inside a media query - could override the value under test and still pass
 * (review F4, 5 Dec 2026). Stripping comments first also stops an explanatory note from
 * satisfying a check about the rule it explains.
 */
function rules(css: string, selector: string): string[] {
    const sheet = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const blocks: string[] = [];
    let from = 0;
    for (;;) {
        const start = sheet.indexOf(`${selector} {`, from);
        if (start < 0) return blocks;
        const end = sheet.indexOf('}', start);
        blocks.push(sheet.slice(start, end + 1));
        from = end + 1;
    }
}

/** The blocks that actually set `property`, so a selector with several rules is checked where it counts. */
function declarations(css: string, selector: string, property: string): string[] {
    return rules(css, selector).filter((block) => block.includes(`${property}:`));
}

/** The class tokens on the row element, whatever the quote style or the extra classes. */
function rowClasses(component: string): string[] {
    const li = /<li\b[^>]*\bclass=(["'])([^"']*)\1/.exec(component);
    expect(li).not.toBeNull();
    return (li?.[2] ?? '').split(/\s+/).filter(Boolean);
}

describe('ranked launch board', () => {
    test('the Today board renders one row per launch with its rank', () => {
        const page = read('pages/launches/index.astro');
        expect(page).toContain("import LaunchRow from '../../components/LaunchRow.astro'");
        expect(page).toContain('<LaunchRow');
        expect(page).toContain('rank={row.rank}');
        expect(page).not.toContain('<LaunchCard');
    });

    test('the rank and the order come from one function, not a counter in the markup', () => {
        const page = read('pages/launches/index.astro');
        expect(page).toContain('rankedBoard(todays, now)');
        expect(page).not.toContain('launchVelocity(b, now) - launchVelocity(a, now)');
    });

    test('a row carries the 8px row radius, never the large card radius', () => {
        const tokens = read('styles/tokens.css');
        expect(tokens).toMatch(/--radius-row:\s*8px;/);

        const css = read('styles/components/primitives.css');
        const blocks = declarations(css, '.launch-row', 'border-radius');
        expect(blocks.length).toBeGreaterThan(0);
        for (const block of blocks) {
            // Every block that sets the radius must use the row token: the last one wins the
            // cascade, and one of them is inside a media query.
            expect(block).toContain('border-radius: var(--radius-row)');
            expect(block).not.toContain('clamp(');
        }
    });

    test('the rank number is mono, so the column reads as a column', () => {
        const css = read('styles/components/primitives.css');
        const blocks = declarations(css, '.launch-rank', 'font-family');
        expect(blocks.length).toBeGreaterThan(0);
        for (const block of blocks) expect(block).toContain('font-family: var(--font-mono)');
    });

    test('a badge on a row is a label, not a pill: only Boost keeps that shape', () => {
        // The base badge is a pill, so without the row's own override every ranked row wears
        // New/Screened/Verified as three more pills beside Boost - the one thing the pick forbade
        // (review F0, 5 Dec 2026). The guard reads the override, not the note that explains it.
        const tokens = read('styles/tokens.css');
        expect(rules(tokens, '.badge').join('\n')).toContain('border-radius: var(--radius-full)');

        const css = read('styles/components/primitives.css');
        const blocks = declarations(css, '.launch-row .badge', 'border-radius');
        expect(blocks.length).toBeGreaterThan(0);
        for (const block of blocks) {
            expect(block).toContain('border-radius: var(--radius-sm)');
            expect(block).not.toContain('--radius-full');
        }
    });

    test('the pill guard would see a later rule that grows the row badge back into a pill', () => {
        // Negative control for the badge check above: the helper must see a later block, not only
        // the first one. Model the drift the guard exists to stop - a later @media rule that re-sets
        // the row badge to the full pill radius - on a copy of the real sheet, never the file itself.
        const css = read('styles/components/primitives.css');
        const drifted = `${css}\n@media (min-width: 768px) {\n    .launch-row .badge { border-radius: var(--radius-full); }\n}\n`;

        const driftedBlocks = declarations(drifted, '.launch-row .badge', 'border-radius');
        expect(driftedBlocks.some((block) => block.includes('var(--radius-full)'))).toBe(true);

        // The real, unmutated sheet carries no such block, so this is a real before/after.
        const realBlocks = declarations(css, '.launch-row .badge', 'border-radius');
        expect(realBlocks.some((block) => block.includes('--radius-full'))).toBe(false);
    });

    test('the row is a row: launch-row leads its classes and no card class re-skins it', () => {
        const classes = rowClasses(read('components/LaunchRow.astro'));
        expect(classes[0]).toBe('launch-row');
        // Token-set check, not a quote-sensitive literal: `class='card'`, `class="spot-card card"`
        // and a class built in a template all put the large card radius on a row (review F5).
        expect(classes.filter((token) => token === 'card' || token.startsWith('card-'))).toEqual([]);
        expect(classes).not.toContain('launch-card');
    });
});
