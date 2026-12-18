# Hide-amounts — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research step: every ₹ site inventoried in source before designing the gate (9 sites, all on the two owned pages); semantics pinned to the existing single switch.
SKILL USED: test-driven-development — tests step: closed-state zero-amount guard written and run RED against the amount-showing pages first.
SKILL USED: ponytail — build step: inline conditional renders only; checkout.ts untouched (gate already single-sourced there); backend amounts untouched.
SKILL USED: visual-proof-delivery — pictures step: real built /pricing and /sponsor at 1140 light/dark + 390 light, every PNG opened before captioning.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: build-boxes — grade step: frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `1b416cdd2b3e778def60c1ade623e7caebf1ae21` on `agent/whyknot-hide-amounts`
(parent `f7a6fb0…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`pricing-{1140-light,1140-dark,390-light}.png`,
`sponsor-{1140-light,1140-dark,390-light}.png`, plus `dom-probe.json`.

Harness, disclosed: the clean built dist (checked-in content, static copy
pages — no fixture data needed or used) served on 127.0.0.1:8797. Checkout is
unconfigured in this build exactly as deployed (`PUBLIC_CHECKOUT_OPEN` unset →
false), which is the state under audit. Built HTML itself greps 0 ₹ signs on
both pages (receipt), and the probe below counts rendered ₹ in the live DOM.

## Probe facts behind the captions (`dom-probe.json`, 6 frames, 0 pageerrors)

- Every frame: `rupeeCount: 0` in rendered body text.
- Pricing: tier names (Explorer/Claim your site/Pro/Team), periods
  ("forever", "one-time", "per month") and buttons/labels present; Explorer
  still shows "Free"; closed note "Checkout opens at launch…" present.
- Sponsor: card names + periods ("per day", "per issue") present, no amounts
  in cards; slot select closed label is plain "Boost" (probe slotLabel);
  "Booking opens at launch" closed copy present.

## The 12 items

1. **Real screen — PASS.** Real built /pricing and /sponsor pages in context,
   no fixture data behind them (static copy pages by design).
2. **Structure/coherence — PASS.** Card hierarchy unchanged; hiding the price
   leaves the period line in its place. Honest note: paid cards now have a
   quieter empty band where the price sat (period alone at card top) — the
   deliberate interim look, not a layout break; amounts return in the same
   slot when the gate opens.
3. **Breathing space — PASS.** Spacing follows existing card rhythm; the
   price band's absence reads as intentional whitespace, no crowding.
4. **One palette — PASS.** No new colours/styles; conditional renders only.
5. **Surfaces — PASS.** Existing card surfaces unchanged.
6. **Dark mode — PASS.** Both pages legible in dark at 1140.
7. **Text truncation — PASS.** Names, periods and buttons print in full at
   1140 and 390; nothing ellipsizes.
8. **Fixed bars — PARTIAL (pre-existing).** The storage-notice banner under
   the fixed nav pill shows in every frame (fresh-profile site chrome this
   unit does not touch); board/page content itself is fully below it and
   nothing in the money surfaces is cut.
9. **Real data — PASS with disclosure.** Prices are absent by design; what
   shows (names, periods, closed copy) is the shipped static copy. Backend
   amounts remain parked with Jay — hiding is not picking, and no amount was
   deleted or invented (receipt inventory).
10. **States — PARTIAL.** Pictured: the closed/unconfigured state (the only
    state today) in both themes/widths. The configured/open state is pinned
    by guard tests (amounts return behind the same gate) but NOT pictured —
    flipping the deploy switch to walk it would be a production config act,
    deliberately not done in captures.
11. **Motion — PASS by unchanged.** No animation added. Reduced-motion:
    NOT RUN (nothing moving).
12. **Clutter — PASS.** Less clutter than before: unconfirmed numbers are
    simply gone; no duplicate labels or competing banners added.
