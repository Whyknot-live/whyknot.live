# FSA-05c 409 copy distinguishes confirmed vs unsubscribed — capture verdict

SKILL USED: decision-loop — read-first (TASKS FSA-05c/05d, walk hop 8/9, FSA-05b fold), options weighed in receipt; picked smallest exact fix: 409 body names the row, copy branches, store untouched.
SKILL USED: test-driven-development — RED first (FE + BE targeted runs exit 1, exports missing), then GREEN (FE 10/0, BE newsletter 31/0); commits 789bc7d (tests) then 42a0c93 (code).
SKILL USED: ponytail — one pure helper per side mirroring existing patterns (`resendPendingConfirmation`, `subscribeSuccessMessage`); no new state transitions, no CSS, no Waitlist change (its store has no status).
SKILL USED: visual-proof-delivery — real built frontend vs REAL newsletter router over REAL Mongo (disclosed harness below); every PNG opened; DOM probe per frame.
SKILL USED: build-boxes — VM3 (devin-box) worktree only; installs/typecheck/lint/test/build exits in receipt.
SKILL USED: not-done-until-verified — store read-back probe + browser probes; live deploy NOT RUN.

## Harness honesty
- Real build (`frontend/dist` from `bun run build` exit 0) served same-origin by a scratch server that mounts the **real** `backend/src/routes/newsletter.ts` router over a **real** MongoDB (docker `mongo:7`, TLS required-in-transit because `mongo.ts:36` hardcodes `tls:true`; capture-only container, removed after). No stub API: the browser's POST runs the production route code, duplicate-key path included.
- Seed rows: `unsub@example.com` (unsubscribed, unsubscribedAt 2026-12-05), `confirmed@example.com` (confirmed). Email sending disabled (no `ENABLE_EMAIL`): no real mail sent; the fresh frame's confirm mail correctly reports not-sent.
- First shoot attempt on `/` caught the hero mid smooth-scroll (note text correct in DOM, wrong framing) — discarded and re-shot on `/newsletter` with instant scroll; scrollY/noteCenterY in `dom-probe.json` prove framing.

## Frames (opened, 0 pageerrors, 1140x1000, dom-probe.json)
- `01-unsubscribed-409-1140-light.png` — "That address has unsubscribed, so it is not on the list. Email hello@whyknot.live to rejoin." painted (display:flex, .show, hidden=false).
- `02-unsubscribed-409-1140-dark.png` — same copy, dark intended, data-theme=dark.
- `03-confirmed-409-1140-light.png` — "That address is already on the list." (active branch unchanged).
- `04-fresh-subscribe-1140-light.png` — fresh subscribe unchanged: "You are on the list. The confirmation email did not send, so the subscription is not active yet."

## Backend probe (backend-probe.json)
Direct POSTs after the browser frames: unsub → `409 {"error":"already_exists","status":"unsubscribed"}`; confirmed → `409 {"error":"already_exists","status":"confirmed"}`. Store read-back: unsub row still `unsubscribed` with the seed `unsubscribedAt` (2026-12-05) — **store unchanged, never re-subscribed**; confirmed row unchanged; fresh row `pending`.

## 12 items (scoped: subscribe 409 copy)
1. Real screen — PASS with disclosure (real router + real Mongo; seed rows; no mail). 2. Structure — PASS (note paints in place after the form's section). 3. Breathing space — PARTIAL carry-out (full-width detached banner + gap is the pre-existing waitlist.css `.form-success.show` design, named already in fsa05b verdict; not introduced here). 4. One palette — PASS (no colours touched). 5. Surfaces — PASS (pre-existing banner styling). 6. Dark intended — PASS (dark frame). 7. Truncation — PASS (copy on one line at 1140 in all frames). 8. Fixed bars — PARTIAL carry-out (nav pill ghosts card top-edge, pre-existing J-3 family). 9. Real data — PASS with disclosure (real Mongo store, seeded fixture rows named above). 10. States — PASS: unsubscribed-409, confirmed-409, fresh, validation (guard-pinned) all covered; unknown-status fallback copy guard-pinned (route lookup failure keeps neutral FSA-05b copy). 11. Motion — NOT RUN. 12. Clutter — PASS.

## NOT RUN
Live deploy / production data (lead push); real confirm-mail delivery (disabled by construction, and the fresh frame proves the not-sent copy path); admin untouched.

Pending on you: nothing approval-gated in this unit.
Next for me: independent judge review, then land on green receipt for the exact sha.
