# T-080 (26D) a-free verdict — screenshot-ready receipt card + non-expiring report URL

Commit on `agent/whyknot-vm1-20261211`: `cd7774d616b89a89523e31b147025a14d4c57c54`
(parent `31215654ffc59b57b97a38c576c801c6ccd26112`). 10 files, +987/−7.
Landed: **NO** — branch only, not pushed (push disabled for this lane).
Plan (written before code): `lane/plans/2026-12-11-t080-receipt.md`.
Captures: `lane/captures/2026-12-11-t080-receipt/` (9 PNGs + dom-probe.json + this file;
mirrored to books lane). Nothing posted, nothing spent, nothing named publicly.

## What shipped (answers ASK-CHURNER (a) only; paid send untouched)

**Why links expired.** No TTL index and no cleanup job existed. The full audit lived
only in a 500-entry in-memory Map (backend/src/routes/screener.ts:56,111-118 at base),
evicted FIFO and lost on restart; the report route read only that Map and 404'd
"not found or expired". The persisted `site_scans` row is one-per-host summary only
and cannot reconstruct a report (backend/src/utils/sites.ts:36-54).

**Non-expiring mechanism (smallest honest).** Every completed scan now also persists
its whole audit per scanId in a new `screener_reports` collection
(`backend/src/utils/screener-reports.ts:28` collection const, `:52` build,
`:66` persist-never-throws, `:91` load-never-throws + `:78` usable-audit guard),
wired at `backend/src/routes/screener.ts:44` (persist) and `:179` (cache-miss
fallback, re-seeds cache); 404 copy is now "Scan report not found."
(`screener.ts:189`). Unique scanId index at `backend/src/utils/mongo.ts:196` —
**deliberately no `expireAfterSeconds`, no deletion path anywhere**. Deploy effect:
the index is created by the existing boot-time `createIndexes` path; scans before
deploy are not revived (already-evicted audits were never persisted in full), and
empty-state copy says so without promising revival.
**Bound, stated honestly:** growth is bounded only by the existing scan rate limit
(10 scans / 5 min / IP, routes/screener.ts:62-63 at base) at one small JSON document
per scan. There is no expiry mechanism to discover later; any future retention rule
must be a deliberate separate decision.

**Receipt card.** New pure lib `frontend/src/lib/screener-receipt.ts`
(`buildReceiptInput` :74, `layoutReceiptCard` :146, `drawReceiptCard` :228) reusing
the house og-card Canvas lib (palettes/wrap/fit/`isPng`; one-line `drawKnot` export
in og-card.ts). 1200×630 canvas on the report page
(`frontend/src/pages/screener/report/[id].astro:67`), light/dark card-theme toggle +
Download PNG with the house PNG-magic check (`[id].astro:298` builds input from the
rendered audit). Fields ONLY from the scan payload: domain, UTC scan date, overall,
4 pillar scores as bars, security-header pass/warning/fail counts, findings total,
report URL. No invented metric, grade, or conversion. Copy: "does not expire"
(`[id].astro:63`); empty state is now "No report at this link" (`[id].astro:31`) —
"short window"/"has expired" gone from page and dist. Styles use existing tokens
only (`frontend/src/styles/components/screener.css:557`); `tokens.css` untouched.

## The 12-item bar

1. **Real screen — PASS with disclosure.** Real report page (astro dev on built
   sources + headless Chromium) with the receipt card in all four frames. Disclosure:
   fixture audit seeded via `sessionStorage['whyknot_audit_index']`, the exact key
   `scan.astro:140` writes and the report page renders from — production path,
   fixture data, nothing persisted server-side, harness session discarded. Card
   footer shows the harness host `127.0.0.1:4392`; in production it is the site host.
2. **Structure/coherence — PASS.** Receipt section sits between the report header
   and Scores in all frames; hierarchy reads header → receipt → scores → measurements.
3. **Breathing space — PASS.** Section spacing follows neighbour `.report-*` rhythm
   (`--space-10`); card internal padding 72px on the 1200 frame; no crowding in frames.
4. **One palette — PASS.** Card palettes are the token-matched og-card pairs (light
   `#ffffff/#092a28`, dark `#163330/#c5efe9`); `check-tokens` exit 0.
5. **Surfaces — PASS.** Card is solid surface + hairline border, same as sibling
   report cards; canvas paints its own card bg in both themes.
6. **Dark mode — PASS.** `report-1280-dark.png` + `report-390-dark.png`: page dark,
   card toggled dark, all text/bars legible.
