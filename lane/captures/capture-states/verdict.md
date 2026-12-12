# Capture-states J-7/J-8/J-10 — pictured state completeness verdict

SKILL USED: decision-loop — scope step: judge rows J-7 (`TASKS.md:1330`), J-8 (`:1331`), J-10 (`:1333`) read at source; captures-only scope fixed (artefacts under `lane/captures/capture-states/**` only; defects filed as proposed rows, NOT fixed; parallel contrast unit owns tokens/nav/admin colours — no code/CSS touched).
SKILL USED: visual-proof-delivery — pictures step: real built frontend + admin at 390/1140 vs scratch stubs (comments modes normal/empty/error/slow-delay, stats modes normal/error/slow, report OK; admin stub shapes), hover via mouse position, focus via real Tab loops (`dom-probe.json` records activeElement + computed outline/shadow per frame), every PNG in this folder and every PNG in `2026-12-11-reconcile/` opened by the builder before captioning.
SKILL USED: impeccable/screen-audit — audit step: 12-item bar per screen group below, honest FAIL/NOT RUN named, never upgraded.
SKILL USED: not-done-until-verified — done step: this verdict + receipt `lane/research/capture-states-2026-12-12.md` (books) carry the frame inventory, NOT RUN list, and exact sha; production gates NOT claimed (scratch builds only, exit lines quoted in receipt).

Method/base: branch `agent/whyknot-capture-states` from lane HEAD `8c72cfb5db5b941e783843ea75b9c6d55c2e3ade`. Frontend scratch build `PUBLIC_API_BASE_URL=http://127.0.0.1:8796` (exit 0, log quoted in receipt), admin build exit 0. Fixture JSONs (launch Wed of current week + maker/site) scratch-only, restored to `{}` before commit, never committed. `dom-probe.json`: 25 frames, 0 pageerrors. Overflow probe at 390: `scrollWidth==clientWidth==390` on every 390 frame.

## Frame inventory mapped to J-7/J-8/J-10 sub-items

### J-7 — hover / focus-visible / pressed / dark states / empty / loading / error
- `hover-report-1140-light.png` — mouse hover on Report (c1): button fills teal, siblings stay pale — **PASS pictured**.
- `focus-report-1140-light.png` — real Tab to Report: solid 2px outline computed, ring visible — **PASS**.
- `admin-hover-hide-1140-light.png` — mouse hover on admin Hide — **PASS pictured**.
- `admin-focus-hide-1140-light.png` — real Tab to Hide: solid 2px outline, button height 44 (probe) — **PASS**.
- `nav-hover-1140-light.png` / `nav-focus-1140-light.png` — hover Pricing link; Tab focus: solid 2px outline + halo computed — **PASS both**.
- `faq-focus-1140-light.png` — Tab to FAQ accordion summary: solid 2px outline computed, active text pictured — **PASS focus; FAQ hover NOT RUN**.
- `toggle-focus-1140-light.png` — Tab to theme toggle: dark outline ring visible on moon button (top-right, opened frame) — **PASS**.
- `toggle-pressed-dark-1140.png` — toggle clicked: `aria-pressed="true"`, label "Switch to light theme", page dark — **PASS (state beyond icon swap)**.
- `reported-dark-1140.png` — Report clicked in dark: button reads "Reported" (probe text) — **PASS**.
- `admin-hidden-dark-1140.png` — admin hidden list in dark via Hide → filter flow, Restore pictured — **PASS**.
- `admin-emptyafterhide-1140-light.png` — after Hide, reported list empty: "No comments are waiting for a moderator.", `emptyShown=true` probe — **PASS**.
- `thread-empty-1140-light.png` — stub zero comments: "No comments yet. Thoughtful questions get the best maker replies." — **PASS**.
- `thread-error-1140-light.png` — stub 503: "The discussion is not reachable right now. Nothing has been lost." — **PASS**.
- `thread-loading-1140-light.png` — stub 2.5s delay, shot mid-fetch: comments area is BLANK between the intro copy and the composer — no loading copy/skeleton pictured — **FAIL (pictured, honest) → proposed J-22**.
- `boardstat-error-1140-light.png` — stub 503: error sentence shown, stats grid hidden (probe `statsGridHidden=true`) — **PASS**.
- `boardstat-success-1140-light.png` — grid shown 1,284 / 90,210 / 12,34,567 (probe) — **PASS as pictured state**, but only via a stub root alias `/stats`; the production path 404s (see J-21) — **FAIL for production → proposed J-21**.
- `boardstat-loading-1140-light.png` — stub slow (2.2s), shot pending: frame already shows the terminal error sentence "The totals could not be read just now…" with readat cleared, no skeleton cells visible — **FAIL (pictured pending state is not an honest loading state) → proposed J-23**.
- Slot/Date select focus in open build — **NOT RUN this unit** (closed build disables them; open-focus frames exist in the landed `sponsor-states` set). Theme-toggle hover — NOT RUN.

