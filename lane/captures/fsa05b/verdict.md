# FSA-05b subscribe notes paint — capture verdict

SKILL USED: decision-loop — scope step: judge correction (winning rule = waitlist.css:231, not tokens.css:5370) + FSA-05c fold evaluated same-component.
SKILL USED: test-driven-development — RED guards first (3 pass/3 fail), fix, GREEN 45/0 targeted, full lint 1111/0.
SKILL USED: ponytail — component-only fix: show() adds `.show`, hide() removes it (Waitlist.astro house pattern); zero CSS edits (editing tokens:5370 alone would not fix — judge-proved).
SKILL USED: visual-proof-delivery — browser captures with computed-display probe per frame; every PNG opened.
SKILL USED: screen-audit — 12-item scoped below; item 9 stub disclosed, no real mail.
SKILL USED: build-boxes — VM3 worktree.
SKILL USED: not-done-until-verified — probe before (display:none, 0×0) vs after (display:flex, hasShowClass) + pictured notes.

## Frames (opened, 0 pageerrors, dom-probe.json)
- `01-success-note-1140-light.png` — green banner "Check your inbox to confirm. See you Sunday." painted (probe: display flex, 1140×44, .show present). Was: invisible.
- `02-success-note-1140-dark.png` — dark success note painted.
- `03-success-note-390-light.png` — 390 success note painted (note spans full width per waitlist.css `display:flex` banner styling — pre-existing design now reachable; named, not introduced).
- `04-error-note-1140-light.png` — red banner "Please enter a valid email address." painted on validation error.
- `05-409-note-1140-light.png` — honest 409 copy painted: "That address is already stored. If you unsubscribed before, email hello@whyknot.live to rejoin." (FSA-05c folded.)

## 12 items (scoped: subscribe form notes)
1. Real screen — PASS with disclosure (built FE vs stub API; no real mail). 2. Structure — PASS (notes render in place after the form). 3. Breathing space — PASS. 4. One palette — PASS (no colours touched). 5. Surfaces — PASS (banner styling is the pre-existing waitlist.css .show design). 6. Dark intended — PASS (dark frame). 7. Truncation — PASS in frames (409 copy wraps on one line at 1140). 8. Fixed bars — PARTIAL carry-out (pill ghost at frame tops, pre-existing J-3 family). 9. Real data — FAIL by construction, disclosed (stub subscribers). 10. States — PASS: success, validation-error, and 409 notes all paint; hide() removes .show (guard-pinned) so stale notes cannot linger. 11. Motion — NOT RUN. 12. Clutter — PASS.

## NOT RUN
Network-error/429 note frames (same show() path, guard-pinned; validation + 409 pictured); backend untouched.

Pending on you: nothing in this unit.
Next for me: independent review, then land on lane receipt.
