# Inbound mail: what Cloudflare gives us, and the two traps that shape the build

Research for the inbound half of Jay's 3 Dec 2026 mail pick, verbatim:
**"Cloudflare receives, our worker files it."** Every figure below was read off the provider's
own page on 3 Dec 2026 by the free-mail research pass
(`projects/whyknot-live/drafts/free-mail-2026-12-03.md`), which is the source of record; this file
carries only what the build depends on.

## The receive path, in one line

`MX → Cloudflare Email Routing → Email Worker (relay only) → POST /internal/mail on our Bun API → MIME parse → Mongo → panel read`.

Nothing on Cloudflare's side stores or parses the message; the whole message arrives at our API as
raw bytes. That is deliberate: it keeps the expensive work on a machine we control and leaves
Cloudflare only the SMTP conversation.

## The numbers that decide the design

| Fact | Value | Source (read 3 Dec 2026) |
|---|---|---|
| Inbound mail on Workers Free | **Unlimited**, no per-message charge | <https://developers.cloudflare.com/email-service/platform/pricing/> (dateModified 2026-11-24) |
| Max inbound message | **25 MiB** | <https://developers.cloudflare.com/email-service/platform/limits/> (dateModified 2026-11-30) |
| Routing rules / verified destinations | 200 rules per domain, 200 destinations per account | same limits page |
| Worker free plan | **100,000 requests/day, 10 ms CPU per invocation**, 128 MB memory, 50 subrequests | <https://developers.cloudflare.com/workers/platform/limits/> (dateModified 2026-11-25) |
| Email Worker handler shape | `email(message, env, ctx)`; `from`, `to`, `headers`, `raw` (single-use stream), `rawSize` | <https://developers.cloudflare.com/email-service/api/route-emails/email-handler/> (dateModified 2026-12-02) |

## Trap 1: 10 ms of CPU will not parse MIME

Cloudflare's Workers limits page carries the free-plan figure of **10 ms CPU per invocation**, and
its own email documentation warns that "Email Workers complex handlers may exceed these limits"
(`EXCEEDED_CPU`). A `postal-mime` parse of a 10 MB message with attachments cannot finish in 10 ms.
So:

- the **Worker relays** the raw bytes and does nothing else (`mail-worker/src/index.js`);
- the **API parses** (`backend/src/routes/mail.ts`, `buildInboundMessage`), where the only lift is
  the API's own 30 s request timeout;
- if Cloudflare ever tightens the CPU budget, only the relay step depends on it.

## Trap 2: `message.raw` is a single-use stream, and deliveries are retried

- `message.raw` can be read **once**. The worker reads it once, straight into the POST body
  (`new Response(message.raw).arrayBuffer()`); it never reads it again.
- Cloudflare can re-invoke the handler for the same message, and the same mail can arrive twice for
  other reasons. **Idempotency key: `Message-ID` + recipient**, stored as `messageKey`
  (`backend/src/routes/mail.ts`, `messageKeyOf`), enforced by a unique index in
  `backend/src/utils/mongo.ts`.
- `ctx.waitUntil()` must not be used to delay the SMTP reply, so the worker never calls it: the
  `await fetch(...)` completes inside the handler.
- A message with **no `Message-ID`** still dedupes: the key falls back to
  `sha256(raw bytes)` + recipient, so a byte-identical retry produces the same key.

## Why the API and not R2/D1

The free plan could hold the raw `.eml` in R2 (10 GB-month) and metadata in D1 (5 GB), and that was
the research's first sketch. It is not needed for this unit: one POST carries the raw bytes to the
API, and Mongo holds the parsed document. Adding R2/D1 now would be a second store with no reader.
Raw-archive-forever is a later decision, not a dependency of filing one message.

## What this research does NOT prove

- **No account, no DNS record, no worker deploy, no real message** was made in this pass. Every
  mechanism above is documented, not observed; the first real proof is one test message sent after
  Jay turns Email Routing on.
- Whether Cloudflare always adds an `Authentication-Results` header (SPF/DKIM/DMARC) to the message
  handed to a Worker is carried over from an earlier note and **not re-checked**. The spam guard
  therefore uses the message content only, and does not claim to verify a sender.
- The free tier's durability is not promised anywhere: inbound is "Unlimited" today inside a
  product (Email Service) Cloudflare repriced in Nov 2026.

## Provider decision this unit implements

Jay's pick (ASK.md rows 9 and 11): Cloudflare Email Routing + one Email Worker for receiving, Brevo
free (300/day, with its footer) for sending. This unit builds **receiving only**; sending is a later
unit. `docs/roadmap/mail-panel-research.md` holds the full option table and the Ambica reference map.