7. **Text truncation — PASS.** Layout test asserts every domain/summary/footer line
   fits the card width and 630 height (incl. a 64-char domain); frames show no
   truncation. At 390 the 1200px canvas scales down whole-card (no crop); the
   downloaded PNG is full-size. Pre-existing header domain wrap at 390 is untouched
   base behaviour, not this diff.
8. **Fixed bars — PASS.** Fixed nav pill overlays only transiently in full-page
   stitches (harness artifact, pre-existing); receipt section and card crop are clear.
9. **Real data — PASS with disclosure.** Every number on the card traces to the
   fixture scan (91 overall, 88/94/90/92 pillars, 4·1·0 headers, 2 findings) and the
   mutated-fixture test proves the card follows its payload, not a constant.
10. **States — PASS.** Loading/empty/report states intact; empty state reworded
    (unknown ≠ expired); canvas blank until data renders, then painted (probe:
    739 painted samples, no page errors in any frame).
11. **Motion — PASS-by-unchanged.** No animation added; only the pre-existing score
    ring/bar transitions on the page. Reduced-motion: NOT RUN — nothing new to kill.
12. **Clutter — PASS.** One section, one canvas, theme toggle + download earn their
    place (the section IS the unit's deliverable); noscript line covers no-JS.

## Tests first, red → green, and negative controls

- RED at base: frontend 6 fail (missing lib + copy guards), backend 1 fail
  (missing module). GREEN targeted: frontend receipt+page+og-card 27/0; backend
  screener-reports 12/0.
- NC1 (backend expiry back): added a 30-day age cutoff to `loadScreenerReport` →
  `still resolves an old report` RED (11 pass/1 fail, exit 1); reverted, verified gone.
- NC2 (frontend expiry copy back): restored "kept for a short window" copy →
  2 guard tests RED (exit 1); reverted, verified gone.
- NC3 is built into the suite: mutated-fixture test (overall 91→42 etc.) fails any
  hardcoded/invented card value.

## Gates (real exits, touched packages)

- Backend: `bun run typecheck` exit 0 · `bun run lint` exit 0 (pre-existing warnings
  only, none in touched files) · full `bun test ./src/tests` **460 pass / 0 fail**.
- Frontend: `bun run typecheck` exit 0 · `oxlint` on touched files exit 0 ·
  `bun scripts/check-tokens.mjs` exit 0 · full `bun test` **933 pass / 0 fail** ·
  `bun run build` exit 0 (79 pages; dist report shell contains the receipt canvas +
  "does not expire", zero "short window").
- NOT RUN: backend route exercised against a live Mongo (no local Mongo in this
  lane; store proven against an in-memory collection fake + source guards).
  Live-network scan through a running backend: NOT RUN (same reason); the scan→
  sessionStorage→report path is the production code path seeded in captures.

## Files (only mine staged/committed)

backend: `src/utils/screener-reports.ts`, `src/tests/screener-reports.test.ts`,
`src/routes/screener.ts`, `src/utils/mongo.ts`.
frontend: `src/lib/screener-receipt.ts`, `src/lib/screener-receipt.test.ts`,
`src/lib/screener-report-page.test.ts`, `src/lib/og-card.ts` (export line),
`src/pages/screener/report/[id].astro`, `src/styles/components/screener.css`.
Concurrent tree changes by other children (alternatives/sitemap/sites.json) were
left unstaged and untouched. `tokens.css` untouched.

---

## Addendum — T-080 review fix (dated 2026-12-11)

Fix commit `419e08dde3eee198b7aa229918f35d9700ec2a61` on
`agent/whyknot-vm1-20261211` (parent `624c64e…`, sibling unit 29, landed
meanwhile). Landed: **NO** — branch only, not pushed (push disabled).
Status: **FIXED-PENDING-LANE-TICK**. Review fixed:
`lane/reviews/2026-12-11-t080-receipt-review.md` (M1, M2 majors; m1–m4, m6;
m5 = this addendum). Original verdict/probe content above is intact; this
section is appended only.

### m5 books — citation corrections (originals above stay as written)

- Parent of `cd7774d` is `3368f400148dffbd6b4143090de9e8f7854b0e2a`, not
  `3121565…` as line 4 above said (reviewer verified `git rev-parse cd7774d^`).
- `screener-reports.ts` lines at `cd7774d` were: collection const `:28`,
  build `:39`, persist `:60`, usable `:90`, load `:106` — not `:52/:66/:78/:91`
  as line 20–21 above said.
- `dom-probe.json` cited the sessionStorage read at `[id].astro:244-250`;
  actual at `cd7774d` is `:354-363`. At fix head `419e08d` the block is
  `frontend/src/pages/screener/report/[id].astro:386-400` (getItem `:387`,
  predicate `:390`, `_persisted` read `:394`, render `:395`).
- Restated at `419e08d`: `buildReportDocument`
  `backend/src/utils/screener-reports.ts:40`, `persistScreenerReport` `:61`,
  `isUsableAudit` `:95`, `ScreenerReportLoad` `:124`, `loadScreenerReport`
  `:133`; `generateScanId` `backend/src/utils/screener.ts:106-108`.

### Per-finding fixes (file:line at `419e08d`)

- **M1 surface persistence.** `storeCompletedScan` returns the report-persist
  result (`backend/src/routes/screener.ts:63`, warn retained); POST scan
  answers `{ok:true, audit, persisted}` (`screener.ts:217`), still 200 on
  store failure. `frontend/src/pages/screener/scan.astro:143` lands
  `data.persisted` in sessionStorage (`whyknot_audit_<id>_persisted` = 1/0);
  the report page reads it (`[id].astro:394`) and its fetch path uses the GET
  `persisted` flag (cache hits tracked via `persistedScanIds`,
  `screener.ts:153,251`, pruned with the cache). Copy is conditional at
  `[id].astro:205`: persisted keeps "does not expire"; not persisted says the
  report "was not saved to its link, so it may vanish — download the card or
  copy these results to keep them." Unknown flag (legacy cache without the
  key, older backend without the field) reads as not persisted — the
  conservative branch, never an unconditional non-expiry promise.
  Read-time outage: the util now distinguishes (`ScreenerReportLoad`
  hit/miss/unavailable, `screener-reports.ts:124-133`; corrupt row = miss),
  so the route answers `503 report_unavailable` (`screener.ts:273-274`)
  distinct from the unknown-id 404, and the page shows a separate
  "Report temporarily unavailable" state (`[id].astro:419`, state markup
  after `:42`) instead of "No report at this link". Fetch throws and a 429
  also land on the unavailable state (never claim no-saved-scan when the
  store/limit refused the read). Tests: route fake-failing-store →
  `persisted:false` 200; failing findOne → 503 vs healthy unknown → 404
  (`backend/src/tests/screener-route.test.ts`); page guards assert both copy
  branches + flag landing + unavailable state, comments stripped.
