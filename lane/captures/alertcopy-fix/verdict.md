# Alertcopy-fix verdict — confirmed-email false state + reviews load copy, real-router captures — code sha `5bfe56e744452d8c050028044a3505d1a84b5169`

SKILL USED: visual-proof-delivery — captures step: real frontend build walked at 1140 wide in both themes against the real backend routers; waited for the data markers (prefs note "Saved with your watch." + the reviews GET response) before shooting; every frame opened and eyeballed by the builder; negative controls probed in the same pass (empty field must hide the line, saved present address must show it).
SKILL USED: not-done-until-verified — done step: builder claim only for what is pictured and gated at this sha; independent review, landing and live-deploy proof are NOT RUN (below).

## Frames opened and checked

- `alertcopy-fix-light-1140.png` (this directory, 1140×1600) — **OPENED**: "Alert choices for Arcade Atlas" card fully framed; switches on/on/on/off; email field empty (placeholder only) with **no** confirmed line under it — only "Saved with your watch."; Weekly digest alone marked "(coming later)". Directly below, "Reviews of Arcade Atlas" reads "No reviews yet" with the maker gate — no load-error copy anywhere.
- `alertcopy-fix-dark-1140.png` (this directory, 1140×1600) — **OPENED**: same card and reviews section on the intended dark surface; same copy verdicts; text legible.

Known frame artefact outside this unit: the sticky nav pill ghosts the "Follow updates" heading at the frame top (pre-existing chrome, also noted in the fsa04-reviews verdict; not scored here).

## Harness and data labelling (what "real" means here)

Real frontend build (`PUBLIC_API_BASE_URL=http://127.0.0.1:10000`, exit 0) served locally, driven by playwright-core + Chrome. Backend = the **production routers** `createWatchesRouter` (`backend/src/routes/watches.ts`) and `createReviewsRouter` (`backend/src/routes/reviews.ts`) composed on a scratch Hono app over an in-memory seeded store (adapted from the backend test fakes; no MongoDB binary exists on VM3 — `mongod` absent, so no Mongo-backed run is claimed). Seeded data, exactly: one watch row (slug `arcade-atlas`, device key `alertcopyfixdevicekey0001`, alerts reviews/score/verification on + digest off, `watcher@example.com` with `emailStatus: confirmed`) and zero review rows. One labelled glue endpoint mirrors the production catalog envelope (`routes/sites.ts` GET `/api/sites`) with a single row copied from the checked-in fixture (`frontend/src/content/sites/arcade-atlas.md`) so the real build generates the profile page. Confirm mail is captured by a stub sender, never sent. Capture script retained at `/tmp/opencode/alertcopy-fix-cap/capture.mjs`; scratch server file deleted after the run.

## DOM evidence (`dom-probe.json`, 19 checks PASS, `CAPTURE_DONE` exit 0, zero pageerrors)

- Server said confirmed while copy stayed hidden: watches GET body `alertEmailState:"confirmed"` and **no email address anywhere in the payload**; input `value=""`, state line `""` in both themes.
- Reviews on the real router: GET 200 `{"ok":true,"average":null,"count":0,"reviews":[]}`; summary "No reviews yet"; body contains neither "Reviews could not load" nor "Reviews unavailable" in either theme.
- `comingLaterCount: 1` in both themes (digest only).
- Interaction probes (light): typing the seeded address clears the state line at once (`state:""` while unsaved); after the save round-trip the confirmed copy shows under the present address with the PUT recorded.

## Defect verdicts

- **Defect 1 (fixed, `AlertPrefs.astro`):** the server returns confirmation state only, never the address (`backend/src/utils/watches.ts` `toWatchState`; `backend/src/routes/watches.ts` GET/PUT bodies), so the state line now paints only while the field holds the saved address and is unedited since. Trade-off, named: on a fresh load the field is empty, so a returning visitor sees no confirmation until they re-enter the address and save (the same address keeps its confirmed state server-side). The alternative — returning the address to its own device key — was declined: the payload's privacy-by-design no-address rule stays intact.
- **Defect 2 (no code change — proved, not patched):** `SiteReviews.astro` already paints the ok summary (empty-but-healthy → "No reviews yet") and reserves load-error copy for non-ok results; the earlier "Reviews could not load" frame was the previous unit's stub fixture with no backend behind it. On the real router above, the healthy-empty answer renders clean in both themes. New `readSiteReviews` pins in `reviews.test.ts` lock the semantics.

## Gates at this sha (VM3, real exits — detail in the build receipt)

Frontend install/typecheck/lint/build all exit 0; lint 1152 pass / 0 fail (includes the new deliberate pins). Backend code untouched — no backend gate claimed.

## NOT RUN

Independent non-author review (the judge reviews this sha next; no builder self-review counts), landing/ff/push (none done — lane branch only), live production proof (no deploy), Mongo-backed persistence (no `mongod` on VM3), pending-state DOM frame (the pending branch shares the same guard; covered by the source pin, not pictured).
