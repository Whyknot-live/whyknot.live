# The payments bar: what grants, what refuses, and why

Unit: the money paths on the webhook and the browser confirm route (Jay's 3 Dec 2026 decision on
whyknot-live ASK.md row 4, plus the 3 Dec money-fix round).
Scope: the grant decision in `backend/src/routes/payments.ts`, both callers of it: the Razorpay
webhook (`processWebhook`) and the browser confirm path (`processVerifyPayment`, `payments.ts:225`).
That confirm path was rewritten on this branch and is **in scope**: it now enforces the same bar,
reads the grant from the stored order or subscription, and refuses with a named error.

## What the code did before

- Webhook grant (`backend/src/routes/payments.ts:345` before this change): any
  `payment.captured` / `order.paid` with an email granted `verified`. It read no `status`, no
  `amount_refunded`, no `refund_status`, and never looked at the stored order, so an uncaptured or
  refunded payment could buy the tier.
- The same event flipped a sponsor `slot_orders` row paid at `payments.ts:354`, also without a bar.
- The browser confirm route trusted `plan` and `email` from the request body once the HMAC matched,
  and only looked the order up for `plan === 'verified'`, so one valid signature for the cheapest
  order bought any tier for any address.
- One payment could grant twice: confirm deduped on the payment id, the webhook on its event id,
  so a browser confirm after (or before) Razorpay's `payment.captured` ran two grants.
- A confirm whose grant threw once kept its dedupe key, so every retry answered
  `200 {"ok":true}` and granted nothing, permanently.
- `commit 311ee07` (29 Nov, on `dj/features`) carried a fix with negative controls, but it never
  landed in the lane's file; its tests assert the same bar.

## What the provider actually sends

Sources read 2026-12-03:

- Razorpay Payments API (`https://razorpay.com/docs/api/payments/`): a payment's `status` moves
  `created -> authorized -> captured`; only `captured` means the money has been taken.
- Razorpay webhook payloads (`https://razorpay.com/docs/webhooks/payments/`): `payment.authorized`
  and `payment.captured` arrive independently and can arrive out of order; the payment entity
  carries `status`, `amount`, `currency`, `amount_refunded` and `refund_status`.
- The stored order the payment was created for lives in `payment_orders`
  (`payments.ts:76`, fields `orderId`, `email`, `plan`, `amount`, `currency`).
- Subscription charges carry a `subscription` entity; the row our `create-subscription` wrote
  lives in `subscriptions` (`payments.ts:126`, fields `subscriptionId`, `email`, `plan`, `status`).
- Sponsor slot orders live in `slot_orders` (`backend/src/routes/sponsor.ts:136`,
  `markSponsorOrderPaid`), not in `payment_orders`, so an order lookup that returns null for a slot
  order is correct and must not block the flip.

## The bar

Grant only when all of these hold:

1. the payment's `status` is `captured`;
2. nothing has been refunded: `amount_refunded` is 0 or absent and `refund_status` is null;
3. the stored order exists for that `order_id` (webhook payment events), or the stored subscription
   exists for that `subscription_id` (confirm and `subscription.charged`);
4. the captured `amount` and `currency` equal the stored order's — a missing field is a mismatch,
   not a skip (defence in depth: Razorpay always sends both);
5. this payment has not already granted: the money-scoped dedupe key `grant:<paymentId>` is claimed
   before the grant, so the webhook and the confirm path grant one payment once between them,
   whichever arrives first.

Anything else returns 200 with no grant and one named warning, so Razorpay neither retries nor
reopens a settled refusal. The confirm path answers a refusal with 400 and its named `error`
instead, since a browser client can act on it; a failure of its own side effects (a database blip
on the grant) returns 500 and unpublishes the key, so the client's retry grants.

A subscription charge (`subscription.charged`) carries the same capture and refund bar. Its plan is
the **stored subscription row's** plan: a team subscriber's charged event whose entity carries no
notes used to read as `pro` by default, and a charge with no stored row now grants nothing.

The grant email is the stored order's (or stored subscription's) email, not the payload's — the
record was created from the signed-in address, and it is the address that paid.

## The confirm path's own negative controls

The browser confirm path is proved by the same tests (`backend/src/tests/payments.test.ts`,
"POST /payments/verify"): a valid signature asking for a dearer tier and another address is refused
(`order_mismatch`); an unknown order is refused (`order_not_found`); an uncaptured payment
(`payment_not_captured`), a refunded one (`payment_refunded`), a mismatched amount
(`amount_mismatch`) or currency (`currency_mismatch`) is refused; a payment with no amount or
currency is refused; a missing subscription row is refused; a replayed confirm grants once; and a
confirm whose grant throws once returns an error, lets the retry grant, and still grants exactly
once after a further replay.

## The negative controls

Each one must fail if its guard is removed (tests in `backend/src/tests/payments.test.ts`):

- authorised but not captured -> no grant, no slot flip;
- partially refunded capture -> no grant;
- `refund_status` set at zero refunded -> no grant;
- amount mismatch -> no grant;
- currency mismatch -> no grant;
- amount or currency absent -> no grant (defence in depth);
- order not in the store -> no grant;
- order lookup not wired (fail closed) -> no grant;
- uncaptured subscription charge -> no grant;
- subscription charge with no stored row -> no grant;
- team subscriber with no notes on the event -> grants `team` from the stored row, not `pro`;
- one payment confirmed in the browser and delivered by webhook, in either order -> exactly one
  grant;
- sponsor slot flips only on a paid-in-full capture.

## Not done, and not decided

These are decisions for the owner. None of them is changed by this round, and each one is a gap the
independent money reviewer named:

- **No `payment.refunded` handler.** A refunded buyer keeps the tier permanently; a refund does not
  downgrade or revoke it. A handler would need a revocation rule and a decision about partial
  refunds.
- **No `subscription.cancelled` / `halted` / `expired` handler.** A cancelled or failed subscription
  keeps its tier for the same reason.
- **`GET /payments/status?email=` discloses whether an address holds a paid tier, without
  authentication.** Anyone who can guess an address can read its tier. Closing it needs an
  ownership check (signed-in email or a token), which is a product decision.
- **`POST /payments/create-order` is unauthenticated and inserts a `payment_orders` row per call.**
  Any caller can create Razorpay orders and grow the collection. A fix (rate limit, session
  requirement, or dedupe by address) is a product decision, not a payments-bar one.
