# Pill offset + disabled wash J-13/J-14 — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research step: judge rows J-13/J-14 (TASKS.md:1341-1342) + pill geometry and wash cascade read at source; disjointness rule vs the parallel contrast unit fixed before edits (offset/placeholder/disabled lines only, no colour tokens).
SKILL USED: test-driven-development — tests step: guard `frontend/src/lib/pill-disabled.test.ts` written and run RED before the CSS edits.
SKILL USED: ponytail — build step: one html offset rule + three value lines; no layout/component changes.
SKILL USED: visual-proof-delivery — pictures step: real built sponsor/launch pages at judge scroll positions, every PNG opened before captioning; computed-style probe before/after.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: build-boxes — grade step: frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `6b9d1d82896890fe87e0e7851c6992a67dda976b` on `agent/whyknot-pill-disabled`
(parent `a5ef55d…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`sponsor-anchor-{1140-light,1140-dark,390-light,390-dark}.png`,
`sponsor-form-{1140-light,1140-dark,390-light,390-dark}.png`,
`launch-questions-1140-light.png`, plus `dom-probe.json` (clearances) —
contrast probe numbers are in the build receipt's probe table.

Harness, disclosed: clean built dist for sponsor frames; one-launch fixture
build (restored to `{}` after) for the launch Questions spot-check. No stub
API was needed (sponsor page is static copy; availability fetch early-returns
while checkout closed). Probe bugs of mine during measurement (transparent-bg
compositing, theme scope) were fixed and re-measured — before/after numbers
below are the corrected runs.

## Probe facts behind the captions

- Pill geometry (before and after identical, by design): nav bottom edge
  **76px** at 1140 (height 64 + top 12), 70px at 390. Computed
  `scroll-padding-top` after: **88px** (before: `auto`).
- Anchor landings (`#book` via URL hash): heading top clears the pill by
  **+11.5px** (1140 light), +10.5px (1140 dark), +13px (390 light), +15px
  (390 dark) — previously the heading sat under the pill (judge frames).
- Launch `#launch-questions` via scrollIntoView: clearance +452px (heading
  mid-viewport, fully clear; the frame-top "Audit evidence" heading is the
  prior section passing under the fixed pill during free scroll — inherent
  to the fixed design, item 8).
- Disabled wash (browser-computed effective contrast, fg alpha × element
  opacity composited over element bg): light placeholder **1.71 → 4.31:1**,
  dark placeholder **3.13 → 6.31:1**, CTA light **2.60 → 6.22:1**, CTA dark
  **1.45 → 1.92:1** (ceiling is the white-on-teal token pair itself —
  contrast unit's colours, untouched here; the .5 wash multiplier is gone).

## The 12 items

1. **Real screen — PASS with disclosure.** Real built sponsor/launch pages;
   launch frame uses one fixture launch (restored after), sponsor frames are
   the clean static build.
2. **Structure/coherence — PASS.** No layout change beyond scroll landing
   position; headings now land in the readable band below the pill.
3. **Breathing space — PASS.** 12px breathing room between pill bottom (76px)
   and anchored headings (88px offset) at both widths.
4. **One palette — PASS.** No colour values changed except placeholder alpha
   on its existing line (black at higher alpha, same hue); token colours of
   the parallel contrast unit untouched.
5. **Surfaces — PASS.** Pill surface/shadow unchanged; disabled inputs keep
   their surface-container background/border, only less transparent.
6. **Dark mode — PASS for this slice.** Dark placeholder 6.31:1 measured;
   dark CTA ceiling named above (token pair, other unit).
7. **Text truncation — PASS.** Example placeholder format
   (maker@example.com, launch URL) now legible in both themes at 1140/390;
   no new truncation introduced.
8. **Fixed bars — PARTIAL (scoped honesty).** Anchor/scroll-into-view
   landings are now clear of the pill everywhere probed. During free manual
   scroll the translucent pill still overlays passing content by design
   (visible in the launch frame top) — that is the fixed-pill design itself,
   not an anchor defect; J-13 as judged (headings under pill at scroll
   targets) is closed, free-scroll overlay named.
9. **Real data — PASS with disclosure.** Static copy pages; only the launch
   spot-check used fixture content (restored). No production data claimed.
10. **States — PARTIAL.** Pictured: anchored heading clear (sponsor #book,
    launch Questions), disabled closed form legible in both themes/widths.
    Not pictured: enabled form (checkout closed by design), hover/focus
    frames (pre-existing select.css rings, untouched).
11. **Motion — PASS by unchanged.** No animation added; pill transitions
    pre-existing. Reduced-motion: NOT RUN (nothing new to switch off).
12. **Clutter — PASS.** No new elements; the offset is invisible chrome.
