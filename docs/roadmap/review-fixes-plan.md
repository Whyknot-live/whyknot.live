# Plan: the review round's two blockers and seven should-fixes

Unit: lane `agent/l1` was blocked at `72d2f16` by a 6/10 review. Research and evidence:
`docs/roadmap/review-fixes-research.md`. Token `review`.

## Contract

1. `POST /api/payments/verify` grants only what the stored `payment_orders` row says, only when the
   Razorpay payment is captured, unrefunded, and for that order's amount and currency. A refusal
   names its reason and logs no address.
2. The build makes one request per endpoint per process, with a five-second timeout on every read
   including `/api/sites`, and says in one line when it fell back or when a full page may have
   dropped a published row. A failed read is cached for the process (a production build starts
   clean; a dev server is restarted after the store returns), so one outage cannot turn into a
   request storm. Round 3 closed the `/api/sites` gap this line used to claim: see
   `review-fixes-2-plan.md`.
3. A listing is readable by its maker and, once approved, by everyone; a guessed slug for a pitch
   in progress is a 404.
4. Untrusted paging is clamped on both numbers.
5. The checked-in newsletter seed goes through the same parser as the store.
6. Copy states only what the code did: the score note names the audit or says the numbers are an
   editorial estimate; the signup form asks for an inbox only when the confirm mail left.
7. Every new guard has a test that fails without it.

## Files

Backend:

- `src/routes/payments.ts` — `processVerifyPayment`, `VerifyEffects`, `StoredSubscription`,
  `RazorpayPayment`, `findSubscription`; the route is a thin adapter injecting Mongo, Razorpay and
  the logger.
- `src/routes/submit.ts` — `submissionVisibility`, used by `GET /submissions/:slug`.
- `src/routes/newsletter.ts` — awaits the confirm send and returns `emailSent`.
- `src/utils/email.ts` — `sendConfirmEmailIfEnabled` returns `NewsletterEmailResult`.
- `src/routes/claim.ts` — `verifiedClaimsTruncationWarning`, logged on a full page.
- `src/utils/catalog.ts` — `MAX_OFFSET` and the offset clamp.

Frontend:

- `src/lib/claim-merge.ts`, `catalog-merge.ts`, `newsletter-archive.ts`, `site-merge.ts` —
  module-scope in-flight cache, `AbortSignal.timeout(5_000)`, one-line fallback and truncation
  logs; `parseArchiveIssues`. Round 3 brought `site-merge.ts` onto the same pattern.
- `src/lib/content.ts` — `onceLogger` for the three announcements; the seed parsed by
  `parseArchiveIssues`.
- `src/lib/launch-status.ts` and `pages/launch-status/index.astro` — `badgeVariant`, the
  `listingState` argument, and the maker session on the read.
- `src/lib/newsletter-subscribe.ts` (+ test) and `components/NewsletterSubscribe.astro` — honest
  success copy.
- `pages/sites/[slug].astro` — the score note.

## Tests

`backend/src/tests/payments.test.ts` (8), `submit-session.test.ts` (5), `catalog.test.ts` (1),
`newsletter.test.ts` (2), `claim.test.ts` (1);
`frontend/src/lib/catalog-merge.test.ts` (3), `claim-merge.test.ts` (3 + the rewritten control),
`newsletter-archive.test.ts` (5), `launch-status.test.ts` (4), `newsletter-subscribe.test.ts` (2).

Each was written first and recorded red against `72d2f16`. The one rewritten control that passed
before and after (the already-verified maker) was proved to bite by deleting its guard on the box.

## Gates (mini-arm, exact sha)

- backend: `bun test ./src/tests`, `tsc --noEmit`, `oxlint src`
- frontend: `bun test`, `astro sync && tsc --noEmit`, `oxlint`, `check-tokens.mjs`, `astro build`
- source mirrored with `scripts/mini-sync.sh --apply`, compared by sha256 per changed file.

## Commits

1. `fix(payments): the confirm path grants the stored order, and the webhook bar comes with it`
2. `fix(build): one fetch per endpoint, a clamped page, a private pitch and honest copy`

## Rollback line

Each commit reverts on its own with `git revert <sha>`: neither touches stored data, a schema, an
env var, DNS or a deployment, and `payment_orders` / `subscriptions` rows are only read.

## Out of scope

- The pro/team checkout confirm path (`CheckoutButton.astro:269-311`) and any new subscription
  endpoint: it confirms through the webhook today and that is unchanged.
- A paging scheme for the three capped reads; this round makes the loss visible, not impossible.
- The webhook bar's meaning, sponsor inventory, the mail-in panel, and every taste question the
  review did not raise.
- No push, merge, deploy or delete.
