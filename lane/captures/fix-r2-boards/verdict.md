# Fix round 2 cluster A — capture verdict (SCR-01/04/05/22/24/25/31/33)

Builder-opened frames, real frontend build (`astro build`, seeded labelled
fixture — see Harness) served statically on this box, Chromium via
Playwright, viewport 1140×1000, `prefers-reduced-motion: reduce` (the
rescore condition), theme pinned via the product's own `theme` localStorage
key before reload. Every frame below was opened and read by the builder.
DOM probes in `dom-probe.json`; 0 pageerrors in both themes.

## Harness (labelled)

- Seeded build: `src/content/{sites,launches,makers,topics}.json` temporarily
  filled with labelled fixture rows (6 sites, 5 launches across current
  week W50 / W49 / W47 with W48 deliberately empty, maker `jayson` whose
  name equals his handle), built to a scratch outDir, then restored to the
  checked-in `{}` before the clean gate build. Never committed.
- Route stub on `**/api/stats` only (B8 house pattern): labelled fixture
  envelope `{launches:5, sites:6, votes:42, claims:1, views:119,
  viewsByDay:[3,5,4,8,6,9,7,12,10,14,11,16,13,18]}`. The component's own
  fetch/series/draw path is real; no production backend contacted.
  Sponsor-availability stubbed aborted → honest "Availability unavailable."
- Dates computed at seed time so Today/Week/archive boards populate on the
  capture day (2026-12-13, ISO W50).

## Frames (each opened and read by the builder)

- `home-1140-{light,dark}` — the knot poster PAINTS upper-right under
  reduced motion (no canvas): measured poster art 342×342. Proof strip
  shows 3 real cells (6 sites / 86.3 avg / 3 categories); the zero
  collections cell is gone. Featured placeholder is the compact tile with
  "No screenshot yet". Trending rail wraps 3+3 with every item whole (no
  mid-item cut at the right edge). Ticker terms appear once in the static
  track (duplicate copy hidden under reduced motion).
- `site-1140-{light,dark}` (SCR-04) — viewer is the compact labelled empty
  state ("A · No screenshot captured yet"), NO Desktop/Mobile toggle
  (probe segGroups 0), breadcrumb→viewer gap 16px (was 0px). Questions
  (FAQ) now full-width aligned with the page sections. Alternatives block
  on the profile shows name→ring gaps.
- `alternatives-1140-{light,dark}` (SCR-05) — eyebrow is plain
  "ALTERNATIVES"; body text contains "derived" exactly once (the method
  note); graph hint absent (probe hintPresent false — suppression verified
  working in built HTML, see receipt). Name→ring gap measured 12px.
  Cards hug their content (no stretched void).
- `claim-1140-{light,dark}` (SCR-22, step 1) — inputs measure 38px
  (probe inputHeightPx 38; was 20px — root cause was tokens.css
  `.form-input { flex: 1 }` flex-basis 0% inside the column form-group,
  released in forms.css; the pages.css duplicate definition is also
  removed). Step indicator is chips with step 1 filled (accent bg).
  "What happens next" is a surface card that separates from the dark page
  background (subtle bg-alt tone removed).
- `board-today-1140-{light,dark}` + `board-today-spark-1140-light.png`
  (SCR-24) — sparkline is a full-width 280×72 padded stage in its own
  bordered box: line + area fill + end dot, rising trend reads in both
  themes (probe: polyline bbox 936×182, points inset padX 6 / padY 10).
  Rail cards compact (winner + sponsor slots hug their lines).
- `board-week-1140-{light,dark}` (SCR-25) — rows carry position numerals
  1/2/3; countdown pill stacks "Closes Monday" over the tabular value;
  archived-week link points to 2026-W49, not the current week itself.
- `week-archive-1140-{light,dark}` (SCR-31, /launches/week/2026-W49) —
  tab bar marks the "Archive · 2026-W49" chip current; "This week" is NOT
  highlighted (probe tabs). Pager links spaced, with the plain note
  "2026-W48 had no board — no launches that week."
- `launch-1140-{light,dark}` (SCR-33) — compact labelled viewer tile, no
  toggle; Maker card shows the handle once (name≠handle rule; seeded
  maker name == handle, so no @handle line) and only "5 LAUNCHES" (0
  products hidden); FAQ full-width; "Copy snippet" and "Get embed badges"
  share one gapped cluster (probe gap 12px); raw embed HTML sits behind
  the "View snippet HTML" disclosure.

## NOT RUN / deferred legs (named)

- Real-screenshot viewer branch (both captures present → toggle): NOT RUN
  in frames — seeded sites carry no screenshot field (checked-in schema
  has none; screenshots arrive via store merge). The both-frames branch is
  source-pinned in `fix-r2-boards.test.ts` + `site-card-screenshot.test.ts`
  and unchanged in behaviour. Re-shoot needs a store-backed build.
- Motion/transitions: NOT RUN as video (stills under reduced motion only,
  same limitation as both audits). Live-canvas hero (non-reduced) NOT RUN.
- 390px frames: NOT RUN (brief pattern 1140).
- Backend/admin: untouched, NOT RUN (gates below are frontend only).
- Claim steps 2–4 progression paint (done-chip treatment): NOT RUN in
  frames — step navigation needs the claim API; the done-marking is
  source-pinned (ClaimForm sets data-done; forms.css styles it).

Pending on you: nothing approval-gated in this unit.
Next for me: independent judge re-score of SCR-01/04/05/22/24/25/31/33
against these frames + the receipt; land through the landing tool on the
green receipt for the exact sha.
