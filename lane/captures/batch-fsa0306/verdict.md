# Batch FSA-03 + FSA-06 — capture verdict

SKILL USED: decision-loop — scope step: audit §09/§14 + spec reviews.md:19-20 (helpful votes in, maker replies deferred); Unit A (badge producer) before Unit B (helpful votes) per brief.
SKILL USED: test-driven-development — RED pins first per unit (below), then green.
SKILL USED: ponytail — FSA-06: one branch in claimBadgeState + type unions; FSA-03: votes-pattern mirror (fence+dedupe+$inc), no new framework, no FE refetch hacks.
SKILL USED: visual-proof-delivery — real-router harness captures, every PNG opened, probe per frame.
SKILL USED: screen-audit — 12-item scoped below; item 9 fake-store disclosed.
SKILL USED: build-boxes — VM3 worktree only.
SKILL USED: not-done-until-verified — red/green per unit + batch-tip gate exits + pictured states.

## Frames (opened, 0 pageerrors, dom-probe.json)
- `01-helpful-before-1140-light.png` — published card with "Helpful · 0" button.
- `02-helpful-after-1140-light.png` — after click: "Helpful · 1", average unchanged "5.0 from 1 review".
- `03-helpful-after-1140-dark.png` — dark reload, count persisted server-side.
- API dedupe probe: second POST same voter → `{ok:true, helpfulCount:1, created:false}` (no double).
- `04-maker-failed-badge-1140-light.png` / `-dark.png` — maker page shows red "✕ FAILED" VerifyBadge from a producer-shaped `badgeState:'failed'` claim row (build-time merge), both themes. The site page likewise carried the failed badge in probes.

## 12 items (scoped: helpful votes + failed badge)
1. Real screen — PASS with disclosure (real FE + real BE routers, fake store; claims row is producer-shaped glue, named). 2. Structure — PASS (button in card footer; badge in name row). 3. Breathing space — PASS. 4. One palette — PASS (existing btn/badge styles). 5. Surfaces — PASS. 6. Dark intended — PASS (both dark frames). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (pill ghost at frame tops, pre-existing). 9. Real data — FAIL by construction, disclosed (seeded review/claim; no production rows). 10. States — PASS for walked set: vote increments once, duplicate dedupes (API probe + button disables), failed badge renders both themes; publish flow untouched (pending reviews 404 on vote — test-pinned). 11. Motion — NOT RUN. 12. Clutter — PASS.

## NOT RUN
Maker replies (explicitly deferred per spec — FSA-03 remainder stays open as decision debt, not built); live Mongo persistence/race; signed-out helpful-click frame (note copy pinned by guard, not pictured); 390px frames.

Pending on you: nothing in this batch unit.
Next for me: independent review, then land on lane receipt (one grade at batch tip).
