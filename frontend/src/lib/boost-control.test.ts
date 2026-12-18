import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractBlock, extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';

// Jay's read of the Boost control, 5 December 2026:
//   "Align Boost, comments and Visit website on one centre line. Move the note into a tooltip or
//    a 14px line with 4.5:1 contrast. Press feedback: small squash + 5% overshoot per jay-taste,
//    count rolls 30 to 31."
//
// These are source guards because every one of them builds and typechecks whatever the CSS says.
// The button's own behaviour (the count comes from the server) is held by boost.test.ts.

const button = readSource(import.meta.url, '../components/BoostButton.astro');
const primitives = readSource(import.meta.url, '../styles/components/primitives.css');

const ruleOf = (source: string, selector: string): string | null => {
    const clean = stripCssComments(source);
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blocks = extractCssRuleBlocks(clean, new RegExp(`^${escaped}(?:\\s|,|$|:[a-z-]+)`));
    return blocks[0] ?? null;
};

const keyframesOf = (source: string, name: string): string | null => {
    const clean = stripCssComments(source);
    return extractBlock(clean, new RegExp(`@keyframes\\s+${name}\\b`));
};

const hasAlignedBoostRow = (cssSrc: string): boolean => {
    const boost = ruleOf(cssSrc, '.boost');
    const note = ruleOf(cssSrc, '.boost-note');
    const actions = ruleOf(cssSrc, '.launch-actions');
    if (!boost || !note || !actions) return false;
    return (
        /display:\s*contents/.test(boost) && /flex-basis:\s*100%/.test(note) && /align-items:\s*center/.test(actions)
    );
};

const hasReadableBoostNote = (cssSrc: string): boolean => {
    const note = ruleOf(cssSrc, '.boost-note');
    if (!note) return false;
    return (
        /font-size:\s*0\.875rem/.test(note) &&
        !/var\(--text-xs\)/.test(note) &&
        /color:\s*var\(--color-text-muted\)/.test(note)
    );
};

const hasHonestPressMotion = (cssSrc: string): boolean => {
    const clean = stripCssComments(cssSrc);
    const active = ruleOf(clean, '.boost-button:active');
    const settle = keyframesOf(clean, 'boost-settle');
    const settling = ruleOf(clean, '.boost-button.is-settling');
    const roll = keyframesOf(clean, 'boost-count-roll');
    const rolling = ruleOf(clean, '.boost-count.is-rolling');
    const reduced = extractCssRuleBlocks(clean, /^@media \(prefers-reduced-motion: reduce\)/).find((b) =>
        b.includes('boost-count'),
    );
    if (!active || !settle || !settling || !roll || !rolling || !reduced) return false;
    return (
        /scale\(0\.9[0-9]*\)/.test(active) &&
        /scale\(1\.05\)/.test(settle) &&
        /scale\(1\);/.test(settle) &&
        (settle.match(/scale\(1\.0[1-9]\)/g) ?? []).length === 1 &&
        /animation:[^;]*350ms/.test(settling) &&
        /translateY/.test(roll) &&
        /animation:[^;]*boost-count-roll/.test(rolling) &&
        /animation:\s*none/.test(reduced)
    );
};

const wiresBoostMotionToRealEvents = (buttonSrc: string): boolean => {
    const clean = stripAstroComments(buttonSrc);
    const paintFn = extractBlock(clean, /function paint\s*\(/);
    if (!paintFn) return false;
    return (
        /pointerdown/.test(clean) &&
        /is-settling/.test(clean) &&
        /is-rolling/.test(paintFn) &&
        /paint\(button, result\.votes, true\)/.test(clean) &&
        !/paint\(button, (?!result\.votes)/.test(clean)
    );
};

describe('Boost sits on the same line as its neighbours', () => {
    it('aligns Boost with its neighbours and gives the note its own row', () => {
        assert.strictEqual(hasAlignedBoostRow(primitives), true);
    });

    it('negative control: wrapping .boost as display:flex fails the alignment guard', () => {
        assert.strictEqual(hasAlignedBoostRow(primitives.replace(/display:\s*contents/g, 'display: flex')), false);
    });
});

describe('the note is readable, not a whisper', () => {
    it('is 14px with --color-text-muted contrast', () => {
        assert.strictEqual(hasReadableBoostNote(primitives), true);
    });

    it('negative control: shrinking .boost-note back to --text-xs fails the readability guard', () => {
        assert.strictEqual(
            hasReadableBoostNote('.boost-note { font-size: var(--text-xs); color: var(--color-text-muted); }'),
            false,
        );
    });
});

describe('the press feels like a press', () => {
    it('squashes, settles with one 5% overshoot, rolls the count, and respects reduced motion', () => {
        assert.strictEqual(hasHonestPressMotion(primitives), true);
    });

    it('negative control: a double-overshoot wobble fails the motion guard', () => {
        const wobble = primitives.replace('scale(1.05)', 'scale(1.05) scale(1.02)');
        assert.strictEqual(hasHonestPressMotion(wobble), false);
    });
});

describe('the motion is wired to the real events', () => {
    it('wires pointerdown settle and rolls count only from result.votes', () => {
        assert.strictEqual(wiresBoostMotionToRealEvents(button), true);
    });

    it('negative control: painting an invented count fails the wiring guard', () => {
        assert.strictEqual(
            wiresBoostMotionToRealEvents(
                button.replace('paint(button, result.votes, true)', 'paint(button, count + 1, true)'),
            ),
            false,
        );
    });
});
