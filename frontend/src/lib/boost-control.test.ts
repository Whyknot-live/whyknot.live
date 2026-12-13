import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// Jay's read of the Boost control, 5 December 2026:
//   "Align Boost, comments and Visit website on one centre line. Move the note into a tooltip or
//    a 14px line with 4.5:1 contrast. Press feedback: small squash + 5% overshoot per jay-taste,
//    count rolls 30 to 31."
//
// These are source guards because every one of them builds and typechecks whatever the CSS says.
// The button's own behaviour (the count comes from the server) is held by boost.test.ts.

const components = new URL('../components/', import.meta.url);
const styles = new URL('../styles/components/', import.meta.url);

const button = readFileSync(new URL('BoostButton.astro', components), 'utf8');
const primitives = readFileSync(new URL('primitives.css', styles), 'utf8');

const rule = (source: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // [^{]* skips a rule's own selector text (including a :hover suffix) and [^}]* stops at its
    // closing brace, so a one-line rule and a block rule both read the same way.
    const match = source.match(new RegExp(`(?:^|\\n)${escaped}[^{]*\\{([^}]*)\\}`));
    assert.ok(match, `${selector} rule exists`);
    return match![1];
};

const keyframes = (source: string, name: string): string => {
    const match = source.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`));
    assert.ok(match, `@keyframes ${name} exists`);
    return match![1];
};

describe('Boost sits on the same line as its neighbours', () => {
    it('does not wrap the button in a box that makes it a column', () => {
        // The wrapper was a column, so its height was the button *plus* the note, and centring
        // that tall column put the button above the comments link and Visit website.
        assert.match(rule(primitives, '.boost'), /display:\s*contents/);
    });

    it('gives the note its own line under the row, where it overlaps nothing', () => {
        // As a flex item with basis 100% it drops to the next line. An absolutely positioned
        // tip would cover the facts row below it on a short screen.
        assert.match(rule(primitives, '.boost-note'), /flex-basis:\s*100%/);
    });

    it('centres the row it belongs to', () => {
        assert.match(rule(primitives, '.launch-actions'), /align-items:\s*center/);
    });
});

describe('the note is readable, not a whisper', () => {
    it('is 14px, not the 11.5px of --text-xs', () => {
        const note = rule(primitives, '.boost-note');
        assert.match(note, /font-size:\s*0\.875rem/);
        assert.strictEqual(/var\(--text-xs\)/.test(note), false, 'the xs size is what made it a whisper');
    });

    it('uses the muted text token, which clears 4.5:1 on the page surface', () => {
        // --color-text-muted is #486664 on #ffffff in the light theme: 6.2:1. A lighter token
        // (or the accent at small size) would not clear 4.5:1.
        assert.match(rule(primitives, '.boost-note'), /color:\s*var\(--color-text-muted\)/);
    });
});

describe('the press feels like a press', () => {
    it('squashes on press down', () => {
        assert.match(rule(primitives, '.boost-button:active'), /scale\(0\.9[0-9]*\)/);
    });

    it('settles back through one 5% overshoot, not a pop or a wobble', () => {
        const settle = keyframes(primitives, 'boost-settle');
        assert.match(settle, /scale\(1\.05\)/, 'the 5% overshoot Jay asked for');
        assert.match(settle, /scale\(1\);/, 'and it has to come back to rest');
        // One overshoot frame only: a second peak is the rubber band he ruled out.
        assert.strictEqual((settle.match(/scale\(1\.0[1-9]\)/g) ?? []).length, 1, 'overshoot once');
    });

    it('runs that settle in about 350 ms', () => {
        assert.match(rule(primitives, '.boost-button.is-settling'), /animation:[^;]*350ms/);
    });

    it('rolls the count instead of swapping a digit', () => {
        const roll = keyframes(primitives, 'boost-count-roll');
        assert.match(roll, /translateY/);
        assert.match(rule(primitives, '.boost-count.is-rolling'), /animation:[^;]*boost-count-roll/);
    });

    it('plays none of it for a reader who asked for less motion', () => {
        const block = primitives.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?boost-count[\s\S]*?)\n\}/);
        assert.ok(block, 'a reduced-motion block covering the boost animations');
        assert.match(block![1], /animation:\s*none/);
    });
});

describe('the motion is wired to the real events', () => {
    it('squash and settle follow the pointer, not the network', () => {
        // Press must answer immediately; waiting for the server before the squash would feel dead.
        assert.match(button, /pointerdown/);
        assert.match(button, /is-settling/);
    });

    it('rolls the count only when a served count is painted', () => {
        // The roll lives inside paint(), and paint() is only ever called with the server's number.
        const paintFn = button.match(/function paint\([\s\S]*?\n    \}/);
        assert.ok(paintFn, 'paint() exists');
        assert.match(paintFn![0], /is-rolling/);
        assert.match(button, /paint\(button, result\.votes, true\)/);
        assert.strictEqual(/paint\(button, (?!result\.votes)/.test(button), false, 'no invented count');
    });
});
