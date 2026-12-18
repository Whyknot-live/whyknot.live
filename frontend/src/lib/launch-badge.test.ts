import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isNewBadgeFresh, shownBadgeFor } from './launch-badge';

// AUDIT-1213 M3: the 'New' badge is windowed to the current ISO week
// (Monday 00:00 UTC inclusive to now — the Week board's clock,
// launch-boards.ts CLOCKS.week). Rows from static/promoted sources carry a
// stored 'New' badge forever; the render mapping must stop showing it once
// the week rolls, and must never default-on without date evidence.
const now = new Date('2026-12-03T12:00:00Z'); // Thu; this week's Monday is 2026-11-30

describe('isNewBadgeFresh', () => {
    it('is inclusive at this Monday 00:00 UTC and exclusive before it', () => {
        assert.strictEqual(isNewBadgeFresh(new Date('2026-11-30T00:00:00.000Z'), now), true);
        assert.strictEqual(isNewBadgeFresh(new Date('2026-11-29T23:59:59.999Z'), now), false);
        assert.strictEqual(isNewBadgeFresh(new Date('2026-11-29T00:00:00.000Z'), now), false);
    });

    it('covers this week up to now, and nothing after now', () => {
        assert.strictEqual(isNewBadgeFresh(now, now), true);
        assert.strictEqual(isNewBadgeFresh('2026-12-02T10:00:00.000Z', now), true);
        assert.strictEqual(isNewBadgeFresh('2026-12-03T12:00:01.000Z', now), false);
        assert.strictEqual(isNewBadgeFresh('2026-12-04T00:00:00.000Z', now), false);
    });

    // Negative control: no date evidence, no badge — never default-on.
    it('is false for missing or invalid dates', () => {
        assert.strictEqual(isNewBadgeFresh(null, now), false);
        assert.strictEqual(isNewBadgeFresh(undefined, now), false);
        assert.strictEqual(isNewBadgeFresh('not-a-date', now), false);
        assert.strictEqual(isNewBadgeFresh(new Date('not-a-date'), now), false);
    });
});

describe('shownBadgeFor with the New window', () => {
    const row = (
        badge: 'New' | 'Screened' | 'Verified' | "Editor's Pick" | null,
        publishedAt: string,
        sponsored = false,
    ) => ({
        badge,
        sponsored,
        publishedAt: new Date(publishedAt),
    });

    it('shows New inside the window and nothing outside it', () => {
        assert.strictEqual(shownBadgeFor(row('New', '2026-12-01T00:00:00.000Z'), now), 'New');
        assert.strictEqual(shownBadgeFor(row('New', '2026-11-30T00:00:00.000Z'), now), 'New');
        assert.strictEqual(shownBadgeFor(row('New', '2026-11-29T23:59:59.999Z'), now), null);
        assert.strictEqual(shownBadgeFor(row('New', '2026-03-16T00:00:00.000Z'), now), null);
    });

    it('windows only New: older Screened/Verified/Editor rows keep their badge', () => {
        assert.strictEqual(shownBadgeFor(row('Screened', '2026-03-16T00:00:00.000Z'), now), 'Screened');
        assert.strictEqual(shownBadgeFor(row('Verified', '2026-03-16T00:00:00.000Z'), now), 'Verified');
        assert.strictEqual(shownBadgeFor(row("Editor's Pick", '2026-03-16T00:00:00.000Z'), now), "Editor's Pick");
    });

    it('keeps Sponsored outranking a stale New, and a null badge null', () => {
        assert.strictEqual(shownBadgeFor(row('New', '2026-03-16T00:00:00.000Z', true), now), 'Sponsored');
        assert.strictEqual(shownBadgeFor(row(null, '2026-12-01T00:00:00.000Z'), now), null);
    });
});
