# Plan: round-3 findings, the empty discover board, and the build read

Unit `review`, lane `agent/l1` at `ad52e3d`. Research and sources:
`docs/roadmap/review-fixes-2-research.md`.

## Contract

1. Every build read is one request per process, with a five-second timeout, and `site-merge.ts`
   is the same shape as `catalog-merge.ts`. Deleting the signal fails a test.
2. No page-controlled text can end the inline JSON-LD script; a hostile tagline is escaped at the
   sink and angle brackets are removed at the scan boundary.
3. A profile links `report.md` only when that route exists; a scanned row says "detected", not
   "written by editor", and its `<title>` never shows an empty tagline.
4. A sequential grant never lowers a paid tier, whether the document keeps a flat `tier` or a `tiers`
   map. Concurrent grants for one email are **not** fenced (read-modify-write); that is a separate unit.
5. A duplicate signup for a pending row resends the confirm mail; a stalled provider is bounded.
6. A rescan never clears an admin verification.
7. `/api/sites` answers in one pass with no `total`; `/api/sites/:slug` reads the indexed `host`.
8. Every page that renders a visitor list reads the merged accessor, not the raw collection.
9. Every new guard has a test that fails without it.

## Files

Backend:

- `src/utils/sites.ts` — strip `<`/`>` in `cleanText`; `verified` in `$setOnInsert` only.
- `src/routes/sites.ts` — one-pass list (no `countDocuments`), `{host: slug}` lookup.
- `src/utils/entitlements.ts` — `selectEntitlement`, `buildEntitlementGrant`,
  `applyEntitlementGrant`, rank protection across the flat tier and the `tiers` map.
- `src/utils/email.ts` — `withTimeout`, injectable send, 8 s bound.
- `src/routes/newsletter.ts` — `resendPendingConfirmation` on the duplicate path.
- `src/routes/claim.ts` — truncation warning once per process.

Frontend:

- `src/lib/site-merge.ts` — module-scope in-flight cache, `AbortSignal.timeout(5_000)`, no `total`.
- `src/lib/json-ld.ts` (new) — escape `<`, `>`, `&`, U+2028, U+2029; `components/Head.astro` uses it.
- `src/lib/content.ts` — `getFlatSites(deps)` so the board's data function is testable.
- `src/lib/discover.ts` (new) — `loadDiscoverBoard`; `pages/discover/index.astro` uses it.
- `pages/sites/[slug].astro` and `pages/llms.txt.ts` — `hasReport` gate on `report.md`;
  `editorialSource`, empty-tagline title.

Docs: `docs/roadmap/review-fixes-plan.md` line 11 loses its false `/api/sites` claim.

## Tests

- `site-merge.test.ts` — fifty renders, one call and a signal; timeout with a success-on-no-signal
  stub (fails if the signal is deleted).
- `catalog-merge.test.ts:207-217`, `newsletter-archive.test.ts:216-226` — same rewritten stub.
- `json-ld.test.ts` — hostile `</script>` serialises with no `<`, `>`, or `</script`; round-trips.
- `sites-store.test.ts` — hostile tagline stores no angle bracket; rescan keeps `verified: true`.
- `sites-routes.test.ts` — no `total` field; lookup by `host` on a row whose `slug` differs from its
  `host`. (Corrected in round 4: the first version used the same value for both, so a lookup by
  `slug` passed the test as well.)
- `entitlements.test.ts` — pro survives a verified purchase; legacy flat Team wins over a newer
  lower `tiers` entry.
- `newsletter.test.ts` — stalled provider times out; pending duplicate resends; confirmed does not.
- `discover.test.ts` — empty collection plus two store rows shows the two rows, sorted; negative
  control drives the real store accessor and gets a 503. (Corrected in round 4: the first version
  called the loader with an empty list and never touched the store, so it could not fail if the
  store read regressed.)
- `sitemap-pages.test.ts:60` — asserts URLs that must not appear, and no duplicate URL.

## Gates (mini-arm, exact bytes)

- Mirror with `WHYKNOT_MINI=mini-arm WHYKNOT_MINI_DIR=dev/whyknot-l1 scripts/mini-sync.sh --apply`,
  then sha256 each changed file Mac vs `mini-arm:~/dev/whyknot-l1/<path>`.
- backend: `bun test ./src/tests`, `tsc --noEmit`, `oxlint src`
- frontend: `bun test`, `astro sync && tsc --noEmit`, `oxlint`, `check-tokens.mjs`, `astro build`
- Run detached through `fleet run mini-arm wykn-review3 ... 1800 light`; read the exit line with
  `fleet stat`. A timeout on a shared box is infrastructure, not code: re-run, never bend the code.

## Commits

1. `fix(build): one library read per build, bounded like the other three`
2. `fix(trust): escape the script sink, keep the paid tier, and put the store on the board`

## Rollback line

Each reverts on its own with `git revert <sha>`: no schema change, no migration, no stored field
added or removed, no env var, DNS or deploy.

## Out of scope

- Payment-confirm logic (`routes/payments.ts`).
- A paging scheme beyond the existing short-page stop.
- Any taste change the review did not raise.
- No push, merge, deploy or delete.