- **M2 ids + GET limit.** `generateScanId` is now `scan_` +
  `randomBytes(16)` hex (128-bit CSPRNG, 32 chars; `screener.ts:106-108` in
  backend utils). All consumers checked: route `:id` has no format
  validation, sessionStorage keys are concatenations, `_redirects` is a
  wildcard, the page `encodeURIComponent`s the id — nothing assumed the old
  12-char shape, and old ids still resolve (route test seeds an old-format
  id in the fake store → GET 200; no read-path format check added). GET miss
  budget: **30 misses / 5 min / IP** (`MAX_REPORT_MISSES_PER_WINDOW`,
  `routes/screener.ts:99`) — 3× the scan budget for mistyped/retried shared
  links behind one NAT address, while capping store probing at ~8.6k
  misses/day/IP. Semantics: cache hits are never counted or blocked
  (unlimited); on a cache miss the budget is peeked *before* the store read
  (an exhausted budget answers 429 without touching the store — test asserts
  findOne count frozen), and only a confirmed store miss spends it. Nuance
  stated honestly: a first-read store *hit* from an address that already
  exhausted its miss budget is peek-blocked with the 429.
  **Delete/takedown path NOT BUILT — carried** (needs an auth decision:
  who may erase a permanent public-by-link report; named open question).
- **m1 guards.** Backend wiring guards now slice handler regions and require
  call expressions `persistScreenerReport(` inside `storeCompletedScan`,
  `storeCompletedScan(` + `persisted` in the POST handler, and
  `loadScreenerReport(` + `report_unavailable` in the GET handler — the
  import alone cannot pass. Page positive-copy guard runs on
  comment-stripped source (`screener-report-page.test.ts` stripComments).
  Duplicate-persist test asserts overwritten **values** (domain and scores of
  the second payload win, one row). Route-level exercise is now real: the
  screener router is a `createScreenerRouter(deps)` factory (house pattern,
  default export unchanged for `index.ts`) and
  `backend/src/tests/screener-route.test.ts` runs POST scan → evict (cache
  limit 2) → GET resolves from the fake store, with findOne-call receipts.
