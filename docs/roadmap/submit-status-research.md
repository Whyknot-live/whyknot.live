# Submit flow: the URL the form promises must exist (research, 3 Dec 2026)

Unit 01 of `docs/roadmap/features/submit-flow.md`. Finish line (GOAL.md): "A maker can submit a
site, be given a page that actually exists at the URL the form promised" and "the URL returned by
the form resolves, and the empty state is honest".

## What happens today, at file:line

1. `frontend/src/components/SubmitForm.astro:352` writes the success line
   `Launch day: ${data.slotDate}. Your page is live at ${data.url} from day one.` — and
   `data.url` is `/launches/<slug>`, the value the API returned.
2. `backend/src/routes/submit.ts:252` returns `{ slug, slotDate, url: '/launches/'+slug, editToken }`
   and inserts the row with `status: 'queued'` (`:241`).
3. `/launches/<slug>` is prerendered once per launch from `getFlatLaunches()`
   (`frontend/src/pages/launches/[slug].astro:25-27`), and that only sees the curated collection
   plus `GET /api/launches`, which filters `{ status: 'approved' }`
   (`backend/src/routes/catalog.ts:24`).
4. So a freshly queued listing's URL is not built, and the site's catch-all answers 404
   (`frontend/public/_redirects`, last line: `/* /404.html 404`). The two claims contradict.

## The fix shape the site already uses

The Screener had the identical problem — ids minted at runtime, a static build that cannot know
them — and solved it with one prerendered shell plus a Render rewrite:

- `frontend/public/_redirects:17` — `/screener/report/*  /screener/report/index  200`
- `frontend/src/pages/screener/report/[id].astro:9-14` — `getStaticPaths()` yields one literal
  path, and `:94` reads the id from `window.location.pathname`, then fetches the real data.

Render's rule matching (read 2026-12-03, https://render.com/docs/redirects-rewrites): "Render does
not apply redirect or rewrite rules to a path if a resource exists at that path." So a rewrite only
catches paths the build did not produce — exactly the queued-listing case — and every real
`/launches/<slug>` page still wins over the rule. The source and destination are paths, not URLs,
and `*` in the destination is not needed for a fixed shell.

## What the API already gives a status shell

`GET /api/submissions/:slug` (`backend/src/routes/submit.ts:269-...`) returns the public view
`{ slug, name, tagline, topics, makerHandle, slotDate, status, url }` with no auth, and the maker
story only to a bearer token scoped to that listing. `status` is one of `queued`,
`changes_requested`, `approved`, `rejected` (`backend/src/routes/admin.ts:481`). That is enough to
render an honest page with no new endpoint.

## Rival options and why this one

- **A. Rewrite `/launches/*` to a one-page shell that reads the slug and fetches the public view**
  (recommended). One new page, one `_redirects` line, one pure lib + tests. The URL the form
  promises resolves from the second it is minted, the page is `noindex` until approved, and the
  real built page replaces it the moment the build includes it.
- **B. Point the success button at `/edit?slug=`** (a page that already exists). Zero new code, but
  the promised launch URL still 404s, which is what the finish line names.
- **C. Refuse to hand back a URL until a slot is approved.** Honest, but it breaks the promise of a
  permanent URL from day one and hides the maker's own listing from them.
- **D. Server-render `/launches/[slug]`.** Owner ruled the site static ("keep it static or ssg but
  not ssr", `frontend/src/pages/screener/report/[id].astro:7`).
