import { z } from 'zod';

/**
 * Brevo transactional sending for the mail panel.
 *
 * The panel's reply box and any future compose screen go through `POST /api/mail/send`, which
 * validates here, posts one plain-text message to Brevo's transactional endpoint and maps the
 * provider's answer into a small, readable error. No SDK: Brevo's REST endpoint is one POST, and
 * an SDK would be a new dependency for a JSON body we can write in ten lines.
 *
 * The API key is only ever a header value. Nothing in this file logs it, returns it or includes it
 * in an error message.
 */

export const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
export const BREVO_SEND_TIMEOUT_MS = 10_000;

export const MAIL_ADDRESS_MAX_LENGTH = 254;
export const MAIL_SUBJECT_MAX_LENGTH = 200;
export const MAIL_TEXT_MAX_LENGTH = 20_000;

const addressSchema = z.string().email().max(MAIL_ADDRESS_MAX_LENGTH);

/** The same rule the newsletter route uses (zod email, 254 max), in one place for mail. */
export function isValidMailAddress(value: unknown): boolean {
    return typeof value === 'string' && addressSchema.safeParse(value).success;
}

export type MailSendInput = {
    to: string;
    subject: string;
    text: string;
    replyTo?: string;
};

export type SendInputResult = { ok: true; value: MailSendInput } | { ok: false; error: string };

/**
 * Normalise and check a send request body. Addresses are trimmed and lowercased once, here, so
 * the route and the stored outbound row cannot disagree about who the mail went to.
 */
export function normalizeSendInput(body: unknown): SendInputResult {
    if (!body || typeof body !== 'object') {
        return { ok: false, error: 'invalid_body' };
    }
    const raw = body as Record<string, unknown>;
    const to = typeof raw.to === 'string' ? raw.to.trim().toLowerCase() : '';
    const subject = typeof raw.subject === 'string' ? raw.subject.trim() : '';
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    const replyTo = typeof raw.replyTo === 'string' ? raw.replyTo.trim().toLowerCase() : '';

    if (!isValidMailAddress(to)) return { ok: false, error: 'invalid_recipient' };
    if (replyTo && !isValidMailAddress(replyTo)) return { ok: false, error: 'invalid_reply_to' };
    if (!subject) return { ok: false, error: 'missing_subject' };
    if (subject.length > MAIL_SUBJECT_MAX_LENGTH) return { ok: false, error: 'subject_too_long' };
    if (!text) return { ok: false, error: 'missing_body' };
    if (text.length > MAIL_TEXT_MAX_LENGTH) return { ok: false, error: 'body_too_long' };

    const value: MailSendInput = { to, subject, text };
    if (replyTo) value.replyTo = replyTo;
    return { ok: true, value };
}

export type BrevoPayload = {
    sender: { email: string; name?: string };
    to: Array<{ email: string }>;
    subject: string;
    textContent: string;
    htmlContent: string;
    replyTo?: { email: string };
};

/** Brevo wants htmlContent whenever no template is used; the panel writes plain text. */
export function textToHtml(text: string): string {
    const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const paragraphs = escaped.split(/\n{2,}/).map((block) => `<p>${block.replace(/\n/g, '<br>')}</p>`);
    return `<div>${paragraphs.join('')}</div>`;
}

/** One recipient, plain text, an HTML mirror and the panel's verified sender. */
export function buildBrevoPayload(input: MailSendInput, sender: { email: string; name?: string }): BrevoPayload {
    const payload: BrevoPayload = {
        sender: sender.name ? { email: sender.email, name: sender.name } : { email: sender.email },
        to: [{ email: input.to }],
        subject: input.subject,
        textContent: input.text,
        htmlContent: textToHtml(input.text),
    };
    if (input.replyTo) payload.replyTo = { email: input.replyTo };
    return payload;
}

export type BrevoError = { code: string; message: string };

/**
 * Turn Brevo's status and JSON body into an error the panel can show. Brevo's own message is
 * kept for a 400 because it names the real problem ("Sender not valid", "Invalid parameter"), but
 * every other class gets a fixed sentence so a provider outage never leaks account detail.
 */
export function mapBrevoError(status: number, body: unknown): BrevoError {
    const record = body && typeof body === 'object' ? (body as { code?: unknown; message?: unknown }) : {};
    const providerCode = typeof record.code === 'string' ? record.code : '';
    const providerMessage = typeof record.message === 'string' ? record.message.slice(0, 300) : '';

    if (providerCode === 'not_enough_credits' || status === 402) {
        return {
            code: 'brevo_credits_exhausted',
            message: 'The Brevo account has no sending credits left today.',
        };
    }
    if (status === 401 || status === 403) {
        return {
            code: 'brevo_auth_failed',
            message: 'Brevo refused the API key, or the sender address is not verified in Brevo.',
        };
    }
    if (status === 429) {
        return {
            code: 'brevo_rate_limited',
            message: 'Brevo is rate limiting sends. Try again in a minute.',
        };
    }
    if (status >= 500) {
        return {
            code: 'brevo_unavailable',
            message: 'Brevo could not take the message. Try again later.',
        };
    }
    if (status === 400 || status === 422) {
        return {
            code: 'brevo_rejected',
            message: providerMessage || 'Brevo rejected the message as invalid.',
        };
    }
    return {
        code: 'brevo_error',
        message: providerMessage || `Brevo answered with status ${status}.`,
    };
}

export type BrevoSendResult =
    { ok: true; messageId: string | null } | { ok: false; status: number; code: string; message: string };

export type BrevoSendArgs = {
    apiKey: string;
    payload: BrevoPayload;
    /** Injectable so a test can prove the response mapping without a network call. */
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
};

/**
 * One POST to Brevo, bounded by a hard timeout. A timeout is reported as its own code because the
 * message may still have left Brevo: the panel tells the reader to check before sending again.
 */
export async function sendBrevoEmail(args: BrevoSendArgs): Promise<BrevoSendResult> {
    const fetchImpl = args.fetchImpl ?? fetch;
    const timeoutMs = args.timeoutMs ?? BREVO_SEND_TIMEOUT_MS;

    let response: Response;
    try {
        response = await fetchImpl(BREVO_ENDPOINT, {
            method: 'POST',
            headers: {
                'api-key': args.apiKey,
                'content-type': 'application/json',
                accept: 'application/json',
            },
            body: JSON.stringify(args.payload),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        const name = error instanceof Error ? error.name : '';
        if (name === 'TimeoutError' || name === 'AbortError') {
            return {
                ok: false,
                status: 0,
                code: 'brevo_timeout',
                message: `Brevo did not answer within ${Math.round(timeoutMs / 1000)} seconds. The message may still have been sent.`,
            };
        }
        return {
            ok: false,
            status: 0,
            code: 'brevo_unreachable',
            message: 'Could not reach Brevo. Check the network and try again.',
        };
    }

    let body: unknown = null;
    try {
        body = await response.json();
    } catch {
        body = null;
    }

    if (!response.ok) {
        const mapped = mapBrevoError(response.status, body);
        return { ok: false, status: response.status, ...mapped };
    }

    const record = body && typeof body === 'object' ? (body as { messageId?: unknown }) : {};
    return {
        ok: true,
        messageId: typeof record.messageId === 'string' ? record.messageId : null,
    };
}