- **m2 counts — choice: relabel, keep payload-faithful count.**
  `findingsCount` still counts every returned finding incl. `severity:'pass'`
  (matching the page's Findings list below the card), but the card summary
  now reads `Checks returned: N` (`frontend/src/lib/screener-receipt.ts:149`)
  so it cannot be read as an issue count. Unknown header statuses fail
  closed into `fail` (scanner vocabulary is exactly pass|warning|fail,
  `backend/src/utils/screener.ts:32`); guard asserts
  pass+warning+fail == headers checked, incl. an unknown-status fixture.
- **m3 validation parity.** Backend `isUsableAudit` now requires finite
  numbers for overall **and** all four pillars (`screener-reports.ts:95-112`);
  the page prints/rings overall via the receipt lib's exported
  `clampScore` (`screener-receipt.ts:74`, used at `[id].astro:211`; pillar
  bars clamp their labels too, same helper). Corrupt-row behaviour, stated:
  backend corrupt → `miss` → 404 → page empty state, no card drawn;
  frontend wrong-shape → empty state, no card. Never half a report.
- **m4 sessionStorage guard.** `isRenderableAudit`
  (`screener-receipt.ts:95-120`) mirrors the usable shape (finite scores,
  metrics record, `security.headers` array of records, findings/techStack
  arrays, asked scanId) and gates the parse at `[id].astro:390` *before* the
  cast at `:395`. Parseable-but-wrong-shape renders the empty state and
  returns; unparseable JSON keeps the pre-existing fall-through to the
  server fetch. Unit fixture covers 13 wrong shapes; browser probe below
  seeds a wrong-shape audit → body hidden, empty shown, 0 pageerrors.
- **m6 prune.** One `pruneScanCache()` (`screener.ts:160-168`,
  `while size > limit` delete-oldest, `persistedScanIds` pruned in step)
  now serves both the POST insert and the GET fallback re-seed (previously
  POST-only, one entry). Behavioural test: cache limit 2, GET a/b/c from the
  store, re-GET a hits the store again (pruned), c still cached (findOne
  counts asserted at each step).

### Gates (real exits at `419e08d`)

- RED first: backend targeted 4 pass / 13 fail / 1 error EXIT=1; frontend
  receipt+page 4 pass / 7 fail EXIT=1 (before implementation).
- Backend targeted screener (screener + screener-reports + screener-route):
  24 pass / 0 fail EXIT=0. Backend full `bun test ./src/tests`: **471 pass /
  0 fail EXIT=0**. Backend typecheck EXIT=0. Backend `bun run lint` EXIT=0
  (pre-existing warnings only; none in touched files — grep for screener in
  lint output: no matches).
- Frontend targeted receipt+page+og-card: 36 pass / 0 fail EXIT=0.
  Frontend typecheck EXIT=0. Frontend oxlint touched EXIT=0 and full-tree
  oxlint EXIT=0; `check-tokens` EXIT=0. Frontend `bun run build` EXIT=0
  (53 pages in this tree — sibling alternatives WIP is present in the
  working tree and the page count differs from `cd7774d`'s 79; not this
  diff, stated so the number is not misread).
- NOT RUN: live Mongo (no local Mongo in this lane — store proven against
  in-memory fakes through the real route + utils); live-network scan
  through a running backend. Pictures below seed sessionStorage / stub the
  503 — disclosed, same harness class as the original captures.

### Pictures (review-fix frames, originals above untouched)

`reviewfix-persisted-1280-light.png`, `reviewfix-persisted-1280-dark.png`,
`reviewfix-notpersisted-1280-light.png`,
`reviewfix-notpersisted-1280-dark.png`,
`reviewfix-persisted-card-light.png` (card spot: "Checks returned: 2",
4·1·0, harness footer `127.0.0.1:4417`), `reviewfix-wrongshape-1280-light.png`
(empty state), `reviewfix-unavailable-1280-light.png` (temporarily
unavailable state). Probe numbers in `review-fix-probe.json`: both branches
show their exact copy (`does not expire` vs `may vanish`), body visible,
canvas 1200×630, overall 91, 0 pageerrors in every frame; wrong-shape →
bodyHidden true + empty shown; stubbed 503 → unavailable shown. Harness:
python playwright (chromium headless) on local built `dist`
(`127.0.0.1:4417`), sessionStorage seeded with the exact scan-page keys,
dark = `color_scheme=dark` + card Dark toggle; fixed nav pill crosses the
dark card mid-stitch in full-page frames (pre-existing harness artifact,
same as the originals above).

### Carried, named

- Report delete/takedown/erasure path: **NOT BUILT** (auth question open).
- Live Mongo persistence + live scan end-to-end: **NOT RUN** (fake store).
- Collection growth bound unchanged (scan rate limit only); watching
  `screener_reports` size remains an operational follow-up from the review.