### J-8 — widths 390 + 1140, light + dark
- Launch thread: `thread-390-light.png`, `thread-390-dark.png` (probe 390==390, opened) + 1140 light hover/focus frames + `reported-dark-1140.png` dark at 1140 — **PASS at both widths** (pill present, thread content clears it in-frame; the ghosted "Questions" heading under the pill in `hover-report` is the already-filed J-3 family, not introduced here).
- Admin queue: `admin-reported-390-dark.png` (390 dark, probe 390==390, Hide 44px, select 48px) + 1140 light hover/focus/empty + `admin-hidden-dark-1140.png` — **PASS**; admin 390 *light* — **NOT RUN**.
- Maker page: `maker-390-light.png`, `maker-390-dark.png` (probe 390==390, no truncation/clipping opened) — **PASS at 390**; maker 1140 — **NOT RUN this unit** (reconcile maker pair is 1280, see J-10).
- Sponsor (J-17 carry-over bonus): `sponsor-390-dark-anon.png`, `sponsor-390-dark-session.png` — **PASS pictured**, probe 390==390, slot label full.
- Week/winners/stats/month at 390 — **NOT RUN** (reconcile set is 1280 only; see J-10).

### J-10 — reconcile set judging (already-landed artefacts, all 19 PNGs opened here)
Set: `lane/captures/2026-12-11-reconcile/` (19 PNGs + its verdict.md). Judged per screen:
- **Week** (`after-week-light/dark`): eyebrow suppressed on non-empty board, archived-week link present, BoardStatFrame error sentence with grid hidden — claims **verified in-frame**.
- **Winners index** (`after-winners-light/dark`): list renders in both themes, no truncation — **verified**.
- **Winner detail** (`after-winner-detail-light/dark`): winner card + "Full week board →" link in both themes — **verified** (reviewer-addendum frames hold up).
- **Stats error** (`after-stats-light/dark`): error sentence alone, no dash/zero cells — **verified as the designed error state** (note: with J-21 open, this is also the permanent production appearance until the path is fixed).
- **Month rows** (`before-month-light` vs `after-month-light/dark`): same rows, darker tab marker after — **verified**.
- **Month fallback** (`before-fallback-light/dark` → `after-fallback-light/dark`): before shows the 2026-10-20 launch under Month count 1 with no dated line; after shows "Nothing in the last thirty days. Showing the most recent launch, from 2026-10-20." with Month 0 — **verified, both themes**.
- **Maker pair** (`before-maker-light/dark` static VERIFIED only → `after-maker-light/dark` static VERIFIED + live "Maker-owned: claim approved." label, one chip): **verified**. The FA avatar flips white-on-teal (light) to black-on-teal (dark) in these 1280 frames — that is the already-filed J-6 family (fix landed after this set was shot); not re-filed.
J-10 verdict: **PASS as a complete artefact set** — every slot its verdict claims is present and holds in-frame; no frame missing or broken, so no recapture was needed. Its own NOT RUNs stand: 1280 only (no 390), motion NOT RUN.

## The 12 items per screen group

### Launch thread (J-7/J-8 frames above)
1. Real screen — PASS (built page vs stub comments API, disclosed). 2. Structure — PASS (thread/composer hierarchy unchanged across states). 3. Breathing space — PASS. 4. One palette — PASS (tokens only). 5. Surfaces — PASS; Report hover fill and focus ring now pictured. 6. Dark intended — PASS (Reported dark, 390 dark). 7. Truncation — PASS at 390/1140. 8. Fixed bars — PARTIAL carry-out (J-3 ghost heading at one scroll position; thread itself clear). 9. Real data — FAIL by construction, disclosed (stub comments). 10. States — PARTIAL: hover/focus/Reported/empty/error pictured PASS; loading pictured FAIL (J-22). 11. Motion — NOT RUN (no video; unchanged code). 12. Clutter — PASS.

