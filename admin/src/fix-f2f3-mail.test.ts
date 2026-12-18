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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./pages/mail.astro', import.meta.url), 'utf8');

function loadReplyStatusSurvives(
    pageSource: string,
): (statusMessageId: string | null, openedMessageId: string) => boolean {
    const start = pageSource.indexOf('/* replyStatusSurvives:start */');
    const end = pageSource.indexOf('/* replyStatusSurvives:end */');
    assert.ok(start >= 0 && end > start, 'mail page must keep the replyStatusSurvives helper between its markers');
    const body = pageSource.slice(start, end);
    const fn = new Function(`${body}\nreturn replyStatusSurvives;`)() as (
        statusMessageId: string | null,
        openedMessageId: string,
    ) => boolean;
    assert.equal(typeof fn, 'function', 'extracted replyStatusSurvives must be a function');
    return fn;
}

const survives = loadReplyStatusSurvives(page);

function renderMessageBody(source: string): string {
    const start = source.indexOf('function renderMessage');
    const end = source.indexOf('function clearReader');
    assert.ok(start >= 0 && end > start, 'renderMessage..clearReader region exists');
    return source.slice(start, end);
}

describe('F2F3-2 mail: status survives the post-send reload of the same message', () => {
    it('keeps the status when the reopened message is the one it belongs to', () => {
        assert.equal(survives('msg-1', 'msg-1'), true, 'same-message reopen must not erase the send status');
    });

    it('clears the status when a different message is opened', () => {
        assert.equal(survives('msg-1', 'msg-2'), false, 'stale status must not follow the operator to another message');
    });

    it('clears (stays clear) when no status is tracked', () => {
        assert.equal(survives(null, 'msg-1'), false);
    });

    it('negative control: the pre-fix unconditional clear fails the survives rule', () => {
        const oldClear = "replyStatus.textContent = '';\n      delete replyStatus.dataset.kind;";
        assert.ok(
            !/replyStatusSurvives\(/.test(oldClear),
            'pre-fix painter cleared for every reopen, same message included',
        );
        assert.equal(survives('msg-1', 'msg-1'), true, 'the rule the old clear violated');
    });
});

describe('F2F3-2 mail: status is tracked per message on success and error alike', () => {
    it('tracks the owning message beside the status line', () => {
        assert.match(page, /let replyStatusMessageId/, 'status ownership is tracked');
        assert.match(page, /function setReplyStatus\(/, 'all status paints go through the tracked setter');
    });

    it('the painter clears only through the survives guard, and resets ownership', () => {
        const body = renderMessageBody(page);
        assert.match(body, /replyStatusSurvives\(replyStatusMessageId, message\.id\)/, 'painter consults the guard');
        assert.match(body, /replyStatusMessageId = null/, 'opening another message resets ownership');
    });

    it('negative control: the pre-fix painter region has no guard', () => {
        const oldRegion =
            "replyBody.value = '';\n      replyStatus.textContent = '';\n      delete replyStatus.dataset.kind;";
        assert.ok(
            !/replyStatusSurvives\(replyStatusMessageId, message\.id\)/.test(oldRegion),
            'old region erased every status on reopen',
        );
    });

    it('success and error statuses both go through the tracked setter', () => {
        const setterCalls = page.match(/setReplyStatus\(/g) ?? [];
        assert.ok(
            setterCalls.length >= 5,
            `setter used for validation/sending/error/success/catch, found ${setterCalls.length}`,
        );
        assert.match(page, /setReplyStatus\([\s\S]*?'success'\)/, 'success status is tracked before the reload');
        assert.match(page, /setReplyStatus\([\s\S]*?'error'\)/, 'error status is tracked symmetrically');
    });

    it('the tracked success is painted before the post-send reload runs', () => {
        const successAt = page.search(/setReplyStatus\([\s\S]*?'success'\)/);
        const reloadAt = page.indexOf('await loadList()');
        assert.ok(
            successAt >= 0 && reloadAt > successAt,
            'status must be set (and tracked) before loadList reopens the reader',
        );
    });
});
