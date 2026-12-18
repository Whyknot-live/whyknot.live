/**
 * Guards the rail's end button against a corner radius the design system does not have (5 Dec 2026).
 *
 * The base `.rail-end` rule carried `border-radius: clamp(1.2rem, 3vw, 2.2rem)`, which resolves to
 * 19-35px against a DESIGN.md:71 scale of xs 2px, sm 4px, md 6px, lg 12px, xl 16px, full 999px.
 * It never rendered either: the button's only usage sits inside `.rank-rail`, and
 * `.rank-rail .rail-end` (two classes) always outranks `.rail-end` (one class) with
 * `var(--radius-md)`. So the declaration was both dead and off-scale.
 *
 * These read the real primitives.css with comments stripped, so a comment quoting the old value
 * can neither satisfy nor fail an assertion. The check is one helper, called with the real file
 * and with a fixture that still carries the old declaration: that second call is the negative
 * control proving the guard can fail.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const stylesheet = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');

interface CssRule {
    selector: string;
    body: string;
}

// Top-level rules only. A nested rule (inside @media or @supports) stays part of its parent's
// body rather than becoming a rule of its own, which is all this guard needs: both `.rail-end`
// rules live at the top level.
function topLevelRules(css: string): CssRule[] {
    const rules: CssRule[] = [];
    let depth = 0;
    let headerStart = 0;
    let openIndex = -1;
    for (let i = 0; i < css.length; i += 1) {
        const char = css[i];
        if (char === '{') {
            if (depth === 0) openIndex = i;
            depth += 1;
        } else if (char === '}') {
            depth -= 1;
            if (depth === 0 && openIndex >= 0) {
                rules.push({
                    selector: css.slice(headerStart, openIndex).trim(),
                    body: css.slice(openIndex + 1, i),
                });
                headerStart = i + 1;
                openIndex = -1;
            }
        }
    }
    return rules;
}

export function assertRailEndRadius(css: string): void {
    const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = topLevelRules(source);

    const base = rules.find((rule) => rule.selector === '.rail-end');
    assert.ok(base, 'primitives.css must define a base .rail-end rule');
    assert.doesNotMatch(
        base.body,
        /clamp\(/,
        `.rail-end must not hand-roll a clamp() radius; found "${
            base.body.match(/border-radius\s*:[^;]*;/)?.[0] ?? 'none'
        }"`,
    );

    // The live rule: the button's only usage is inside `.rank-rail`, so this is the radius that
    // actually paints, and it must stay on the design-token scale.
    const live = rules.find((rule) => rule.selector === '.rank-rail .rail-end');
    assert.ok(live, 'primitives.css must keep the .rank-rail .rail-end rule');
    assert.match(
        live.body,
        /border-radius\s*:\s*var\(--radius-md\)\s*;/,
        '.rank-rail .rail-end must keep its border-radius: var(--radius-md)',
    );
}

const LIVE_RULE = '.rank-rail .rail-end { flex: none; min-width: 11rem; border-radius: var(--radius-md); }';

// The old declaration, kept here only as the negative control's input.
const OLD_RULE = `.rail-end {
    display: flex;
    min-height: 100%;
    border: 1px solid var(--color-border);
    border-radius: clamp(1.2rem, 3vw, 2.2rem);
    padding: var(--space-5);
}`;

describe('the rail end button radius', () => {
    it('takes no hand-rolled clamp() radius in its base rule', () => {
        assertRailEndRadius(stylesheet);
    });

    it('keeps the base rule free when the old value appears only in a comment', () => {
        const commented = `/* was border-radius: clamp(1.2rem, 3vw, 2.2rem) */\n${LIVE_RULE}\n${OLD_RULE.replace(
            /border-radius: clamp\(1\.2rem, 3vw, 2\.2rem\);/,
            '',
        )}`;
        assert.doesNotThrow(() => assertRailEndRadius(commented));
    });

    it('fails the same check when a fixture still carries the old declaration', () => {
        assert.throws(() => assertRailEndRadius(`${LIVE_RULE}\n${OLD_RULE}`), /clamp\(/);
    });
});
