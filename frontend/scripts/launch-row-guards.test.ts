import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const src = new URL('../src', import.meta.url).pathname;
const read = (path: string): string => readFileSync(`${src}/${path}`, 'utf8');

/** Only the declaration body of one selector, so a neighbouring rule cannot pass the check. */
function rule(css: string, selector: string): string {
    const start = css.indexOf(`${selector} {`);
    if (start < 0) return '';
    const end = css.indexOf('}', start);
    return css.slice(start, end + 1);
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

        const row = rule(read('styles/components/primitives.css'), '.launch-row');
        expect(row).toContain('border-radius: var(--radius-row)');
        expect(row).not.toContain('clamp(');

        const component = read('components/LaunchRow.astro');
        expect(component).not.toMatch(/class="card[ "]/);
    });

    test('the rank number is mono, so the column reads as a column', () => {
        const css = read('styles/components/primitives.css');
        expect(rule(css, '.launch-rank')).toContain('font-family: var(--font-mono)');
    });
});
