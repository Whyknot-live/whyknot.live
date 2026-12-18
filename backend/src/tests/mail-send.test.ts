import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractAllCallExpressions, extractCallExpression, readSource } from './guard-helpers';
import {
    MAIL_SUBJECT_MAX_LENGTH,
    MAIL_TEXT_MAX_LENGTH,
    buildBrevoPayload,
    isValidMailAddress,
    mapBrevoError,
    normalizeSendInput,
    sendBrevoEmail,
    textToHtml,
    type MailSendInput,
} from '../utils/brevo';
import { buildOutboundDoc, outboundMessageKey } from '../routes/mail';

const VALID: MailSendInput = {
    to: 'reader@example.com',
    subject: 'Re: A question',
    text: 'Thanks for writing.',
};

// ---------- addresses ----------

test('a usable address is accepted and a broken one is refused', () => {
    assert.equal(isValidMailAddress('reader@example.com'), true);
    assert.equal(isValidMailAddress('a.b+tag@whyknot.live'), true);
    for (const bad of ['', 'not-an-email', 'two@@example.com', 'a'.repeat(250) + '@x.com', null, undefined, 42]) {
        assert.equal(isValidMailAddress(bad), false, `expected ${String(bad)} to be refused`);
    }
});

// ---------- request normalising ----------

test('a valid send request is trimmed and lowercased once', () => {
    const parsed = normalizeSendInput({
        to: '  Reader@Example.COM ',
        subject: '  Re: A question ',
        text: '  Thanks for writing.  ',
        replyTo: ' HELLO@WHYKNOT.LIVE ',
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.value, {
        to: 'reader@example.com',
        subject: 'Re: A question',
        text: 'Thanks for writing.',
        replyTo: 'hello@whyknot.live',
    });
});

test('a send request without address, subject or body is refused with a named reason', () => {
    const missingTo = normalizeSendInput({ subject: 'Hi', text: 'Body' });
    assert.equal(missingTo.ok, false);
    if (!missingTo.ok) assert.equal(missingTo.error, 'invalid_recipient');

    const missingSubject = normalizeSendInput({ to: 'reader@example.com', text: 'Body' });
    assert.equal(missingSubject.ok, false);
    if (!missingSubject.ok) assert.equal(missingSubject.error, 'missing_subject');

    const missingBody = normalizeSendInput({ to: 'reader@example.com', subject: 'Hi' });
    assert.equal(missingBody.ok, false);
    if (!missingBody.ok) assert.equal(missingBody.error, 'missing_body');

    const notAnObject = normalizeSendInput('hello');
    assert.equal(notAnObject.ok, false);
    if (!notAnObject.ok) assert.equal(notAnObject.error, 'invalid_body');
});

test('a bad reply-to is refused, and an absent one is not a failure', () => {
    const badReply = normalizeSendInput({ ...VALID, replyTo: 'reply' });
    assert.equal(badReply.ok, false);
    if (!badReply.ok) assert.equal(badReply.error, 'invalid_reply_to');

    const noReply = normalizeSendInput(VALID);
    assert.equal(noReply.ok, true);
    if (noReply.ok) assert.equal('replyTo' in noReply.value, false);
});

test('subject and body are capped before anything is sent', () => {
    const longSubject = normalizeSendInput({ ...VALID, subject: 's'.repeat(MAIL_SUBJECT_MAX_LENGTH + 1) });
    assert.equal(longSubject.ok, false);
    if (!longSubject.ok) assert.equal(longSubject.error, 'subject_too_long');

    const longBody = normalizeSendInput({ ...VALID, text: 'x'.repeat(MAIL_TEXT_MAX_LENGTH + 1) });
    assert.equal(longBody.ok, false);
    if (!longBody.ok) assert.equal(longBody.error, 'body_too_long');
});

// ---------- Brevo request shape ----------

test('the Brevo body carries one sender, one recipient, both bodies and an optional replyTo', () => {
    const payload = buildBrevoPayload(VALID, { email: 'hello@whyknot.live', name: 'WhyKnot' });
    assert.deepEqual(payload, {
        sender: { email: 'hello@whyknot.live', name: 'WhyKnot' },
        to: [{ email: 'reader@example.com' }],
        subject: 'Re: A question',
        textContent: 'Thanks for writing.',
        htmlContent: '<div><p>Thanks for writing.</p></div>',
    });

    const withReply = buildBrevoPayload({ ...VALID, replyTo: 'hello@whyknot.live' }, { email: 'hello@whyknot.live' });
    assert.deepEqual(withReply.replyTo, { email: 'hello@whyknot.live' });
    assert.deepEqual(withReply.sender, { email: 'hello@whyknot.live' });
});

test('the HTML mirror escapes what the reader typed and keeps paragraphs', () => {
    const html = textToHtml('<script>alert(1)</script>\n\nSecond & last');
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('&amp;'));
    assert.equal((html.match(/<p>/g) ?? []).length, 2);
});

