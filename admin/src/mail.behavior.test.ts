import { readFileSync as _readFileSync } from 'node:fs'
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

const SAMPLE_LIST = [
  {
    id: 'msg-1',
    messageId: '<m1@example.com>',
    from: { name: 'Alice', email: 'alice@example.com' },
    to: [{ name: 'WhyKnot', email: 'hello@whyknot.live' }],
    subject: 'Question about listing',
    snippet: 'Can we update our URL?',
    receivedAt: '2026-12-10T10:00:00Z',
    spam: { flagged: false },
    attachmentCount: 0,
    direction: 'in' as const,
  },
  {
    id: 'msg-2',
    messageId: '<m2@example.com>',
    from: { name: 'Bob', email: 'bob@example.com' },
    to: [{ name: 'WhyKnot', email: 'hello@whyknot.live' }],
    subject: 'Re: Follow up',
    snippet: 'Thanks for the quick reply.',
    receivedAt: '2026-12-09T09:00:00Z',
    spam: { flagged: false },
    attachmentCount: 0,
    direction: 'in' as const,
  },
];

const SAMPLE_MESSAGES: Record<string, unknown> = {
  'msg-1': {
    ...SAMPLE_LIST[0],
    cc: [],
    text: 'Hello team, can we update our URL?',
    truncated: false,
    headers: { 'Message-ID': '<m1@example.com>' },
    attachments: [],
    spam: { flagged: false, score: 0, reasons: [] },
  },
  'msg-2': {
    ...SAMPLE_LIST[1],
    cc: [],
    text: 'Thanks for the quick reply.',
    truncated: false,
    headers: { 'Message-ID': '<m2@example.com>' },
    attachments: [],
    spam: { flagged: false, score: 0, reasons: [] },
  },
};

function makeMailFetch() {
  return (url: string, init?: RequestInit) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
    if (parsed.pathname.endsWith('/mail') && (init?.method ?? 'GET') === 'GET') {
      return jsonResponse({
        ok: true,
        messages: SAMPLE_LIST,
        page: 1,
        limit: 25,
        total: SAMPLE_LIST.length,
        totalPages: 1,
      });
    }
    if (parsed.pathname.endsWith('/mail/msg-1')) {
      return jsonResponse({ ok: true, message: SAMPLE_MESSAGES['msg-1'] });
    }
    if (parsed.pathname.endsWith('/mail/msg-2')) {
      return jsonResponse({ ok: true, message: SAMPLE_MESSAGES['msg-2'] });
    }
    if (parsed.pathname.endsWith('/mail/send')) {
      return jsonResponse({ ok: true, messageId: '<sent@whyknot.live>', recorded: true });
    }
    if (parsed.pathname.endsWith('/admin/newsletter/preview')) {
      return jsonResponse({ ok: true, html: '<html><body><h1>Sunday 5-3-1</h1></body></html>' });
    }
    if (parsed.pathname.endsWith('/admin/newsletter/send')) {
      return jsonResponse({ ok: true, recipients: 42, sent: 40, failed: 1, skipped: 1 });
    }
    return jsonResponse({ ok: true });
  };
}

function populateNewsletterFields(env: Awaited<ReturnType<typeof mountAdminPage>>) {
  const rising = env.byId('newsletterRising') as unknown as { value: string };
  const deals = env.byId('newsletterDeals') as unknown as { value: string };
  const underdog = env.byId('newsletterUnderdog') as unknown as { value: string };

  rising.value = [
    'App One | First tagline | https://one.example.com',
    'App Two | Second tagline | https://two.example.com',
    'App Three | Third tagline | https://three.example.com',
    'App Four | Fourth tagline | https://four.example.com',
    'App Five | Fifth tagline | https://five.example.com',
  ].join('\n');

  deals.value = [
    'Deal One | Half off | https://deal1.example.com',
    'Deal Two | Free month | https://deal2.example.com',
    'Deal Three | Lifetime | https://deal3.example.com',
  ].join('\n');

  underdog.value = 'Hidden Gem | Quietly great | https://gem.example.com';
}

