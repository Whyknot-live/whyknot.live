/**
 * The sponsor page's ?spot= preselect is auth-first (ruling #9): the slot is
 * preselected from the URL only when this browser holds a maker session, and
 * the order POST carries that session's token — backend `POST /sponsor/order`
 * additionally verifies the session matches the sponsored launch's owner, so
 * preselect alone never attributes a claim. Anonymous visitors keep the honest
 * closed-checkout page exactly as built. Source guards, house pattern.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../pages/sponsor/index.astro', import.meta.url), 'utf8');
const primitives = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');

/**
 * True only when the source reads ?spot=, validates it against the two real
 * slot ids, AND gates the preselect on a maker session being present.
 */
const hasGatedPreselect = (source: string): boolean =>
    /URLSearchParams\(window\.location\.search\)/.test(source) &&
    source.includes("get('spot')") &&
    /spotParam === 'launch-boost'/.test(source) &&
    /spotParam === 'newsletter'/.test(source) &&
    /readAnyMakerSession\(\)/.test(source);

describe('sponsor ?spot= preselect is session-gated', () => {
    it('reads ?spot=, validates it, and preselects only with a maker session present', () => {
        assert.strictEqual(hasGatedPreselect(page), true);
        // The gate is real: the session check wraps the preselect branch.
        assert.match(page, /readAnyMakerSession\(\)/);
        assert.match(page, /chooseDateOption\(\s*slotSel,\s*spotParam/);
    });

    it('sends the maker session token on the order POST (backend enforces the owner match)', () => {
        assert.match(page, /readAnyMakerSession\(\)/);
        assert.match(page, /Authorization: `Bearer \$\{makerSession\.token\}`/);
    });

    it('keeps the closed-checkout honesty untouched: switch-driven availability, no open claim', () => {
        assert.match(page, /data-checkout-available=\{String\(checkoutOpen\)\}/);
        assert.match(page, /Checkout opens at launch/);
        assert.match(page, /<fieldset disabled=\{!checkoutOpen\}/);
    });

    it('negative control: reading ?spot= with no session gate fails the same check', () => {
        const fixture = [
            "const spotParam = new URLSearchParams(window.location.search).get('spot')",
            "if (spotParam === 'launch-boost' || spotParam === 'newsletter') chooseDateOption(slotSel, spotParam, spotParam)",
        ].join('\n');
        assert.strictEqual(hasGatedPreselect(fixture), false, 'an ungated preselect must not pass');
        assert.strictEqual(hasGatedPreselect(page), true, 'the real page separates itself from the fixture');
    });

    it('negative control: a session read with no spot validation fails the same check', () => {
        const fixture = [
            "const spotParam = new URLSearchParams(window.location.search).get('spot')",
            'if (readAnyMakerSession()) chooseDateOption(slotSel, spotParam, spotParam)',
        ].join('\n');
        assert.strictEqual(hasGatedPreselect(fixture), false);
    });
});

describe('sponsor form layout (J-11/J-12/J-16)', () => {
    it('the Slot/Date pair is the sponsor-slot-row class, not an inline 1fr 1fr grid', () => {
        assert.match(page, /class="sponsor-slot-row"/);
        assert.doesNotMatch(page, /grid-template-columns: 1fr 1fr/, 'the clipping inline grid is gone');
    });

    it('stacks to one minmax(0,1fr) column under 640px so the card cannot clip at 390 (J-11)', () => {
        assert.match(
            primitives,
            /@media \(max-width: 640px\) \{\s*\.sponsor-slot-row \{[^}]*grid-template-columns: minmax\(0, 1fr\)/,
        );
    });

    it('desktop pairs hug their controls on max-content columns with a 24px column gap (J-16)', () => {
        assert.match(primitives, /\.sponsor-slot-row \{[^}]*grid-template-columns: max-content max-content/);
        assert.match(primitives, /\.sponsor-slot-row \{[^}]*column-gap: var\(--space-6\)/);
    });

    it('the select value cannot wrap into misalignment and the button cannot force overflow (J-12)', () => {
        assert.match(primitives, /\.sponsor-slot-row \.wk-select-btn \{[^}]*min-width: 0/);
        assert.match(primitives, /\.sponsor-slot-row \.wk-select-btn \[data-select-value\] \{[^}]*white-space: nowrap/);
    });

    it('negative control: the old inline 1fr 1fr fixture fails the stacking checks', () => {
        const fixture =
            '<div style="display: grid; gap: var(--space-3); grid-template-columns: 1fr 1fr;"><div>Slot</div><div>Date</div></div>';
        assert.doesNotMatch(fixture, /class="sponsor-slot-row"/);
        assert.strictEqual(/@media \(max-width: 640px\)/.test(fixture), false);
        assert.strictEqual(/grid-template-columns: max-content/.test(fixture), false);
    });
});

describe('sponsor submit affordance is honest in empty/error states (J-20)', () => {
    /**
     * True only when the submit button's disabled state is DERIVED from the
     * chosen date (synced in setDateOptions and after submit restores), so
     * no-dates / availability-error states cannot look bookable.
     */
    const hasHonestSubmitSync = (source: string): boolean =>
        /function syncSubmitDisabled\(\)/.test(source) &&
        /submitBtn\.disabled = !hasDate/.test(source) &&
        !/btn\.disabled = false/.test(source);

    it('derives submit disabled from the chosen date and never blanket re-enables it', () => {
        assert.strictEqual(hasHonestSubmitSync(page), true);
        // Round-2 deliberate update: hasDate is now `let` (downgraded to false
        // when the chosen option is disabled — all-taken state, review finding 1).
        assert.match(page, /let hasDate = \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(getDateValue\(\)\)/);
    });

    it('negative control: the pre-fix enabled-looking submit fails the same check', () => {
        const fixture = [
            "setDateOptions([{ value: '', label: 'No dates available', disabled: true }])",
            'btn.disabled = false; btn.textContent = orig;',
        ].join('\n');
        assert.strictEqual(hasHonestSubmitSync(fixture), false);
    });

    // Review finding 1 (all-dates-taken): setDateOptions falls back to items[0]
    // when every date is taken — a disabled option whose value is still a date
    // string. Format-only predicate passes it; the sync must require an
    // ENABLED chosen option in both render paths (wk-select aria-disabled and
    // native option.disabled).
    const syncScope = () => {
        const start = page.indexOf('function syncSubmitDisabled');
        const end = page.indexOf('function chooseDateOption', start);
        return start > -1 && end > start ? page.slice(start, end) : '';
    };

    it('requires an enabled chosen option, not just a date-shaped value (all-taken)', () => {
        const scope = syncScope();
        assert.ok(scope.length > 0, 'syncSubmitDisabled scope found');
        assert.match(scope, /aria-disabled/, 'wk-select path reads the chosen option aria-disabled');
        assert.match(scope, /selectedOptions/, 'native path reads the chosen option disabled state');
    });

    it('syncs once at init before the first refresh (no enabled-looking window)', () => {
        assert.match(page, /syncSubmitDisabled\(\);\s*\n\s*refreshAvailability\(preselectedSpot/);
    });

    it('negative control: the format-only predicate fails the enabled-option check', () => {
        const fixture = `function syncSubmitDisabled() {
        if (!submitBtn) return;
        const hasDate = /^\\d{4}-\\d{2}-\\d{2}$/.test(getDateValue());
        submitBtn.disabled = !hasDate;
    }`;
        const scope = fixture.slice(fixture.indexOf('function syncSubmitDisabled'));
        assert.doesNotMatch(scope, /aria-disabled/);
        assert.doesNotMatch(scope, /selectedOptions/);
    });
});

// GOAL-06 round 2: the backend's not_eligible refusal must paint the page's own
// listed+screened sentence, never the raw code. Unknown codes still fall through
// to the honest generic throw (existing behavior, pinned by the NC below).
describe('sponsor order error copy: not_eligible maps to the page sentence (GOAL-06 r2)', () => {
    const page = readFileSync(new URL('../pages/sponsor/index.astro', import.meta.url), 'utf8');

    it('maps not_eligible to the existing listed+screened sentence verbatim', () => {
        assert.match(
            page,
            /data\.error === 'not_eligible'[\s\S]{0,200}Listed \+ screened launches only\./,
            'not_eligible maps to the on-page eligibility sentence',
        );
        assert.match(
            page,
            /Slots open once screening passes\./,
            'the mapped sentence is the page copy, not a paraphrase',
        );
    });

    it('the generic fallthrough still exists for unknown codes (honest, unchanged)', () => {
        assert.match(page, /throw new Error\(data\.error \?\? 'Order failed'\)/);
    });

    it('negative control: the pre-fix mapping table fails the not_eligible pin', () => {
        const fixture = `if (data.error === 'slot_taken') throw new Error('That date just sold.');\nthrow new Error(data.error ?? 'Order failed');`;
        assert.doesNotMatch(fixture, /not_eligible/);
    });
});
