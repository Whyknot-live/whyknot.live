# Countdown clock-anchor — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research/plan step: decider ruling #6a + ASK.md:57 option (a), F13 month precedent read at bd655f5 before any code.
SKILL USED: test-driven-development — tests step: boundary/fallback/countdown pins written and run RED before implementation (see build receipt).
SKILL USED: ponytail — build step: smallest mirror of the F13 month shape; helpers in launch-boards.ts over the existing isoWeekBounds; backend untouched.
SKILL USED: visual-proof-delivery — pictures step: real built screens in rows, fallback and empty states, light+dark, opened by the builder before captioning.
SKILL USED: screen-audit — this verdict: the 12 items below against ~/work/books/_shared/screen-audit-bar.md, honest fails named.
SKILL USED: build-boxes — grade step: all gates run on this VM (VM3) in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: DONE only with gates at the exact sha + these captures + receipt; independent review and lane landing remain, named NOT RUN in the receipt.

Code commit: `e31e7f6f4c043b476611048bda33939b02037282` on `agent/whyknot-countdown`
(parent `bd655f5…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`week-rows-{light,dark}.png`, `week-fallback-{light,dark}.png`,
`week-empty-{light,dark}.png`, plus `dom-probe.json`.

Harness, disclosed: scratch fixture builds served from the built dist on
127.0.0.1:8797 (playwright-core + chromium-1255 headless). Rows fixture: launches on
this week's Monday/Wednesday plus a 30-vote launch 30 days old (excluded from the
week board — calendar, not trailing/velocity). Fallback fixture: newest live launch
40 days old plus a scheduled future launch with 99 votes (ignored by the fallback).
Empty captures come from the clean build (content `{}`). Fixtures were restored to
`{}` afterwards and are not committed. Build date was Sat 2026-12-12, so the current
ISO week is 2026-W50 (Mon 2026-12-07 – Sun 2026-12-13 UTC) and the close is
2026-12-14T00:00:00Z.

## Probe facts behind the captions (`dom-probe.json`, 6 frames, 0 pageerrors)

- Rows light+dark: eyebrow "LAUNCH BOARD · 2026-W50 · 7 DEC – 13 DEC"; tab count
  "This week 2" equals the two rendered rows (Quiet Mail, Harbor Notes — the
  30-vote old launch is absent); pill reads "Closes Monday · 1d 18:42:34" ticking
  to `...33` 1.2s later in both themes; `data-target=2026-12-14T00:00:00.000Z`;
  computed `font-variant-numeric: tabular-nums`; measured pill width delta over
  the tick: **0px** in both themes (the no-shift claim is measured, not asserted).
- Fallback light+dark: plain eyebrow "LAUNCH BOARD" (suppression intact, no 1970
  anywhere — `bodyHas1970: false` in all six frames); tab count "This week 0";
  dated line "Nothing this week yet. Showing the most recent launch, from
  2026-11-02."; the one row is Harbor Notes (newest LIVE at −40d), the scheduled
  +10d/99-vote fixture correctly absent; no countdown pill.
- Empty light+dark: "Quiet week" EmptyState with the new calendar copy, plain
  eyebrow, no pill, no fallback row.

## The 12 items

1. **Real screen — PASS with disclosure.** The real built /launches/week page in
   rows, fallback and empty states. Data is fixture content on a scratch build
   (item 9); the countdown target is computed by the shipped code at build.
2. **Structure/coherence — PASS with one pre-existing note.** Eyebrow carries the
   calendar ISO week + Mon–Sun range; tab counts equal rendered rows in every
   frame (2 rows / 0+fallback / 0 empty); BoardStatFrame intact under the tabs.
   Pre-existing, not introduced here: the "Archived week 2026-W50 →" link in the
   rows frame labels the *current* week archived (`latestArchivedWeek` includes
   it) — unchanged base behaviour, named so nobody reads it as this unit's claim.
3. **Breathing space — PASS.** Existing board rhythm; fallback line sits directly
   over its single row like month's.
4. **One palette — PASS.** No new colours or CSS files; pill reuses
   `.week-window-pill`, tabular style is inline on the owned page.
5. **Surfaces — PASS.** Existing pill/card surfaces unchanged.
6. **Dark mode — PASS.** All three states legible in dark; no light slab.
7. **Text truncation — PASS.** Launch names and the dated fallback line print in
   full; countdown digits are tabular (measured zero width delta).
8. **Fixed bars — PARTIAL (pre-existing).** Every frame opens on a fresh profile,
   so the site "storage notice" banner shows under the fixed nav pill and the
   pill overlaps the banner's top edge. That banner/pill pair is base site chrome
   this unit does not touch; the week board's own content starts fully below
   both and nothing in the board is cut.
9. **Real data — FAIL by construction, disclosed.** Fixture launches with dates
   computed from the build week's Monday; names/dates are realistic and internally
   consistent, and the countdown target is the true next Monday for the build
   week, but none of it is production data. The BoardStatFrame in every frame
   shows its honest error line ("totals could not be read just now") because the
   fixture build has no API — that state is pictured, its success state is NOT RUN.
10. **States — PASS for this unit's surfaces.** Rows, fallback and empty are all
    pictured light+dark from one ternary (cannot co-occur, pinned by test). The
    frame's success state is not pictured (no API in the fixture build).
11. **Motion — PASS by unchanged.** The countdown is a 1s text swap, no animation
    added. Reduced-motion: NOT RUN (nothing moving to switch off; the tick is
    text-only, claim bounded to that).
12. **Clutter — PASS.** One pill, one dated fallback line, eyebrow unchanged in
    shape. The storage-notice banner (item 8) is the only extra element and is
    pre-existing dismissible site chrome.
