import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ObjectId, type Filter } from 'mongodb';
import crypto from 'node:crypto';
import PostalMime, { type Email } from 'postal-mime';
import { connectMongo, getDb } from '../utils/mongo';
import { validateEnv } from '../utils/env';
import { apiLogger } from '../utils/logger';
import {
    buildBrevoPayload,
    isValidMailAddress,
    normalizeSendInput,
    sendBrevoEmail,
    textToHtml,
    type MailSendInput,
} from '../utils/brevo';
import { verifyAdminToken } from './admin';

/**
 * Inbound mail, filed by our API and read by the panel.
 *
 * Cloudflare Email Routing receives the mail and one Email Worker relays the RAW message here.
 * The Worker never parses MIME: a free-plan Worker has 10 ms of CPU per invocation, and
 * Cloudflare's own limits page warns that complex email handlers hit EXCEEDED_CPU. Parsing,
 * normalising, deduping and spam-scoring all happen on this side, where there is no 10 ms bar.
 *
 * The relay is retried by Cloudflare, and the same message can also arrive twice for other
 * reasons, so the store is idempotent on `Message-ID` + recipient (`messageKey`). A retry files
 * nothing new and says so.
 */

/** Cloudflare's inbound ceiling is 25 MiB per message (developers.cloudflare.com/email-service/platform/limits/). */
export const MAIL_MAX_BYTES = 25 * 1024 * 1024;

export const MAIL_LIST_DEFAULT_LIMIT = 20;
export const MAIL_LIST_MAX_LIMIT = 50;
export const MAIL_SNIPPET_LENGTH = 160;

/** One stored body part is capped below Mongo's 16 MB document limit; attachments are refs only. */
const MAIL_BODY_MAX = 256 * 1024;
const MAIL_HEADERS_KEPT = 100;
const MAIL_HEADER_VALUE_MAX = 4096;
const MAIL_SECRET_MIN_LENGTH = 16;
const MAIL_SECRET_HEADER = 'x-wyknot-mail-secret';

export type MailAddress = { name: string; email: string };

/** An attachment reference: name, type and size only. Attachment bytes are a later unit. */
export type MailAttachmentRef = { filename: string; mimeType: string; size: number };

export type MailSpam = { flagged: boolean; score: number; reasons: string[] };

export type MailMessageDoc = {
    /** Lowercased `Message-ID` + `|` + lowercased recipient: the idempotency key. */
    messageKey: string;
    messageId: string;
    recipient: string;
    from: MailAddress;
    to: MailAddress[];
    cc: MailAddress[];
    subject: string;
    text: string;
    html: string;
    /** First 160 characters of text (or of HTML with its tags removed), computed once at ingest. */
    snippet: string;
    truncated: boolean;
    headers: Record<string, string>;
    attachments: MailAttachmentRef[];
    spam: MailSpam;
    source: 'cloudflare-email-worker' | 'brevo-outbound';
    /**
     * Inbound rows file with `in`; `out` rows are what the panel sent through Brevo. Optional and
     * defaulted at read time, so every row filed before this field existed still lists as inbound.
     */
    direction?: 'in' | 'out';
    sentAt: Date | null;
    receivedAt: Date;
    createdAt: Date;
};

/** The two store calls ingest is allowed to make; Mongo's collection satisfies it and tests fake it. */
export type MailStore = {
    findOne(filter: Filter<MailMessageDoc>): Promise<MailMessageDoc | null>;
    insertOne(doc: MailMessageDoc): Promise<unknown>;
};

// ---------- normalising ----------

function stripTags(html: string): string {
    return html.replace(/<[^>]*>/g, ' ');
}

function flatten(value: string): string {
    return value
        .slice(0, MAIL_SNIPPET_LENGTH * 8)
        .replace(/\s+/g, ' ')
        .trim();
}

/** First 160 characters a reader can scan in a list, from the text part or the HTML one. */
export function snippetOf(text: string, html: string): string {
    const source = flatten(text) || flatten(stripTags(html));
    return source.slice(0, MAIL_SNIPPET_LENGTH);
}

