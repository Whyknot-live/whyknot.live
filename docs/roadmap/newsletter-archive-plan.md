# Newsletter archive: plan (3 Dec 2026)

Unit 11, following `newsletter-archive-research.md` beside this file. Smallest complete change
that makes a sent issue appear at `/newsletter` and `/newsletter/<slug>`.

## Backend

1. `backend/src/jobs/send-newsletter.ts` — add `issueArchiveDocument(issue, run, at)`:
   a pure function returning the document to store (the issue fields, plus `sent`, `failed`,
   `updatedAt`). No DB, so it is testable.
2. `backend/src/routes/admin.ts` — after a send attempt, upsert the document into
   `newsletter_issues` by `slug` (the unique index makes it idempotent). A failed send still
   stores the issue: the archive is the issue's public record, not a delivery receipt; delivery
   counts ride along in `sent`/`failed`.
3. `backend/src/routes/newsletter.ts:299-311` — accept `?limit=` clamped 1..60, default 24, so
   the archive can ask for a page instead of the hardcoded 4.

## Frontend

4. `frontend/src/lib/newsletter-archive.ts` — new pure module:
   - `parseArchiveIssue(raw)`: number (positive int), slug, subject, date (YYYY-MM-DD), exactly
     5 rising, exactly 3 deals, 1 underdog with name + url; anything less returns null.
   - `mergeIssues(seed, rows)`: API row replaces the same slug in the seed, API-only rows are
     appended, duplicates never produce a second card, newest `number` first.
   - `fetchIssueRows(apiBase, fetchImpl)`: returns `null` on any failure, never throws.
5. `frontend/src/lib/content.ts` — `getNewsletterIssues()`: the same shape as `getFlatLaunches()`
   — static seed, API merge when `PUBLIC_API_BASE_URL` is set, one `console.info` on fallback.
6. `frontend/src/pages/newsletter/index.astro` — read `getNewsletterIssues()` instead of the JSON.
7. `frontend/src/pages/newsletter/[slug].astro` — `getStaticPaths()` from the merged list, so an
   API-only issue gets a page; `others` from the same list.
8. `frontend/src/pages/sitemap.xml.ts` — issue URLs come from the merged list too, so an issue
   only in the store is still crawled.

## Tests (written first)

- `frontend/src/lib/newsletter-archive.test.ts` (node:test, no network):
  - parse rejects each: no number, number 0, no slug, bad date, 4 rising, 6 rising, 2 deals,
    underdog without url; accepts a well-formed row.
  - merge: replaces by slug, appends API-only, drops duplicates, newest number first, keeps the
    seed entry when the API row is invalid.
  - fetch: 200 with `{ok:true, issues:[…]}`; non-200 → null; thrown fetch → null; non-array → null.
- `backend/src/tests/newsletter.test.ts` additions:
  - `issueArchiveDocument` keeps number/slug/subject/date, carries `sent`/`failed`, stamps
    `updatedAt`, and never mutates the input issue.

## Gates

`bun test`, `tsc --noEmit`, `oxlint`, `check-tokens`, `astro build` in `frontend/`; `bun test`,
`tsc --noEmit`, `oxlint` in `backend/` — all on mini-arm, exit lines recorded on `agent/l1`.

## Out of scope

No ESP change, no cron, no backfill, no template change, no admin UI for composing an issue
(that is the mail panel rack, ASK row 11).
