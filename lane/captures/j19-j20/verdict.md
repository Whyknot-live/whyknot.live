# J-19/J-20 success copy + submit affordance — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research step: success redirect param (`?plan=sponsor` from sponsor handler, `?plan=verified|pro|team` from CheckoutButton) read at source; kind derivation pinned to that existing field, no backend change.
SKILL USED: test-driven-development — tests step: J-19/J-20 pins written red first (money-surfaces + sponsor-spot guards, NC fixtures), then implementation.
SKILL USED: ponytail — build step: one client branch on the success page + one sync helper on the sponsor page; no new components or fields.
SKILL USED: visual-proof-delivery — pictures step: real built pages, slot success driven through stub order + mock Razorpay handler, every PNG opened before captioning.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: build-boxes — grade step: frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `ea5244ad0be0a76b8d4f137ad986f83be3085594` on `agent/whyknot-j19-j20`
(parent `0d18b6c…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`success-slot-1140-light.png`, `success-plan-1140-light.png`,
`submit-nodates-1140-light.png`, `submit-availerror-1140-light.png`,
`submit-nodates-390-light.png`, plus `dom-probe.json`.

Harness, disclosed: scratch build with `PUBLIC_CHECKOUT_OPEN=true` env ONLY
(never committed config) against the J-18 stub API (availability modes +
order endpoint; Razorpay checkout.js intercepted with a mock whose handler
fires the real success redirect). Slot success frame is the real end-to-end
client flow (form → stub order → mock modal handler → /payment/success
?plan=sponsor). Plan frame is a direct landing with `?plan=verified`.

## Probe facts behind the captions (`dom-probe.json`, 5 frames, 0 pageerrors)

- Slot success: description = "Sponsored slot booked. Receipt sent by email
  with GST invoice. Your labeled placement appears on its date — it never
  changes a score, a rank, or a badge." No Claim-plan/entitlement claim.
- Plan success: server copy byte-identical ("Plan: Claim your site. Receipt
  sent by email with GST invoice. Entitlement is active.…").
- Submit states: `submitDisabled: true` in nodates (1140 + 390) and
  availability-error (1140) frames; date labels "No dates available" /
  "Availability unavailable" with reason notes retained. Open-state ₹ count
  is 4 on sponsor frames (amounts correctly back behind the open gate).

## The 12 items

1. **Real screen — PASS with disclosure.** Real built success + sponsor
   pages; slot success driven through the real client flow against stub
   order + mock Razorpay (disclosed, no live payment).
2. **Structure/coherence — PASS.** Same success layout both kinds; only the
   description sentence derives from kind. Sponsor form unchanged except
   submit disabled state.
3. **Breathing space — PASS.** Unchanged rhythms.
4. **One palette — PASS.** No colour/style changes at all in this unit.
5. **Surfaces — PASS.** Existing cards/buttons; success cards unchanged.
6. **Dark mode — PARTIAL (not pictured this unit).** Frames are light-only
   by brief scope (success slot vs plan + submit states, light); the copy
   swap is theme-independent text, but no dark success frame is claimed.
7. **Text truncation — PASS.** Slot copy wraps cleanly at 1140; no clipping
   in submit frames at 1140/390.
8. **Fixed bars — PASS for these frames.** Success page top is clear below
   the pill (scroll-padding from the pill unit is in this base); sponsor
   frames are mid-page form views.
9. **Real data — FAIL by construction, disclosed.** Stub order + mock
   Razorpay; the success copy behaviour (the unit's subject) is the shipped
   client code running on the real redirect param.
10. **States — PASS for J-19/J-20 scope.** Slot success, plan success
    (unchanged), no-dates disabled submit, availability-error disabled
    submit — all pictured. Honest caveat: at the J-14 .85 disabled opacity
    the disabled submit still *looks* teal-enabled in stills; honesty is
    carried by the DOM disabled state (probe), not-allowed cursor, and the
    retained reason copy — named rather than hidden.
11. **Motion — PASS by unchanged.** No animation added. Reduced-motion:
    NOT RUN (nothing moving).
12. **Clutter — PASS.** One sentence swapped, no new elements.

## Addendum — review round 2: all-dates-taken submit (code `e8bb614…`)

Independent review found the round-1 predicate format-only: on all-taken
availability, `setDateOptions` falls back to items[0] (a disabled option
whose value is still a date string), so submit enabled with nothing
bookable. Round-2 fix (smallest honest): `syncSubmitDisabled` now also
downgrades when the chosen option is disabled (wk-select `aria-disabled`
on the aria-selected option; native `selectedOptions[0].disabled`), and
syncs once at init before the first refresh. New frames
`submit-alltaken-{1140,390}-light.png` (stub `taken` mode, both opened):
Date shows "2026-12-12 (taken)", reason note retained, and the probe
records `submitDisabled: true` at both widths — the DOM/cursor/copy carry
the honesty while the .85-opacity button still looks teal in stills (same
named caveat as round 1 item 10). Guard pins updated deliberately
(`const`→`let hasDate` pin + enabled-option/init-sync pins + format-only
NC); nodates/availerror pins unchanged and green. J-19 untouched.
