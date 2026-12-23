# Audit-bar verdict — branch reconciliation (153e87f into vm1 lane branch)

Code sha: `903076e559ff586dccf7faf09b39b48a9082297a` (merge `48b83bb` + maker labelOnly fix). Before: `ef5928b` (vm1 HEAD). Bar: books/_shared/screen-audit-bar.md. SKILL USED: not-done-until-verified (this file), visual-proof-delivery (before/after light+dark below).

Method: scratch fixtures (makers/sites/launches JSON in worktree only, restored to `{}` after; stub claim API on 127.0.0.1:8796), builds at both shas (main fixture set + old-only set for the month fallback), Chrome headless screenshots 1280x1000, dark via `--force-dark-mode` (data-theme verified visually per frame pair). All 16 PNGs in this folder opened by the lane.

## The 12 items (AFTER screens: maker, month rows, month fallback, week, winners, stats)

1. Real screen — PASS. Built site pages in context, fixture content in place; no loose components.
2. Structure/coherence — PASS after fix. Maker page now carries ONE verified statement (static dated badge in name row) + live label; the pre-fix merge showed VERIFIED twice (static + ClaimStatus chip) — caught here, fixed by `labelOnly` (903076e), re-shot. Tab rows single hierarchy, no collisions.
3. Breathing space — PASS. Existing 8pt layouts untouched by the merge except maker name-row, which keeps HEAD's spacing.
4. One palette — PASS. Project tokens only; admin tokens re-synced from merged frontend source (ease curves gained, dead .card-icon dropped).
5. Surfaces — PASS. Hairline cards unchanged; no new shadows.
6. Dark intended — PASS. Dark frames for every screen; marker underline darkens to the 153 contrast choice; no light slabs.
7. Names never truncate — PASS. No truncated names/titles in any frame.
8. Nothing under bars — PASS. No fixed bottom bars on these pages at 1280.
9. Real data — FAIL by construction, disclosed. Fixture A/B names and launch titles are scratch test data (never committed; content JSONs restored to `{}`); /stats shows the real failed-read error sentence (stub has no stats route), which is the designed state, not a spinner.
10. States — PASS. Month rows, month dated-fallback (quiet clock window), week rows + archived-week link, stats error (grid correctly hidden — no dash cells), maker live label from stub API. EmptyState code path covered by tests (month-board-fallback suite).
11. Motion — NOT RUN. No video captured this tick; reduced-motion behavior rides both branches' existing guards (vote motion §6.2, states skeleton) and was not re-proved here.
12. Clutter — PASS after fix. Duplicate verification chip removed (item 2); no competing banners added.

## Before → after proof (same fixtures, same viewport)

- Month fallback: BEFORE `before-fallback-{light,dark}.png` prints a 2026-10-20 launch under "last thirty days" (Month count 1); AFTER `after-fallback-*.png` prints the dated line "Nothing in the last thirty days. Showing the most recent launch, from 2026-10-20." (Month count 0) — Jay-ruled F13 Option C preserved through the merge.
- Maker: BEFORE `before-maker-*.png` static VERIFIED only, no live line; AFTER `after-maker-*.png` static VERIFIED + live "Maker-owned: claim approved." label, one chip.
- Month rows main set: `before-month-light.png` (md5 649f2ec4) vs `after-month-light.png` (md5 d47d72a3) — same rows, darker tab marker after.
- Week: `after-week-*.png` eyebrow suppressed correctly on non-empty board, "Archived week 2026-W50 →" link present (153), BoardStatFrame error sentence with role=status (HEAD).
- Stats: `after-stats-*.png` error sentence alone — the [hidden] stats grid stays hidden under the !important global rule in a real browser.

## Gates at exact code sha 903076e (VM3, this machine)

Frontend: install 0, typecheck 0, lint 0 (1027 pass/0 fail/69 files), build 0 (53 pages; 66 with scratch fixtures). Backend: install 0, typecheck 0, lint 0, test 0 (530 pass/0 fail/33 files), build 0. Admin: install 0, typecheck 0, lint 0 (2 pass), build 0 (6 pages). Negative control: global.css !important removed → both hidden guards red (EXIT=1, 11 pass/5 fail), restored. LabelOnly guard: RED 20/2 before fix → GREEN 22/0.

## NOT RUN

Motion video (item 11); Fleet grader (landing grade is the lead's tool after tap); mobile 390px frames (1280 only this tick).

Reviewer addendum (2026-12-11): independent review APPROVE at 903076e (`lane/research/reconcile-review-2026-12-11.md`, helper-meta: parents verified, 6 resolutions correct, targeted tests re-run 60/0). Its one minor finding — winners dark/detail capture absent — closed after review by adding `after-winners-dark.png`, `after-winner-detail-{light,dark}.png` (detail shows winner + "Full week board →" archive link); captures are artefacts-only on top of the approved code sha.
