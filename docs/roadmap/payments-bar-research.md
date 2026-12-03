# The payments bar: what grants, what refuses, and why

Unit: the refund bar on the webhook (Jay's 3 Dec 2026 decision on whyknot-live ASK.md row 4).
Scope: `backend/src/routes/payments.ts` webhook grant path only. The client verify path is out of
scope and unchanged (Jay: "no scope beyond the bar").

## What the code did before

- Webhook grant (`backend/src/routes/payments.ts:345` before this change): any
  `payment.captured` / `order.paid` with an email granted `verified`. It read no `status`, no
  `amount_refunded`, no `refund_status`, and never looked at the stored order, so an uncaptured or
  refunded payment could buy the tier.
- The same event flipped a sponsor `slot_orders` row paid at `payments.ts:354`, also without a bar.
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
- Sponsor slot orders live in `slot_orders` (`backend/src/routes/sponsor.ts:136`,
  `markSponsorOrderPaid`), not in `payment_orders`, so an order lookup that returns null for a slot
  order is correct and must not block the flip.

## The bar (Jay, 3 Dec 2026)

Grant only when all of these hold:

1. the payment's `status` is `captured`;
2. nothing has been refunded: `amount_refunded` is 0 or absent and `refund_status` is null;
3. the stored order exists for that `order_id`;
4. the captured `amount` and `currency` equal the stored order's.

Anything else returns 200 with no grant and one named warning, so Razorpay neither retries nor
reopens a settled refusal. A subscription charge (`subscription.charged`) carries the same capture
and refund bar; its plan still comes from `subscription.notes.plan`.

The grant email is the stored order's email, not the payload's — the order was created from the
signed-in address, and it is the address that paid.

## The negative controls

Each one must fail if its guard is removed (tests in `backend/src/tests/payments.test.ts`):

- authorised but not captured -> no grant, no slot flip;
- partially refunded capture -> no grant;
- `refund_status` set at zero refunded -> no grant;
- amount mismatch -> no grant;
- currency mismatch -> no grant;
- order not in the store -> no grant;
- order lookup not wired (fail closed) -> no grant;
- uncaptured subscription charge -> no grant;
- sponsor slot flips only on a paid-in-full capture.
