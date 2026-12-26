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
    assert.equal(status.textContent, '1 readers are left. Press send again tomorrow with the same content.');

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

  it('sends once under repeated presses, blocks the other send controls, and always restores them', async () => {
    let finishSend!: (response: Response) => void;
    const pendingSend = new Promise<Response>((resolve) => { finishSend = resolve; });
    const fallback = makeMailFetch();
    const env = await mountAdminPage({
      page: 'mail',
      fetch: (url, init) => {
        if (new URL(url).pathname.endsWith('/admin/newsletter/send')) return pendingSend;
        return fallback(url, init);
      },
    });
    try {
      await env.flush();
      populateNewsletterFields(env);
      const original = (env.byId('newsletterRising') as unknown as { value: string }).value;
      const previewBtn = env.byId('newsletterPreviewBtn') as unknown as { disabled: boolean; click(): void; dispatchEvent(e: unknown): boolean };
      const armBtn = env.byId('newsletterArmBtn') as unknown as { disabled: boolean; click(): void; dispatchEvent(e: unknown): boolean };
      const confirmBtn = env.byId('newsletterConfirmBtn') as unknown as { disabled: boolean; click(): void; dispatchEvent(e: unknown): boolean };
      const cancelBtn = env.byId('newsletterCancelBtn') as unknown as { disabled: boolean; click(): void; dispatchEvent(e: unknown): boolean };
      previewBtn.click();
      await env.flush();
      armBtn.click();
      confirmBtn.click();
      confirmBtn.click();
      env.dispatch(armBtn, 'click');
      env.dispatch(cancelBtn, 'click');
      env.dispatch(previewBtn, 'click');
      await env.flush();
      assert.equal(env.requests.filter((r) => r.url.endsWith('/admin/newsletter/send')).length, 1);
      assert.equal(env.requests.filter((r) => r.url.endsWith('/admin/newsletter/preview')).length, 1);

      finishSend(jsonResponse({ ok: true, recipients: 102, sent: 100, failed: 0, skipped: 2, unsure: 0 }));
      await env.flush();
      assert.equal(env.byId('newsletterStatus').textContent, '2 readers are left. Press send again tomorrow with the same content.');
      assert.equal((env.byId('newsletterRising') as unknown as { value: string }).value, original);
      assert.equal(confirmBtn.disabled, false);
      assert.equal(cancelBtn.disabled, false);
      assert.equal(previewBtn.disabled, false);

      previewBtn.click();
      await env.flush();
      armBtn.click();
      cancelBtn.click();
      assert.equal(confirmBtn.disabled, false, 'cancel never strands a disabled confirm button');
    } finally {
      finishSend(jsonResponse({ ok: true }));
      await env.cleanup();
    }
  });
});
