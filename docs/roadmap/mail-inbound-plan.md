# Plan: inbound mail filed once, and readable by the panel

Unit: the receiving half of Jay's 3 Dec 2026 mail pick — **"Cloudflare receives, our worker files
it"** and **"Brevo free, with its footer"**. This unit builds receiving only.

Research: `docs/roadmap/mail-inbound-research.md` (the 10 ms trap, the 25 MiB ceiling, the
idempotency key) and the provider survey in `docs/roadmap/mail-panel-research.md`.

## What is built

| File | What it is |
|---|---|
| `mail-worker/src/index.js` | Cloudflare Email Worker: forwards the raw message to the API, refuses over 25 MiB, logs one structured line per message, never parses MIME, never calls `ctx.waitUntil` |
| `mail-worker/wrangler.toml` | Worker config; no secret in the file; `MAIL_API_URL` as a var |
| `backend/src/routes/mail.ts` | `POST /internal/mail` (secret, 25 MiB cap, MIME parse, idempotent store, spam flag) and `GET /api/mail`, `GET /api/mail/:id` (admin token) |
| `backend/src/index.ts` | Mounts `internalMailRouter` at `/` and `mailRouter` at `/api` |
| `backend/src/utils/mongo.ts` | `mail_messages` indexes: unique `messageKey`, `receivedAt` descending |
| `backend/src/utils/env.ts` | `MAIL_INBOUND_SECRET` (optional; the route fails closed without it) |
| `backend/.env.example` | the same variable name, documented, empty (never a value) |
| `backend/src/routes/admin.ts` | `verifyAdminToken` exported so the mail reads reuse it instead of a second copy |
| `backend/package.json` | `postal-mime` as a direct dependency |
| `backend/src/tests/mail.test.ts` | the tests below |

## Store shape

`mail_messages` keeps one document per message:

- `messageKey` = lowercased `Message-ID` + `|` + lowercased recipient; **unique index**. No
  `Message-ID` header → the key falls back to `sha256(raw)` + recipient so a byte-identical retry
  still dedupes.
- `messageId`, `recipient`, `from`, `to`, `cc`, `subject`, `text`, `html`, `snippet`,
  `truncated`, `headers` (first 100, values capped at 4 KB), `attachments` (**refs only**:
  filename, mimeType, size), `spam` (`{ flagged, score, reasons }`), `source`, `sentAt`,
  `receivedAt`, `createdAt`.
- Body parts are capped at 256 KB each (`MAIL_BODY_MAX`) so a hostile message cannot push a
  document past Mongo's 16 MB limit; `truncated: true` says so on the row.

No migration script: the collection and its indexes are created on the existing `connectMongo`.

## Routes

- `POST /internal/mail` — `x-wyknot-mail-secret`, constant-time compared (`timingSafeEqual`).
  Missing/wrong secret → **401**; no secret configured → **503** (fail closed); over 25 MiB →
  **413**; store failure → **503** so the Worker throws and Cloudflare retries. Idempotent: a
  retry answers `duplicate: true` and stores nothing. No body is ever logged.
- `GET /api/mail?page=&limit=&q=` — admin token, newest first, `limit` capped at 50 (default 20),
  `q` searches subject, sender name and address, snippet and body text with an escaped,
  length-bounded regex (see `mail-panel-plan.md`). The projection and `listRow` are
  whitelists: a list row carries a 160-character snippet and **never** `text`, `html` or `headers`.
- `GET /api/mail/:id` — admin token, one message with its full body and headers.

## Spam guard

