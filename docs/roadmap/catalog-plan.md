# Catalog plan — from stored submissions to a page a visitor can read (3 Dec 2026)

Research: `docs/roadmap/catalog-research.md`. This file is the plan the code follows.

## The unit, in one line

A visitor can open `/launches` and `/launches/<slug>` and see the launches that were approved, and the
data on those pages comes from the store rather than an empty static file.

## Step 1 — the public read (this commit)

`backend/src/utils/catalog.ts` decides what leaves the server:

- only `status === 'approved'` (`backend/src/routes/admin.ts:481` sets the vocabulary);
- a whitelist of fields — slug, name, tagline, url, topics, maker handle, slot day, published date —
  so `reviewReason` and reviewer details never leave the admin surface;
- a document missing its slug, name or tagline is dropped, not half-rendered;
- paging is clamped (24 default, 60 max, never a negative offset).

`backend/src/routes/catalog.ts` mounts two read-only routes on the existing `/api` router in
`backend/src/index.ts:92`:

- `GET /api/launches?limit&offset` → `{ launches, total, limit, offset }`, newest launch day first;
- `GET /api/launches/:slug` → `{ launch }` or `404 not_found`.

No writes, no auth, no schema change: it reads the collection the submit route already writes.

## Step 2 — the site reads it (next commit)

`frontend/src/lib/content.ts:55` stays the single accessor. `getFlatLaunches()` gains a build-time fetch
of `GET /api/launches` behind `PUBLIC_API_BASE_URL`, with these rules:

- if the API answers, its approved launches are the list; a static collection entry with the same slug is
  overridden, never duplicated;
- if the API is unreachable or empty, the static collection is the list and the build says so in one
  line of its output — a build never fails because a store is down;
- the shape is validated with the same field rules as the server projection, so a malformed row is
  dropped rather than crashing the build.

## Step 3 — the pages

- `/launches` list and `/launches/[slug]` read the merged list; the launch page stops 404ing for an
  approved listing.
- Empty state stays honest: no approved launches yet means the existing `EmptyState`, not a fabricated
  card.

## Tests

- server: `backend/src/tests/catalog.test.ts` — status filter, field whitelist, malformed rows, sort,
  paging clamp.
- site: `frontend/src/lib/content-catalog.test.ts` (step 2) — merge without duplicates, static fallback
  when the API fails, malformed row dropped.

## Not in this unit

Votes and comments (feature 05), the weighted ranking (02), screenshots on a profile (03), and the
sponsor and claim effects (06, 08). They each get their own plan.

## Gates

Backend tests, frontend tests, typecheck, lint, build in all three packages — on a box, not this Mac.
Until a box admits a job every result here is **NOT RUN** and is said so plainly.

## Decisions taken while wiring step 2 (3 Dec 2026)

- **A stored launch carries `badge: 'New'`.** The store records an approval, not a screening score, so
  'Screened' or 'Verified' would claim an audit that never happened; 'New' claims only recency.
- **`votes` and `comments` read 0.** No event exists for a stored launch until feature 05, and 0 is the
  true count rather than a placeholder.
- **Curated placement wins, store wording wins.** A static entry the store also has keeps its rank,
  badge, votes and story, and takes the store's name, tagline, url and handle. A store-only launch is
  appended after the curated list with the next rank.
- **A launch whose slot day is ahead is `scheduled`**, so the existing `liveOnly()` keeps it off today's
  board and on `/launches/upcoming` where it belongs.
- **A row with no usable date is dropped.** It cannot be placed on a board, and putting it first would
  be a lie about when it shipped.
