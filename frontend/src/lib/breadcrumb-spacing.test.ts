/**
 * FSA-01b: a breadcrumb directly above a card must not sit flush on the card's
 * border. The sibling spacing rule existed only for `.section-header`; pages
 * that follow breadcrumbs with a bare `.card` (launch-status, edit) got zero
 * separation and the mono glyphs visually clipped on the border (walk frames
 * 04/05/06). Source guard, house pattern.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');

const hasCardClearance = (source: string) =>
    /\.breadcrumbs \+ \.card\s*\{[^}]*margin-top:\s*var\(--space-4\)/.test(source);

describe('FSA-01b: breadcrumb clears a following card', () => {
    it('pins the sibling margin rule beside the section-header rule', () => {
        assert.strictEqual(hasCardClearance(css), true, '.breadcrumbs + .card carries margin-top var(--space-4)');
    });

    it('negative control: the section-header-only rule fails the same check', () => {
        const fixture = '.breadcrumbs + .section-header { margin-top: var(--space-4); }';
        assert.strictEqual(hasCardClearance(fixture), false, 'a header-only sibling rule must not pass for cards');
    });
});
