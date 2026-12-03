# Money paths map

Unit `review`, lane `agent/l1`. Line numbers are this tree, base `6a4f462`.

The two money reviews on this round were deliberately sequenced: a reviewer pointed at a file that is
being rewritten produces findings about a file that will not ship, so the entitlements rank review
came after the round that rewrote `entitlements.ts`. Two reviews run in parallel to save a day lose
the finding. Read the eight files below, not the diff.

## 1. The two paths

**A. Payment confirm** — `POST /payments/verify` at `backend/src/routes/payments.ts:318`, which
calls `processVerifyPayment` (`:211`, call at `:329`). Its twin is the webhook
`POST /payments/webhook` at `:609`, calling `processWebhook` (`:446`, call at `:616`). Both reach
the grant only through `backend/src/utils/entitlements.ts`:

- confirm → `payments.ts:306` → `grantEntitlement` (`entitlements.ts:140`)
- webhook → `payments.ts:537` (order paid) and `payments.ts:552` (subscription charged) → same

**B. Entitlement rank** — `grantEntitlement` (`entitlements.ts:140`) → `applyEntitlementGrant`
(`:128`) → `buildEntitlementGrant` (`:99`), whose rank comparison is `:106`
(`TIER_RANK` at `:54`). The read is `selectEntitlement` (`:67`), with the status fence at `:90`.

**Callers of the grant function.** Production code imports `grantEntitlement` in exactly one
module: `backend/src/routes/payments.ts:8`, injected as an effect at `:347` (confirm) and `:628`
(webhook). There must be no third caller — a grep for `grantEntitlement` outside `payments.ts` and
the tests must stay empty.

**Live exposure today: none.** The production deployment runs with payments unconfigured:
`GET https://api.whyknot.live/api/payments/config` answers `{"configured":false,...}` and `/health`
answers `{"ok":true,...,"mongodb":true}` (read 2026-12-03T14:15Z). So `POST /api/payments/create-order`
and `/api/payments/verify` both answer `503 {"error":"payments_not_configured"}`, no order has ever
been created and no payment captured there. That is why a defect on this path had no live exposure;
it is not a reason to relax the review.

## 2. Eight files, in reading order

1. `backend/src/routes/payments.ts` — the two paths, the order/plan/email fence (`:235-244`), the
   captured/refunded fence (`:273-285`), the amount/currency fence (`:286-295`), the dedupe gate
   (`:296-313`), the stored shape `StoredPaymentOrder` (`:407-413`) written at `:76-84`, and the
   reader `findPaymentOrder` (`:581`).
2. `backend/src/utils/entitlements.ts` — the grant write and the rank merge (`:99-146`), the read
   and its status fence (`:67-92`), the dedupe key (`:151-185`).
3. `backend/src/utils/razorpay.ts` — `PLANS` (`:7-11`): the paise amount each tier is sold for, so
   the amount fence has a reference outside the order row.
4. `backend/src/routes/sponsor.ts` — `markSponsorOrderPaid` (`:136`): the second side effect of a
   capture, which must not fire on an unrefunded-but-unauthorised payment.
5. `backend/src/tests/payments.test.ts` — every fence has a refusal case, plus redelivery.
6. `backend/src/tests/entitlements.test.ts` — rank and status, both directions.
7. `frontend/src/components/CheckoutButton.astro` — the real caller: create-order at `:226`,
   confirm at `:245`; check that nothing the browser says about plan or amount reaches the grant.
8. `docs/roadmap/payments-bar-research.md` and `docs/roadmap/payments-bar-plan.md` — why the bar is
   shaped this way; the plan's contract is the thing the code must still satisfy.

## 3. What each reviewer must try to break

- **Double grant.** Send the same confirm twice; then the same webhook event twice.
- **Out of order.** Deliver `payment.authorized`, then `payment.captured`, then `order.paid`; confirm
  before and after the webhook; both orders of arrival must reach the same tier.
- **Repeat confirm after the tier exists.** Confirm again once the row is `pro`; the tier must not
  drop or double-write.
- **Two confirms in flight.** Fire two confirms for one payment concurrently. The dedupe is a unique
  key on `payment_events` (`entitlements.ts:162-175`), so one insert wins; this is *not* tested as a
  real race — say so rather than claiming it is.
- **Amount and currency.** Send a captured payment whose amount or currency differs from the stored
  order; also try an order that is not in the store.
- **Rank only from a server decision.** Change the plan or email in the confirm body while keeping
  a valid signature; try a dearer tier than the stored order.
- **A row whose `status` is not `active`.** `selectEntitlement` must not read a refunded or
  cancelled row as a paid tier, while a legacy row with no status still reads.
- **Refund.** There is no `payment.refunded` handler. A refund today leaves the tier in place: the
  `tier`/`status` row is untouched, so a refunded buyer keeps access until an operator changes the
  row by hand. Say that plainly in the report; it is a known gap, not a bug in this round.

## 4. Negative controls

| Path | Control | Prove it bites |
|---|---|---|
| confirm: grant comes from the stored order | `payments.test.ts:532` | delete the plan/email fence at `payments.ts:239-242` → `refuses a dearer tier and another email` goes red |
| confirm: order must exist | `payments.test.ts:556` | delete the `!storedOrder` refusal at `payments.ts:235-238` → unknown-order test goes red |
| confirm: captured, unrefunded | `payments.test.ts:548`, `:540` | delete `payments.ts:273-276` (captured) or `:277-285` (refunded) → that test goes red |
| confirm: amount and currency | `payments.test.ts:596` | delete `payments.ts:287-294` → the amount test goes red |
| confirm: one grant per payment | `payments.test.ts:564` | delete the `if (isNew)` gate at `payments.ts:305` → `grants … exactly once` goes red |
| webhook: no grant before capture | `payments.test.ts:342` | delete the `barRefusal` branch at `payments.ts:523-525` → authorised-payment test goes red |
| webhook: one grant per redelivery | `payments.test.ts:140` | delete the dedupe key in `entitlements.ts:162-175` → redelivery test goes red |
| rank: a sequential grant never lowers a tier (not concurrency-safe; see the money review) | `entitlements.test.ts:30`, `:46` | delete `entitlements.ts:106` → both order-of-arrival tests go red |
| read: a refunded row is not paid | `entitlements.test.ts:108` | delete the status fence at `entitlements.ts:90` → that test goes red |
| read: a legacy row still reads | `entitlements.test.ts:115` | change `:90` to require `'active'` → legacy row goes red |

Each is a box-copy experiment: delete the named guard in the synced tree, run that one test file,
watch it go red, restore. Never in the working tree this lane lands from.

## 5. Out of scope

- No `payment.refunded` handler; the tier survives a refund today (above).
- No paging for the capped reads (`MAX_NEWSLETTER_SENDS_PER_RUN` is a per-run bound, not a queue).
- Pro and team checkout go through Razorpay's subscription handler, not the confirm route; only the
  `verified` badge uses `/payments/verify` with a stored order.
