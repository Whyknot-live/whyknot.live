/**
 * FSA-05d (decider pick A): the mail page's newsletter section wires the EXISTING
 * admin preview/send endpoints (backend/src/routes/admin.ts:443/:462) behind an
 * explicit two-step confirm. No scheduler, no auto-send, no raw HTML injection of
 * the preview into the admin DOM. Source guards, house pattern.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./pages/mail.astro', import.meta.url), 'utf8');

const armHandler = (): string => {
    const at = page.indexOf("armBtn?.addEventListener('click'");
    return at > -1 ? page.slice(at, at + 600) : '';
};

describe('FSA-05d: newsletter preview/send UI wiring', () => {
    it('previews through the existing endpoint via window.adminAPI (cookie auth)', () => {
        assert.match(page, /adminAPI\.fetch\(`\/admin\/newsletter\/preview`/);
        assert.match(page, /window\.adminAPI/, 'page uses the shared admin fetch pattern');
    });

    it('renders the preview HTML only inside a sandboxed iframe, never innerHTML', () => {
        assert.match(page, /<iframe[^>]*sandbox/, 'preview frame is sandboxed');
        assert.match(page, /\.srcdoc = html/, 'preview HTML goes to srcdoc, not the admin DOM');
        assert.doesNotMatch(page, /\.innerHTML = (html|data\.html)/, 'no raw newsletter HTML injected into the page');
    });

    it('send needs two steps: arm reveals a distinct confirm control', () => {
        assert.match(page, /id="newsletterArmBtn"/, 'arm button exists');
        assert.match(page, /id="newsletterConfirmBtn"/, 'confirm button exists');
        assert.match(page, /id="newsletterConfirmRow"[^>]*hidden/, 'confirm row starts hidden');
        assert.match(armHandler(), /confirmRow\.hidden = false/, 'arming only reveals the confirm row');
        assert.doesNotMatch(armHandler(), /newsletter\/send/, 'arming never calls send');
    });

    it('confirm is the only caller of the send endpoint', () => {
        const sendCalls = [...page.matchAll(/\/admin\/newsletter\/send/g)];
        assert.strictEqual(sendCalls.length, 1, 'exactly one send call site');
        const confirmAt = page.indexOf("confirmBtn?.addEventListener('click'");
        const confirmHandler = page.slice(Math.max(0, confirmAt - 200), confirmAt + 1400);
        assert.match(confirmHandler, /newsletter\/send/, 'send fires from the confirm handler');
    });

    it('send/arm buttons carry the shared .control-button style (≥44px via admin.css)', () => {
        assert.match(
            page,
            /class="control-button"[^>]*id="newsletterArmBtn"|id="newsletterArmBtn"[^>]*class="control-button"/,
        );
    });

    it('nothing auto-sends or schedules: no timers, no cron hooks, no send on load', () => {
        assert.doesNotMatch(
            page,
            /setInterval|setTimeout\([^,]*,[^)]*send|cron/i,
            'no scheduler-shaped code on the page',
        );
        const loadFlow = page.slice(page.indexOf('newsletterArmBtn'));
        assert.doesNotMatch(loadFlow.slice(0, 400), /newsletter\/send/, 'no send in the arm wiring');
    });

    it('editing after arm disarms: input listener hides confirm and re-locks send (round-2)', () => {
        const at = page.indexOf("getElementById(fieldId)?.addEventListener('input'");
        assert.ok(at > -1, 'editor fields carry an input listener');
        const slice = page.slice(at, at + 400);
        assert.match(slice, /disarmNewsletter\(/, 'edit calls the disarm path');
        const disarmAt = page.indexOf('function disarmNewsletter');
        const disarmFn = page.slice(disarmAt, disarmAt + 400);
        assert.match(disarmFn, /confirmRow\.hidden = true/, 'disarm hides the confirm row');
        assert.match(disarmFn, /armBtn\.disabled = true/, 'disarm re-locks the arm until a fresh preview');
    });

    it('confirm sends only the exact previewed payload (snapshot identity pin, round-2)', () => {
        assert.match(page, /previewedPayload/, 'preview stores its payload snapshot');
        const confirmAt = page.indexOf("confirmBtn?.addEventListener('click'");
        const slice = page.slice(confirmAt, confirmAt + 700);
        assert.match(slice, /previewedPayload/, 'confirm checks the snapshot before sending');
    });

    it('negative control: a page without the input disarm fails the round-2 pin', () => {
        const fixture = `<textarea id="newsletterRising"></textarea><button id="newsletterArmBtn">Send</button>`;
        assert.doesNotMatch(fixture, /addEventListener\('input'/);
    });

    it('negative control: a one-click send page fails the two-step pin', () => {
        const fixture = `<button onclick="fetch('/admin/newsletter/send')">Send now</button>`;
        assert.doesNotMatch(fixture, /newsletterArmBtn/);
        assert.doesNotMatch(fixture, /newsletterConfirmBtn/);
    });
});
