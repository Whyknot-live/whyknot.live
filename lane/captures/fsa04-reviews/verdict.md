# FSA-04 SiteReviews walk — verdict

SKILL USED: decision-loop — scope step: audit §09 + TASKS FSA-04 row; captures-only; real-router harness chosen after source reads (below).
SKILL USED: visual-proof-delivery — real browser walk (playwright-core) driving the actual review form and the actual admin reviews UI; every PNG opened before captioning; probe JSON records summary/cards per hop.
SKILL USED: screen-audit — 12-item bar scoped below.
SKILL USED: not-done-until-verified — DONE only with hop numbers + pictured states + exact sha; un-walked parts named NOT RUN.

## Harness honesty (item 9 up front)
**Real backend routers, fake store.** The walk ran against the production route code — `createReviewsRouter` (`backend/src/routes/reviews.ts:113`, GET :119 / POST :144) and `createAdminReviewsRouter` (`backend/src/routes/admin-reviews.ts:75`, GET :80 / moderate :101) — composed on a scratch Hono app over one shared in-memory fake collection adapted from the backend test fakes (`backend/src/tests/reviews.test.ts:45` fakeDb). Maker session = a real `signMakerSession` JWT (utils/maker-session) seeded into localStorage; admin auth = a real admin JWT (`sub:admin`, signed with the scratch secret) delivered as the `adminToken` cookie the admin UI actually uses. No Mongo, no production data. Scratch-only glue, named: `/api/admin/check` mirror (admin.ts:340 semantics), `/api/stats` + `/api/views` chrome helpers. Shape citations: pending-by-default + legacy-published rule (`backend/src/utils/reviews.ts` reviewStatusOf/isPublishedReview), average excludes pending (`summariseReviews`), POST response `{ok, created, status:'pending', average, count, review}` (routes/reviews.ts POST tail), FE envelope guard `{average,count,reviews}` (frontend/src/lib/reviews.ts).

## Hop table (probe walk-probe.json, 0 pageerrors)
1. Profile before: "5.0 from 1 review", Ada Byron ★★★★★ card, form shown (session seeded). `01`
2. Form filled (4 stars, 91 chars) pre-submit. `02`
3. Posted via UI → note "Your review was sent. An editor reads it before it appears." Summary still 5.0/1 — **but the published card vanished from the list (probe cards 0) → defect FSA-04b below.** `03`
4. Reload: pending review absent, Ada card back, average unchanged 5.0/1 (pending invisibility proved). `04`
5. Admin UI queue (real admin build, cookie auth): pending row pictured (journey-maker, 4/5, body, pending, Approve/Reject). `05`
6. Approve clicked in UI → row leaves pending queue ("0 reviews / NOTHING HERE"). `06`
7. Profile reload: **"4.5 from 2 reviews"**, new card first (★★★★☆), Ada second. `07`
8. Dark after-approval + 390 light after-approval: same numbers/cards. `08` `09`

## 12 items (scoped to SiteReviews journey)
1. Real screen — PASS with disclosure (real FE + real BE routers; fake store/fixtures). 2. Structure — PASS (cards newest-first, summary right-aligned). 3. Breathing space — PASS. 4. One palette — PASS. 5. Surfaces — PASS on profile; admin Approve/Reject buttons render as tiny unstyled defaults (see FSA-04c). 6. Dark intended — PASS (dark after frame; dark before/form NOT RUN). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (nav pill ghosts content at frame tops, pre-existing J-3 family). 9. Real data — FAIL by construction, disclosed (seeded/fake rows; no production review written). 10. States — PARTIAL: before→pending-invisible→admin-queue→approved-average all pictured/probed PASS; post-submit instant repaint broken (FSA-04b). 11. Motion — NOT RUN. 12. Clutter — PASS.

## Defects found (proposed rows, NOT fixed — captures-only)
- **FSA-04b (proposed): posting a review clears all published cards until reload.** Backend POST returns `{average, count, review, status}` with NO `reviews` array (`backend/src/routes/reviews.ts` POST return, ~:240-252); FE `writeReview` assembles summary via `readReviews({ ...payload, reviews: payload.reviews ?? [] })` (`frontend/src/lib/reviews.ts` writeReview), and SiteReviews `paint(result.summary)` replaces the list — so the just-posted page shows summary "5.0 from 1 review" above an EMPTY list (frame 03, probe cards 0). Reload restores cards (frame 04). Fix direction: POST response carries the published list (or FE re-reads GET after post) + guard. Owner: lane.
- **FSA-04c (proposed): admin reviews queue Approve/Reject are tiny unstyled default buttons** (frame 05) — same unstyled family as the old comments-queue J-4 (fixed there for comments; reviews page `actionButton` in `admin/src/pages/reviews.astro` never got the shared style). Cosmetic/affordance.

## NOT RUN
Helpful-votes / maker-replies (audit §09 spec gap — that decision is FSA-03, not this walk); reject path; edit-existing-review re-pends path; duplicate-fence race; anonymous gate frame (form-hidden state proved by component guards, not pictured); dark form/before frames; Mongo-backed persistence; watch-alert fan-out on approve (side effect of real moderate route, out of walk scope).

Pending on you: nothing approval-gated in this captures-only unit.
Next for me: independent review, then land on lane receipt. FSA-04's "no recorded walk" gap is closed by this set; FSA-04b/c are the judge's to row.
