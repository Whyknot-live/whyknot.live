# Research: the round-3 review findings and the empty discover board

Unit `review`, lane `agent/l1` at `ad52e3d`. Every finding below was read in this worktree's code,
not carried from the review's line numbers (several were stale by the time the review was read).
Plan: `docs/roadmap/review-fixes-2-plan.md`.

## Blocker A: the library read had no cache and no timeout

`frontend/src/lib/site-merge.ts:229-255` fetched `/api/sites` once per call, with no signal.
`getFlatSites` is called from the index, sitemap, RSS, llms, facets and twice per profile, so a
build makes dozens of reads against a global limit of 100 requests a minute per IP
(`docs/API.md:32-35`). `catalog-merge.ts:191-231` and `claim-merge.ts` already had the answer: a
module-scope in-flight promise keyed by base and fetch implementation, plus
`AbortSignal.timeout(5_000)` (`catalog-merge.ts:192`). The three existing timeout tests asserted
only the fallback, so a stub that threw on its own passed with the signal deleted.

## Blocker B: a scanned page's text reached an inline JSON-LD script unescaped

`frontend/src/components/Head.astro:126-130` wrote `JSON.stringify(finalSchema)` through
`set:html`, and the graph carries a site's tagline. The tagline comes from the page the scanner
read (`backend/src/utils/screener.ts:262-264` reads the meta description), so the page controls it.
A description of `</script><script>…` closes the inline script. No CSP is shipped in this tree.
OWASP, "Cross Site Scripting Prevention Cheat Sheet", section "JSON in HTML":
<https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html>.
The same text also reaches `<title>` and the page body (`pages/sites/[slug].astro:43`).

## Should-fixes

1. `pages/sites/[slug].astro:93,222` linked `./report.md` for every profile, and
   `pages/llms.txt.ts:36` offered one for every site, but
   `pages/sites/[slug]/report.md.ts:5-8` builds only from `getCollection('sites')`; a scanned row
   has no such route, so both were a guaranteed 404.
2. `backend/src/utils/entitlements.ts:8-33` overwrote `tier` on every grant. A pro subscriber who
   bought the ₹999 verified badge was demoted to verified. Commit `d621d3e` on
   `agent/whyknot-cloud-20261202` carries a `tiers.<tier>` shape with `selectEntitlement` and rank
   protection; this worktree still stores one flat `tier`, and a document may hold either shape, so
   the comparison must read both.
3. `backend/src/routes/newsletter.ts:229-232` answered 409 to every duplicate without sending;
   a subscriber whose first confirm mail failed stayed pending forever with no way to ask again.
   `backend/src/utils/email.ts` had no bound on the provider call either.
4. `backend/src/utils/sites.ts:160` wrote `verified: doc.verified` into `$set` while the same file
   says a scan never sets the badge (lines 18-20). A rescan silently erased an admin verification.
5. `backend/src/routes/sites.ts:50-60` counted the whole collection on every list request and
   `:79` looked a profile up by `slug`, which has no index (`backend/src/utils/mongo.ts:185-191`
   indexes `{host:1}` unique and `{scannedAt:-1}`). The slug is the host
   (`backend/src/utils/sites.ts`), so `{host: slug}` is an index hit and the count was a second
   full pass the caller never needed.

## Nits

- `docs/roadmap/review-fixes-plan.md:11` claimed one request with a timeout on `/api/sites`.
- `pages/sites/[slug].astro:43` built `<name>: <empty> | WhyKnot` when a tagline was absent.
- `pages/sites/[slug].astro:89,121,155` labelled scanned rows "Written by editor".
- `backend/src/routes/claim.ts:335-359` logged the truncation warning on every request.
- `frontend/src/lib/sitemap-pages.test.ts:60` asserted inclusion only, never exclusion.
- `backend/src/tests/newsletter.test.ts:321` was a source-text guard, not behaviour.
- `frontend/src/lib/claim-merge.ts`, `catalog-merge.ts`, `newsletter-archive.ts`: a failed read was
  cached for the process with no comment saying why that is safe.

## Extra: the discover board showed no store rows

The capture run proved `/discover` renders "0 sites / Nothing listed yet" while two rows existed
and both `/sites/<slug>` pages built. `frontend/src/pages/discover/index.astro:25-27` read
`getCollection('sites')` — the checked-in collection — while every other listing page and the
profile route use `getFlatSites()` (`lib/content.ts:70`), which merges the store
(`lib/site-merge.ts:177-219`). A grep of every `getCollection(` under `frontend/src/pages` and
`frontend/src/lib` found this one list page on a raw collection read; the others are
`lib/content.ts` itself, the report generator (checked-in only by design), `sites/[slug].astro`
(to know which slugs have a report), and `design-system.astro` (a component showcase whose sample
data is deliberately the collection).