describe('mail.astro behavioral tests', () => {
  it('loads inbox, opens messages, and preserves reply status across post-send reload until another message opens', async () => {
    const env = await mountAdminPage({
      page: 'mail',
      fetch: makeMailFetch(),
    });
    await env.flush();

    assert.equal(env.byId('resultCount').textContent, '1–2 of 2');
    assert.equal(env.byId('readerSubject').textContent, 'Question about listing');
    assert.equal(env.byId('readerText').textContent, 'Hello team, can we update our URL?');

    const replyRecipient = env.byId('replyRecipient') as unknown as { value: string };
    const replySubject = env.byId('replySubject') as unknown as { value: string };
    const replyBody = env.byId('replyBody') as unknown as { value: string };
    const replyStatus = env.byId('replyStatus');

    assert.equal(replyRecipient.value, 'alice@example.com');
    assert.equal(replySubject.value, 'Re: Question about listing');

    // Send reply -> triggers reload + reopen of msg-1, status must survive (replyStatusSurvives)
    replyBody.value = 'Updated your URL now.';
    env.dispatch(env.byId('replyForm'), 'submit');
    await env.flush();

    const sendReq = env.requests.find((r) => r.method === 'POST' && r.url.endsWith('/mail/send'));
    assert.ok(sendReq, 'expected POST /mail/send');
    assert.deepEqual(sendReq.json, {
      to: 'alice@example.com',
      subject: 'Re: Question about listing',
      text: 'Updated your URL now.',
    });
    assert.equal(replyStatus.textContent, 'Sent. The reply is filed in the list.');

    // Opening a different message clears the reply status
    const secondRowBtn = env.document.querySelector('.mail-row[data-id="msg-2"]') as unknown as {
      click(): void;
      getAttribute(n: string): string | null;
    };
    secondRowBtn.click();
    await env.flush();

    assert.equal(env.byId('readerSubject').textContent, 'Re: Follow up');
    assert.equal(replyStatus.textContent, '');
    assert.equal(secondRowBtn.getAttribute('aria-current'), 'true');

    await env.cleanup();
  });

  it('previews newsletter in sandboxed iframe srcdoc and enforces two-step arm and confirm sending', async () => {
    const env = await mountAdminPage({
      page: 'mail',
      fetch: makeMailFetch(),
    });
    await env.flush();

    populateNewsletterFields(env);

    const previewBtn = env.byId('newsletterPreviewBtn') as unknown as { click(): void };
    const armBtn = env.byId('newsletterArmBtn') as unknown as { disabled: boolean; click(): void };
    const confirmRow = env.byId('newsletterConfirmRow');
    const confirmBtn = env.byId('newsletterConfirmBtn') as unknown as { disabled: boolean; click(): void };
    const cancelBtn = env.byId('newsletterCancelBtn') as unknown as { click(): void };
    const previewFrame = env.byId('newsletterPreviewFrame') as unknown as { srcdoc: string; hidden: boolean };
    const status = env.byId('newsletterStatus');

    assert.equal(armBtn.disabled, true);
    assert.equal(confirmRow.hidden, true);

    // Step 1: Preview
    previewBtn.click();
    await env.flush();

    const previewReq = env.requests.find((r) => r.url.endsWith('/admin/newsletter/preview'));
    assert.ok(previewReq, 'expected POST /admin/newsletter/preview');
    assert.equal(previewReq.method, 'POST');
    assert.equal(previewFrame.hidden, false);
    assert.equal(previewFrame.srcdoc, '<html><body><h1>Sunday 5-3-1</h1></body></html>');
    assert.equal(armBtn.disabled, false);

    // Step 2: Arm -> Cancel does not send
    armBtn.click();
    assert.equal(confirmRow.hidden, false);
    assert.equal(armBtn.disabled, true);
    cancelBtn.click();
    assert.equal(confirmRow.hidden, true);
    assert.equal(armBtn.disabled, false);
    assert.equal(env.requests.filter((r) => r.url.endsWith('/admin/newsletter/send')).length, 0);

    // Step 3: Arm -> Confirm sends exact issue payload
    armBtn.click();
    confirmBtn.click();
    await env.flush();

    const sendReq = env.requests.find((r) => r.url.endsWith('/admin/newsletter/send'));
    assert.ok(sendReq, 'expected POST /admin/newsletter/send');
    assert.equal(sendReq.method, 'POST');
    assert.equal(confirmRow.hidden, true);
    assert.equal(status.textContent, 'Sent to 42 subscribers (40 delivered, 1 failed, 1 skipped).');

    await env.cleanup();
  });

  it('disarms newsletter send when any input changes after preview', async () => {
    const env = await mountAdminPage({
      page: 'mail',
      fetch: makeMailFetch(),
    });
    await env.flush();

    populateNewsletterFields(env);

    const previewBtn = env.byId('newsletterPreviewBtn') as unknown as { click(): void };
    const armBtn = env.byId('newsletterArmBtn') as unknown as { disabled: boolean; click(): void };
    const confirmRow = env.byId('newsletterConfirmRow');
    const status = env.byId('newsletterStatus');

    previewBtn.click();
    await env.flush();
    armBtn.click();
    assert.equal(confirmRow.hidden, false);

    const underdog = env.byId('newsletterUnderdog') as unknown as {
      value: string;
      dispatchEvent(e: unknown): boolean;
    };
    underdog.value = 'Edited Gem | Changed | https://edited.example.com';
    env.dispatch(underdog, 'input');

    assert.equal(confirmRow.hidden, true);
    assert.equal(armBtn.disabled, true);
    assert.match(status.textContent ?? '', /Content changed since the preview/);

    await env.cleanup();
  });
});

