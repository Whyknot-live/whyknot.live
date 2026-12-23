# Review round: the nine findings, what was wrong, and where each one lives

Unit: the blocked review of lane `agent/l1` at `72d2f16` (scored 6/10). This file is evidence;
`review-fixes-plan.md` is the plan that lands the fixes. Both carry the token `review` so the next
session finds them.

The review named two blockers and seven should-fixes. Nothing here is a redesign: every item is a
gate the code did not have, a claim the copy did not earn, or a test that could not fail.

## Blocker 1 — the confirm path trusted the caller

- **Where:** `backend/src/routes/payments.ts:149-213` before this change.
- **What was wrong:** `POST /payments/verify` verified the Razorpay HMAC and then granted
  `parsed.data.plan` to `parsed.data.email`. The stored order was only consulted when the caller
  asked for `plan === 'verified'`, and only against a hard-coded constant. A valid signature for a
  ₹999 Verified order therefore bought Team for someone else's address: the signature proves the
  payment exists, not what it bought.
- **Source:** Razorpay's payment-signature check (`https://razorpay.com/docs/api/payments/`,
  read 2026-12-03) binds `order_id|payment_id`; the order, not the browser, is the record of
  amount, currency and buyer. The webhook already applied this bar (`docs/roadmap/payments-bar-research.md`).
- **Fix:** one exported `processVerifyPayment` (`payments.ts:211`) with injected effects. It looks
  the order up in `payment_orders` by `razorpay_order_id`, refuses when it is absent, refuses when
  the requested plan or address differ from the stored row, fetches the payment, and applies the
  same bar as the webhook — captured, nothing refunded, amount and currency equal to the order's.
  The grant uses the stored email and plan. Refusals name the reason and log no address.
- **Tests:** `backend/src/tests/payments.test.ts:460-610` — eight controls: a dearer tier and
  another address, a refunded payment, an uncaptured payment, an unknown order, the honest grant
  once and only once on replay, a subscription confirm with no stored row, an amount the order did
  not buy, and a bad signature.

## Blocker 2 — a build fetched the same endpoint once per page

- **Where:** `frontend/src/lib/claim-merge.ts:171`, `catalog-merge.ts:195`,
  `newsletter-archive.ts:168` (the old bodies).
- **What was wrong:** each module fetched its endpoint on every call, with no timeout. Astro
  renders every page in one build, so a 300-page build issued hundreds of requests to one API whose
  global limit is 100/min (`docs/API.md:34`). Past the limit the store answers 429, the fetch
  returns null, and the build silently ships a board or badge list with rows missing. A half-open
  socket could hang the whole build.
- **Source:** `docs/API.md:34` (100 requests per minute per IP).
- **Fix:** each module caches the in-flight promise at module scope, keyed by base URL and the
  fetch implementation, so N renders share one request; every fetch carries
  `AbortSignal.timeout(5000)`; both the fallback and a possible truncation are logged once.
  `frontend/src/lib/content.ts` routes the one-line announcement through `onceLogger`.
- **Tests:** one per module — `claim-merge.test.ts:238-275`, `catalog-merge.test.ts:190-226`,
  `newsletter-archive.test.ts:199-236`: a counting stub sees **one** call across fifty invocations
  and receives an `AbortSignal`; a timeout rejection returns the fallback and logs exactly one
  line; a full page logs that an older row may be missing.

## Should-fix 1 — the status badge painted an approved listing as a warning

- **Where:** `frontend/src/pages/launch-status/index.astro:97` (old line) passed `outcome.state`,
  which is the transport result (`'ok'`), where the tone table expects the listing's state.
- **What was wrong:** `VARIANTS['ok']` is undefined, so every listing — approved included — fell
  back to `warning`. The one state a maker most wants to read rendered wrong.
- **Fix:** the tone table moved out of the page into `badgeVariant` (`frontend/src/lib/launch-status.ts:113-120`)
  and the page now passes `outcome.listingState`.
- **Tests:** `frontend/src/lib/launch-status.test.ts:209-221` — approved is `success`, rejected is
  `danger`, and `'ok'` is not a success.

## Should-fix 2 — a guessable slug exposed an unannounced pitch

- **Where:** `backend/src/routes/submit.ts:268-303` (old `GET /submissions/:slug`).
- **What was wrong:** the route returned the public view of any stored submission, whatever its
  status. Slugs are `slugify(name)` then `-2`, `-3`, so anyone could enumerate queued and rejected
  pitches and read a tagline and reserved day before the maker ever saw them live.
- **Fix:** one `submissionVisibility` (`submit.ts:188`). Approved is public without the story; the
  maker session for that exact slug and handle sees the listing and its story; everything else
  answers the same 404 as a missing listing. The status page now presents the maker session
  (`launch-status/index.astro:82-95`, `launch-status.ts:148-163`).
