# Plan — submit flow 01: the URL the form promises must resolve

Unit `01 submit-flow` (`docs/roadmap/features/submit-flow.md`). Finish line from `GOAL.md`: "the URL
returned by the form resolves, and the empty state is honest". Research:
`docs/roadmap/submit-status-research.md`.

## Defect

`SubmitForm.astro:352` says "Your page is live at /launches/<slug> from day one". The API mints that
URL (`routes/submit.ts:252`) on a row with `status: 'queued'` (`:241`), and `/launches/<slug>` is
built only for `status: 'approved'` rows (`routes/catalog.ts:24`). The URL 404s until a build that
happens after approval. Two product promises contradict each other.

## Fix — the Screener shell pattern, four small parts

1. **`frontend/src/lib/launch-status.ts`** (pure, tested). `readListingSlug(pathname)`,
   `toListingState(status)`, `describeListing(listing)`, `fetchListing(slug, deps)`. Every state the page
   shows comes from the API answer; the page never asserts a status the server did not give.
2. **`frontend/src/pages/launch-status/index.astro`** — one prerendered, `noindex` shell that reads
   the slug from `window.location.pathname` and renders the state. Mirrors
   `pages/screener/report/[id].astro:9-14,94` (same "minted at runtime, static build" problem).
3. **`frontend/public/_redirects`** — one line above the 404 fallback:
   `/launches/*  /launch-status/index  200`. Render serves a real resource before any rule (read
   2026-12-03, render.com/docs/redirects-rewrites), so the boards (`/launches/week`,
   `/launches/upcoming`, `/launches/winners`, …) and every built `/launches/<slug>` page are
   untouched; the rule catches only URLs the build did not produce — the queued listing.
4. **`SubmitForm.astro:352`** — the success copy stops claiming a live page and states the truth:
   the page is reserved at that URL, it opens on the launch day, and the listing is in review until
   then.

## States, each with a negative control

| API answer | Page shows | Control |
|---|---|---|
| 200 `queued` | "In review. Opens <date>." + edit link when this browser holds the key | — |
| 200 `changes_requested` | "Changes requested. A reviewer has left a note." | — |
| 200 `approved` | "Approved. Publishes on the next update." | never "live" while unbuilt |
| 200 `rejected` | "Not accepted." no invented reason | — |
| 200 unknown/absent status | server-error copy | an unknown status must never read as approved |
| 404 | "No listing at this address" + link to /submit | — |
| non-2xx | "We could not load this listing" | — |
| fetch threw | network-error copy | a dropped connection is never "missing" |

## Gates

- `bun test` (pure lib) on mini-arm.
- `bun run typecheck`, `bun run lint` in `frontend/` on mini-arm.
- Nothing deployed. The `_redirects` line is inert until a deploy, so landing it is safe.

## Out of scope

Accounts, reviewer-note UI, status e-mails, server-rendering the launch page (owner ruled static),
`payments-india` refund-on-reject (separate unit).
