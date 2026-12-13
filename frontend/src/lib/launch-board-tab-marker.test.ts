/**
 * Guards the launch-board tab bar's current-tab marker (l47 self-review, 6 Dec 2026).
 *
 * `primitives.css` reserves a 2 px bottom border on every tab (transparent when idle) and colours
 * it on `[aria-current="page"]`, so the marker costs no layout shift. `design-system.css` loads
 * after it, and its `.tab { border: 0 }` reset zeroed that width at the same specificity - the
 * current tab then differed from its five neighbours by text colour alone, which is a colour-only
 * cue and fails 1.4.1 on six equal-weight labels. The fix removes the reset so primitives.css stays
 * the one owner of the border.
 *
 * These read the real stylesheets from disk with comments stripped, so a comment quoting a rule
 * cannot satisfy or fail them.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const components = new URL('../styles/components/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, components), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const primitives = read('primitives.css');
const designSystem = read('design-system.css');
const index = read('index.css');

/** Body of the first top-level `.tab { ... }` rule, or null. `.tab:hover`/`.tab[...]` do not match. */
function baseTabRule(css: string): string | null {
    const match = css.match(/(?:^|\n)\.tab\s*\{([^}]*)\}/);
    return match ? match[1] : null;
}

/** Body of the active-tab rule (both the aria-selected and aria-current selector forms). */
function activeTabRule(css: string): string | null {
    const match = css.match(
        /\.tab\[aria-selected=["']true["']\]\s*,\s*\.tab\[aria-current=["']page["']\]\s*\{([^}]*)\}/,
    );
    return match ? match[1] : null;
}

describe('launch-board tab marker', () => {
    it('loads primitives.css before design-system.css, as the marker depends on that order', () => {
        const first = index.indexOf("'./primitives.css'");
        const later = index.indexOf("'./design-system.css'");
        assert.ok(first !== -1 && later !== -1, 'both stylesheets are imported by components/index.css');
        assert.ok(first < later, 'primitives.css must load before design-system.css');
    });

    it('reserves a real 2px border on every tab, so the marker cannot shift layout', () => {
        const rule = baseTabRule(primitives);
        assert.ok(rule, 'primitives.css must own a base `.tab` rule');
        assert.match(
            rule,
            /border-bottom:\s*2px solid transparent/,
            'primitives.css `.tab` must reserve border-bottom: 2px solid transparent in both states',
        );
    });

    it('colours the marker without ever letting a later rule zero the border width', () => {
        const rule = baseTabRule(designSystem);
        if (rule) {
            assert.doesNotMatch(
                rule,
                /(?:^|[;{\s])border(?:-width)?\s*:\s*(?:0|none)\b/,
                'design-system.css `.tab` resets the border to 0, which erases the current-tab marker; delete the reset and leave primitives.css the one owner',
            );
        }
        const active = activeTabRule(primitives);
        assert.ok(active, 'primitives.css must own the active-tab rule');
        assert.match(
            active,
            /border-bottom-color:\s*var\(--color-accent-400\)/,
            'the current tab must paint its reserved 2px border with the accent colour',
        );
    });
});