A small content pre-filter with its own shape (not a copy of Ambica's): trigger phrases, mostly
uppercase subject, more than one exclamation mark in the subject, more than 20 links in the body.
Score ≥ 4 flags the message. **It flags; it never drops** — the flag, score and reasons are stored
and the row is written either way. It does not claim to verify the sender: Cloudflare's
`Authentication-Results` behaviour is NOT VERIFIED (see the research file).

## Tests (`backend/src/tests/mail.test.ts`, written before the route worked)

1. a wrong secret is refused with 401;
2. a missing secret is refused with 401;
3. no configured secret fails closed with 503;
4. a body over 25 MiB is refused with 413 (and the cap equals 25 MiB);
5. a duplicate `Message-ID` + recipient stores one row; the retry reports a duplicate;
6. the same `Message-ID` to two recipients stores two rows;
7. a duplicate-key race is reported as a duplicate, not thrown;
8. a message with no subject, no text and no html is stored, not thrown;
9. a message with no `Message-ID` still gets a stable key;
10. a spam-shaped message is stored **with** its flag;
11. an ordinary message is stored unflagged;
12. a list row carries a snippet, never `text`/`html`/`headers`;
13. the mounted app refuses `GET /api/mail` and `GET /api/mail/:id` without an admin token (401),
    and `/api/internal/mail` is not a path at all (404);
14. source guards: the list route is admin-only, newest first and whitelisted; the internal route
    is mounted at `/` not `/api`; `mail_messages` has both indexes.

The suite is green as a whole (202 tests across 13 files), not just file by file: the first version
of the size test allocated a 26-million-character string and starved the other files' 5 s timeout,
so it sends bytes instead.

## Gates (the Mac never computes)

Run on mini-arm in `~/dev/whyknot-l1/backend`:

```
bun test ./src/tests
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/oxlint src
```

Detached through Fleet, so the verdict is a real exit line:
`~/.local/bin/fleet run mini-arm wykn-mail-api '<cmd>' 1800 light`, then
`~/.local/bin/fleet stat mini-arm wykn-mail-api --tail 200`.

## Rollback (one line each)

| Change | Undo |
|---|---|
| `postal-mime` dependency | `bun remove postal-mime` in `backend/`, then remove the tests and route (below) |
| the route and its mount | delete `backend/src/routes/mail.ts`, remove its two import/mount lines in `backend/src/index.ts`, remove the `mail_messages` index block in `backend/src/utils/mongo.ts`, remove `MAIL_INBOUND_SECRET` from `backend/src/utils/env.ts` and `backend/.env.example` |
| the read surface | the two `mailRouter.get` blocks in `backend/src/routes/mail.ts` |
| the worker | delete `mail-worker/`; if it were deployed, `wrangler delete whyknot-mail` (owner's step) |
| the stored rows | `db.mail_messages.drop()` on the store (owner's gate — deletes data) |

`postal-mime` is **MIT-0** (MIT without the attribution clause), zero dependencies, already present
in the lockfile as `resend`'s own parser at 2.7.6 — the direct range reuses that exact version
rather than adding a second copy.

## Out of scope (deliberately not built)

- **Sending**: no Brevo, no reply, no compose. That is the next unit.
- **Panel UI**: no screen, no Astro page, no styles. This unit ends at the API.
- **Threading**: `In-Reply-To`/`References` are kept in `headers` but not grouped into threads.
- **Attachment bytes**: refs are stored; the bytes are not downloaded from anywhere and no R2 bucket
  exists.
- **Raw `.eml` archive**: no R2/D1 copy. One store, one reader.
- **Deploy**: no Cloudflare account, token, worker deploy, route or DNS record. `wrangler.toml` and
  the worker are code and config only.

## What Jay has to do before a real message lands

1. Turn on Email Routing for `whyknot.live` and add the four routes (ASK.md row 10, his DNS).
2. Create the Worker from `mail-worker/` and set its two variables (names below); add each route as
   "Send to a Worker".
3. Set the same secret on the API host.

## Environment variable names (never values)

| Where | Name |
|---|---|
| Worker | `MAIL_API_URL` |
| Worker | `MAIL_INBOUND_SECRET` |
| API | `MAIL_INBOUND_SECRET` (same value, 16 characters or longer) |
