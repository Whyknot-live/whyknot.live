import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { subscribeConflictMessage, subscribeSuccessMessage } from './newsletter-subscribe';

describe('subscribeSuccessMessage', () => {
    it('asks for the inbox only when a confirmation email left', () => {
        assert.match(subscribeSuccessMessage(true), /inbox/);
    });

    // Negative control: no mail must never read as "check your inbox", and it must not send the
    // reader back to a form whose first answer was not a delivery.
    it('says the mail did not go, without promising a retry that sends nothing', () => {
        const copy = subscribeSuccessMessage(false);
        assert.doesNotMatch(copy, /inbox/i);
        assert.doesNotMatch(copy, /try again/i);
        assert.match(copy, /not active/i);
    });
});

// FSA-05b: the winning display rule is waitlist.css `.form-success{display:none}`
// gated on `.show` (bundle order tokens -> forms -> waitlist). show() must add
// the class (Waitlist.astro pattern) or the note computes display:none forever
// even with hidden removed — proved by browser probe in the walk unit.
describe('subscribe notes actually paint (FSA-05b)', () => {
    const component = readFileSync(new URL('../components/NewsletterSubscribe.astro', import.meta.url), 'utf8');
    const showBody = component.slice(component.indexOf('const show ='), component.indexOf('const hide ='));
    const hideBody = component.slice(component.indexOf('const hide ='), component.indexOf('const setBusy ='));

    it('show() adds the .show class the winning CSS gate requires', () => {
        assert.match(showBody, /classList\.add\('show'\)/);
        assert.match(showBody, /hidden = false/);
    });

    it('hide() removes .show again, so hidden semantics stay intact', () => {
        assert.match(hideBody, /classList\.remove\('show'\)/);
        assert.match(hideBody, /hidden = true/);
    });

    it('negative control: the pre-fix show() (hidden flip only) fails the .show pin', () => {
        const fixture = `const show = (el, message) => { if (el) { el.textContent = message; el.hidden = false } }`;
        assert.doesNotMatch(fixture, /classList\.add\('show'\)/);
    });
});

// FSA-05c: a 409 covers confirmed AND unsubscribed rows, and the store is left
// untouched either way. The route now names the row status in the 409 body, so
// the copy branches: confirmed keeps the already-on-the-list sentence, while an
// unsubscribed row must never be told it is on the list. When the route could
// not look the row up, the neutral stored-address copy stands (FSA-05b).
// Deliberate pin change: the FSA-05b pin forbade /already on the list/ in the
// component outright; that literal now lives only in the confirmed branch of
// the helper, pinned below together with its unsubscribed negative control.
describe('the 409 copy distinguishes confirmed from unsubscribed rows (FSA-05c)', () => {
    const component = readFileSync(new URL('../components/NewsletterSubscribe.astro', import.meta.url), 'utf8');

    it('keeps the already-on-the-list copy for a confirmed row', () => {
        assert.match(subscribeConflictMessage('confirmed'), /already on the list/);
    });

    it('tells an unsubscribed row it is not on the list, with the rejoin path', () => {
        const copy = subscribeConflictMessage('unsubscribed');
        assert.doesNotMatch(copy, /already on the list/);
        assert.match(copy, /not on the list/);
        assert.match(copy, /unsubscribed/);
        assert.match(copy, /hello@whyknot\.live/);
    });

    it('falls back to the neutral stored-address copy when no status is known', () => {
        for (const status of [undefined, null, 'pending', 'bogus']) {
            const copy = subscribeConflictMessage(status);
            assert.doesNotMatch(copy, /already on the list/);
            assert.match(copy, /already stored/);
        }
    });

    it('wires the 409 branch through the helper instead of hardcoding copy', () => {
        assert.match(component, /subscribeConflictMessage/);
        assert.doesNotMatch(component, /already on the list\./);
    });

    // Negative control: the pre-FSA-05c handler set one sentence for every 409.
    it('negative control: the old always-on-the-list handler fails the unsubscribed pin', () => {
        const fixture = `show(success, 'That address is already on the list.')`;
        assert.match(fixture, /already on the list/);
        assert.doesNotMatch(fixture, /not on the list/);
    });
});