function toMailAddress(value: unknown): MailAddress {
    if (typeof value === 'string') {
        const named = /^\s*"?([^"<]*?)"?\s*<([^>\s]+)>\s*$/.exec(value);
        if (named) {
            return { name: named[1].trim(), email: named[2].trim().toLowerCase() };
        }
        return { name: '', email: value.trim().toLowerCase() };
    }
    if (!value || typeof value !== 'object') {
        return { name: '', email: '' };
    }
    const address = value as { name?: unknown; address?: unknown };
    return {
        name: typeof address.name === 'string' ? address.name : '',
        email: typeof address.address === 'string' ? address.address.trim().toLowerCase() : '',
    };
}

function toMailAddresses(value: unknown): MailAddress[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const out: MailAddress[] = [];
    for (const entry of value) {
        const address = toMailAddress(entry);
        if (!address.email || seen.has(address.email)) continue;
        seen.add(address.email);
        out.push(address);
    }
    return out;
}

function headersFrom(parsed: Email | null): Record<string, string> {
    const out: Record<string, string> = {};
    let kept = 0;
    for (const header of parsed?.headers ?? []) {
        const key = header.key.toLowerCase();
        if (!key || key in out || kept >= MAIL_HEADERS_KEPT) continue;
        out[key] = typeof header.value === 'string' ? header.value.slice(0, MAIL_HEADER_VALUE_MAX) : '';
        kept += 1;
    }
    return out;
}

function attachmentSize(content: unknown): number {
    if (content instanceof ArrayBuffer) return content.byteLength;
    if (ArrayBuffer.isView(content)) return content.byteLength;
    if (typeof content === 'string') return content.length;
    return 0;
}

function attachmentRefs(parsed: Email | null): MailAttachmentRef[] {
    return (parsed?.attachments ?? []).map((attachment) => ({
        filename: attachment.filename || 'attachment',
        mimeType: attachment.mimeType || 'application/octet-stream',
        size: attachmentSize(attachment.content),
    }));
}

function parseSentAt(value: string | undefined): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

/** A message with no `Message-ID` still dedupes a retry: the key comes from the raw bytes. */
function fallbackMessageId(raw: Uint8Array): string {
    return `<${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32)}@whyknot.inbound>`;
}

export function messageKeyOf(messageId: string, recipient: string): string {
    return `${messageId.trim().toLowerCase()}|${recipient.trim().toLowerCase()}`;
}

// ---------- spam triage: flag, never drop ----------

const SPAM_TRIGGER_PHRASES = [
    '100% free',
    'act now',
    'cash bonus',
    'click here now',
    'congratulations you',
    'dear friend',
    'million dollars',
    'no catch',
    'risk free',
    'satisfaction guaranteed',
    'unlimited leads',
    'wire transfer',
    'you are a winner',
];

/**
 * A small, honest pre-filter for an inbox a human will read. It only labels a message; nothing
 * is ever dropped on its word, and the reasons are stored so a reader can see why it was flagged.
 */
