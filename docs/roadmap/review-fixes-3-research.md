# Research: round-4 findings on the store, the review gate and the send

Unit `review`, lane `agent/l1`, base `6a4f462`. Each item is a claim about the code at that commit
with its file:line, and the reason it matters to a visitor or to an editor.

## 1. A dropped row looked like the end of the library

`backend/src/routes/sites.ts:55-57` asked the store for `limit` rows, then
`rows.map(toPublicSite).filter(...)` dropped any row that cannot be a page (no slug, no name, no
URL). The response carried only the filtered list. `frontend/src/lib/site-merge.ts:288-289` ended
paging on `body.sites.length < SITE_PAGE_SIZE`, so a full store page that filtered down to 59 rows
stopped the build: every later page of the library was silently dropped.

The store must say how many raw rows it returned, and paging must end on that number.

## 2. A scan was presented as an editorial entry

`backend/src/utils/sites.ts:33-50` stored a scan with `verified: false` and nothing else.
`frontend/src/pages/sites/[slug].astro:66` rendered it as an ordinary profile with noindex unset,
and `frontend/src/lib/sitemap-pages.ts:79-81` invited every stored row into the sitemap. A scan is
anonymous visitor input: the scanner reads whatever host it is given. Nothing recorded that a human
had looked at the row, and the site told search engines to index it anyway.

`verified` answers a different question (an owner proved a domain). The missing fact is editorial:
has anyone at WhyKnot read this entry?

## 3. The homepage said "verified by actual humans"

`frontend/src/pages/index.astro:24` and `:70-71` claimed the library is "verified by actual
humans". `frontend/src/lib/facets.ts:55,67,79,91,103` repeated "verified by WhyKnot" on every facet
page. No review step exists, so the claim was false for every entry, and the word "verified" also
collides with the domain-claim badge, which means something else.

## 4. The newsletter send was unbounded

`backend/src/jobs/send-newsletter.ts:102-118` looped over every confirmed subscriber in one
synchronous request. `backend/src/routes/admin.ts:541-545` loaded them all. The provider's free
plan is 100 emails a day (the file's own comment at `:70-71`), so a list larger than that either
stops partway through with no record of who was left, or holds the request open past any sane
timeout.

## 5. The archive's page size disagreed across the API

`frontend/src/lib/newsletter-archive.ts` requests `limit=50`. `backend/src/routes/newsletter.ts:16`
defaulted to 24, so a request that omitted `limit` served 24 and the archive dropped the rest of
its own page.

## 6. A refunded entitlement read as paid

`backend/src/utils/entitlements.ts:89` returned `doc` whenever `doc.tier` was set, whatever the
status said. A row with `status: 'refunded'` therefore still granted the paid tier. A legacy row
with no status at all is still readable, and that is the case the fallback exists for.

## 7. The discover board rendered the whole store

`frontend/src/lib/discover.ts:16-19` sorted and returned every site. The store read is up to ten
pages of sixty, and every card is server-rendered, so one build could ship 600 cards in one HTML
file on a visitor-facing grid.

## 8. The profile breadcrumb built a URL the build never made

`frontend/src/pages/sites/[slug].astro:71` linked `/categories/${site.category.toLowerCase()}`.
The facet pages are built with `slugify()` (`frontend/src/lib/facets.ts:41-45`), so a category
"Design & type" produced `/categories/design & type`, a 404 from the profile's own breadcrumb.

## 9. Four tests could not fail

- `backend/src/tests/claim.test.ts:77-84` read `routes/claim.ts` as text and compared
  `indexOf` positions of two strings. Reordering the code, or changing what the route returns,
  left it green.
- `backend/src/tests/sites-routes.test.ts` looked a row up with `slug === host`, so a lookup by
  the unindexed `slug` passed.
- `frontend/src/lib/discover.test.ts:46-49` called `loadDiscoverBoard(async () => [])`: the
  "negative control" never touched the store accessor it was meant to control.
- `backend/src/tests/entitlements.test.ts` had no case for the `:89` fallback, which is the branch
  the bug lived in.
- `frontend/src/lib/site-merge.test.ts` had no case for a full page that filtered down to a short
  one, and none for the ten-page cap.

## 10. The page cap was silent

`frontend/src/lib/site-merge.ts:291-292` returned after ten pages with no line in the build log,
so a truncated library looked like a complete one.

## What this round does not touch

Payment confirmation, DNS, deploy, outbound mail, `.env` and secrets, and any taste change the
review did not raise. No new dependency, no schema migration: `reviewed` is one boolean on an
existing document.