### Admin queue
1. Real screen — PASS (built admin vs stub admin API). 2. Structure — PASS. 3. Breathing space — PASS in pictured rows. 4. One palette — PASS. 5. Surfaces — PASS (Hide/Restore 44px shared button pictured hover+focus). 6. Dark intended — PASS (hidden list dark, 390 dark). 7. Truncation — PASS. 8. Fixed bars — PASS in-frame (no fixed bottom bar). 9. Real data — FAIL by construction, disclosed (stub rows). 10. States — PASS for pictured set (reported/hidden/empty-after-hide/hover/focus); admin loading/error frames NOT RUN. 11. Motion — NOT RUN. 12. Clutter — PASS.

### Maker page
1. PASS (built page, fixture maker). 2. PASS. 3. PASS. 4. PASS. 5. PASS. 6. PASS (390 dark). 7. PASS at 390 (names full). 8. PASS in-frame. 9. FAIL by construction, disclosed. 10. States — PARTIAL: 390 light+dark pictured; 1140 NOT RUN this unit. 11. Motion — NOT RUN. 12. Clutter — PASS.

### Week / winners / stats / month-fallback (reconcile regression-confirm)
1. PASS by artefact (1280 built pages, fixture content disclosed in their verdict). 2. PASS (eyebrow suppression, dated fallback line, one maker chip verified in-frame). 3. PASS. 4. PASS. 5. PASS. 6. PASS (every slot has a dark pair). 7. PASS (no truncated names). 8. PASS at 1280. 9. FAIL by construction, disclosed in reconcile verdict item 9. 10. States — PASS for pictured slots (month fallback dated line, stats error with grid hidden, maker live label); cross-ref J-21 for production stats path. 11. Motion — NOT RUN (their verdict item 11 stands). 12. Clutter — PASS.

## Proposed defect rows (filed, NOT fixed — captures-only unit)

- **J-21 (proposed) Production stats fetch 404s — board totals and /stats always show the error state.** Both fetchers request `${getApiBaseUrl()}/stats`: `frontend/src/components/BoardStatFrame.astro:70` and `frontend/src/pages/stats.astro:73`. Production base is suffix-less `https://api.whyknot.live` (`render.yaml:19-20`), and the backend serves the router under `/api` (`backend/src/index.ts:117` `app.route('/api', statsRouter)`; route `backend/src/routes/stats.ts:98` `router.get('/stats', …)`) — i.e. `/api/stats`, not `/stats`. Pictured consequence: `boardstat-success` only renders via a scratch stub root-alias; against the real path the frame permanently shows the error sentence (`boardstat-error`, reconcile `after-stats-*`). Fix owner: lane (one-line path or base-suffix decision + guard test + recapture).
- **J-22 (proposed) Comments loading state is a blank gap.** `thread-loading-1140-light.png` mid-fetch (2.5s stub delay): no loading copy or skeleton in the thread region; `frontend/src/lib/comment-thread-client.ts:105` `render()` only paints on load (fetch resolves at `:200`), nothing paints a pending state. Fix: pending line/skeleton in the thread container + recapture loading frame.
- **J-23 (proposed) Board-stat pending frame shows the terminal error sentence.** `boardstat-loading-1140-light.png` while the slow fetch is in flight already shows "The totals could not be read just now…" with readat cleared and no visible skeleton cells (probe `errHidden=false`, `gridHidden=true` at capture). Candidate sources named, cause NOT pinned here: `BundleFallback` (`frontend/src/components/BundleFallback.astro:22` `FALLBACK_MS = 3000`, hides skeleton/shows error at lines 45-49 of BoardStatFrame host wiring) firing before the slow fetch settles, or a fast-fail misread as pending. Fix: honest pending (skeleton pictured) until fetch settles/fails; recapture slow frame.

## NOT RUN (named, never PASS)
FAQ accordion hover; Slot/Date select focus in open build (precedent in sponsor-states set); theme-toggle hover; admin 390 light; maker 1140; week/winners/stats/month at 390; admin loading/error frames; motion/reduced-motion (no video this unit); pixel-sample contrast (probe is computed-style only); production gates (scratch builds only — exit lines in receipt).

Pending on you: nothing to approve in this captures-only unit — J-21/J-22/J-23 are proposed rows for the judge/lane to pick up.
Next for me: independent review of this captures-only set, then land on lane receipt.