export function scoreInboundSpam(subject: string, text: string, html: string): MailSpam {
    const reasons: string[] = [];
    let score = 0;
    const body = `${text} ${stripTags(html)}`.toLowerCase();
    const full = `${subject.toLowerCase()} ${body}`;

    for (const phrase of SPAM_TRIGGER_PHRASES) {
        if (full.includes(phrase)) {
            reasons.push(`contains "${phrase}"`);
            score += 2;
        }
    }

    const letters = subject.replace(/[^a-zA-Z]/g, '');
    const capitals = subject.replace(/[^A-Z]/g, '');
    if (letters.length > 6 && capitals.length / letters.length > 0.3) {
        reasons.push('subject is mostly uppercase');
        score += 3;
    }

    if ((subject.match(/!/g) ?? []).length > 1) {
        reasons.push('subject has more than one exclamation mark');
        score += 2;
    }

    if ((html.match(/https?:\/\//gi) ?? []).length > 20) {
        reasons.push('body carries more than 20 links');
        score += 2;
    }

    return { flagged: score >= 4, score: Math.min(score, 10), reasons };
}

// ---------- the message itself ----------

export type InboundEnvelope = {
    /** SMTP envelope sender the Worker saw. The From header wins when the two disagree. */
    from?: string | null;
    /** The address the mail was routed to; it is half of the idempotency key. */
    to?: string | null;
    size?: string | number | null;
};

/**
 * Turns raw RFC822 bytes into the document we store. A malformed or unparsable message is
 * still stored with whatever survived; only a limit breach inside the parser is recorded as a
 * parse error, and even then the row is written.
 */
export async function buildInboundMessage(
    raw: Uint8Array | ArrayBuffer,
    envelope: InboundEnvelope = {},
): Promise<MailMessageDoc> {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    let parsed: Email | null = null;
    try {
        parsed = await PostalMime.parse(bytes);
    } catch (error) {
        apiLogger.warn('Inbound mail parse fallback', {
            error: error instanceof Error ? error.message : 'Unknown parse error',
            bytes: bytes.byteLength,
        });
    }

    const headers = headersFrom(parsed);
    const messageId = (parsed?.messageId || headers['message-id'] || fallbackMessageId(bytes)).trim();
    const recipients = toMailAddresses(parsed?.to);
    const recipient = (envelope.to ?? '').trim().toLowerCase() || recipients[0]?.email || 'unknown@whyknot.live';
    const from = parsed?.from?.address ? toMailAddress(parsed.from) : toMailAddress(envelope.from ?? '');
    const subject = parsed?.subject ?? headers.subject ?? '';
    const text = parsed?.text ?? '';
    const html = parsed?.html ?? '';
    const now = new Date();

    return {
        messageKey: messageKeyOf(messageId, recipient),
        messageId,
        recipient,
        from,
        to: recipients,
        cc: toMailAddresses(parsed?.cc),
        subject,
        text: text.slice(0, MAIL_BODY_MAX),
        html: html.slice(0, MAIL_BODY_MAX),
        snippet: snippetOf(text, html),
        truncated: text.length > MAIL_BODY_MAX || html.length > MAIL_BODY_MAX,
        headers,
        attachments: attachmentRefs(parsed),
        spam: scoreInboundSpam(subject, text, html),
        source: 'cloudflare-email-worker',
        sentAt: parseSentAt(parsed?.date),
        receivedAt: now,
        createdAt: now,
    };
}

function isDuplicateKeyError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000;
}

export type IngestResult = { stored: boolean; duplicate: boolean; messageKey: string };

/** Files one message. A second delivery of the same key stores nothing and reports a duplicate. */
export async function ingestMail(doc: MailMessageDoc, store: MailStore): Promise<IngestResult> {
    const existing = await store.findOne({ messageKey: doc.messageKey });
    if (existing) {
        return { stored: false, duplicate: true, messageKey: doc.messageKey };
    }
    try {
        await store.insertOne(doc);
        return { stored: true, duplicate: false, messageKey: doc.messageKey };
    } catch (error) {
        // Two deliveries can race past the pre-check; the unique index is the real guard.
        if (isDuplicateKeyError(error)) {
            return { stored: false, duplicate: true, messageKey: doc.messageKey };
        }
        throw error;
    }
}

// ---------- reads ----------

export type MailListRow = {
    id: string;
    messageId: string;
    from: MailAddress;
    to: MailAddress[];
    subject: string;
    snippet: string;
    receivedAt: Date;
    spam: { flagged: boolean };
    attachmentCount: number;
    direction: 'in' | 'out';
};

type StoredMail = MailMessageDoc & { _id?: unknown };

/** Mongo's own id field, read by key so the identifier stays out of the row builders' names. */
function documentId(doc: StoredMail): string {
    return String(doc['_id'] ?? '');
}

/** Rows filed before `direction` existed are inbound; only an explicit `out` is outbound. */
function directionOf(doc: StoredMail): 'in' | 'out' {
    return doc.direction === 'out' ? 'out' : 'in';
}

/**
 * The list shape: a whitelist, so a field added to `MailMessageDoc` later cannot leak by default.
 * There is deliberately no `text`, `html` or `headers` here; the list is a set of rows, not mail.
 */
export function listRow(doc: StoredMail): MailListRow {
    return {
        id: documentId(doc),
        messageId: doc.messageId,
        from: doc.from,
        to: doc.to,
        subject: doc.subject,
        snippet: doc.snippet,
        receivedAt: doc.receivedAt,
        spam: { flagged: doc.spam.flagged },
        attachmentCount: doc.attachments.length,
        direction: directionOf(doc),
    };
}

/** One message with its full body, for the reading pane. Never the raw relay password. */
export function messageRow(doc: StoredMail) {
    return {
        id: documentId(doc),
        messageId: doc.messageId,
        recipient: doc.recipient,
        from: doc.from,
        to: doc.to,
        cc: doc.cc,
        subject: doc.subject,
        text: doc.text,
        html: doc.html,
        truncated: doc.truncated,
        headers: doc.headers,
        attachments: doc.attachments,
        spam: doc.spam,
        sentAt: doc.sentAt,
        receivedAt: doc.receivedAt,
        direction: directionOf(doc),
    };
}

/** Exactly what a list row needs, and not a body field more. */
const MAIL_LIST_PROJECTION = {
    messageId: 1,
    from: 1,
    to: 1,
    subject: 1,
    snippet: 1,
    receivedAt: 1,
    spam: 1,
    attachments: 1,
    direction: 1,
};

export function clampMailLimit(raw: string | undefined): number {
    const parsed = Number.parseInt(raw ?? '', 10);
    if (Number.isNaN(parsed)) return MAIL_LIST_DEFAULT_LIMIT;
    return Math.max(1, Math.min(parsed, MAIL_LIST_MAX_LIMIT));
}

export function clampMailPage(raw: string | undefined): number {
    const parsed = Number.parseInt(raw ?? '', 10);
    if (Number.isNaN(parsed)) return 1;
    return Math.max(1, parsed);
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A search term longer than this is cut, not refused: the reader typed, the panel listens. */
export const MAIL_SEARCH_MAX_LENGTH = 120;

/**
 * The list filter for `?q=`. One escaped, case-insensitive regex over the fields a reader can
 * actually see: subject, sender name and address, the stored snippet and the full text body.
 *
 * The term is escaped before it reaches Mongo, so `.*` is a literal dot and a star, never a
 * pattern: no runaway regex and no ReDoS on the store. The pattern is bounded by
 * `MAIL_SEARCH_MAX_LENGTH`, so a hostile query cannot ask the database for a huge expression.
 */
export function buildMailListFilter(rawQuery: string | undefined): Filter<MailMessageDoc> {
    const q = (rawQuery ?? '').trim().slice(0, MAIL_SEARCH_MAX_LENGTH);
    if (!q) return {};
    const pattern = new RegExp(escapeRegex(q), 'i');
    // Computed keys: Mongo accepts dotted paths (`from.email`), which the mapped type cannot name.
    const fields = ['subject', 'from.name', 'from.email', 'snippet', 'text'] as const;
    const branches = fields.map((field) => ({ [field]: pattern })) as unknown as Filter<MailMessageDoc>[];
    return { $or: branches };
}

// ---------- routes ----------

/** Constant-time comparison; a length mismatch is refused without comparing bytes. */
export function secureEqual(given: string, expected: string): boolean {
    const a = Buffer.from(given, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

async function requireMailSecret(c: Context, next: () => Promise<void>) {
    const expected = (process.env.MAIL_INBOUND_SECRET ?? '').trim();
    if (expected.length < MAIL_SECRET_MIN_LENGTH) {
        apiLogger.error('Inbound mail refused: MAIL_INBOUND_SECRET is not configured');
        return c.json({ error: 'mail_not_configured' }, 503);
    }
    const given = (c.req.header(MAIL_SECRET_HEADER) ?? '').trim();
    if (!given || !secureEqual(given, expected)) {
        apiLogger.warn('Inbound mail refused: secret mismatch');
        return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
}

export const internalMailRouter = new Hono();

// POST /internal/mail - the Cloudflare Email Worker relays one raw message here.
// Secret first, then the size cap, then the parse. No body is ever logged.
internalMailRouter.post(
    '/internal/mail',
    requireMailSecret,
    bodyLimit({
        maxSize: MAIL_MAX_BYTES,
        onError: (c) => c.json({ error: 'payload_too_large' }, 413),
    }),
    async (c) => {
        const raw = new Uint8Array(await c.req.arrayBuffer());
        if (raw.byteLength > MAIL_MAX_BYTES) {
            return c.json({ error: 'payload_too_large' }, 413);
        }

        const doc = await buildInboundMessage(raw, {
            from: c.req.header('x-wyknot-from'),
            to: c.req.header('x-wyknot-to'),
            size: c.req.header('x-wyknot-size'),
        });

        try {
            const env = validateEnv();
            await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
            const result = await ingestMail(doc, getDb().collection<MailMessageDoc>('mail_messages'));
            apiLogger.info('Inbound mail filed', {
                messageKey: doc.messageKey,
                from: doc.from.email,
                recipient: doc.recipient,
                bytes: raw.byteLength,
                stored: result.stored,
                duplicate: result.duplicate,
                spamFlagged: doc.spam.flagged,
            });
            return c.json({
                ok: true,
                stored: result.stored,
                duplicate: result.duplicate,
                messageKey: result.messageKey,
            });
        } catch (error) {
            // A 503 makes the Worker throw, which is how Cloudflare is asked to retry the delivery.
            apiLogger.error('Inbound mail store error', {
                error: error instanceof Error ? error.message : 'Unknown store error',
                bytes: raw.byteLength,
            });
            return c.json({ error: 'store_unavailable' }, 503);
        }
    },
);

export const mailRouter = new Hono();

// GET /api/mail - newest first, paged and capped, searchable over subject, sender and body text.
mailRouter.get('/mail', verifyAdminToken, async (c) => {
    const page = clampMailPage(c.req.query('page'));
    const limit = clampMailLimit(c.req.query('limit'));
    const filter = buildMailListFilter(c.req.query('q'));

    try {
        const env = validateEnv();
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
        const collection = getDb().collection<MailMessageDoc>('mail_messages');
        const [messages, total] = await Promise.all([
            collection
                .find(filter, { projection: MAIL_LIST_PROJECTION })
                .sort({ receivedAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .toArray(),
            collection.countDocuments(filter),
        ]);
        return c.json({
            ok: true,
            messages: messages.map((doc) => listRow(doc)),
            page,
            limit,
            total,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        });
    } catch (error) {
        apiLogger.error('Mail list error', {
            error: error instanceof Error ? error.message : 'Unknown mail list error',
        });
        return c.json({ error: 'server_error' }, 500);
    }
});

mailRouter.get('/mail/:id', verifyAdminToken, async (c) => {
    const id = c.req.param('id');
    if (!ObjectId.isValid(id)) {
        return c.json({ error: 'invalid_id' }, 400);
    }

    try {
        const env = validateEnv();
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
        const doc = await getDb()
            .collection<MailMessageDoc>('mail_messages')
            .findOne({ _id: new ObjectId(id) });
        if (!doc) {
            return c.json({ error: 'not_found' }, 404);
        }
        return c.json({ ok: true, message: messageRow(doc) });
    } catch (error) {
        apiLogger.error('Mail read error', {
            error: error instanceof Error ? error.message : 'Unknown mail read error',
        });
        return c.json({ error: 'server_error' }, 500);
    }
});

// ---------- outbound: one reply through Brevo, filed beside the incoming mail ----------

/** A reply is plain text; 64 KB of JSON is far above the 20,000-character body cap. */
export const MAIL_SEND_MAX_BYTES = 64 * 1024;

/** `out:` keeps an outbound key from ever colliding with an inbound Message-ID + recipient key. */
export function outboundMessageKey(messageId: string, to: string): string {
    return `out:${messageId.trim().toLowerCase()}|${to.trim().toLowerCase()}`;
}

/**
 * The stored row for a message the panel sent. It carries the same fields the reader and the list
 * need, so sent mail lists beside received mail without a second collection or projection.
 */
export function buildOutboundDoc(
    input: MailSendInput,
    sender: MailAddress,
    messageId: string,
    now: Date = new Date(),
): MailMessageDoc {
    const text = input.text.slice(0, MAIL_BODY_MAX);
    return {
        messageKey: outboundMessageKey(messageId, input.to),
        messageId,
        recipient: input.to,
        from: sender,
        to: [{ name: '', email: input.to }],
        cc: [],
        subject: input.subject,
        text,
        html: textToHtml(text),
        snippet: snippetOf(text, ''),
        truncated: input.text.length > MAIL_BODY_MAX,
        headers: {},
        attachments: [],
        spam: { flagged: false, score: 0, reasons: [] },
        source: 'brevo-outbound',
        direction: 'out',
        sentAt: now,
        receivedAt: now,
        createdAt: now,
    };
}

/** Recording is best effort: a send that left Brevo must not read as a failure in the panel. */
async function recordOutboundMail(doc: MailMessageDoc): Promise<boolean> {
    try {
        const env = validateEnv();
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
        await getDb().collection<MailMessageDoc>('mail_messages').insertOne(doc);
        return true;
    } catch (error) {
        apiLogger.warn('Outbound mail was sent but not recorded', {
            messageKey: doc.messageKey,
            error: error instanceof Error ? error.message : 'Unknown store error',
        });
        return false;
    }
}

// POST /api/mail/send - admin only. Plain text to one recipient through Brevo, then filed as an
// `out` row. The API key is read here, passed to one fetch and never logged.
mailRouter.post(
    '/mail/send',
    verifyAdminToken,
    bodyLimit({
        maxSize: MAIL_SEND_MAX_BYTES,
        onError: (c) => c.json({ error: 'payload_too_large' }, 413),
    }),
    async (c) => {
        const apiKey = (process.env.BREVO_API_KEY ?? '').trim();
        const senderEmail = (process.env.BREVO_SENDER_EMAIL ?? '').trim();
        const senderName = (process.env.BREVO_SENDER_NAME ?? '').trim();

        if (!apiKey || !isValidMailAddress(senderEmail)) {
            apiLogger.warn('Outbound mail refused: Brevo is not configured');
            return c.json({ error: 'mail_not_configured' }, 503);
        }

        const parsed = normalizeSendInput(await c.req.json().catch(() => null));
        if (!parsed.ok) {
            return c.json({ error: parsed.error }, 400);
        }

        const result = await sendBrevoEmail({
            apiKey,
            payload: buildBrevoPayload(parsed.value, {
                email: senderEmail,
                name: senderName || undefined,
            }),
        });

        if (!result.ok) {
            apiLogger.warn('Outbound mail failed at Brevo', {
                status: result.status,
                code: result.code,
            });
            return c.json({ error: result.code, detail: result.message }, result.code === 'brevo_timeout' ? 504 : 502);
        }

        const messageId = result.messageId ?? `out-${crypto.randomUUID()}@whyknot.live`;
        const recorded = await recordOutboundMail(
            buildOutboundDoc(parsed.value, { name: senderName, email: senderEmail }, messageId),
        );
        apiLogger.info('Outbound mail sent', { messageId, recorded });
        return c.json({ ok: true, messageId: result.messageId, recorded });
    },
);
