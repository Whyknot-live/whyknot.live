# AUDIT-1213 B4 — upcoming countdown timers (SCR-28, 3/10) — capture verdict

SKILL USED: systematic-debugging — root cause proved at source: two `.countdown-timer` definitions both `flex-wrap: wrap` (tokens.css:2722 and :5220 in the parent) with `.timer-unit { min-width: 120px }` inside half-width `card-grid` cells (upcoming.astro:44-52), so each timer wrapped unit-by-unit and interleaved with its neighbour; light numerals took `--color-primary` = accent-100 `#a5f0e9` = 1.29:1 on the white unit surface.
SKILL USED: test-driven-development — `frontend/src/lib/countdown-layout.test.ts` written first and run against the parent code: RED 3 pass / 5 fail, exit 1 (passes = negative controls + dark regression pin); GREEN 8/8, exit 0, after the fix.
SKILL USED: ponytail — smallest honest seam: global `nowrap` on both timer definitions (a timer never wraps anywhere) plus card-scoped compact units under a new `.upcoming-countdown` wrapper class; the hero-scale timer sizing outside cards is untouched. Declined: restructuring to one full-width countdown per launch (more markup churn for the same readable line), and the LaunchCard scheduled-variant MINOR (see Deferred).
SKILL USED: visual-proof-delivery — real built dist served statically on this box (own ephemeral-port server, killed at cleanup), 1140px light+dark, every frame below opened by the builder; DOM/computed probe beside the frames in `dom-probe.json`.
SKILL USED: build-boxes — all compute on this box (`devin-box`, VM3 slot).
SKILL USED: not-done-until-verified — RED/GREEN + gate exit lines at exact code sha `ba5817a07d1dd2c459650c3a22ec8d71409bb3c9` (install 0, typecheck 0, lint 0 with 1230 pass, build 0 / 55 pages). Independent judge review pending (no self-review).

## What changed (code sha `ba5817a`)

| Surface | Defect | Fix |
| --- | --- | --- |
| Both timers (BLOCKER) | `flex-wrap: wrap` + 120px units in half-width cells → interleaved wrap | Both `.countdown-timer` definitions pin `nowrap`; `.upcoming-countdown` scoped rules: gap 0.5rem, margin 0, units `flex: 1 1 0; min-width: 3.5rem`, smaller numerals/labels, opaque separators |
| Light numerals/separators (MAJOR) | `--color-primary` = accent-100 `#a5f0e9`, 1.29:1 on white | Strong accent step `--color-accent-700` `#0d4f48` = 9.42:1 on the white unit (token math below; browser probe agrees) |
| Dark numerals (regression guard) | Was accent-400 on dark surface, 6.27:1 | Unchanged — dark override still `--color-primary`, pinned ≥4.5:1 in test + probe |

Contrast math (WCAG relative luminance from token hex, fg on `--color-surface`, the timer-unit background): light old `#a5f0e9` on `#ffffff` = **1.29:1**; light new `#0d4f48` on `#ffffff` = **9.42:1** (9.29:1 on `--color-bg` `#fbfefe`); dark `#20c5b5` on `#163330` = **6.27:1** (7.90:1 on dark bg `#0c1f1d`). Browser computed colours in the probe match exactly: light `rgb(13,79,72)` on `rgb(255,255,255)` = 9.42, dark `rgb(32,197,181)` on `rgb(22,51,48)` = 6.27, separator opacity 1 in both themes.

Consumers checked site-wide before touching the shared classes: `Countdown.astro` is the only renderer of `.countdown-timer`, and `upcoming.astro` is its only importer. No `.countdown-section` markup exists in `src/` (dead hero CSS only), so the global nowrap/colour change has no other live surface; the week page's `data-week-countdown` pill is a separate mechanism, untouched (its board-frame pins pass in lint).

Owned files touched: `frontend/src/styles/tokens.css` (countdown blocks + scoped card rules only), `frontend/src/pages/launches/upcoming.astro` (one wrapper class), `frontend/src/lib/countdown-layout.test.ts` (new).

## Real run (built dist, static serve; fixture-seeded board, disclosed)

The clean build's launch collection is `{}` (no API seed on this box), so /launches/upcoming renders its empty state. Following the board-states house pattern, the capture build was seeded with two scheduled fixture launches (`src/content/launches.json`, restored to `{}` afterwards, never committed): Lantern Notes opening 2026-12-14 and Harbor Forms opening 2026-12-16.

- `upcoming-1140-light.png` (builder-opened): Lantern Notes timer reads `01 DAYS : 08 HRS : 41 MIN : 00 SEC` on one line; Harbor Forms reads `03 DAYS : 18 HRS : 11 MIN : 00 SEC` on one line directly under its own card. Dark-teal numerals legible on white units. No interleave.
- `upcoming-1140-dark.png` (builder-opened): same one-line timers, bright teal numerals legible on dark units.
- Probe (`dom-probe.json`, 0 pageerrors, no horizontal overflow: scrollWidth = clientWidth = 1140): per launch, all four unit tops equal at 1140px (one line), unit order Days/Hrs/Min/Sec, `flex-wrap: nowrap` computed, timer text order per launch as captioned above.

## Deferred (named, not hidden)

MINOR on the same screen: scheduled cards still show the vote capsule and "0 comments" they cannot receive yet (`LaunchCard.astro:47-49`, visible in both frames). That fix needs a scheduled variant inside LaunchCard — outside this unit's owned files (tokens.css countdown block, upcoming.astro, FE tests) — so it is deferred to the owning lane rather than widened here.

## NOT RUN

Live production verification (production serves the old build until landing + deploy); backend/admin gates (untouched); 390px frames (brief specified 1140; scoped units are min 56px with separators hidden at ≤480px by the existing media rules, not pictured); the dead `.countdown-section` hero surface (no markup exists to capture). Independent judge review pending.

Pending on you: nothing in this unit.
Next for me: independent judge review of `ba5817a` + this verdict; land through the landing tool on its receipt.
