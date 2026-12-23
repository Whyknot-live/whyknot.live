# Listing schema plan — a scanned site becomes a page, and the sitemap names it (3 Dec 2026)

Research: `docs/roadmap/listing-schema-research.md`. This is the plan the code follows. Tags: each
step is one commit; every step is testable on the box with `bun test` and the project's own gates.

## The unit, in one line

A completed screener scan becomes one stored listing, `GET /api/sites` serves only its public fields,
the build merges it over the checked-in collection, each `/sites/<slug>` page carries
`WebApplication` + `BreadcrumbList` + a two-answer `FAQPage` about that site, and the sitemap lists the
page because it reads the same function the page was built from.

## Step 1 — persist a scan as a listing

Files:

- `backend/src/utils/sites.ts` (new): `buildSiteScanDocument` maps a `ScreenerAuditResult` to one row;
  `siteScanUpsert` returns the `updateOne` filter/update/options; `persistSiteScan` applies it and
  answers false instead of throwing; `toPublicSite` is the whitelist; `hostFromUrl` /
  `siteSlugFromHost` define identity.
- `backend/src/routes/screener.ts`: after a completed audit, `storeCompletedScan` writes the row with
  a 5 s bound (`STORE_TIMEOUT_MS`) so a store that hangs cannot hold a 5 s scan open; a failure is
  logged and swallowed because the visitor's audit is already real.
- `backend/src/utils/mongo.ts`: unique index on `host`, index on `scannedAt`.

Rules: one row per host (`$setOnInsert` holds `createdAt` and `category: null`), newest scan wins for
measured fields, a rescan never wipes an editorial category, `verified` is only ever false here (a
badge comes from an approved domain claim). Slug is the host, because the host is already the unique
key and a kebab slug would collide two hosts (`a.b.com` / `a-b.com`).

Tests (`backend/src/tests/sites.test.ts`): an in-memory collection applies the upsert twice and the
row count stays one, `createdAt` keeps the first scan, `scannedAt` and the score take the second;
`category` is absent from `$set`; a throwing store answers false. Rollback: revert the commit; no
migration script exists, so nothing to undo.

## Step 2 — one public read

Files:

- `backend/src/routes/sites.ts` (new): `GET /api/sites?limit&offset` (clamped 24/60 by
  `pageWindow`, newest `scannedAt` first) and `GET /api/sites/:slug`; a store error answers
  `{ ok: false, sites: [] }` with 503, never a throw. The router is a factory so a test can hand over a
  fake driver.
- `backend/src/index.ts`: mount on `/api`.

Tests: the route's serialised body carries none of `ownerEmail`, token or the raw audit log, and a
passthrough of the same fixture would (negative control); the limit cap is 60 whatever the client
asks; a throwing store yields the documented shape; an unknown slug 404s.

## Step 3 — the build reads it

Files:

- `frontend/src/lib/site-merge.ts` (new): `parseSiteRow` validates, `mergeSiteRows` keeps the
  editorial fields and takes the measured ones, `siteFromRow` maps a store-only row to a page,
  `fetchSiteRows` pages through the read and returns null on any failure, `loadSiteRows` owns the one
  `console.info` line.
- `frontend/src/lib/content.ts`: `getFlatSites` merges the store over the collection, then applies
  approved claims to the merged list.
- `frontend/src/lib/domain-claim.ts`: exports `siteHost` so the merge uses the badge's own host rule.

Rules: a row needs slug, name, url, score, performance and a scan day, or it is dropped; a store-only
row is labelled `type: 'Website'` (the scanner refuses non-HTML) and `category: 'Scanned'` (the scan
does not categorise), and its tagline is left empty rather than borrowed; a store row whose slug is
already a checked-in page is skipped so no URL is built twice; an outage leaves the collection and
logs exactly one line, including the empty-library sentence.

Tests (`frontend/src/lib/site-merge.test.ts`): merge by host with editorial copy kept, store-only row
becomes a page, duplicate rows produce one page, slug collision skipped, `www` and trailing slash
match, paging, null on 503/throw/wrong shape, and one log line (never two) for each fallback.

## Step 4 — schema on `/sites/[slug]`

Files:

- `frontend/src/lib/site-schema.ts` (new): `siteFaqPairs` (exactly two pairs) and `siteSchemaGraph`
  (WebApplication + BreadcrumbList + FAQPage).
- `frontend/src/pages/sites/[slug].astro`: uses the builder, renders the same two pairs in a
  `<details>` list (Google requires the Q&A to be visible), and handles a site with no tagline.

Rules: `offers` only from a stated price (nothing fills it in today), `aggregateRating` only from a
measured score, `applicationCategory` never the scanner's own `Scanned` label, breadcrumb
Home > Sites > site. The first question is what the site is (category + tagline); the second is what it
runs on, or how it scored when there is no technology list. A row with neither asks where it is
listed instead of padding a blank.

Tests (`frontend/src/lib/site-schema.test.ts`): the three nodes and their required properties, no
offers without a price, no rating without a score, `Scanned` not used as a category, and two rows
(with and without technology) whose answers differ, so the same boilerplate pair fails the test.

## Step 5 — sitemap from the same source

Files:

- `frontend/src/lib/sitemap-pages.ts` (new): `STATIC_PAGES` and `buildSitemapPages`, pure and free of
  `astro:content` so `bun test` can run it.
- `frontend/src/pages/sitemap.xml.ts`: calls the builder with the same accessors the pages use.

Proof: build once with no `PUBLIC_API_BASE_URL` and once against a fixture store answering
`/api/sites`; compare `dist/sites/*/index.html` and the `/sites/` lines in `dist/sitemap.xml`.

Tests (`frontend/src/lib/sitemap-pages.test.ts`): a store-backed slug is listed, a slug the store did
not return is not, and every accessor list given produces its URL.

## Out of scope

- No editorial UI for categorising a scanned site (`category` stays null until an editor sets it).
- No price field on the content schema, so `offers` stays absent in practice.
- No re-scan scheduler, no history table, no retention policy for `site_scans`.
- No screenshot rendering on the profile; the scan's og:image is carried in the data and the schema
  only.
- No change to `frontend/src/content/sites.json` (still `{}`), no migration script and no write to
  production.
