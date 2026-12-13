# AUDIT-1213 cluster B round 3 — capture verdict (fix-r3-newsletter)

Builder captures, real frontend builds served statically on this VM
(VM3), Chromium via Playwright, viewport 1140×900, full-page frames,
theme pinned via the product's own `localStorage theme` key, cookie
notice pre-dismissed via its own key. Every frame below was opened and
read by the builder. Probes in `probe.json`; 0 pageerrors both themes.
(Probe note: `gapNote` in probe.json read the nav cluster — a probe
selector bug, corrected by a targeted measurement: note gap 20px,
`marginTop: 20px` = `var(--space-5)`.)

Seeded disclosure (labelled, never committed): newsletter frames are
from a capture build carrying ONE labelled fixture issue
(`fixture-week-50`, Fixture One…Five / Harbor/Loomwork/Week Runner
deals, sponsor Harbor Press); the checked-in seed was restored after
the build and `git status` is clean of it. Search frames are the clean
build's Pagefind index (query "Launch", 23 results, 12 shown); the
auditor's exact chrome-tail excerpts ("yet Website·Design·Verified…",
"screenshot captured yet New Dec 13, 2026…") are pinned as unit cases
in `fix-r3-newsletter.test.ts` against the extracted helper.

## Frames (each opened and read by the builder)

- `search-launch-light.png` / `search-launch-dark.png` — status line
  "Showing 12 of 23 results for “Launch”."; titles plain (no URL
  suffix), URL once in the mono meta line under each row; excerpts
  lead with genuine content and marks paint as <mark>. Probe:
  input height 38px = button height 38px in both themes; Query label
  computed colour is the text token (light rgb(9,42,40), dark
  rgb(197,239,233)) at 13.12px (`--text-sm`).
- `newsletter-archive-light.png` / `newsletter-archive-dark.png`
  (seeded build, one issue) — the single-issue column is centred:
  grid/card 576px at left 282px in a 1076px container (was left-capped
  at 32px with the right ~55% void); subscribe block centred under it
  at 440px. Header stops restating the counts ("Written from our
  data, every Sunday."); the card counts line is gone; the issue
  intro is the one statement. "Read issue →" is an underlined accent
  text link, not a pale button slab. Lower page void remains (short
  page) but the column now reads centred, not abandoned left.
- `newsletter-issue-light.png` / `newsletter-issue-dark.png` (seeded
  build) — deal cards hug content: probe heights 113px with only the
  16px bottom padding below the tagline (was ~150px+ with the name
  floated by default card padding + an empty meta row; the meta row
  now renders only when a deal carries a Sponsored tag or a score —
  0 meta rows in these deals). Sponsored card compacts to 194px with
  content filling it (was a cavernous slab). Underdog name and
  tagline stack on separate lines (probe: same left, tagline 36px
  below name top) — no flex-row baseline mismatch.
- `failure-default-light.png` / `failure-default-dark.png` — cancelled
  copy unchanged, charge bullet unchanged; the note block now sits a
  20px token gap under the buttons (probe-confirmed).
- `failure-verify-light.png` / `failure-verify-dark.png` —
  `?reason=verify` paints the verify copy AND swaps the charge bullet
  to "Contact us with your payment ID." (the verify sentence reused
  verbatim; no charge is implied). Both variants sit in the bounded
  stage zone: `.stage-center--bounded` caps the centring height at
  `min(58vh, 34rem)` (probe stage 650px at 900px viewport =
  min-content, so the cap engages on taller viewports and can never
  clip on short ones), anchored under the nav instead of centred in
  the full viewport. The void below the zone to the footer remains —
  `main` keeps its global `min-height: 100vh`; changing that shared
  rule was out of this lane's hunk.

## NOT RUN here

- Backend/admin gates: untouched by this cluster (frontend-only seam).
- Search with the auditor's seeded Acme corpus: the clean capture
  build has no Acme pages; the two measured chrome-tail excerpts are
  proven live against the extracted segment helper as unit pins with
  the auditor's exact strings, and the strip runs in the same code
  path the frames exercise.
- Independent re-score: by design (parent brief) — no self-review here.
