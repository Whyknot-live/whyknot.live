# fix-m7-evidence — driven recapture verdict (2026-12-13)

Builder session `ses_d92e43f6dffejdYoYYpAq6PHMQ` (VM3/devin-box, Ember 1.1 Max).
Base `cbc61aa7aae10b72b0550d6abb517739c952c527`. Independent judge after — no
self-review. Fix round 1 of max 3.

## Harness (honest mechanism, named per brief)

- **Real frontend build** at HEAD: `PUBLIC_API_BASE_URL=http://localhost:14321
  bun run build` exit 0 (plain: 55 pages; seeded-store build: 61 pages).
- **Real backend**: production app (`backend/src/index.ts`, Bun) on :19000
  against a scratch TLS MongoDB 7 container (`whk-m7-mongo`, :27019, db
  `whyknot_m7`). No router composed, mocked or bypassed.
- **Same-origin transport proxy** (scratch node server on :14321, deleted
  after): serves `frontend/dist`, honours the `_redirects` screener-report
  shell (`frontend/public/_redirects:13` equivalent → the prerendered
  `screener/report/index/index.html` shell), and forwards `/api/*` + `/health`
  byte-for-byte to the real backend. It fabricates nothing; it exists because
  the built `PUBLIC_API_BASE_URL` is cross-origin in any two-port local setup
  and `/health` carries no CORS headers (`backend/src/index.ts:77` mounts
  CORS on `/api/*` only) — in production the API is `api.whyknot.live`
  (`render.yaml:20`). Every backend response below came from the real router.
- **Seeded store writes (labelled fixtures, synthetic only)**: the real
  screener scan of `https://example.com` (below) wrote `site_scans` +
  `screener_reports` through the product's own `persistSiteScan` /
  `persistScreenerReport` (`backend/src/utils/sites.ts:196`,
  `backend/src/utils/screener-reports.ts:61`). One extra `site_scans` row
  (`facetprobe.example`, Task B probe) was written directly to Mongo with
  `intent/industry/style/category` set — labelled fixture, used only for the
  facet build probe, never presented as product data.
- **CORS target (labelled)**: a local python `http.server` on :18099 serving
  one static fixture page with **no** `Access-Control-Allow-Origin` header —
  a real CORS-blocked origin by construction, which is exactly the inspector
  URL-mode error case (`frontend/src/pages/tools/inspector.astro:334-337`).
  No response was stubbed; the browser's own CORS refusal drove the state.
- Framing: Playwright, 1140×900, `prefers-reduced-motion`, theme via the
  product's own `localStorage theme` key (probe `theme` field verified),
  cookie banner dismissed before frames. Every frame below was opened by
  the builder. Per-state DOM probes: `probe.json` (same folder).

## Per-screen driven-state evidence

| Frame | Driven state (mechanism) | Probe (exact DOM read-back) |
|---|---|---|
| `scr40-report-light.png` | SCR-40 report body, persisted id `scan_3b1ae4db22946babaf91c70f0dc0c02e` | `#report-body` visible (`bodyHidden:false`), domain `example.com`, overall `68`, 4 score bars, 6 security headers, 5 findings, receipt copy "This report link does not expire" |
| `scr40-report-dark.png` | Same, dark theme | Identical values; `theme:"dark"` |
| `scr45-checked-healthy-light.png` | SCR-45 Check now clicked vs reachable backend | `#service-status` = "API responded at 2:09:30 AM. Other services were not checked." (`status.astro:32`), button re-enabled |
| `scr45-unreachable-light.png` | SCR-45 error branch: Mongo stopped, backend up, `/health` hangs → page 10s abort | "The API could not be reached from this browser…" (`status.astro:35`) |
| `scr51-paste-results-light.png` / `-dark.png` | SCR-51 paste mode, fixture HTML (below), element clip | Counts "5 pass / 2 warn / 1 fail"; pills Pass×5 Warn×2 Fail×1 (`inspector.astro:259`) |
| `scr51-paste-fullpage-light.png` / `-dark.png` | Same run, full page (status line fully visible; element clips have the fixed nav over the status line) | Same counts; status "5 pass, 2 warn, 1 fail. Read in this tab; nothing left it." |
| `scr51-cors-error-light.png` | SCR-51 URL mode vs CORS-silent local origin | Status = CORS sentence (`inspector.astro:334-337`), `data-state="error"`, mode auto-switched back to paste tab |
| `scr52-title-cleared-light.png` | SCR-52 title cleared | `[data-card-download].disabled`: false→true on clear (`og-card.astro:172`); title value `""` |
| `scr52-download-success-light.png` | SCR-52 Download PNG clicked | Playwright `expect_download`: suggested filename `whyknot-og-card.png` (`lib/og-card.ts:21` CARD_FILENAME), 53,579 bytes, PNG magic `89504e470d0a1a0a`, status "PNG downloaded. 52 KB, drawn in this tab." (`og-card.astro:210`) |
| `scr62-loading-skeleton-light.png` | SCR-62 KnotSkeleton demo group (`design-system.astro:841-842`) | Group text read back; 22 knot-skeleton nodes on page |
| `scr62-states-light.png` | SCR-62 `#product-states`: skeleton card + EmptyState + ErrorState (`design-system.astro:1080-1082`) | EmptyState "No saved sites yet…", ErrorState "Verification timed out…" (AUDIT_TIMEOUT) read back |
| `scr62-loading-button-light.png` | SCR-62 loading button demo (`design-system.astro:912` `.btn-loading`) | Text "Loading Button" |

