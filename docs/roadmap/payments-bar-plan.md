# Plan: the payments bar

Unit: `backend/src/routes/payments.ts` webhook grant (Jay's 3 Dec 2026 decision, ASK row 4).
Research: `docs/roadmap/payments-bar-research.md`.

## Contract

A webhook grants a tier only when the payment is captured, nothing is refunded, the stored order
exists, and the captured amount and currency equal the order's. Refusals return 200 with one named
warning, never a grant. The sponsor slot flip uses the same capture and refund bar.

## Files

- `backend/src/routes/payments.ts`
  - payload type reads `status`, `amount_refunded`, `refund_status`;
  - `WebhookEffects.findPaymentOrder` (optional, fails closed when absent) + `StoredPaymentOrder`;
  - one bar helper and one warning per refusal, before the grant;
  - the flip moves under the same bar;
  - the real handler injects `findPaymentOrder` reading `payment_orders`.
- `backend/src/tests/payments.test.ts`
  - the sponsor fixture gains `status: 'captured'`, `amount_refunded: 0`;
  - the two old "a slot payment grants a tier" assertions become "no grant, `order_not_found`";
  - 11 new tests: 1 positive capture, 1 `order.paid`, and negative controls for uncaptured,
    partially refunded, `refund_status`, amount mismatch, currency mismatch, order missing, lookup
    missing, uncaptured subscription charge, plus a captured subscription positive.

## Gates

- `cd backend && bun test src/tests/payments.test.ts` on a compute box (NOT on the Mac).
- `bun run typecheck` and `bun run lint` in `backend/` on the same run.
- The full grade waits for the push (ASK row 7); this unit is graded with the rest of `agent/l1`.

## Risks and choices

- **Slot orders return null from the order lookup** — correct, they live in `slot_orders`; the flip
  is still reached, and its own amount/currency checks stay.
- **Refusals return 200** so Razorpay does not retry a settled refusal; the warning names the reason
  in logs only.
- **The grant email is the stored order's** — the address that created the order, not one a payload
  could substitute.
- **The client verify path is untouched.** It is a separate route with its own signature check and
  is out of the scope Jay named.

## Done means

Tests green on a box, typecheck and lint clean, one commit on `agent/l1`, and a book line with the
box exit line pasted. Until the box run reports, the unit is NOT RUN.
