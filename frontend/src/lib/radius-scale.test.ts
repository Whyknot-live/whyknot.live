/**
 * Radii stay inside the system's own scale (DESIGN.md: xs 2, sm 4, md 6, lg 12, xl 16).
 *
 * Jay's fix list, 5 Dec 2026: the callout's clamp reached 22.4px, a size the system does
 * not own. This guard reads the stylesheet, so the callout cannot quietly drift again.
 *
 * Deliberately not a repo-wide clamp ban: `.card` still carries
 * `clamp(1.2rem, 3vw, 2.2rem)` (tokens.css), which is a visible change to every surface
 * and so waits for Jay's pick rather than being folded into this fix. It is named in
 * lane/STATUS.md instead of being silently rewritten here.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

function ruleFor(selector: string): string | null {
    for (const block of tokens.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const name = block[1].trim().split('\n').pop()?.trim() ?? '';
        if (name !== selector) continue;
        return /border-radius:\s*([^;]+);/.exec(block[2])?.[1]?.trim() ?? null;
    }
    return null;
}

describe('the callout radius', () => {
    it('sits between lg 12px and xl 16px', () => {
        const value = ruleFor('.callout');
        assert.ok(value, 'the callout must declare a radius');
        const clamp = /clamp\(\s*([\d.]+)rem\s*,\s*[\d.]+vw\s*,\s*([\d.]+)rem\s*\)/.exec(value);
        assert.ok(clamp, `the callout radius is a clamp on the scale, saw ${value}`);
        const low = Number(clamp[1]) * 16;
        const high = Number(clamp[2]) * 16;
        assert.ok(low >= 12, `lower bound ${low}px is below lg 12px`);
        assert.ok(high <= 16, `upper bound ${high}px is past xl 16px`);
    });

    it('does not hand-write a radius the token scale cannot express', () => {
        const value = ruleFor('.callout');
        assert.doesNotMatch(value!, /\d+\.\d{3,}rem/, 'no fractional rem outside the scale');
    });
});