### SCR-40 mechanism, exactly

1. `POST /api/screener/scan {"url":"https://example.com"}` to the real
   backend (:19000) → `ok:true, persisted:true`, `scanId
   scan_3b1ae4db22946babaf91c70f0dc0c02e`, overall 68 (real audit of the
   real example.com; `backend/src/routes/screener.ts:210-246` persists via
   `storeCompletedScan` :63-115).
2. **Backend process restarted** (in-memory scan cache empty), then
   `GET /api/screener/report/<id>` → `ok:true, persisted:true` from the
   Mongo store (`screener.ts:299-308` load path, `screener-reports.ts:133`).
3. Browser opened `/screener/report/<id>` in a fresh context (no
   `sessionStorage` hand-off, so the fetch path at
   `frontend/src/pages/screener/report/[id].astro:411` is the one painted),
   waited for `#report-body:not([hidden])` + overall text, then shot
   light+dark full-page.

Note seen in-frame (not an M7 seam; recorded for the judge): the header
domain wraps as "EXAMP LE.COM" at 1140px in both themes while the receipt
canvas draws "example.com" correctly.

### SCR-51 fixture HTML (paste mode)

Title 42ch (Pass), description 76ch (Pass), absolute canonical (Pass),
`robots=noindex` (Fail), no og:image (Warn), og:title set (Pass), no
`rel="describedby"` (Warn), markdown alternate link (Pass) →
5 pass / 2 warn / 1 fail, per `frontend/src/lib/meta-inspect.ts:120-216`.

### SCR-52 disabled paint note

Title-cleared frame: the disabled Download button still paints mint at the
house ≥0.85 disabled-opacity floor; the authoritative evidence is the DOM
probe (`disabled` false→true) plus the enabled saturated paint in the
success frame. Recorded, not dressed up.

## Task B — facet instance gap (SCR-07/15/16/18): verdict (b), named finding, no code

**Zero instances are correct static behaviour when the facet data is empty —
and at HEAD the facet data never arrives, in the repo build or in prod.**
Mechanism, file:line:

- Facet routes derive instances purely from site fields:
  `frontend/src/lib/facets.ts:37-45` (`facetPaths` → `facetTerms` over
  `getFlatSites()`, keys `intent`/`industry`/`style` at `facets.ts:60-95`;
  `content.ts:270-287` `facetTerms`/`sitesForFacet`).
- Checked-in path supports the fields (schema `content.config.ts:29-31`
  optional `intent`/`industry`/`style`) but `frontend/src/content/sites.json`
  is `{}` at HEAD, so the checked-in collection contributes zero sites and
  zero facet terms.
- Store path drops the fields **twice**, proven live this run:
  1. Backend projection: `PublicSite` (`backend/src/utils/sites.ts:230-246`)
     and `toPublicSite` (:271-298) whitelist has no `intent`/`industry`/
     `style`. A scratch `site_scans` doc seeded **with** all three fields
     (`intent:"portfolio"`, `industry:"SaaS"`, `style:"Minimal"`,
     `category:"Design"`) came back from the real `GET /api/sites` with
     keys `[accessibility…verified]` — category present, the three facets
     absent.
  2. Frontend merge: `ApiSiteRow`/`parseSiteRow`/`siteFromRow`
     (`frontend/src/lib/site-merge.ts:29-45,115-146,155-177`) likewise carry
     no facet fields (unit probe this run: parsed row keys end at
     `verified`; `siteFromRow(...).intent` is `undefined`, category kept).
