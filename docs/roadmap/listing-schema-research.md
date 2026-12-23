# Listing schema research — a site profile with real structured data (3 Dec 2026)

Sources are live schema.org pages and this repo's own code, read today. No number here is from memory.

## The problem in one paragraph

Jay asked for every listed site to have its own page with real schema and for the sitemap to be
rebuilt from the real content source. The landmine he named is real: `frontend/src/content/sites.json`
is `{}` today, so a naive rebuild publishes an empty library. Behind that is the honest blocker: a
screener scan has never been stored, so there is no listing to put on a page. This file records what
is missing, what each schema type requires, and where the sitemap gets its URLs today.

## What is missing today, at file:line

- The library is empty. `frontend/src/content/sites.json` contains `{}`, and it is the only site
  source: `frontend/src/lib/content.ts:65-70` (`getFlatSites`) reads `getCollection('sites')` and
  returns nothing else. `frontend/src/content.config.ts:88` points the `sites` collection at that file.
- A scan is never stored. `backend/src/routes/screener.ts:15-16` keeps the last 500 audits in two
  in-memory Maps and `backend/src/routes/screener.ts:74` prunes them, so a scanned site disappears on
  restart and cannot become a page. The audit itself is complete: scores, technology, title,
  description and og:image are all in `ScreenerAuditResult`
  (`backend/src/utils/screener.ts:47-88`).
- No public read exists for sites. `backend/src/index.ts:83-96` mounts catalog, screener, mail and the
  rest; nothing lists scanned sites. The catalog route is the pattern to copy:
  `backend/src/routes/catalog.ts:17-77` is read-only, whitelisted, paged and refuses to throw on a
  store error.
- The profile page has no FAQ. `frontend/src/pages/sites/[slug].astro:43-68` (HEAD) emits
  `WebApplication` and `BreadcrumbList` only, and its `applicationCategory` is the site's editorial
  category (`frontend/src/pages/sites/[slug].astro:51`), which a scanned site does not have.
- The sitemap reads the same empty collection. `frontend/src/pages/sitemap.xml.ts:54` calls
  `getFlatSites()` and `frontend/src/pages/sitemap.xml.ts:62-64` writes one `/sites/<slug>` line per
  entry, so today the sitemap lists no site page at all.

## What each schema type requires (schema.org)

- **WebApplication** — https://schema.org/WebApplication. Required: `name`. Everything else is
  recommended, and `applicationCategory`, `offers`, `aggregateRating` and `screenshot` exist on the
  type (https://schema.org/applicationCategory, https://schema.org/offers,
  https://schema.org/aggregateRating, https://schema.org/screenshot). A rating is a statement about
  measured reviews, so it is only emitted when the scan measured a score, and `offers` only when the
  listing itself states a price. Neither is ever filled to satisfy a template.
- **BreadcrumbList** — https://schema.org/BreadcrumbList. Requires `itemListElement`, a list of
  `ListItem` (https://schema.org/ListItem) with `position`, `name` and `item`. Google also expects the
  trail to match the visible page path (https://developers.google.com/search/docs/appearance/structured-data/breadcrumb):
  Home > Sites > this site.
- **FAQPage** — https://schema.org/FAQPage. Requires `mainEntity`, one or more `Question`
  (https://schema.org/Question) with `name` and `acceptedAnswer`, and `Answer`
  (https://schema.org/Answer) with `text`. Google's guidance
  (https://developers.google.com/search/docs/appearance/structured-data/faqpage) is that the question
  and answer must be visible on the page, which is why the page now renders the same two pairs.

## What the sitemap source is today

`frontend/src/pages/sitemap.xml.ts` builds its list inline: 33 static pages
(`frontend/src/pages/sitemap.xml.ts:15-49`) plus content-driven URLs from the accessors in
`frontend/src/lib/content.ts` (sites, categories, stacks, topics, collections, launches, makers,
weekly winners, newsletter issues). The site URLs and the site pages read the same function
(`frontend/src/pages/sites/[slug].astro:26-29` builds paths from `getFlatSites()`), which is the right
shape — there is simply nothing behind it. The listing work therefore needs no second sitemap source:
make `getFlatSites()` real, and both the pages and the sitemap become real together.

## What live products and the docs say about the build-time shape

- Astro renders static routes once at build time, so any store value must be fetched during the build
  (https://docs.astro.build/en/guides/on-demand-rendering/). That is why the merge happens in
  `frontend/src/lib/content.ts`, not in the browser.
- The repo already runs this pattern for launches and newsletter issues: fetch, validate, merge,
  fall back with one line (`frontend/src/lib/content.ts:55-72`), and the rules are pure and tested
  (`frontend/src/lib/catalog-merge.ts:1-20`). Sites follow the same shape.
