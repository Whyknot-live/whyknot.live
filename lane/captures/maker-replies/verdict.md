# Maker replies (FSA-03 remainder) — capture verdict

SKILL USED: decision-loop — scope gate: decider ruling 12 Dec (verified-owner replies on existing auth only, no new surface); research verdict below gated the build.
SKILL USED: test-driven-development — backend guards pinned RED first (11 new fails on unbuilt code, 30 existing green), then GREEN; admin queue RED (3 fails) then GREEN; frontend client RED (missing exports) then GREEN.
SKILL USED: ponytail — smallest complete shape: one new collection, the review queue's own pending/approved/rejected semantics, the votes reader for approved claims, no new admin page, no new auth.
SKILL USED: visual-proof-delivery — real browser walk against a real frontend build + real admin build + real backend routers; every frame below opened and read before captioning; probe.json records DOM/API state per hop.
SKILL USED: build-boxes — all installs/builds/tests ran on this box (devin-box, the VM3-equivalent compute here); nothing computed on a Mac.
SKILL USED: not-done-until-verified — every claim below carries its frame or probe line; live deploy and independent judge review are NOT RUN (named at the end).

## Research verdict (go, with one named limit)

Existing auth CAN prove verified product ownership for a reply, with no new surface:

- Maker session (`backend/src/utils/maker-session.ts:13-45`): a signed JWT scoped to one submission slug + maker handle, minted at submit (`backend/src/routes/submit.ts:270-273`). It proves WHO is writing. Alone it proves nothing about ownership — submit collects no email and verifies no mailbox (`backend/src/routes/submit.ts:32-39`), so the session is necessary but never sufficient. This is the same reading `backend/src/routes/votes.ts:3-16` already publishes.
- Verified claim (`backend/src/routes/claim.ts:117-136`, `claimBadgeState`): an editor-approved domain claim (`status: 'approved'`, stamped `reviewedAt` + `lastPassAt` at approval, `backend/src/routes/admin-claims.ts:149-159`) whose live token passed (DNS/file/meta, `backend/src/utils/verify-checks.ts:236-252`) and whose recheck derivation still reads badgeState `'verified'` — last pass inside 90 days, no failing latest check (`backend/src/jobs/recheck-claims.ts:93,118-129`). `stale`/`expired`/`failed` never pass. The claim status literally named `'verified'` means token-passed-awaiting-an-editor (`backend/src/routes/admin-claims.ts:58-65`) and is NOT an approval — the gate requires `approved`. The claim's `ownerEmail` is collected at claim start but no mailbox proof is read; domain control is the existing verified state and is stronger than the email the spec line names (`docs/roadmap/features/reviews.md:19-20`). Said plainly: the gate is session + domain-verified claim, not email-verified.
- Binding to THIS site: backend site identity is the host — `siteSlugFromHost` (`backend/src/utils/sites.ts:74-76`) and the scanned-site read (`backend/src/routes/sites.ts:74-76`) both key a site profile by its hostname, which is also the review slug. The gate (`backend/src/routes/reviews.ts:176`, predicate `isVerifiedMakerReplyClaim`) therefore requires: claim `status` approved + `reviewedAt` present + `claimBadgeState === 'verified'` at request time + claim handle == session handle (case-insensitive, the `backend/src/utils/votes.ts:96-117` approved-claim rule) + claim domain == review slug host (leading `www.` is the same host, the `frontend/src/lib/claim-merge.ts:59-75` rule). Ordering mirrors spot-auth (`backend/src/routes/sponsor.ts:460-522`): session first (401 before any DB work), then the published review (404), then owner/verified (403).
- Named limit, fail-closed: checked-in editorial site entries carry entry-id slugs (e.g. `arcade-atlas`), not host slugs (`frontend/src/lib/content.ts:104-115`). The backend holds no editorial slug→URL table, and inventing a binding (client-supplied host, submission-slug equality) would be unsound, so on editorial pages the gate answers 403 rather than guessing. Host-slug (scanned library) profiles — the backend's own site identity and the form reviews were built on — prove ownership exactly. Widening this needs a real site-URL resolution in the backend, which is new surface and out of this ruling.

## Queue semantics chosen (named reuse)

