# Sponsor form layout J-11/J-12/J-16 — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research step: judge rows J-11/J-12/J-16 (TASKS.md:1339-1344) read at source; the inline 1fr 1fr grid + wk-select 11rem min-width identified as the overflow mechanics before designing.
SKILL USED: test-driven-development — tests step: layout guard pins + NC written in sponsor-spot.test.ts and run RED (6 pass/4 fail) before the CSS/markup change.
SKILL USED: ponytail — build step: one `.sponsor-slot-row` class in primitives.css (max-content pairs at desktop, minmax(0,1fr) stack under 640px, nowrap value); select.css and all other pages untouched.
SKILL USED: visual-proof-delivery — pictures step: real built sponsor page scrolled to the booking form, anon + session-seeded, every PNG opened before captioning.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: build-boxes — grade step: frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `020fcec3a2bce3bedaf88b745344983d7b8ceee0` on `agent/whyknot-sponsor-layout`
(parent `b927fe4…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`sponsor-{anon,session}-{1140-light,1140-dark,390-light,390-dark}.png`
(8 frames), plus `dom-probe.json`.

Harness, disclosed: clean built dist served on 127.0.0.1:8797; "session"
scenarios seed only the browser localStorage maker-session key (preselect
proven in-frame and in probe; backend owner enforcement is test-proven, not
pictured). Checkout closed in this build exactly as deployed. First probe
pass measured the desktop gap against the Select component's internal label
(negative artifact) — probe corrected to column-edge→button-edge and
recaptured; named here so the recapture is not mistaken for a product change.

## Probe facts behind the captions (`dom-probe.json`, 8 frames, 0 pageerrors)

- No horizontal overflow anywhere: `scrollWidth == clientWidth` at 390 in
  both scenarios/themes (J-11 closed: card right edge inside viewport,
  Date label and Launch URL placeholder fully inside the card).
- 390: `stacked: true` (Date below Slot), both select buttons exactly 34px
  tall, session Slot value single-line "Newsletter" (J-12 closed), computed
  `white-space: nowrap` on the value.
- 1140: pairs adjacent — measured gap from Slot button right edge to the
  Date column edge is exactly **24px** in all four frames (J-16 closed;
  previously ~300px of dead mid-row space).
- Checkout closed honesty unchanged in all frames (disabled fieldset,
  opening-at-launch copy, plain closed slot labels; session preselect still
  shows Newsletter where seeded).

## The 12 items

1. **Real screen — PASS with disclosure.** Real built sponsor page scrolled
   to the booking form. Session scenario is a seeded localStorage token
   (disclosed); no order was placed (checkout closed by design).
2. **Structure/coherence — PASS.** At 1140 Slot and Date are adjacent
   label+control pairs on one 24px-gap row at both themes; at 390 they stack
   in one readable column. Remaining pre-existing oddity at the frame tops:
   the fixed nav pill ghosts the tier-card text above the form (J-13, not
   this unit — named carry-out in item 8).
3. **Breathing space — PASS.** Dead mid-row gap eliminated at desktop; 390
   stack uses the existing --space rhythm.
4. **One palette — PASS.** No new colours; existing tokens/classes only.
5. **Surfaces — PASS.** Existing card/select surfaces unchanged; the row
   class adds layout only.
6. **Dark mode — PASS.** Both scenarios legible in dark at both widths
   (390-dark folds in the J-17 gap for this page).
7. **Text truncation — PASS for the form controls.** At 390 the Date label
   ("Booking not open yet"), availability note and card borders all sit
   inside the viewport (J-11); session Slot label single-line (J-12). The
   Launch URL placeholder still ellipsizes *inside its own input* at 390 —
   normal input behaviour, card itself no longer clips.
8. **Fixed bars — PARTIAL (J-13 carry-out, not this unit).** The fixed nav
   pill overlaps the tier-card text peeking at the top of the 1140 scrolled
   frames and ghosts the "Booking status" heading at the top of the 390
   frames — pre-existing base chrome at this scroll position, unchanged by
   this diff and explicitly out of scope here; named so it is not read as
   introduced or fixed.
9. **Real data — PASS with disclosure.** Static copy page; amounts remain
   hidden (hide-amounts unit), prices/labels are the shipped closed-state
   copy. Seeded session is a stub token (disclosed above).
10. **States — PARTIAL.** Pictured: closed preview unpreselected (anon) and
    preselected (session), both themes/widths. Not pictured: open-checkout
    state (switch closed by design), hover/focus frames for these selects
    (CSS focus ring pre-existing in select.css, untouched), error states.
11. **Motion — PASS by unchanged.** No animation added; layout-only change.
    Reduced-motion: NOT RUN (nothing moving).
12. **Clutter — PASS.** Same controls, regrouped; no new elements.