- **Tests:** `backend/src/tests/submit-session.test.ts:157-190` (five controls, including another
  listing's session and another handle on the same slug) and
  `frontend/src/lib/launch-status.test.ts:179-206` (the header is sent when a key exists and never
  when it does not).

## Should-fix 3 — an untrusted offset

- **Where:** `backend/src/utils/catalog.ts:85-92` (old `pageWindow`).
- **What was wrong:** `limit` was clamped to 60; `offset` was passed through, so
  `?offset=999999999` forced a near-full collection scan on every request.
- **Fix:** `MAX_OFFSET = 10_000` (`catalog.ts:84`) and the same `Math.min` treatment for offset.
- **Tests:** `backend/src/tests/catalog.test.ts:122-125`.

## Should-fix 4 — a full page could drop an already-published item silently

- **Where:** `backend/src/routes/claim.ts:339`, `frontend/src/lib/catalog-merge.ts:191`,
  `frontend/src/lib/newsletter-archive.ts:163` (the old reads).
- **What was wrong:** each read asks for one capped page (500 claims, 60 launches, 50 issues). When
  the store held more, the oldest rows vanished with no line in the build log — a live badge, a
  published launch or a sent issue simply missing.
- **Fix:** each read compares the row count with the cap and logs one line naming the risk
  (`claim.ts:301` and `:352`; `catalog-merge.ts:255`; `newsletter-archive.ts:244`;
  `claim-merge.ts:238`). No paging scheme is added here; that is a separate change.
- **Tests:** `backend/src/tests/claim.test.ts:207-213` plus the full-page cases in the three
  frontend module tests named under Blocker 2.

## Should-fix 5 — a malformed seed row reached the page

- **Where:** `frontend/src/lib/content.ts:101` (old `mergeIssues([], seed)`).
- **What was wrong:** the store's rows were parsed and validated before rendering; the checked-in
  `newsletter.json` seed was trusted as-is. A hand-edited row with four rising entries would render
  a half issue.
- **Fix:** `parseArchiveIssues` (`newsletter-archive.ts:137`) applies the same parser to the seed
  and drops or dedupes a bad row.
- **Tests:** `frontend/src/lib/newsletter-archive.test.ts:238-252`.

## Should-fix 6 — two claims the code did not earn

- **Where (a):** `frontend/src/pages/sites/[slug].astro:93-96` said "Overall blends editorial
  judgment with verified performance" and "Performance metrics evaluated upon library entry".
- **What was wrong (a):** a stored site's overall and four bars are the screener's measurements
  (`backend/src/utils/sites.ts:121-125`, `frontend/src/lib/site-merge.ts:198-209`); nothing blends
  editorial judgment into them, and a site that was never scanned has no measurements at all. The
  copy claimed both.
- **Fix (a):** the note now states the audit and its date when there is one, and says plainly that
  the scores are an editorial estimate when there is not.
- **Where (b):** `frontend/src/components/NewsletterSubscribe.astro:54,84,155` promised "Check your
  inbox to confirm" after any 2xx, while `backend/src/routes/newsletter.ts:220` fired the send and
  returned `{ ok, pending }` without saying whether a mail left. In development, or when the
  provider refused, the reader waited for a mail that never existed.
- **Fix (b):** the route awaits the send and returns `emailSent` (`newsletter.ts:222`,
  `utils/email.ts:170-190`); the form branches on it through `subscribeSuccessMessage`
  (`frontend/src/lib/newsletter-subscribe.ts:13-17`). The unsent case says the entry is not
  active rather than "try again", because a second submit answers 409 without sending anything
  (`newsletter.ts:229-232`), and the 409 branch no longer says "See you Sunday" for a row that may
  still be waiting for its first mail.
- **Tests:** `backend/src/tests/newsletter.test.ts:306-336` (the disabled result, and a source guard
  that the await precedes the reported value) and
  `frontend/src/lib/newsletter-subscribe.test.ts` (no inbox claim without a send). The confirm
  page's own copy already reports only what the API answered and is unchanged.

## Should-fix 7 — a test that could not fail

- **Where:** `frontend/src/lib/claim-merge.test.ts:125-130`.
- **What was wrong:** "an already-verified maker is never lowered" called
  `applyVerifiedClaims([before], [], [])` with an empty claim list, and `applyVerifiedClaims` returns
  early when there are no claims — so the guard under test never ran. Deleting the guard left the
  test green.
- **Fix:** the test now passes a real claim for the same maker, so the guard is the only thing that
  can keep the object and its own day.
- **Proof it bites:** with `if (maker.verified) return maker` deleted on the box, this test and
  "keeps its own approval day" both fail (`2 fail`); restored, they pass.

## What was not done

- The pro/team checkout path in `frontend/src/components/CheckoutButton.astro:269-311` still
  confirms through Razorpay's handler and relies on the `subscription.charged` webhook. It never
  calls `/payments/verify`, so Blocker 1 does not touch it; adding a server-side subscription
  confirm there is its own unit.
- No paging scheme for the three capped reads: this round only makes the loss visible.
- No change to the webhook bar's meaning, no Razorpay field invented, no deploy, no DNS.
