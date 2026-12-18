/**
 * One feature-card rule, owned by tokens.css.
 *
 * The homepage top-shelf card carried three competing .feature-card bases
 * (tokens.css twice, layout.css once); the later copies silently won and
 * centred it on surface-container-low. This pins the single base and hover
 * declaration so a duplicate cannot reappear through a new stylesheet.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** Count real selector rules (`.feature-card {`), ignoring comments and descendants. */
function selectorRuleCount(css: string, selector: string): number {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (clean.match(new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{`, 'g')) ?? []).length;
}

function duplicateBaseCount(tokens: string, layout: string, primitives: string): number {
    return selectorRuleCount(tokens, '.feature-card')
        + selectorRuleCount(layout, '.feature-card')
        + selectorRuleCount(primitives, '.feature-card');
}

describe('feature-card single source', () => {
    const tokens = read('../styles/tokens.css');
    const layout = read('../styles/components/layout.css');
    const primitives = read('../styles/components/primitives.css');

    it('declares the .feature-card base exactly once across all stylesheets', () => {
        assert.strictEqual(duplicateBaseCount(tokens, layout, primitives), 1);
    });

    it('declares .feature-card:hover exactly once', () => {
        const all = tokens + layout + primitives;
        assert.strictEqual(selectorRuleCount(all, '.feature-card:hover'), 1);
    });

    it('the kept base is the uncentred tokens.css card, not the layout duplicate', () => {
        const blocks = [...tokens.matchAll(/(?:^|[}\n])\s*\.feature-card\s*\{([^}]*)\}/g)].map((m) => m[1]);
        assert.strictEqual(blocks.length, 1);
        assert.match(blocks[0], /background:\s*var\(--color-surface\)/);
        assert.doesNotMatch(blocks[0], /text-align:\s*center/);
        assert.doesNotMatch(blocks[0], /surface-container-low/);
    });

    it('negative control: two bases in a fixture are caught', () => {
        const fixture = '.feature-card { color: red; }\n.feature-card { color: blue; }';
        assert.strictEqual(selectorRuleCount(fixture, '.feature-card'), 2);
        assert.notStrictEqual(duplicateBaseCount(fixture, '', ''), 1);
    });
});
