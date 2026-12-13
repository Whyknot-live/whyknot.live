# Admin queue visuals J-1/J-9/J-4 — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research/plan step: judge rows J-1/J-9/J-4 (TASKS.md:1324-1333) + plan `lane/plans/admin-queue-visuals-2026-12-12.md` read at source before edits.
SKILL USED: test-driven-development — tests step: new guard `admin/src/queue-visuals.test.ts` written and run RED (1 pass/5 fail) before the CSS/page edits.
SKILL USED: ponytail — build step: existing shared `.control-button` reused for Hide/Restore; select fix is two properties + token surface; no new components.
SKILL USED: visual-proof-delivery — pictures step: real built admin queue vs stub API, every PNG opened before captioning; computed-style probe recorded per frame.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: build-boxes — grade step: admin gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `1dc122274c588a50e807c66825d3ee689edc7439` on `agent/whyknot-admin-queue-visuals`
(parent `b1b1b39…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`comments-reported-{1140-light,1140-dark,390-light}.png`,
`comments-hidden-{1140-light,1140-dark,390-light}.png`,
`comments-focus-select-1140-light.png`, `comments-focus-hide-1140-light.png`,
`comments-hover-hide-1140-light.png`, `reviews-regression-1140-light.png`,
plus `dom-probe.json`.

Harness, disclosed: built admin dist served on 127.0.0.1:8798 against a stub
API on 127.0.0.1:9000 answering `/admin/check` authenticated and the comments
queue shapes (stateful hide→hidden→restore flow exercised live in-browser),
plus one pending review for the regression frame. No production data.

## Probe facts behind the captions (`dom-probe.json`, 10 frames, 0 pageerrors)

- Select (every frame): height **48px** (3rem), `scrollHeight <= clientHeight`
  (text fits, J-1 fixed), computed background `rgb(255,255,255)` light /
  `rgb(22,51,48)` dark — the token surfaces, visible in both themes.
- Alignment (J-9) at 1140: count/select centre delta **1.92px** both themes
  (tuned over three measured iterations: 6.9px → 9.9px → 4.9px → 1.9px; the
  padding value in the shipped CSS is the last). At 390 the controls grid
  stacks to one column by its existing auto-fit rule, so the count sits below
  the select (delta ~58px by design of stacking, see frames).
- Buttons (J-4): Hide/Restore carry class `control-button`, measured height
  **44px** in every queue frame (the 2.75rem floor), radius/tokens from the
  shared rule; focus frames record the visible ring on both select (existing
  focus shadow) and Hide (new `:focus-visible` outline+ring, pictured).
- Reviews regression (1140 light): the shared select/count fix applies
  identically (48px, text fits, count aligned); its Approve/Reject buttons
  remain the pre-existing unstyled defaults — untouched by this unit.

## The 12 items

1. **Real screen — PASS with disclosure.** Real built admin pages rendering
   stub API data through the production code path (item 9).
2. **Structure/coherence — PARTIAL (390 table).** At 1140 the filter row is
   one aligned row and the table hierarchy is clean. At 390 the wide data
   table overflows horizontally (pre-existing table markup; the frame shows
   the scrolled-to-right state with Restore partially clipped at the edge) —
   unchanged by this unit, named here.
3. **Breathing space — PASS.** Existing 1rem cell padding now has a 44px
   button inside it instead of a half-height default box.
4. **One palette — PASS.** Token surfaces only (`--color-surface`,
   `--color-border`); no new hues. (J-2/J-5 contrast token rows are separate
   units, untouched.)
5. **Surfaces — PASS.** Select and buttons are hairline token surfaces like
   the surrounding cards; no thick shadows added (focus ring is a 3px halo
   matching the existing select focus treatment).
6. **Dark mode — PASS for this slice.** Select surface dark token visible,
   text fits, button legible; measured bg `rgb(22,51,48)`.
7. **Text truncation — PASS for the select (J-1 closed).** "Reported"/
   "Hidden" print fully inside the 48px control in both themes (probe
   scrollHeight check). The 390 table's horizontal overflow (item 2) is the
   remaining truncation surface, pre-existing.
8. **Fixed bars — PASS for this page.** No fixed pill on admin pages; nav is
   in-flow and nothing is cut by it in any frame.
9. **Real data — FAIL by construction, disclosed.** Stub comments/review
   rows with realistic copy; no production admin data was read or written.
10. **States — PASS for the folded set.** Reported + hidden lists pictured
    light/dark at 1140 and light at 390; focus-visible pictured for select
    and Hide button (script focus — see receipt NOT RUN for keyboard-tab
    nuance); hover pictured for Hide. Loading/error states exist in code
    (loading line, alert on failed moderate) but are not pictured.
11. **Motion — PASS by unchanged.** Existing transitions only (button hover
    lift was already in `.control-button`); no new animation. Reduced-motion:
    NOT RUN.
12. **Clutter — PASS.** One action per row, one count per filter row; nothing
    added but legibility.
