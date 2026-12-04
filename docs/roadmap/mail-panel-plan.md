# Plan: the mail panel reads, searches and replies

Unit: the reading and replying half of Jay's 3 Dec 2026 mail pick. The receiving half is
`mail-inbound-plan.md`; this file covers what was added on top of it.

Research: `docs/roadmap/mail-panel-research.md` (what Ambica and Gmail do, and why ours is
custom-coded) and `mail-inbound-research.md` (the relay, the idempotency key, the size ceiling).

## What is built

| File | What it is |
|---|---|
| `backend/src/routes/mail.ts` | `buildMailListFilter` for `?q=`; `POST /api/mail/send`; `buildOutboundDoc` and `outboundMessageKey`; `direction` on the stored row, the list row and the message row |
| `backend/src/utils/brevo.ts` | one POST to `https://api.brevo.com/v3/smtp/email`, address and body validation, the payload builder, the text-to-HTML mirror, the error mapper and the timeout |
| `backend/src/utils/env.ts` | `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`, all optional so an existing deploy keeps booting |
| `backend/.env.example` | the three names, documented, empty (never a value) |
| `admin/src/pages/mail.astro` | list, search, reader, headers, attachment refs, reply form |
| `admin/src/styles/mail.css` | the panel's own styles, built from the shared tokens only |
| `admin/src/layouts/AdminLayout.astro` | a `Mail` link in the section nav |
| `backend/src/tests/mail-search.test.ts` | search-filter tests |
| `backend/src/tests/mail-send.test.ts` | address, request, payload, error and outbound-row tests |

## Search

`GET /api/mail?q=` is one escaped, case-insensitive regex over five fields: `subject`,
`from.name`, `from.email`, `snippet` and `text`. The term is trimmed and cut at 120 characters
(`MAIL_SEARCH_MAX_LENGTH`) and every regex character is escaped before it reaches Mongo, so a
query is always a literal search: no ReDoS and no way to ask the store for a large expression.
Page, limit and the `clampMailLimit` bound are unchanged.

## Send

`POST /api/mail/send` is admin-token protected, capped at 64 KB of JSON, and accepts
`{ to, subject, text, replyTo? }`:

- `to` and `replyTo` must be valid addresses (zod email, 254 max); `subject` is required and
  capped at 200 characters; `text` is required and capped at 20,000 characters;
- without `BREVO_API_KEY` or a valid `BREVO_SENDER_EMAIL` the route answers **503**
  `mail_not_configured`, before any body is parsed beyond the size cap;
- the request to Brevo is one POST with `api-key` and `content-type: application/json`, a body
  of `{ sender, to: [one], subject, textContent, htmlContent, replyTo? }`, and a 10-second
  `AbortSignal.timeout`;
- Brevo's answer maps to a small code and a plain sentence: `brevo_credits_exhausted` (402 or
  `not_enough_credits`), `brevo_auth_failed` (401/403), `brevo_rate_limited` (429),
  `brevo_unavailable` (5xx), `brevo_rejected` (400/422, keeping Brevo's own message because it
  names the real problem), `brevo_timeout` (no answer in 10 s, message may still have left) and
  `brevo_unreachable` (no connection). A timeout answers **504**, every other provider failure
  **502**;
- the API key is only ever a request header. Nothing logs, returns or embeds it.

## The outbound row

`direction` is a new optional field on `mail_messages` (`'in' | 'out'`, read as `'in'` when
absent), so rows filed before today still read as inbound and no migration script is needed.
`source` gains `'brevo-outbound'`. A sent reply files one row with:

- `messageKey` = `out:<brevo message id>|<recipient>`, so it can never collide with an inbound
  `Message-ID` + recipient key under the existing unique index;
- `from` = the configured Brevo sender, `to` = the one recipient, the plain text and its HTML
  mirror, the same snippet, empty `cc`/`headers`/`attachments`, `spam` unflagged;
- `sentAt`, `receivedAt` and `createdAt` = the send time; `direction: 'out'`.

Recording is best effort. If the insert fails after Brevo accepted the message, the route still
answers `ok: true` with `recorded: false` and the panel says the reply may not appear in the
list. A send that left must never look like a failure.

## Panel

One admin route, `/mail`: a search box wired to `q`, the list (sender or, for outbound rows,
recipient; subject; time; two-line snippet; spam, sent and attachment flags), and a pager. The
reader shows from, to, received time, the spam note, the plain-text body, the attachment refs
(name, type, size) and the stored headers behind a disclosure button. The reply form prefills
the sender address and a `Re:` subject, calls `/mail/send` and reports the mapped error.

Controls are hand-built from the shared tokens: hairline borders, small radii, mono for times
and counts, light and dark from `:root` / `[data-theme="dark"]`. No native `select` or date
chrome, no icon library, no blur. The layout is one column below 960 px and the reader's meta
becomes a single column at 600 px, so nothing clips at the narrow breakpoint.

## Not built (deliberate)

- No HTML rendering of a message body: the reader shows the plain text part only. Rendering
  remote HTML in an admin panel is its own unit with its own safety review.
- No attachment download: refs only, as the receiving unit decided.
- No threads, folders, archive or delete: the list is one stream, newest first.
- No draft compose or bulk send.
