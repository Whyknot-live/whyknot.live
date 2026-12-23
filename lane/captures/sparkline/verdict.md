# Sparkline (decider #10 pick A) — capture verdict

SKILL USED: decision-loop — scope step: research Option A read in full; daily series (no hourly bucketing added).
SKILL USED: test-driven-development — RED pins first (BE 4 pass/4 fail incl. deliberate pin updates; FE import-error + frame pin), then GREEN.
SKILL USED: ponytail — one $group-by-day read + pure series helper in page-views.ts (bucket semantics live there); client mirrors Sparkline.astro point math (Astro component is build-time-only, so Sparkline.astro itself untouched — named).
SKILL USED: visual-proof-delivery — stub-served series captures, every PNG opened, computed probe per frame.
SKILL USED: screen-audit — 12-item scoped below; item 9 stub disclosed.
SKILL USED: build-boxes — VM3 worktree.
SKILL USED: not-done-until-verified — red/green + gate exits + pictured sparkline/error states.

## Frames (opened, 0 pageerrors, dom-probe.json)
- `01-today-spark-1140-light.png` / `02-…-dark.png` / `03-week-spark-1140-light.png` / `04-today-spark-390-light.png` — teal daily sparkline with last-point dot inside the stat frame, label "Daily page views, last 14 days", aria-label same (no hourly claim). Probe: sparkHidden false, points from stub series [3,7,4,9,12,8,15,11,14,18,9,13,17,21].
- `05-today-error-1140-light.png` — stub 503: error sentence alone, grid hidden, NO sparkline (sparkHidden true). J-23 pending semantics preserved (skeleton beforehand unchanged by this unit).
- Layout measurement: success frame height 177px (grid 81 + spark block), error frame 47px; spark appears at the same reveal moment as the grid — no post-reveal shift. (Pre-fix success frames from J-21 unit: frame without spark.)

## 12 items (scoped: board stat sparkline)
1. Real screen — PASS with disclosure (built boards vs stub stats). 2. Structure — PASS (spark block below grid inside existing frame). 3. Breathing space — PASS. 4. One palette — PASS (.spark stroke tokens, no colour change). 5. Surfaces — PASS. 6. Dark intended — PASS (dark frame). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (pill ghost at frame tops, pre-existing). 9. Real data — FAIL by construction, disclosed (stub series; BE derivation unit-tested against fake store). 10. States — PASS: skeleton→grid+sparkline success, error-alone failure, <2pt/malformed series → no sparkline (validator-pinned). 11. Motion — NOT RUN (static SVG). 12. Clutter — PASS (one labelled sparkline).

## NOT RUN
Hourly/24h literal (no hourly buckets exist — deferred by pick A honestly); live deploy check; /stats page itself gains viewsByDay in payload but renders no sparkline there (board frame only, per pick A scope).

Pending on you: nothing in this unit.
Next for me: independent review, then land on lane receipt.
