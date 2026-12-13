import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// REVERSE-ENGINEER §10 step 2 (11 Dec 2026): motion tokens + full vote anatomy (§6.2)
// + page-in 0.38s on page roots + list stagger 55ms. Timings are the reference spec's
// numbers (Nov CSS census); curves are tokenised as --ease-out-soft / --ease-bounce.
// Source guards, same pattern as boost-control.test.ts: every one of these builds and
// typechecks whatever the CSS says, so the source itself is the thing under test.

const root = new URL('../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), 'utf8');

const tokens = read('styles/tokens.css');
const primitives = read('styles/components/primitives.css');
const layoutCss = read('styles/components/layout.css');
const button = read('components/BoostButton.astro');
const layoutAstro = read('layouts/Layout.astro');

const rule = (source: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`));
    assert.ok(match, `${selector} rule exists`);
    return match![1];
};

const keyframes = (source: string, name: string): string => {
    const match = source.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`));
    assert.ok(match, `@keyframes ${name} exists`);
    return match![1];
};

const block = (source: string, header: RegExp, label: string): string => {
    const match = source.match(new RegExp(`${header.source} \\{([\\s\\S]*?)\\n\\}`));
    assert.ok(match, `${label} block exists`);
    return match![1];
};

describe('motion tokens (§10.2)', () => {
    it('adds --ease-out-soft beside the 120/200ms tokens', () => {
        assert.match(tokens, /--ease-out-soft:\s*cubic-bezier\(0\.2,\s*0\.8,\s*0\.2,\s*1\)/);
    });

    it('adds --ease-bounce with the §10.2 numbers', () => {
        assert.match(tokens, /--ease-bounce:\s*cubic-bezier\(0\.3,\s*1\.6,\s*0\.5,\s*1\)/);
    });

    it('leaves the existing transition tokens untouched', () => {
        assert.match(tokens, /--transition-fast:\s*120ms cubic-bezier\(0?\.4,\s*0,\s*0?\.2,\s*1\)/);
        assert.match(tokens, /--transition-base:\s*200ms cubic-bezier\(0?\.4,\s*0,\s*0?\.2,\s*1\)/);
    });
});