- Build consequence (seeded-store build, exit 0, 61 pages):
  `dist/categories/` gained `design/` + `scanned/` instances and
  `dist/stack/` instances from the same seeded rows, while
  `dist/industries/`, `dist/intent/`, `dist/styles/` stayed **absent** and
  `dist/collections/` held only `index.html` (SCR-07: `getFlatCollections()`
  reads only the checked-in collection, `content.ts:185-190`;
  `collections.json` is `{}` at HEAD; `collections/[slug].astro:11-14` maps
  over it). Plain HEAD build: 55 pages, same zero.
- Prod check (live sitemap read this run, HTTP 200, 71 URLs):
  `/industries/` 0, `/intent/` 0, `/styles/` 0 — while `/categories/` 6,
  `/collections/` 3 detail pages, `/topics/` 4, `/stack/` 12, `/sites/` 6
  exist. So SCR-15/16/18 are zero-instance in prod too (product-wide), and
  SCR-07 instances demonstrably build in prod when the checked-in
  collections content is populated (the deployed build is not this HEAD
  tree's `{}`).

**Why (b) not (a):** the first drop point is the backend whitelist, and no
write path exists to set the fields on a stored scan — the only editor route
writes `reviewed`/`reviewedAt` and nothing else
(`backend/src/routes/admin-sites.ts:9-11,41-60`). A frontend-only seam in
`site-merge.ts` would fire only from a stub API sending fields the real API
never sends — exactly the stub-only masquerade this brief forbids. The fix
needs a data/backend decision beyond the frontend files owned here.

**Smallest honest fix (for the owning lane to pick):**
1. Backend: add `intent`/`industry`/`style` (nullable, `publicText`) to
   `StoredSiteScan`/`PublicSite`/`toPublicSite` (`backend/src/utils/sites.ts`)
   **and** an editor write path (extend `admin-sites.ts` review route with
   optional facet fields, or a small admin edit surface); scans keep writing
   null (a scan must not categorise, `sites.ts:16-17` rule).
2. Frontend (then, tiny): carry the three fields in `site-merge.ts`
   (`ApiSiteRow` → `parseSiteRow` → `siteFromRow`, and matched-entry refresh
   only when the row carries a value, mirroring `screenshot` at :217), RED
   pins: seeded facet entry builds one instance per facet; empty → zero
   stays (current correct behaviour).
3. Or data-only: populate checked-in `sites.json` editorial entries with
   `intent`/`industry`/`style` values the schema already allows — instances
   build with no code change. SCR-07 likewise needs populated
   `collections.json` (or a collections store+endpoint, a bigger design).

## Gates (VM3, HEAD `cbc61aa`, no code changed by this unit)

- Frontend install `bun install --frozen-lockfile` exit 0 (223 packages);
  `bun run typecheck` exit 0; `bun run lint` exit 0
  (oxlint + tokens + **1294 pass / 0 fail, 83 files**).
- Frontend builds (capture builds): plain exit 0 (55 pages), seeded exit 0
  (61 pages) — real exit lines in builder session log.
- Backend install exit 0 (74 packages); `bun run typecheck` exit 0;
  `bun run lint` exit 0 (oxlint warnings pre-existing, 84 warning lines, no
  errors). Backend test suite: NOT RUN — untouched tree, no backend code
  changed; the schema/projection claims above are proved live against the
  running router, not by tests.
- Admin: NOT RUN — untouched.

## NOT RUN

- SCR-45 unhealthy copy (`status.astro:33`): NOT RUN as a frame. With Mongo
  stopped, real `/health` hung past both the page 10s abort
  (`status.astro:26`) and Bun's 10s idle timeout (curl: HTTP 000, exit 52,
  "Bun.serve() timed out a request after 10 seconds"), so the browser
  honestly paints the unreachable branch (`:35`, captured). The unhealthy
  branch needs a fast non-healthy `/health` response; no stub was fulfilled
  to fake one. Recorded as a finding: at HEAD the DB-down case is shadowed
  into the unreachable copy by the timeouts.
- SCR-07/15/16/18 screen pairs: no frames — no built instance exists at
  HEAD (Task B above); SCR-07's empty index was already captured in the
  audit pass (SCR-06).
- 390px frames: NOT RUN (brief pattern 1140).
- Live production proof of captures: NOT RUN (local real builds; prod
  sitemap read-only check only, above).
- Independent judge: NOT RUN (separate session by brief).

Cleanup: backend, proxy and fixture servers stopped; scratch Mongo container
removed; harness scripts/certs under `/tmp/opencode/m7*` deleted; `dist/`
build output removed from the worktree. Ports 14321/18099/19000/27019 freed
(verified before commit).
