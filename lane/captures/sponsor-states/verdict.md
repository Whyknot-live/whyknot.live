# Sponsor states J-17/J-18 — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — scope step: judge rows J-17/J-18 (TASKS.md:1345-1346) read at source; captures-only scope fixed (no production code; defects filed, not fixed).
SKILL USED: visual-proof-delivery — pictures step: real built sponsor page in closed and scratch-open builds vs stub API, hover/keyboard-focus via real events, every PNG opened before captioning.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: not-done-until-verified — done step: captures-only DONE only with the frame inventory below + receipt; rows not pictured are named NOT RUN, never PASS.

Scratch disclosure (explicit): open-state frames come from a scratch build
with `PUBLIC_CHECKOUT_OPEN=true` env ONLY (never committed config, production
code untouched) against a stub API on 127.0.0.1:8796 (availability modes +
order endpoint; Razorpay checkout.js intercepted with a mock whose handler
fires the real success redirect). Amounts visible in open frames are correct
per the hide-amounts gate (amounts return only when configured). Closed
frames are the default build. Session scenario seeds localStorage only.

## Frame inventory mapped to judge sub-items (`dom-probe.json`, 13 frames, 0 pageerrors)

J-17 (hover/focus/toggle/390-dark):
- `hover-slot-1140-light.png` — mouse hover on Slot select (border darkens).
- `focus-follow-1140-light.png` — keyboard Tab to "Follow launch updates":
  solid 2px outline computed (ring visible in frame).
- `focus-toggle-1140-light.png` — keyboard Tab to theme toggle: solid 2px
  outline on the moon button (visible top-right).
- `toggle-pressed-dark-1140.png` — toggle clicked: page dark, sun icon,
  pressed state beyond icon swap (full theme flip in frame).
- `sponsor-390-dark-{anon,session}.png` — the previously missing 390-dark
  frames, both scenarios (session preselects Newsletter, stacked layout).
- FAQ accordion chevron hover/focus: NOT pictured (named below).

J-18 (open/empty/error):
- `open-form-1140-light.png` — checkout-open enabled form, amounts visible
  (₹ in card/select labels correct in open state), first available date
  preselected by the picker.
- `open-focus-slot-1140-light.png` / `open-focus-date-1140-light.png` —
  keyboard focus rings on both selects in the enabled form (teal ring
  visible; selects are disabled in closed build so focus belongs here).
- `open-nodates-1140-light.png` — stub empty days: Date shows disabled
  "No dates available", note still claims the 30-day window (see J-20).
- `open-availerror-1140-light.png` — stub 503: Date shows "Availability
  unavailable", note downgrades to "Dates are not shown yet."
- `open-order-success-1140-light.png` — stub order + mock Razorpay handler →
  lands on /payment/success ("YOU'RE IN.") — copy defect filed as J-19.
- `open-order-error-1140-light.png` — stub 409 slot_taken → in-form error
  "That date just sold. Pick another day.", entered fields retained.

## The 12 items (scoped to sponsor form states)

1. **Real screen — PASS with disclosure.** Real built page; open state is a
   scratch-env build against stub API (above), closed state is the shipped
   default build.
2. **Structure/coherence — PASS.** Form hierarchy identical across states;
   slot/date pair layout from the sponsor-layout unit holds in all frames.
3. **Breathing space — PASS.** No spacing regressions in any state.
4. **One palette — PASS.** Existing tokens/states only.
5. **Surfaces — PASS.** Focus rings are the existing select/button rings
   (teal border + halo), now pictured.
6. **Dark mode — PASS for pictured states.** 390-dark frames new this unit;
   dark focus rings visible on follow-link/toggle frames (1140).
7. **Text truncation — PASS.** No clipped labels in any state frame at
   1140/390 (390-dark shows the stacked layout from the layout unit).
8. **Fixed bars — PARTIAL (J-13 carry-out).** This base already contains the
   pill scroll-offset fix (landed unit); anchor landings clear the pill
   (J-17/J-18 frames are form-scrolled, heading-free zone), but the pill
   still overlays passing tier-card text during free scroll in frame tops —
   inherent fixed design, named not introduced.
9. **Real data — FAIL by construction, disclosed.** Stub availability/order
   payloads and a mock Razorpay handler; no live payment was made or claimed.
   Open-state amounts are the shipped gated strings returning on cue.
10. **States — PASS for J-18's named set, PARTIAL overall.** Pictured: closed
    preview (prior units), open enabled, no-dates empty, availability-error,
    order success landing, order slot-taken error, hover, keyboard focus
    (follow/toggle/slot/date), toggle pressed→dark, 390-dark anon+session.
    Not pictured: FAQ accordion hover/focus (chevron), nav-link hover/focus,
    hamburger focus, order validation errors (bad email/no date — code-path
    exists in the submit handler, unpictured), real Razorpay modal.
11. **Motion — PASS by unchanged.** No motion added; select list transition
    is pre-existing CSS. Reduced-motion: NOT RUN.
12. **Clutter — PASS.** Error/empty copies are the existing single lines; no
    new UI surface was added by these captures.

## Defects found (filed, NOT fixed — captures-only unit)

- **J-19 (proposed): sponsor success copy mismatch.** Sponsor order success
  redirects to `/payment/success?plan=sponsor`, whose hero/body copy is the
  pricing-plan text ("Plan: Claim your site. Receipt sent by email with GST
  invoice. Entitlement is active.") — wrong plan name and entitlement claim
  for a slot purchase (frame: open-order-success). Fix belongs to a code
  unit: plan-aware success copy for sponsor orders.
- **J-20 (proposed): submit stays enabled with no dates / on availability
  error.** In nodates + availerror frames the "Continue to payment" button
  looks enabled while no date can be chosen; clicking only fails validation
  ("Pick an available date first."). Disable submit (or inline-note it)
  when the date option is the disabled availability states.
