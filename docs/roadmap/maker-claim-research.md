# Maker claim: approval must reach the badge (research, 3 Dec 2026)

Unit 08 of the feature ledger (`lane/TICK-BRIEF-whyknot.md`), whose audit line is
"`admin.ts:431` updates only `claims`; `domainClaim` is written nowhere, so approval changes no
profile or badge".

## What happens today, at file:line

1. A claim is started, checked and stored in Mongo: `backend/src/routes/claim.ts:29-43` defines
   `ClaimDoc` (makerHandle, domain, method, status, checkLog, ownerEmail, token), and the start
   route writes it as `pending` (`claim.ts` router, `status: 'pending'`).
2. An admin approves it: `backend/src/routes/admin.ts:431-441` — `updateOne({ claimId, status:
   'pending' }, { $set: { status: 'approved', reviewerNote, reviewedAt } })`. That is the whole
   effect: one document in `claims`.
3. Nothing reads `claims` back. A grep for `claims` in the frontend finds no client; the badge is
   derived from the checked-in content: `frontend/src/lib/domain-claim.ts:31-40`
   (`domainClaimState`) and `frontend/src/lib/content.ts:140-151` (`getFlatMakers`, where
   `verified = claimStatus === 'claimed' && Boolean(domain)`).
4. So the page a maker sees after approval is unchanged: the site profile still prints
   `VerifyBadge state="unverified"` (`frontend/src/pages/sites/[slug].astro:91`), the launch page
   the same (`frontend/src/pages/launches/[slug].astro:76`), and `/verified` lists only the
   profiles whose content entry already carried a `domainClaim` (`frontend/src/pages/verified/
   index.astro:13`).

## Why it cannot be fixed by writing the content file from the route

The content collections are build-time JSON (`frontend/src/content.config.ts:88-92`,
`loader: file(...)`). A backend route cannot edit them, and a rebuild would be needed anyway. The
site already solved this shape twice on 3 Dec: the store is read by a public endpoint and merged
over the checked-in seed at build time (`frontend/src/lib/catalog-merge.ts:1-18`,
`frontend/src/lib/newsletter-archive.ts:1-19`). Unit 08 is the same problem with one extra rule:
the merge may only ever *raise* a badge, never lower one.

## What "works end to end" requires

- An approved claim is readable by the site without any secret: handle, domain, method, approval
  day. Never the owner's email or the claim token (`claim.ts:29-43`).
- The badge appears after approval and disappears if the claim is rejected: approval is the only
  source of truth for a store-backed claim, and a hand-set content `domainClaim` keeps working
  unchanged.
- A domain only verifies the profile it belongs to: the claim's domain must match the maker's
  recorded domain (or the site's URL host) under the same normalisation the badge already uses
  (`domain-claim.ts:20-29`).
- No database, no endpoint, no answer means the build uses the checked-in content and says so in
  one line — the same fallback rule as the catalog and the archive.

## Boundaries

- One new public read (`GET /api/claims/verified`), no new collection, no change to the claim
  start/check routes, no change to `ClaimDoc`.
- Paged and capped: an approved-claims list is small, but it must not grow unbounded.
- No email, no token, no `ownerEmail`, no `checkLog` leaves the server.
