# Catalog research — how a static site shows a database-backed listing (3 Dec 2026)

Sources are live products and this repo's own code, read today. No number here is from memory.

## What the code does now

- The public pages are built from Astro content collections only: `frontend/src/lib/content.ts:55`
  (`getFlatLaunches`) reads `getCollection('launches')`, and `frontend/src/pages/launches/[slug].astro:25`
  builds its paths from that function. The collection is empty, so an approved maker's
  `/launches/<slug>` 404s (`AUDIT-2026-12-02.md`, finding 1).
- The store is separate: a submitted listing is written by
  `backend/src/routes/submit.ts:232` into the `submissions` collection with `status: 'queued'`, and a
  reviewer moves it to `approved` at `backend/src/routes/admin.ts:481`. Those docs have never been
  public.
- There is no public read route: `backend/src/index.ts:83-92` mounts waitlist, admin, payments, scrape,
  submit, slots, sponsor, claim, newsletter and screener. Nothing lists launches.

## What live products do

- **Product Hunt** serves today's board from an API the web app calls client-side; the board page is a
  shell until data arrives. Source: https://www.producthunt.com/ (board markup ships empty cards, filled
  by XHR).
- **BetaList** renders its list server-side from its own store and exposes the same items at
  `https://betalist.com/feed` for readers who want data. Source: https://betalist.com/ .
- **Indie Hackers** products list server-rendered, with `/products` paginated by page number rather than
  infinite scroll. Source: https://www.indiehackers.com/products .
- **Astro docs** on static builds state that pages are rendered once at build time, so any database value
  a page shows must be fetched during that build. Source:
  https://docs.astro.build/en/guides/on-demand-rendering/ .

## What that means for this repo

The site is static (`frontend/package.json`, `build: bun --bun astro build`), so the catalog cannot call
Mongo at request time. Two shapes are possible:

1. **Build-time fetch** — the build calls the API once and bakes the list into the HTML. SEO keeps
   working, no client JS, but a listing published after a build needs a rebuild. This is what BetaList
   does for its HTML.
2. **Client fetch** — the page ships a shell and fills it from the API. Fresh immediately, weaker SEO
   and an empty first paint. This is what Product Hunt does.

The audit's ranking finding expects the page to be ordered by a computed value, which is cheap either
way.

## Recommendation

Both, in one order: the API first (it is the hard part and both shapes need it), then a build-time
fetch with a static fallback, then the client-side refresh only for the launch board if freshness proves
to matter. Evidence for the API-first order is in the plan file beside this one.
