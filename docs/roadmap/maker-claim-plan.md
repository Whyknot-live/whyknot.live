# Maker claim: plan (3 Dec 2026)

Unit 08, following `maker-claim-research.md` beside this file. One public read plus one pure merge:
an approved claim raises a badge; nothing else changes.

## Backend

1. `backend/src/routes/claim.ts` — add `GET /claims/verified`:
   - reads `claims` where `status: 'approved'`, sorted newest approval first, capped at 500;
   - projects only `makerHandle`, `domain`, `method`, `reviewedAt` — never `ownerEmail`, `token`
     or `checkLog` (`claim.ts:29-43`);
   - answers `{ ok: true, claims: [...] }` with `reviewedAt` as an ISO string;
   - a database failure answers `{ ok: false, claims: [] }` and logs, so the site falls back.

## Frontend

2. `frontend/src/lib/claim-merge.ts` — new pure module:
   - `parseApprovedClaim(raw)`: requires a handle matching `/^[A-Za-z0-9_-]{1,64}$/`, a domain that
     normalises to a bare host, and a parseable `reviewedAt`; else null.
   - `applyVerifiedClaims(makers, sites, claims)`:
     - a maker's `verified` becomes true when an approved claim's handle is the maker's slug **and**
       its domain matches the maker's recorded `domain` (or the maker has no recorded domain);
     - a site's `verified`/`verifiedAt` becomes true when the claim's domain matches the site URL
       host, using the existing `domainClaimState` normalisation (`domain-claim.ts:20-29`);
     - an already-true badge is never lowered, and an invalid row is skipped;
     - returns new arrays; inputs are not mutated.
3. `frontend/src/lib/content.ts` — `getFlatMakers()` and `getFlatSites()` fetch
   `/api/claims/verified` when `PUBLIC_API_BASE_URL` is set and merge with `applyVerifiedClaims`;
   unset base or a failed fetch returns the checked-in result with one `console.info` line, the same
   rule as the catalog and the archive.

## Tests (written first)

- `frontend/src/lib/claim-merge.test.ts` (node:test, no network):
  - parse rejects: empty handle, handle with a space, empty domain, domain that normalises to
    nothing, missing `reviewedAt`, `reviewedAt` that is not a date; accepts a good row.
  - apply: approves the matching maker; ignores a claim for a different maker; refuses a domain that
    does not match the maker's recorded domain; verifies a site by its URL host including `www.`;
    keeps an already-verified site; skips duplicates; does not mutate the input arrays.
- `backend/src/tests/claim-verified.test.ts`: the projection helper drops `ownerEmail`, `token` and
  `checkLog`, keeps handle/domain/method/day, and caps the list.

## Gates

`bun test`, `tsc --noEmit`, `oxlint`, `check-tokens`, `astro build` in `frontend/`;
`bun test`, `tsc --noEmit`, `oxlint` in `backend/`, all on mini-arm with exit lines recorded.

## Out of scope

No maker page for store submissions (ASK row 13, a product fork), no change to the claim start or
check routes, no badge states beyond verified/unverified (C4).
