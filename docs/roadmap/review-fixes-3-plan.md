# Plan: the review gate, the bounded send, and four tests that could not fail

Unit `review`, lane `agent/l1` at `6a4f462`. Research and sources:
`docs/roadmap/review-fixes-3-research.md`.

## Contract

1. A store row is anonymous input. Nothing the screener writes can mark it reviewed; only the new
   admin route (`/api/admin/sites/:host/review`) sets `reviewed`, and only `reviewed` and
   `reviewedAt` change.
2. An unreviewed scan is `noindex`, is absent from the sitemap, and says so on its profile. A row an
   editor reviews joins the sitemap and loses the note. A checked-in row is unaffected.
3. No page calls every entry "curated" or "verified by actual humans" while the store can hold
   unreviewed scans. The counts say which are which.
4. A full raw store page that filters down to a short one never ends paging: the response carries
   `received` and the build pages on it.
5. Reaching the ten-page budget prints one line in the build log.
6. One newsletter run sends at most one day's provider allowance and reports the recipients it left
   for a later run; they are not counted as failures.
7. `DEFAULT_ISSUES_PAGE` agrees with the archive's own page size.
8. A refunded or cancelled entitlement is not readable as a paid tier; a legacy row with no status
   still is.
9. The discover board renders at most 120 cards and says it is showing the top slice.
10. The profile breadcrumb links the slug the facet builder actually emits.
11. Every new guard has a test that fails without it, and each of the four vacuous tests is replaced
    with one that fails against the old code.

## Files

Backend:

- `backend/src/utils/sites.ts` — `reviewed` on the document, the builder (`$setOnInsert` only) and
  the public projection.
- `backend/src/routes/admin-sites.ts` (new) — `createAdminSitesRouter({db})`, `verifyAdminToken`,
  `$set {reviewed, reviewedAt}`, 401/400/404 as the test names.
- `backend/src/index.ts` — mount the router under `/api`.
- `backend/src/routes/sites.ts` — `received: rows.length` on the list response.
- `backend/src/routes/claim.ts` — `createClaimRouter({db, sendEmail})`, keeping every export.
- `backend/src/jobs/send-newsletter.ts` — `MAX_NEWSLETTER_SENDS_PER_RUN = 100`, `skipped`, cap log.
- `backend/src/routes/admin.ts` — report `skipped`.
- `backend/src/routes/newsletter.ts` — `DEFAULT_ISSUES_PAGE = 50`.
- `backend/src/utils/entitlements.ts` — the `:89` fallback reads only `active` or no status.

Frontend:

- `frontend/src/lib/slug.ts` (new) — the one `slugify`, free of `astro:content`.
- `frontend/src/lib/links.ts` (new) — `categoryHref`.
- `frontend/src/lib/content.ts` — `origin`/`reviewed` on `FlatSite`, curated rows carry
  `origin: 'editor'`, re-export `slugify` from `slug.ts`.
- `frontend/src/lib/site-merge.ts` — carry `origin`/`reviewed`, page on `received`, `log` param and
  the page-cap line.
- `frontend/src/lib/sitemap-pages.ts` — skip `origin === 'scan' && reviewed !== true`.
- `frontend/src/pages/sites/[slug].astro` — `noindex`, the awaiting-review note, `categoryHref`.
- `frontend/src/lib/discover.ts` + `frontend/src/pages/discover/index.astro` —
  `DISCOVER_CARD_LIMIT = 120` and the visible note.
- `frontend/src/pages/index.astro`, `frontend/src/lib/facets.ts`,
  `frontend/src/pages/sites/index.astro` — the false "verified by actual humans" claim removed,
  reviewed and scanned counts split.

Docs: `docs/roadmap/review-fixes-2-plan.md` lines 50-57 lose their two false test claims, dated as
corrected in round 4.

## Tests

- `sites-store.test.ts` — a scan never sets `reviewed`; it is `$setOnInsert` only; the projection
  reads `true` only for a true value.
- `sites-routes.test.ts` — `received` counts raw rows, including one the projection drops; the row
  a lookup reads has a `slug` that differs from its `host`.
- `admin-sites.test.ts` (new) — sets exactly `reviewed` and `reviewedAt`; a review can be taken
  back; 404 when the host is absent; 401 unauthenticated; 400 on a non-boolean body.
- `claim.test.ts` — the store write lands before the provider call, proved by a fake `ClaimDb`; a
  failed send is reported as `emailSent: false` with the claim still stored.
- `newsletter.test.ts` — a list of 250 sends 100 and reports 150 skipped as not failed.
- `newsletter-archive` default — `DEFAULT_ISSUES_PAGE` equals the archive's `limit`.
- `entitlements.test.ts` — a refunded row reads `null`; a legacy row with no status still reads.
- `site-merge.test.ts` — a full raw page that filtered short asks for the next page; the ten-page
  cap prints one line.
- `sitemap-pages.test.ts` — an unreviewed scan has no URL; a reviewed one and a curated one do.
- `discover.test.ts` — the board caps at `DISCOVER_CARD_LIMIT`; the negative control drives the
  real store accessor and gets a 503.
- `links.test.ts` (new) — `categoryHref` matches the facet builder's slug.

## Gates (mini-arm, exact bytes)

- Mirror with `WHYKNOT_MINI=mini-arm WHYKNOT_MINI_DIR=dev/whyknot-l1 scripts/mini-sync.sh --apply`,
  then sha256 each changed file Mac vs `mini-arm:~/dev/whyknot-l1/<path>`.
- backend: `bun test ./src/tests`, `tsc --noEmit`, `oxlint src`
- frontend: `bun test`, `astro sync && tsc --noEmit`, `oxlint`, `check-tokens.mjs`, `astro build`
- Run detached through `fleet run mini-arm wykn-review4 ... 1800 light`; read the exit line with
  `fleet stat`. A timeout on a shared box is infrastructure, not code: re-run, never bend the code.

## Commits

1. `feat(trust): gate a scanned row behind an editor review`
2. `fix(send): bound one newsletter run and close the four vacuous tests`

## Rollback line

Each reverts on its own with `git revert <sha>`: `reviewed` is one boolean and absent means
unreviewed, so no migration and no stored field is required; no env var, DNS or deploy.

## Out of scope

- An anonymous-scan publishing cap (not raised this round).
- A paging scheme beyond `received`.
- Any taste change the review did not raise.
- No push, merge, deploy or delete.
