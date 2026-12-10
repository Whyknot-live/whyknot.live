# Newsletter archive: the issues a send creates must reach the page (research, 3 Dec 2026)

Unit 11 of `docs/roadmap/features/newsletter-531.md`. The audit's line for this feature:
"confirm mail links `/newsletter/confirm` which did not exist; page built 3 Dec; still owed:
archive reads the API instead of static JSON, `/api/newsletter/issues` has no caller."

## What happens today, at file:line

1. `frontend/src/pages/newsletter/index.astro:11` imports `src/content/newsletter.json`, and
   `:30` slices its `issues` array. The file is `{"issues": []}` (`frontend/src/content/
   newsletter.json:1-3`), so the archive renders `EmptyState` forever.
2. `frontend/src/pages/newsletter/[slug].astro:23-26` takes `getStaticPaths()` from the same
   JSON file, so no issue page exists either.
3. `backend/src/routes/newsletter.ts:299-311` serves `GET /api/newsletter/issues` from the
   `newsletter_issues` collection — but nothing ever writes that collection. The admin send
   endpoint builds an issue (`backend/src/routes/admin.ts:532-538`), sends it (`:546-563`), and
   records attempts in `newsletter_sends` (`:567-577`). The issue itself is dropped on the floor.
4. `backend/src/jobs/send-newsletter.ts:26-56` already has the exact shape the page needs
   (`NewsletterIssue` in `backend/src/templates/newsletter-531.ts:26-36`), validated: 5 rising,
   3 deals, 1 underdog with name + url.

So the feature cannot work end to end: an editor can send the Sunday roundup and no reader can
ever find it, because (a) the send does not persist the issue, and (b) the archive never asks the
API even if it did.

## What "works end to end" requires

- A sent issue is stored once, idempotently, under its slug — a retry of the same send must not
  create a duplicate archive entry (the collection already has a unique index on `slug`,
  `backend/src/utils/mongo.ts:158-161`).
- The archive page lists stored issues newest-first, and `/newsletter/<slug>` builds a page per
  issue, with the static seed still the fallback when the API is unset or down.
- The page must never render half an issue: 5/3/1 is the format, so a stored row that does not
  meet it is dropped rather than shown with missing sections.
- The database is never required to build the site (same rule as the catalog merge,
  `frontend/src/lib/catalog-merge.ts:1-18`).

## The shape the site already uses

The catalog solved the identical problem on 3 Dec: a pure module validates API rows and merges
them over the static list, the page calls it, and a failed fetch falls back to the static file
without failing the build (`frontend/src/lib/content.ts:57-72`,
`frontend/src/lib/catalog-merge.ts:150-215`). This unit copies that shape rather than inventing
a second one.

## Options and why this one

- **A. Persist the issue on send (upsert by slug) + a pure archive-merge module the two
  newsletter pages call at build time** (recommended). One new backend helper with tests, one new
  frontend module with tests, two page edits, one API limit fix. The archive fills the first time
  a real issue is sent, retries stay idempotent, and an API outage degrades to today's behaviour.
- **B. Serve the archive client-side from the API.** Same data, but the archive is an SEO surface
  (`docs/roadmap/features/newsletter-531.md`, "Archive pages (SEO)"), and client rendering gives
  crawlers nothing. Rejected.
- **C. Keep the JSON file and make the editor hand-edit it.** That is what happens today, and it
  is why the file is empty after two months of sends. Rejected.
- **D. Write issues from a cron.** There is no cron in this slice by design (`send-newsletter.ts`
  header: "the admin endpoint is the scheduler"). A second write path would be a second truth.
  Rejected.

## Provider and platform facts this unit depends on

- Mongo unique index on `newsletter_issues.slug`, `background: true` — already created at boot
  (`backend/src/utils/mongo.ts:158-161`), so `updateOne({slug}, …, {upsert: true})` is the
  idempotent write.
- The free-tier send is sequential and fire-and-forget per recipient
  (`send-newsletter.ts:99-135`); persisting the issue is one document write and does not touch the
  provider limit.
- Astro is `output: 'static'` (`frontend/astro.config.mjs`), so both archive pages are built at
  build time; `PUBLIC_API_BASE_URL` unset means "use the static fallback", exactly as the launch
  board already behaves.

## What this unit does not do

- It does not choose an ESP, add a cron, or send anything.
- It does not backfill issues that were sent before this change — there is no record of them
  (`newsletter_sends` holds per-recipient attempts, not issue bodies).
- It does not change the 5/3/1 format or the email template.
