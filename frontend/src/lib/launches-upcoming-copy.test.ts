/**
 * Guards the copy on /launches/upcoming's empty state (book row T-074, 5 Dec 2026).
 *
 * The empty state carried the note "the calendar is clear: your launch could be
 * next." This page reads one thing: the launches store, filtered by `isUpcoming`
 * (lib/launch-events.ts:52-55) to the rows whose scheduled/published moment is
 * after now. An empty list therefore means only that no launch in the store is
 * dated in the future — it says nothing about the editorial queue or the whole
 * calendar, and it cannot promise the reader the next slot. EmptyState renders
 * `note` (components/EmptyState.astro:38), so the claim was on the page exactly
 * when the page had least to back it. This reads the page from disk: wording and
 * placement are what no browser check sees.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../pages/launches/upcoming.astro', import.meta.url), 'utf8');
const emptyState = readFileSync(new URL('../components/EmptyState.astro', import.meta.url), 'utf8');

// The old note exactly as it rendered, kept here as the detector's negative control.
const OLD_PROP = 'note="the calendar is clear: your launch could be next."';
// "is clear" / "your move" claims: the family that claims knowledge of a queue
// this page never reads, or promises an outcome to the reader's own launch.
const CLAIM = /(calendar|runway|board|queue) is clear|your launch could be next|your move,? makers?/i;
// The one line the empty state can prove, because it is the body of the state
// that renders only when the filtered list is empty.
const TRUE_LINE = 'No upcoming launches are scheduled right now. Makers can queue one for editorial review.';

const emptyStart = page.indexOf('<EmptyState');
const emptyEnd = page.indexOf('/>', emptyStart);
const emptyProps = emptyStart === -1 ? null : page.slice(emptyStart, emptyEnd);

describe('the upcoming launches empty state', () => {
    it('never claims the calendar is clear or promises the next slot', () => {
        assert.doesNotMatch(page, CLAIM, 'an empty upcoming list says nothing about the queue or the calendar');
        assert.ok(!page.includes(OLD_PROP), 'the removed note must not come back');
    });

    it('keeps the one true line in the empty state', () => {
        assert.ok(emptyProps !== null, 'the empty state moved: re-check where the copy renders');
        assert.ok(emptyProps.includes(TRUE_LINE), 'the empty-state body is missing or left its branch');
    });

    it('still renders a note, so this guard sees what the reader sees', () => {
        assert.match(emptyState, /\{note && <p class="hand-note">\{note\}<\/p>\}/);
    });

    it('catches the old string it was written for (negative control)', () => {
        assert.match(OLD_PROP, CLAIM, 'the detector stopped catching the note this guard exists to ban');
    });
});