The REVIEW queue's pattern, not the comments one: stored `status: 'pending'`, only `approved` publishes, new words on an approved reply re-enter `pending` (`backend/src/utils/reviews.ts:331-340`; comments are live-on-post with hide/restore, `backend/src/utils/comments.ts:66-78`, which would publish maker words unedited). Replies have no legacy rows, so there is no status-less published fallback. One reply per (review, maker) under a unique fence — a re-submit edits and re-queues, mirroring review edits; racing first-writes dedupe the same way. Helpful votes are untouched and still pinned green.

## Harness honesty

**Real builds, real routers, seeded fake store.** Frontend built with `PUBLIC_API_BASE_URL=http://localhost:10000` against the scratch server, so the `/sites/acme.test` page is the real build output for a scanned-host row served by the real `createSitesRouter`. The walk ran against production route code — `createReviewsRouter` POST replies (`backend/src/routes/reviews.ts:379`), `createAdminReviewsRouter` queue + reply moderate (`backend/src/routes/admin-reviews.ts:196`), sessions minted by the real `signMakerSession`, admin auth a real `sub:admin` JWT cookie — composed on a scratch Hono app over one shared in-memory store. Every seeded row is fixture-labelled here (Acme/acme.test, maker `jayson`); no Mongo, no production data. Named scratch glue: `/api/admin/check` mirror (admin.ts isAuthenticated semantics), CORS middleware mirror (the production API carries it; the scratch app did not, first walk died on preflight), static dist serving. Console 404s in probe.json are chrome-helper fetches (stats/views/watch) the scratch server does not implement — no JS exception came from the reviews island or the admin queue script.

## Hop table (probe.json)

1. **API gate probes** (node fetch against the real router): anonymous 401; session without claim (sam) 403; verified owner of another site (casey/other.test) 403; verified owner + unknown review 404; too-short body 400 with the server's reason; verified owner creates pending; double-submit same reply → `created:false`, one row; GET shows review 2 with `replies: []`, average 4.5 / count 2 unmoved, review 1 helpfulCount still 2.
2. **01-reply-form-owner-1140-light.png**: profile before — "4.5 from 2 reviews", both cards painted, a "Reply as the maker of this site" form under each card (session seeded), no maker reply shown.
3. **02-pending-not-public-1140-light.png**: reply sent through the real form (note: "Your reply was sent. An editor reads it before it appears."), page reloaded — card carries no reply block.
4. **03-admin-reply-row-1140-light.png**: real admin queue — Maker replies table with the pending row (acme.test · jayson · words · pending · Approve/Reject) below the reviews table. Scratch-static CSS note: the admin build's bundled CSS is served from the frontend dist root by the scratch static server, so this frame renders unstyled (the pre-existing FSA-04c family); row, words and both action buttons are legible and were clicked.
5. **04-published-reply-1140-light.png**: after clicking Approve in the admin UI and reloading — "Maker reply · @jayson" + the reply words on Ada Byron's card; summary still "4.5 from 2 reviews".
6. **05-published-reply-1140-dark.png**: same published state, `data-theme=dark` — reply label and words legible on the dark card.

## Gates (this box, exact exits)

- backend: install ok; `typecheck` exit 0; `lint` exit 0; `bun test ./src/tests` **612 pass / 0 fail** (34 files, incl. helpful-vote pins green); `build` (compile) exit 0.
- frontend: `typecheck` exit 0; `lint` exit 0 (oxlint + token check + **1162 pass / 0 fail**); `build` exit 0 (both the capture build against the scratch API and a plain build).
- admin: `typecheck` exit 0; `lint` exit 0 (23 pass); `build` exit 0.

## NOT RUN

- Live deploy / production data: NOT RUN (seeded scratch store only, by design).
- Independent judge review: NOT RUN here — separate by brief; no self-review claimed.
- Editorial entry-id slug pages: reply gate fails closed (403) by the named limit above; no frame taken, none claimed.
- Reject path in the browser: pinned by backend test (404 on already-decided, transition guard), not clicked in the walk.
- 390px / mobile frame: NOT RUN (1140 light + dark pictured per brief).

Pending on you: nothing approval-gated in this unit; landing waits for the independent judge.
Next for me: fix rounds only if the judge returns findings (max 3, else STUCK parked).
