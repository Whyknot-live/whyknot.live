# Batch2r (FSA-01b + J-7/J-8 remainders) — verdict

SKILL USED: decision-loop — scope step: FSA-01b fix + capture-states NOT RUN remainders (FAQ hover, open-build Slot/Date focus, toggle hover, admin 390-light, maker 1140).
SKILL USED: test-driven-development — FSA-01b guard RED first (1 pass/1 fail), fix, GREEN 2/0; full lint 1125/0.
SKILL USED: ponytail — one sibling CSS rule beside the existing section-header rule; no redesign, no tokens.
SKILL USED: visual-proof-delivery — computed probes before/after + every PNG opened.
SKILL USED: screen-audit — 12-item scoped below; item 9 harness disclosed (stub APIs, scratch open-checkout env).
SKILL USED: build-boxes — VM3 worktree only.
SKILL USED: not-done-until-verified — probe numbers + gate exits + pictured states.

## FSA-01b cause (file:line)
`.breadcrumbs` (primitives.css:1212) had no bottom separation and the only sibling-spacing rule covered `.section-header` (:1221). Launch-status/edit place a bare `.card` directly after breadcrumbs, so the card top sat flush at the breadcrumb box bottom (measured overlap 0px, gap 0) and the mono glyphs visually clipped on the card border (walk frames 04/05/06). Fix: `.breadcrumbs + .card { margin-top: var(--space-4) }` beside the existing rule. After: gap 16px at 1140+390 on both pages (probe: cardTop − crumbBottom = 16). Before-evidence: walk frames + pre-fix probe (overlapPx 0). Guard: new `frontend/src/lib/breadcrumb-spacing.test.ts` (named) + NC.

## Frames (opened, 0 pageerrors, dom-probe.json)
- A: `a1-status-after-1140-light.png`, `a2-edit-after-1140-light.png`, `a3-status-after-390-light.png` — breadcrumb now clearly separated from card (gap 16px probed).
- B (open build, scratch `PUBLIC_CHECKOUT_OPEN=true` env only — never committed): `b1-focus-slot-open-1140-light.png` (real Tab from receipt field → Slot button, teal focus ring visible), `b2-focus-date-open-1140-light.png` (Date button ring), `b3-faq-hover-1140-light.png` (clip; computed bg rgb(248,253,252)→rgb(255,255,255) on hover — subtle by design), `b4-toggle-hover-1140-light.png` (clip; computed bg transparent→rgba(255,255,255,0.1)).
- C: `c1-admin-comments-390-light.png` (admin queue at 390 light; table scrolls inside its container, page scrollW==clientW 390), `c2-maker-1140-light.png`, `c2-maker-1140-dark.png` (maker 1140 both themes).

## 12 items (scoped: breadcrumb spacing + remainder states)
1. Real screen — PASS with disclosure (built FE/admin vs stubs; open-checkout scratch env named). 2. Structure — PASS (one spacing step added; nothing restructured). 3. Breathing space — PASS (16px step matches existing sibling rhythm). 4. One palette — PASS (no colour values touched). 5. Surfaces — PASS. 6. Dark intended — PASS for pictured set (maker dark; status/edit dark NOT RUN named). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (pill ghost in sponsor frames, pre-existing J-3 family). 9. Real data — FAIL by construction, disclosed (fixture/stub data; availability stub shape from sponsor.ts:377). 10. States — PASS for remainder set: FAQ hover computed change, Slot/Date keyboard focus rings in open build, toggle hover computed change, admin 390-light, maker 1140 both themes. 11. Motion — NOT RUN. 12. Clutter — PASS.

## NOT RUN
Dark status/edit after-frames (fix is theme-independent margin; light+390 probed); week/winners/stats/month at 390 (J-8 remainder beyond brief's named subset); real checkout (env scratch only by design).

Pending on you: nothing in this unit.
Next for me: independent review, then one landing grade at batch tip.
