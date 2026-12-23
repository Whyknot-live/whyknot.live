# A mail panel for whyknot.live: what it must do, what we can build it on

Research for Jay's 3 Dec 2026 ask ("research the Ambica project, which has a mail dashboard —
Ambica is a REFERENCE only; Gmail is the other reference for features. We custom-code ours for
Whyknot. Start with research, not code"). Read on 2026-12-03. Nothing is built from this file; the
build waits for his pick (ASK.md row 11).

## What the reference does (Ambica)

Backend — `ambica_opt/Backend/src/routes/inbox.ts`:

| Capability | Where | What it does |
|---|---|---|
| Inbound webhook | `:31` | `POST /api/inbox/webhook/inbound`, one endpoint that accepts "Brevo Inbound or Cloudflare Email Worker" payloads, secret header checked (`:40-46`) |
| Normalise + dedupe | `services/inbox.service.ts:57`, `:155` | turns either payload into one shape; skips a duplicate `messageId` on retry (`:160`) |
| Threading | `services/inbox.service.ts:46` | groups by normalised subject + participants |
| List/search/filter | `routes/inbox.ts:242` | folder (`inbox/unread/starred/sent/outreach/spam/archive/trash`), free-text search, tag, has-attachment, mailbox, paging |
| Thread detail | `:419` | messages in a thread with headers and direction |
| Attachments | `:516` | per-message attachment download by index |
| Star / archive / spam / read | `:717`, `:746` | single and bulk updates |
| Reply / compose | `:860`, `:960` | sends through the provider, stores the outbound message in the thread |
| Tracking | `:75`, `:112` | open pixel and click redirect, per-message tracking record |
| Unsubscribe | `:231` | GET+POST one-click unsubscribe |
| Spam pre-flight | `:988`, `services/spamGuard.service.ts:37` | content score before send; suppression list (`:108/:117`); daily warmup allowance (`:215`) |
| Analytics | `:998` | counts by folder/status |
| Push | `:1050-1116` | web-push subscription for new mail |
| Sync | `:943` | counts and latest message per mailbox (a health/sync stub, not IMAP) |

Frontend — `ambica_opt/admin/src/views/Inbox.tsx` + `components/inbox/` (sidebar folders, thread
row, thread detail, compose modal, attachment preview, action bar, mobile folder sheet,
`inboxTypes.ts` folders and trade labels). Delivery knowledge — `pm/BREVO_DELIVERABILITY_AND_SETUP_GUIDE.md`
(domain authentication, warmup, spam rules).

## What our panel must do (feature list, Gmail as the second reference)

1. **Read**: inbox, sent, archive, spam, trash; unread and starred views; threads grouped with
   participants and message count.
2. **Reply and compose**: reply in-thread (In-Reply-To/References), new mail, attachments, save as
   draft, plain-text and HTML bodies.
3. **Search**: subject, sender, recipient, body text, date range, has-attachment, label/address.
4. **Attachments**: preview and download, size limits, virus-scan posture stated.
5. **Spam and safety**: mark spam/not-spam, block sender/domain, suppression list, spam-score
   pre-flight for anything we send, link and attachment warnings.
6. **Routing and aliases**: which addresses exist (`hello@`, `privacy@`, `legal@`, `support@`), where
   each lands, catch-all, reply-from alias choice.
7. **Audit**: who read/replied/deleted/exported what and when; delivery events (sent, delivered,
   bounced, complained, opened) per message; immutable log separate from the inbox.
8. **Deliverability**: SPF/DKIM/DMARC status per sending domain, bounce and complaint rate, warmup
   pace, suppression growth.
9. **Notifications**: new-mail badge, optional web push or email digest.
10. **Privacy**: retention policy and delete-on-request path (the addresses include `privacy@`),
    data residency, who can read mail (admin roles).

## What each provider gives, with its real limits (read 3 Dec 2026)

**Resend** (already the sender in `backend/src/utils/email.ts:38`):
- Free: 3,000 emails/month, **100/day**, 3 domains, **3 inboxes**, inbound email on every plan,
  30-day data retention, 1 webhook endpoint, attachments, threads, reply by API, agent access by
  API/MCP. Paid Pro $20/month: 50,000/month, no daily limit, 5 webhooks.
  Sources: <https://resend.com/pricing>, <https://resend.com/docs/dashboard/receiving/introduction>.
- Receiving on a custom domain needs an MX record for that domain; their inbox product stores and
  threads the mail and exposes it by API, so a panel can be a thin UI over their API.
- 30-day retention is the catch: search and audit beyond a month need our own copy.

**Cloudflare Email Routing** (the DNS is already on Cloudflare):
- Free; up to 200 routing rules per domain, 200 verified destinations per account, 25 MiB inbound;
  a rule can deliver to a Worker instead of a mailbox.
  Source: <https://developers.cloudflare.com/email-service/platform/limits/>.
- Email Workers on the Workers Free plan: 100,000 requests/day, 10 ms CPU per invocation, 128 MB.
  Source: <https://developers.cloudflare.com/workers/platform/limits/>.
- Gives forwarding today; a Worker can POST each message to our backend for storage and threading.

**Brevo** (Ambica's sender): free 300 emails/day; inbound parsing is documented as a webhook
feature and is what Ambica's endpoint accepts. Sources: Ambica guide `:6`,
<https://developers.brevo.com/docs/inbound-parse-webhooks>.

**Zoho Mail**: free plan is one domain, up to 5 users, 5 GB/user, and **IMAP/POP/ActiveSync are not
included**, so syncing a panel over IMAP needs a paid Mail plan. Source:
<https://www.zoho.com/mail/zohomail-pricing.html>.

## The constraint that decides the shape: one MX owner

`hello@`, `privacy@`, `legal@`, `support@` all live on the apex `whyknot.live`. A domain has one MX
record set, so exactly one of these can own inbound:

- Cloudflare Email Routing (forward to Gmail or to a Worker), or
- Resend Receiving (store in Resend inboxes, read by API), or
- Zoho/Google (store in a hosted mailbox).

Jay's item 1 asked for Email Routing rules; item 2 asks for a panel. If the panel is built on
Resend's inbound, those four rules are not needed — Resend receives every address on the domain and
the panel replaces forwarding. If the panel is built on a Cloudflare Worker, the rules stay. The
pick decides the DNS plan, so the two items must be applied together, never half of each.

## Build options (rack, ASK.md row 11)

- **A. Resend inbound + our panel over the Resend API** — least code, $0, mail readable in our own
  admin UI; 100 received/day and 30-day provider retention, so we mirror the text we need to keep.
- **B. Cloudflare Email Routing → Email Worker → our backend + Mongo** — $0, unlimited addresses,
  full retention and audit in our database, Ambica's proven shape; most code (MIME parse, threads,
  attachments, spam) and no provider spam filtering.
- **C. Hosted mailbox (Zoho Mail or Google Workspace) + sync into our panel** — a real inbox with
  provider spam filtering and storage, mail survives our panel being down; per-user cost, IMAP/API
  sync, and the most integration work.
- **D. Forward only (Email Routing → Gmail), no panel** — $0, zero code, the four addresses stop
  bouncing today; does not meet the panel ask, but is the safe stopgap if the panel slips.

Recommended: A, with B's own-copy mirror for audit beyond 30 days; D only as a same-day stopgap if
the DNS change waits.
