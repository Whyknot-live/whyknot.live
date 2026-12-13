# FSA-04b post-submit cards retained — capture verdict

SKILL USED: decision-loop — scope step: judge trace (fsa04-reviews-walk-review §4) + walk frame 03; pick = backend carries published list (rationale in receipt).
SKILL USED: test-driven-development — RED first (BE 20 pass/2 fail on new pins), then fix, GREEN targeted 30/0 BE + full suites below.
SKILL USED: ponytail — one shared `publishedReviews()` derivation used by GET+POST; zero FE production change (FE already consumes `payload.reviews`); editor queue/status flow untouched.
SKILL USED: visual-proof-delivery — real-router harness (same approach as FSA-04 walk, imports repointed at this worktree's fixed backend): post frame opened, cards retained probed (was 0, now 1).
SKILL USED: screen-audit — 12-item scoped below; item 9 fake-store disclosed.
SKILL USED: build-boxes — VM3 worktree only.
SKILL USED: not-done-until-verified — red/green + gate exits + pictured retained cards.

## Frames (opened, 0 pageerrors, dom-probe.json)
- `01-post-cards-retained-1140-light.png` — immediately after posting a pending 4★ review: Ada's published ★★★★★ card RETAINED above the form, summary "5.0 from 1 review", note "Your review was sent. An editor reads it before it appears." (Walk frame 03 at the old code showed the same summary above an EMPTY list.) Probe: cards 1.
- `02-reload-after-post-1140-light.png` — reload: same card/summary, pending review still absent. Probe cards 1.
- `03-after-post-1140-dark.png` — dark reload, card retained. Probe cards 1.

## 12 items (scoped: SiteReviews post-submit paint)
1. Real screen — PASS with disclosure (real FE + real BE routers, fake store). 2. Structure — PASS. 3. Breathing space — PASS. 4. One palette — PASS (no colours touched). 5. Surfaces — PASS. 6. Dark intended — PASS (dark frame). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (pill ghost at frame tops, pre-existing J-3 family). 9. Real data — FAIL by construction, disclosed (seeded/fake store). 10. States — PASS for fixed path: pending note + retained published cards + pending itself never painted (BE pin asserts body absent from list; reload frame confirms); error paths unchanged (existing guards green in full suites). 11. Motion — NOT RUN. 12. Clutter — PASS.

## NOT RUN
390px frame (paint logic width-independent; walk unit pictured 390 after-approval); Mongo-backed run; FSA-04c admin buttons (separate proposed row, untouched).

Pending on you: nothing in this unit.
Next for me: independent review, then land on lane receipt.