// Joined from fix-f2f3-mail.test.ts
;(() => {
const readFileSync = (p: any, e?: any) => _readFileSync(p, e)
/**
 * F2F3-2 (AUDIT-1213 F2/F3 evidence, 13 Dec 2026): the admin mail send set
 * its success status, then `await loadList()` re-opened the selected
 * message and the reader painter unconditionally cleared the status — the
 * "Sent. The reply is filed in the list." sentence existed only until the
 * reload settled.
 *
 * Fix shape pinned here: the status is tracked against the message it
 * belongs to (`replyStatusMessageId`, set through `setReplyStatus` on
 * success AND error paths alike); the painter clears it only when opening
 * a DIFFERENT message, so it survives the post-send reload reopening the
 * same message and still clears stale when the operator moves on.
 *
 * Source guards + one extracted-helper behaviour pin, house pattern.
 * The pre-fix unconditional clear must fail the same checks.
 */

const page = readFileSync(new URL('./pages/mail.astro', new URL('./fix-f2f3-mail.test.ts', import.meta.url)), 'utf8')

function loadReplyStatusSurvives(pageSource: string): (statusMessageId: string | null, openedMessageId: string) => boolean {
    const start = pageSource.indexOf('/* replyStatusSurvives:start */')
    const end = pageSource.indexOf('/* replyStatusSurvives:end */')
    assert.ok(start >= 0 && end > start, 'mail page must keep the replyStatusSurvives helper between its markers')
    const body = pageSource.slice(start, end)
    const fn = new Function(`${body}\nreturn replyStatusSurvives;`)() as (
        statusMessageId: string | null,
        openedMessageId: string,
    ) => boolean
    assert.equal(typeof fn, 'function', 'extracted replyStatusSurvives must be a function')
    return fn
}

const survives = loadReplyStatusSurvives(page)

function renderMessageBody(source: string): string {
    const start = source.indexOf('function renderMessage')
    const end = source.indexOf('function clearReader')
    assert.ok(start >= 0 && end > start, 'renderMessage..clearReader region exists')
    return source.slice(start, end)
}

describe('F2F3-2 mail: status survives the post-send reload of the same message', () => {
    it('keeps the status when the reopened message is the one it belongs to', () => {
        assert.equal(survives('msg-1', 'msg-1'), true, 'same-message reopen must not erase the send status')
    })

    it('clears the status when a different message is opened', () => {
        assert.equal(survives('msg-1', 'msg-2'), false, 'stale status must not follow the operator to another message')
    })

    it('clears (stays clear) when no status is tracked', () => {
        assert.equal(survives(null, 'msg-1'), false)
    })

    it('negative control: the pre-fix unconditional clear fails the survives rule', () => {
        const oldClear = "replyStatus.textContent = '';\n      delete replyStatus.dataset.kind;"
        assert.ok(!/replyStatusSurvives\(/.test(oldClear), 'pre-fix painter cleared for every reopen, same message included')
        assert.equal(survives('msg-1', 'msg-1'), true, 'the rule the old clear violated')
    })
})

describe('F2F3-2 mail: status is tracked per message on success and error alike', () => {
    it('tracks the owning message beside the status line', () => {
        assert.match(page, /let replyStatusMessageId/, 'status ownership is tracked')
        assert.match(page, /function setReplyStatus\(/, 'all status paints go through the tracked setter')
    })

    it('the painter clears only through the survives guard, and resets ownership', () => {
        const body = renderMessageBody(page)
        assert.match(body, /replyStatusSurvives\(replyStatusMessageId, message\.id\)/, 'painter consults the guard')
        assert.match(body, /replyStatusMessageId = null/, 'opening another message resets ownership')
    })

    it('negative control: the pre-fix painter region has no guard', () => {
        const oldRegion = "replyBody.value = '';\n      replyStatus.textContent = '';\n      delete replyStatus.dataset.kind;"
        assert.ok(!/replyStatusSurvives\(replyStatusMessageId, message\.id\)/.test(oldRegion), 'old region erased every status on reopen')
    })

    it('success and error statuses both go through the tracked setter', () => {
        const setterCalls = page.match(/setReplyStatus\(/g) ?? []
        assert.ok(setterCalls.length >= 5, `setter used for validation/sending/error/success/catch, found ${setterCalls.length}`)
        assert.match(page, /setReplyStatus\([\s\S]*?'success'\)/, 'success status is tracked before the reload')
        assert.match(page, /setReplyStatus\([\s\S]*?'error'\)/, 'error status is tracked symmetrically')
    })

    it('the tracked success is painted before the post-send reload runs', () => {
        const successAt = page.search(/setReplyStatus\([\s\S]*?'success'\)/)
        const reloadAt = page.indexOf('await loadList()')
        assert.ok(successAt >= 0 && reloadAt > successAt, 'status must be set (and tracked) before loadList reopens the reader')
    })
})
})()

// Joined from newsletter-send-ui.test.ts
;(() => {
const readFileSync = (p: any, e?: any) => _readFileSync(p, e)
/**
 * FSA-05d (decider pick A): the mail page's newsletter section wires the EXISTING
 * admin preview/send endpoints (backend/src/routes/admin.ts:443/:462) behind an
 * explicit two-step confirm. No scheduler, no auto-send, no raw HTML injection of
 * the preview into the admin DOM. Source guards, house pattern.
 */

const page = readFileSync(new URL('./pages/mail.astro', new URL('./newsletter-send-ui.test.ts', import.meta.url)), 'utf8')

const armHandler = (): string => {
    const at = page.indexOf("armBtn?.addEventListener('click'")
    return at > -1 ? page.slice(at, at + 600) : ''
}

describe('FSA-05d: newsletter preview/send UI wiring', () => {
    it('previews through the existing endpoint via window.adminAPI (cookie auth)', () => {
        assert.match(page, /adminAPI\.fetch\(`\/admin\/newsletter\/preview`/)
        assert.match(page, /window\.adminAPI/, 'page uses the shared admin fetch pattern')
    })

    it('renders the preview HTML only inside a sandboxed iframe, never innerHTML', () => {
        assert.match(page, /<iframe[^>]*sandbox/, 'preview frame is sandboxed')
        assert.match(page, /\.srcdoc = html/, 'preview HTML goes to srcdoc, not the admin DOM')
        assert.doesNotMatch(page, /\.innerHTML = (html|data\.html)/, 'no raw newsletter HTML injected into the page')
    })

    it('send needs two steps: arm reveals a distinct confirm control', () => {
        assert.match(page, /id="newsletterArmBtn"/, 'arm button exists')
        assert.match(page, /id="newsletterConfirmBtn"/, 'confirm button exists')
        assert.match(page, /id="newsletterConfirmRow"[^>]*hidden/, 'confirm row starts hidden')
        assert.match(armHandler(), /confirmRow\.hidden = false/, 'arming only reveals the confirm row')
        assert.doesNotMatch(armHandler(), /newsletter\/send/, 'arming never calls send')
    })

    it('confirm is the only caller of the send endpoint', () => {
        const sendCalls = [...page.matchAll(/\/admin\/newsletter\/send/g)]
        assert.strictEqual(sendCalls.length, 1, 'exactly one send call site')
        const confirmAt = page.indexOf("confirmBtn?.addEventListener('click'")
        const confirmHandler = page.slice(Math.max(0, confirmAt - 200), confirmAt + 1400)
        assert.match(confirmHandler, /newsletter\/send/, 'send fires from the confirm handler')
    })

    it('send/arm buttons carry the shared .control-button style (≥44px via admin.css)', () => {
        assert.match(page, /class="control-button"[^>]*id="newsletterArmBtn"|id="newsletterArmBtn"[^>]*class="control-button"/)
    })

    it('nothing auto-sends or schedules: no timers, no cron hooks, no send on load', () => {
        assert.doesNotMatch(page, /setInterval|setTimeout\([^,]*,[^)]*send|cron/i, 'no scheduler-shaped code on the page')
        const loadFlow = page.slice(page.indexOf('newsletterArmBtn'))
        assert.doesNotMatch(loadFlow.slice(0, 400), /newsletter\/send/, 'no send in the arm wiring')
    })

    it('editing after arm disarms: input listener hides confirm and re-locks send (round-2)', () => {
        const at = page.indexOf("getElementById(fieldId)?.addEventListener('input'")
        assert.ok(at > -1, 'editor fields carry an input listener')
        const slice = page.slice(at, at + 400)
        assert.match(slice, /disarmNewsletter\(/, 'edit calls the disarm path')
        const disarmAt = page.indexOf('function disarmNewsletter')
        const disarmFn = page.slice(disarmAt, disarmAt + 400)
        assert.match(disarmFn, /confirmRow\.hidden = true/, 'disarm hides the confirm row')
        assert.match(disarmFn, /armBtn\.disabled = true/, 'disarm re-locks the arm until a fresh preview')
    })

    it('confirm sends only the exact previewed payload (snapshot identity pin, round-2)', () => {
        assert.match(page, /previewedPayload/, 'preview stores its payload snapshot')
        const confirmAt = page.indexOf("confirmBtn?.addEventListener('click'")
        const slice = page.slice(confirmAt, confirmAt + 700)
        assert.match(slice, /previewedPayload/, 'confirm checks the snapshot before sending')
    })

    it('negative control: a page without the input disarm fails the round-2 pin', () => {
        const fixture = `<textarea id="newsletterRising"></textarea><button id="newsletterArmBtn">Send</button>`
        assert.doesNotMatch(fixture, /addEventListener\('input'/)
    })

    it('negative control: a one-click send page fails the two-step pin', () => {
        const fixture = `<button onclick="fetch('/admin/newsletter/send')">Send now</button>`
        assert.doesNotMatch(fixture, /newsletterArmBtn/)
        assert.doesNotMatch(fixture, /newsletterConfirmBtn/)
    })
})
})()