// ---------- error mapping ----------

test('Brevo errors map to clear codes without echoing account detail', () => {
    assert.equal(mapBrevoError(401, { code: 'unauthorized', message: 'Key not found' }).code, 'brevo_auth_failed');
    assert.equal(mapBrevoError(403, null).code, 'brevo_auth_failed');
    assert.equal(mapBrevoError(429, null).code, 'brevo_rate_limited');
    assert.equal(mapBrevoError(503, null).code, 'brevo_unavailable');
    assert.equal(mapBrevoError(402, null).code, 'brevo_credits_exhausted');
    assert.equal(
        mapBrevoError(400, { code: 'not_enough_credits', message: 'No credits' }).code,
        'brevo_credits_exhausted',
    );
});

test("a 400 keeps Brevo's own readable message, because it names the real problem", () => {
    const mapped = mapBrevoError(400, { code: 'invalid_parameter', message: 'Sender email is not valid' });
    assert.equal(mapped.code, 'brevo_rejected');
    assert.equal(mapped.message, 'Sender email is not valid');

    const bare = mapBrevoError(422, 'not json');
    assert.equal(bare.code, 'brevo_rejected');
    assert.ok(bare.message.length > 0);
});

test('an unknown failure still has a plain message and a code', () => {
    const mapped = mapBrevoError(418, null);
    assert.equal(mapped.code, 'brevo_error');
    assert.ok(mapped.message.includes('418'));
});

// ---------- response mapping (a fake fetch, never the network) ----------