describe('vote anatomy (§6.2)', () => {
    const buttonMarkup = button.slice(button.indexOf('<button'), button.indexOf('</button>'));

    // Deliberate pin update (AUDIT-1213 M6-5, FIXES M8): the §6.2 vertical chip-over-count
    // oval is replaced by a horizontal pill (arrow + count) matching the other controls.
    // Markup order and reward layers are unchanged; only the layout direction moved.
    it('is a chip then an odometer count in one row, with reward layers', () => {
        assert.match(buttonMarkup, /class="boost-chip"/);
        assert.match(buttonMarkup, /class="boost-arrow"/);
        assert.match(buttonMarkup, /class="boost-count"[^>]*data-boost-count-wrap/);
        assert.match(buttonMarkup, /class="boost-count-inner" data-boost-count/);
        assert.match(buttonMarkup, /class="boost-shine"/);
        assert.match(buttonMarkup, /class="boost-ring"/);
        assert.match(buttonMarkup, /class="boost-plus"[^>]*>\s*\+1\s*</);
        assert.match(buttonMarkup, /class="boost-sparks"/);
        assert.strictEqual((buttonMarkup.match(/<i><\/i>/g) ?? []).length, 8, 'eight sparks');
    });

    it('drops the visible Boost word — the label carries the words', () => {
        assert.strictEqual(/>\s*Boost\s*</.test(buttonMarkup), false);
    });

    it('puts the real count in the label at SSR and in paint()', () => {
        assert.match(button, /aria-label=\{`Boost \$\{slug\}, \$\{boosts\.toLocaleString\('en-US'\)\} votes/);
        const paintFn = button.match(/^([ \t]*)function paint\([\s\S]*?\n\1\}/m);
        assert.ok(paintFn, 'paint() exists');
        assert.match(paintFn![0], /setAttribute\(\s*'aria-label'/);
        assert.match(
            paintFn![0],
            /setAttribute\(\s*'aria-label',\s*`Boost \$\{button\.dataset\.launch \?\? ''\}, \$\{votes\.toLocaleString\('en-US'\)\} votes/,
        );
    });

    it('keeps aria-pressed wired to the boosted state', () => {
        assert.match(buttonMarkup, /aria-pressed=\{boosted \? 'true' : 'false'\}/);
        const paintFn = button.match(/^([ \t]*)function paint\([\s\S]*?\n\1\}/m);
        assert.ok(paintFn, 'paint() exists');
        assert.match(paintFn![0], /setAttribute\('aria-pressed', boosted \? 'true' : 'false'\)/);
    });

    it('celebrates only on a created vote, never on a duplicate', () => {
        assert.match(button, /if \(result\.created\) celebrate\(button\);/);
        assert.strictEqual(
            (button.match(/celebrate\(button\)/g) ?? []).length,
            1,
            'exactly one celebrate(button) call site',
        );
    });

    it('rolls down and drops the arrow only on a served decrease — no fake un-vote', () => {
        assert.match(button, /is-dropping/);
        assert.match(button, /is-unvoting/);
        const paintFn = button.match(/function paint\([\s\S]*?\n    \}/);
        assert.ok(paintFn, 'paint() exists');
        assert.match(paintFn![0], /if \(direction < 0\) \{[\s\S]*?classList\.add\('is-unvoting'\)/);
        assert.strictEqual(/method:\s*'DELETE'/.test(button), false, 'no un-vote request exists to fake');
        assert.strictEqual(/\)\s*-\s*1/.test(button), false, 'no local decrement anywhere');
    });
});

describe('vote beats (§6.2 timings)', () => {
    // Deliberate pin update (AUDIT-1213 M6-5): row anatomy at pill height replaces the
    // column anatomy (min-height 4.125rem) this pin held from §6.2.
    it('keeps the pill on this CTA only, horizontal anatomy at reference size', () => {
        const btn = rule(primitives, '.boost-button');
        assert.match(btn, /flex-direction:\s*row/);
        assert.match(btn, /min-width:\s*3\.5rem/);
        assert.match(btn, /min-height:\s*2\.75rem/);
        assert.match(btn, /border-radius:\s*var\(--radius-full\)/);
        assert.match(btn, /position:\s*relative/);
    });

    it('uses the live button transition: transform .24s spring, colour .22s, shadow .26s', () => {
        const btn = rule(primitives, '.boost-button');
        assert.match(btn, /transition:[^;]*transform 0\.24s cubic-bezier\(0\.3,\s*1\.4,\s*0\.5,\s*1\)/);
        assert.match(btn, /background-color 0\.22s/);
        assert.match(btn, /box-shadow 0\.26s/);
    });

    it('hover rises −2px, chip scales 1.08 with accent wash + inset highlight, arrow −1.5px', () => {
        const hover = block(primitives, /@media \(hover:\s*hover\)/, 'hover:hover');
        assert.match(rule(hover, '.boost-button:hover'), /translateY\(-2px\)/);
        const chip = rule(hover, '.boost-button:hover .boost-chip');
        assert.match(chip, /scale\(1\.08\)/);
        assert.match(chip, /var\(--color-accent-400\)/);
        assert.match(chip, /inset 0 1px/);
        assert.match(rule(hover, '.boost-button:hover .boost-arrow'), /translateY\(-1\.5px\)/);
    });

    it('presses to scale(0.9) exactly, settle starts there', () => {
        assert.match(rule(primitives, '.boost-button:active'), /transform:\s*scale\(0\.9\);/);
        assert.match(keyframes(primitives, 'boost-settle'), /0%\s*\{\s*transform:\s*scale\(0\.9\)/);
    });

    it('arrow flick: 460ms, up 7px at 1.15, back through +1px', () => {
        assert.match(
            rule(primitives, '.boost-button.is-celebrating .boost-arrow'),
            /animation:[^;]*boost-arrow-flick 460ms cubic-bezier\(0\.3,\s*1\.5,\s*0\.5,\s*1\)/,
        );
        const flick = keyframes(primitives, 'boost-arrow-flick');
        assert.match(flick, /translateY\(-7px\) scale\(1\.15\)/);
        assert.match(flick, /translateY\(1px\)/);
    });

    it('chip wobble: 460ms on --ease-bounce, .7/−8° → 1.18/4° → 1', () => {
        assert.match(
            rule(primitives, '.boost-button.is-celebrating .boost-chip'),
            /animation:[^;]*boost-chip-wobble 460ms var\(--ease-bounce\)/,
        );
        const wobble = keyframes(primitives, 'boost-chip-wobble');
        assert.match(wobble, /scale\(0?\.7\) rotate\(-8deg\)/);
        assert.match(wobble, /scale\(1\.18\) rotate\(4deg\)/);
    });

    it('odometer: 1.2em overflow-hidden viewport, mono tabular count, roll 280ms from 100%', () => {
        const viewport = rule(primitives, '.boost-count');
        assert.match(viewport, /height:\s*1\.2em/);
        assert.match(viewport, /overflow:\s*hidden/);
        assert.match(viewport, /font-family:\s*var\(--font-mono\)/);
        assert.match(viewport, /font-variant-numeric:\s*tabular-nums/);
        assert.match(
            rule(primitives, '.boost-count.is-rolling .boost-count-inner'),
            /animation:[^;]*boost-count-roll 280ms var\(--ease-out-soft\)/,
        );
        assert.match(keyframes(primitives, 'boost-count-roll'), /from\s*\{\s*transform:\s*translateY\(100%\)/);
    });

    it('count drop (un-vote mirror): 280ms from −100%', () => {
        assert.match(
            rule(primitives, '.boost-count.is-dropping .boost-count-inner'),
            /animation:[^;]*boost-count-drop 280ms var\(--ease-out-soft\)/,
        );
        assert.match(keyframes(primitives, 'boost-count-drop'), /from\s*\{\s*transform:\s*translateY\(-100%\)/);
    });

    it('arrow drop (un-vote mirror): 320ms, down 7px', () => {
        assert.match(
            rule(primitives, '.boost-button.is-unvoting .boost-arrow'),
            /animation:[^;]*boost-arrow-drop 320ms cubic-bezier\(0\.3,\s*1\.4,\s*0\.5,\s*1\)/,
        );
        assert.match(keyframes(primitives, 'boost-arrow-drop'), /translateY\(7px\)/);
    });

    it('"+1" floats 780ms, rising to −26px and fading', () => {
        assert.match(
            rule(primitives, '.boost-button.is-celebrating .boost-plus'),
            /animation:[^;]*boost-vote-plus 780ms var\(--ease-out-soft\)/,
        );
        assert.match(keyframes(primitives, 'boost-vote-plus'), /translateY\(-26px\)/);
    });

    it('sparks fly radially 620ms on a per-spark --a angle', () => {
        assert.match(
            rule(primitives, '.boost-button.is-celebrating .boost-sparks i'),
            /animation:[^;]*boost-spark 620ms var\(--ease-out-soft\)/,
        );
        const spark = keyframes(primitives, 'boost-spark');
        assert.match(rule(primitives, '.boost-sparks i'), /background:\s*var\(--color-accent-700\)/);
        assert.match(spark, /rotate\(var\(--a\)\)/);
        assert.match(spark, /translateY\(-34px\) scale\(0?\.3\)/);
        assert.match(primitives, /\.boost-sparks i:nth-child\(1\)\s*\{\s*--a:\s*0deg;\s*\}/);
        assert.match(primitives, /\.boost-sparks i:nth-child\(5\)\s*\{\s*--a:\s*180deg;\s*\}/);
        assert.match(primitives, /--a:\s*315deg/);
    });

    it('burst ring scales to 1.45 and fades in 520ms', () => {
        assert.match(
            rule(primitives, '.boost-button.is-celebrating .boost-ring'),
            /animation:[^;]*boost-ring 520ms var\(--ease-out-soft\)/,
        );
        assert.match(keyframes(primitives, 'boost-ring'), /scale\(1\.45\)/);
    });

    it('idle shine sweeps the chip on a 5.5s loop with pause', () => {
        assert.match(rule(primitives, '.boost-shine'), /animation:[^;]*boost-shine 5\.5s[^;]*infinite/);
        const shine = keyframes(primitives, 'boost-shine');
        assert.match(shine, /translateX\(-140%\) skewX\(-12deg\)/);
        assert.match(shine, /translateX\(260%\) skewX\(-12deg\)/);
    });

    it('reward layers never block a re-click', () => {
        for (const sel of ['.boost-ring', '.boost-plus', '.boost-sparks']) {
            assert.match(rule(primitives, sel), /pointer-events:\s*none/, sel);
        }
    });
});

describe('page-in and stagger (§6.1)', () => {
    it('page root mounts .page-in at 0.38s ease-out-soft', () => {
        assert.match(layoutAstro, /class="site-main page-in"/);
        assert.match(rule(layoutCss, '.page-in'), /animation:[^;]*page-in 0\.38s var\(--ease-out-soft\) backwards/);
        const enter = keyframes(layoutCss, 'page-in');
        assert.match(enter, /opacity:\s*0/);
        assert.match(enter, /translateY\(8px\)/);
    });

    it('board rows stagger 0.52s with delay --i × 55ms', () => {
        // The reduced-motion block also lists .launch-rows > * (animation: none); the
        // stagger rule is the match whose body carries stagger-in.
        const all = [...primitives.matchAll(/(?:^|\n)[ \t]*\.launch-rows > \*[^{]*\{([^}]*)\}/g)].map((m) => m[1]);
        const rows = all.find((body) => body.includes('stagger-in')) ?? '';
        assert.ok(rows, '.launch-rows > * stagger rule exists');
        assert.match(rows, /animation:[^;]*stagger-in 0\.52s var\(--ease-out-soft\) backwards/);
        assert.match(rows, /animation-delay:\s*calc\(var\(--i,\s*0\) \* 55ms\)/);
        // nth-child(1) rung: no --i rule by design — the calc(var(--i, 0) * 55ms) fallback
        // above gives row 1 a 0ms delay; nth-child(2) is the first explicit rung.
        assert.strictEqual(
            /\.launch-rows > :nth-child\(1\) \{/.test(primitives),
            false,
            'nth-child(1) has no --i rung (0ms via var(--i, 0) fallback)',
        );
        assert.match(primitives, /nth-child\(2\)[^{]*\{\s*--i:\s*1;/);
        assert.match(primitives, /nth-child\(20\)[^{]*\{\s*--i:\s*19/);
        assert.match(keyframes(primitives, 'stagger-in'), /translateY\(8px\)/);
    });
});

describe('reduced motion kills every new family', () => {
    it('primitives: celebrations, shine, rolls, drops and stagger all stop', () => {
        const reduced = block(primitives, /@media \(prefers-reduced-motion: reduce\)/, 'reduced-motion');
        for (const needle of [
            'is-celebrating',
            'boost-shine',
            'is-dropping',
            'is-unvoting',
            'launch-rows',
            'is-rolling',
            'is-settling',
        ]) {
            assert.ok(reduced.includes(needle), `reduced block covers ${needle}`);
        }
        assert.match(reduced, /animation:\s*none/);
    });

    it('neutralises hover chip/arrow transforms under reduced motion (M1)', () => {
        const reduced = block(primitives, /@media \(prefers-reduced-motion: reduce\)/, 'reduced-motion');
        assert.match(rule(reduced, '.boost-button:hover .boost-chip'), /transform:\s*none/);
        assert.match(rule(reduced, '.boost-button:hover .boost-arrow'), /transform:\s*none/);
    });

    it('layout: page-in stops', () => {
        const reduced = block(layoutCss, /@media \(prefers-reduced-motion: reduce\)/, 'reduced-motion (layout)');
        assert.ok(reduced.includes('.page-in'), 'reduced block covers .page-in');
        assert.match(reduced, /animation:\s*none/);
    });
});
