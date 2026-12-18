# Rail B + arm-reset (batch) — verdict

SKILL USED: decision-loop — scope step: research Option B governs rail; FSA-05d judge SHOULD-FIX governs arm-reset.
SKILL USED: test-driven-development — RED first per unit (rail guards 20 pass/4 fail targeted incl. launch-boards guard discovering page-owned weeklyWinners; arm-reset 9/1), then GREEN.
SKILL USED: ponytail — rail from existing blocks only (build-time winner derivation in launch-boards, existing availability payload, existing .card styles); one sibling grid rule in layout.css.
SKILL USED: visual-proof-delivery — computed probes (grid cols, gaps, chip copy, send-call counts), every PNG opened.
SKILL USED: screen-audit — 12-item scoped below; item 9 stub/fixture disclosed.
SKILL USED: build-boxes — VM3 worktree.
SKILL USED: not-done-until-verified — red/green + gate exits + pictured states.

## Stat-frame placement pick (named)
**Stays full-width above the columns.** Rationale: the frame is board-wide totals context (3 cells + 14-day sparkline); squeezing it into a 320px rail would degrade the J-23/sparkline layout just landed, while the rail's job (winner + slots) is orthogonal. Zero regression surface for BoardStatFrame states.

## Frames (opened, 0 pageerrors, dom-probe.json)
- `01-today-rail-1140-light.png` / `02-…-dark.png` — two-column: rows left, rail right (winner card "Last week · 2026-W49", places Last Second/Last Third, slot chips honest closed-checkout copy). Probe: cols=2, gap 24px.
- `03-week-rail-1140-light.png` — week board rail same composition.
- `04-today-rail-390-light.png` / `05-…-dark.png` — stacked single column (cols=1), rail below rows, scrollW==390 (no overflow).
- `06-slots-unavailable-1140-light.png` — availability 503: chips read "Availability unavailable." (never claim open).
- `07-quiet-no-winner-1140-light.png` — quiet catalogue build: rail present with slots only, NO winner card (probe winnerCard false).
- `07-mail-armed-1140-light.png` / `08-mail-disarmed-on-edit-1140-light.png` — arm-reset: armed after preview (sendCalls 0), edit Rising line → disarmed (confirm hidden, arm re-locked, status "Content changed since the preview — preview again before sending.", sendCalls still 0).

## 12 items (scoped: rail + arm-reset)
1. Real screen — PASS with disclosure (built FE/admin vs stub APIs; fixture catalogue). 2. Structure — PASS (rows DOM-first; rail stacks below <1024). 3. Breathing space — PASS (24px column gap probed). 4. One palette — PASS (existing card/token styles; chips neutral ink, C3). 5. Surfaces — PASS. 6. Dark intended — PASS (dark today + 390 dark). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (pill ghost at frame tops, pre-existing). 9. Real data — FAIL by construction, disclosed (fixture launches, stub availability/newsletter). 10. States — PASS for walked set: winner present/absent, slots ok-closed/unavailable, arm→edit→disarm probed; centre rows behaviour unchanged (launch-boards guard green). 11. Motion — NOT RUN. 12. Clutter — PASS.

Month board excluded (named choice): no stat frame there and its window is rolling-30d, while the rail anchors to the week cycle — including it would mix semantics for no spec gain.

## NOT RUN
Sticky rail behaviour (none built — rail is static in flow); open-checkout chip copy on boards (closed-build copy pictured; payload open-days derivation is the tested sponsor helper); live catalogue walk; real send (stub only, unchanged from FSA-05d).

Pending on you: nothing in this batch unit.
Next for me: independent review, then one landing grade at batch tip.
