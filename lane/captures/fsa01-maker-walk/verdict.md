# FSA-01 maker journey walk — verdict

SKILL USED: decision-loop — scope step: audit §01 + journeys table + TASKS FSA-01 row; captures-only, stub disclosed, NOT RUN named.
SKILL USED: visual-proof-delivery — real browser walk of the built frontend against a stateful stub; every PNG opened before captioning; probe JSON records URL/status/DOM text per hop.
SKILL USED: screen-audit — 12-item bar scoped below.
SKILL USED: not-done-until-verified — DONE only with hop table + pictured states + exact sha; gap parts named NOT RUN, never PASS.

## Harness honesty (item 9 up front)
- **Stub, not real backend:** `backend/src/routes/submit.ts` wires real Mongo (`connectMongo`/`getDb`, plain router export — no deps factory), so the real backend cannot run against a fake store without a production change (forbidden in this captures-only unit). The walk ran against a stateful scratch stub serving the exact shapes read from source: POST `/api/submit` → 201 `{slug, slotDate, url, editToken}` (submit.ts:275), `publicView` (submit.ts:157), visibility rule owner-or-approved (submit.ts:188), PATCH owner-only + `locked` when not queued (submit.ts:332+), admin decision POST → `{ok, status}` (admin.ts:424-435; admin JWT seam simplified to a stub bearer — disclosed, admin UI NOT walked).
- Dist served by a scratch server honoring the product's own `_redirects:20` rewrite (`/launches/*` → launch-status shell when no built page exists) — python http.server cannot apply it.
- Fixture data (Journey Mail etc.) never committed; content JSONs restored to `{}`.

## Hop table (probe: walk-probe.json, 0 pageerrors)
1. Submit step 1: URL pasted, Preview clicked → preview card painted (stub scrape-preview). `01-submit-preview`
2. Step 3 slot pictured pre-submit. `02-submit-slot`
3. Submit → success box: "Launch day: 2026-12-13. Your page is reserved at /launches/journey-mail; it opens then, and it is in review until approval." + View/Edit links; maker session saved to localStorage (`whyknot:maker-session:journey-mail`). `03-submit-success`
4. Click reserved URL → status shell (rewrite): IN REVIEW badge, "This launch is in the queue", name/tagline/reserved date, **Edit link visible only with session**. `04-status-queued`
5. Stranger (fresh context, no session): same URL → "No launch at this address" (404-honest, queued pitch invisible), no edit link. `05-status-stranger`
6. Edit link → /edit?slug=…: form loaded owner values incl. story (owner-only read). `06` (saved state)
7. Tagline edited → PATCH 200 → "Saved. The listing now reads as you wrote it."
8. Status read-back: shell tagline now "A calmer digest, edited after review".
9. Dark status shell (session seeded): queued state, edited tagline. `07-status-queued-dark`
10. Approval seam: POST /api/admin/submissions/journey-mail {decision:'approved'} + stub admin bearer → 200 `{ok:true,status:'approved'}`.
11. Anonymous GET after approval → 200 public view (approved, edited tagline, **no story field**).
12. Status shell pre-rebuild: APPROVED badge, "This launch is approved", honest "public page appears on next site build" copy. `08-status-approved-shell`
13. Rebuild with approved fixture → built /launches/journey-mail light+dark 1140 + 390 light: edited tagline live, maker story, facts row. `09/10/11`

## 12 items (scoped to the maker journey)
1. Real screen — PASS with disclosure (built frontend; stub API). 2. Structure — PASS (same shell across queued/approved; edit link session-gated both ways proved). 3. Breathing space — PASS. 4. One palette — PASS. 5. Surfaces — PASS. 6. Dark intended — PASS (status dark hop 9 + built dark). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (nav pill ghosts passing text at frame tops — pre-existing J-3 family, unchanged). 9. Real data — FAIL by construction, disclosed (stub + fixtures; approval seam is a token-path simulation, admin UI NOT RUN). 10. States — PASS for walked set (preview, success, queued owner/stranger, edit save→read-back, approved shell, built page); NOT RUN: real-backend persistence/slug-collision/rate-limit, admin UI walk, screenshot placeholder is fixture-absent by design (audit §03 conditional). 11. Motion — NOT RUN (no video; unchanged code). 12. Clutter — PASS.

## Defects found (proposed rows, NOT fixed — captures-only)
- **FSA-01b (proposed): breadcrumb clipped behind card on launch-status + edit pages.** In `04/05/07/08` and `06`, the Breadcrumbs trail ("… / Launches / Status") is overlapped by the top edge of the section card — the last breadcrumb word sits half-behind the card border. Same shape on both pages (shared card-first layout). Owner: lane. Fix direction: spacing/overlap correction + reshoot. Severity: cosmetic.
- No other defect: session gating, stranger-404, edit read-back, approval visibility flip (story withheld from anon), and built-page promotion all behaved as source promises.

## NOT RUN
Real backend (Mongo) submit/edit persistence; admin submissions UI walk; shell 390 frames (built page 390 pictured); dark submit/edit forms; motion.

Pending on you: nothing approval-gated in this captures-only unit.
Next for me: independent review, then land on lane receipt. FSA-01 evidence gap ("no recorded submit browser walk") is closed by this set; feature 01 verdict upgrade is the judge's call.