function fetchAnswering(status: number, body: unknown): typeof fetch {
    return (async () =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch;
}

test('a 201 answer returns the Brevo message id', async () => {
    const result = await sendBrevoEmail({
        apiKey: 'test-key-not-a-real-secret',
        payload: buildBrevoPayload(VALID, { email: 'hello@whyknot.live' }),
        fetchImpl: fetchAnswering(201, { messageId: '<201798300811.5787683@relay.domain.com>' }),
    });
    assert.deepEqual(result, { ok: true, messageId: '<201798300811.5787683@relay.domain.com>' });
});

test('an error answer is mapped, and the key never appears in the result', async () => {
    const key = 'test-key-not-a-real-secret';
    const result = await sendBrevoEmail({
        apiKey: key,
        payload: buildBrevoPayload(VALID, { email: 'hello@whyknot.live' }),
        fetchImpl: fetchAnswering(401, { code: 'unauthorized', message: 'Key not found' }),
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.status, 401);
    assert.equal(result.code, 'brevo_auth_failed');
    assert.ok(!JSON.stringify(result).includes(key));
});

test('a timeout is its own code, because the message may still have left', async () => {
    const timingOut = (async () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
    }) as unknown as typeof fetch;

    const result = await sendBrevoEmail({
        apiKey: 'test-key-not-a-real-secret',
        payload: buildBrevoPayload(VALID, { email: 'hello@whyknot.live' }),
        fetchImpl: timingOut,
        timeoutMs: 1,
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 'brevo_timeout');
    assert.equal(result.status, 0);
});

// ---------- the stored outbound row ----------

test('a sent message files as an out row beside inbound mail', () => {
    const now = new Date('2026-12-04T10:00:00.000Z');
    const doc = buildOutboundDoc(VALID, { name: 'WhyKnot', email: 'hello@whyknot.live' }, '<sent@brevo>', now);
    assert.equal(doc.direction, 'out');
    assert.equal(doc.source, 'brevo-outbound');
    assert.equal(doc.messageKey, outboundMessageKey('<sent@brevo>', 'reader@example.com'));
    assert.ok(doc.messageKey.startsWith('out:'));
    assert.equal(doc.recipient, 'reader@example.com');
    assert.deepEqual(doc.from, { name: 'WhyKnot', email: 'hello@whyknot.live' });
    assert.equal(doc.subject, VALID.subject);
    assert.equal(doc.snippet, 'Thanks for writing.');
    assert.equal(doc.spam.flagged, false);
    assert.deepEqual(doc.attachments, []);
    assert.equal(doc.receivedAt.getTime(), now.getTime());
});

// ---------- the route's guards ----------

function hasGuardedSendRoute(source: string): boolean {
    const route = extractCallExpression(source, /mailRouter\.post\s*\(\s*['"]\/mail\/send['"]/);
    if (!route) return false;
    return (
        route.includes('verifyAdminToken') &&
        route.includes('process.env.BREVO_API_KEY') &&
        route.includes("'mail_not_configured'") &&
        route.includes('sendBrevoEmail') &&
        route.includes('buildOutboundDoc')
    );
}

function logsApiKey(source: string): boolean {
    const logCalls = extractAllCallExpressions(
        source,
        /\b(?:console\.(?:log|warn|error|info|debug)|apiLogger\.[a-zA-Z]+)\s*\(/g,
    );
    return logCalls.some((call) => /\bapiKey\b/.test(call));
}

test('the send route is admin-only and refuses without a Brevo key', () => {
    const source = readSource(import.meta.url, '../routes/mail.ts');
    assert.equal(hasGuardedSendRoute(source), true, 'the /mail/send route must enforce admin auth and Brevo config');
});

test('negative control: removing verifyAdminToken or mail_not_configured from /mail/send fails the guard', () => {
    const missingAuth = `
    mailRouter.post('/mail/send', async (c) => {
      const apiKey = process.env.BREVO_API_KEY
      if (!apiKey) return c.json({ error: 'mail_not_configured' }, 503)
      await sendBrevoEmail({ apiKey })
      return buildOutboundDoc()
    })
    // verifyAdminToken in a later route must not satisfy /mail/send
    mailRouter.get('/other', verifyAdminToken, async (c) => c.json({ ok: true }))
  `;
    assert.equal(
        hasGuardedSendRoute(missingAuth),
        false,
        'unauthenticated /mail/send must fail even if a later route uses verifyAdminToken',
    );
});

test('the send path never logs the API key value', () => {
    const source = readSource(import.meta.url, '../utils/brevo.ts');
    const route = readSource(import.meta.url, '../routes/mail.ts');
    const both = `${source}\n${route}`;
    assert.equal(logsApiKey(both), false, 'neither brevo.ts nor mail.ts may log apiKey');
});

test('negative control: nested console.log(String(apiKey)) and apiLogger calls with apiKey fail the guard', () => {
    assert.equal(logsApiKey('console.log(String(apiKey))'), true, 'nested console.log(String(apiKey)) must be caught');
    assert.equal(
        logsApiKey('apiLogger.warn("failed", { key: String(apiKey) })'),
        true,
        'nested apiLogger with apiKey must be caught',
    );
    assert.equal(logsApiKey('// console.log(String(apiKey))\nconst ok = true'), false, 'commented log call is ignored');
});
