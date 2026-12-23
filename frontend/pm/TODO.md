# frontend - TODO

Backlog derived from what was actually observed on 2026-10-22. Each item lists the files it
touches and what "done" means.

## T-01 Add a test script for the existing tests
- Touches: `package.json` (add a `test` script).
- Done means: the script runs `src/lib/domain-claim.test.ts`, `embed-badges.test.ts`,
  `launch-events.test.ts` and `maker-session.test.ts` and reports a real exit line. The
  four files exist today and nothing runs them.

## T-02 Flip the token guard out of WARN mode
- Touches: `scripts/check-tokens.mjs` (the `WARN_ONLY` constant), `package.json` (the
  `lint` script).
- Done means: the raw-hex, backdrop-filter and off-stack-font checks fail the lint gate
  once their warning count reaches zero, and the count is recorded, so the guard is not
  permanently decorative.

## T-03 Replace the template README
- Touches: `README.md`.
- Done means: it describes the actual site, the pages and collections, the token
  architecture, the Pagefind build step and the Bun commands, and no longer says "Base
  Astro project" or tells the reader to run `bun install`.

## T-04 Add CI for the package
- Touches: new workflow file at the `../` repository root.
- Done means: a push runs `bun run lint`, `bun run typecheck` and `bun run build` for this
  package and a failure turns the run red. The repository's only workflows today are
  auto-label and CodeQL.

## T-05 Use the promote-launches fixtures in tests
- Touches: `scripts/promote-launches.mjs`, `scripts/fixtures/` (10 JSON files), new test
  files.
- Done means: each fixture drives a case in a test, so the edge cases the fixtures were
  written for (empty page, infinite pagination, bad pagination, invalid submissions, long
  story, maker handle edge cases) are actually exercised.

## T-06 Clear the build output from the Mac (DONE 2026-10-25)
- Touches: `.astro/`.
- Done means: the directory is gone from the working tree. It is gitignored, but its
  presence means an Astro build ran on the Mac, which OWNER.md rule 23 forbids.
  Done 2026-10-25: `frontend/.astro` (5.5 MB) deleted. Verified absent.

## 2026-10-25 audit additions

Full detail and acceptance criteria: `../docs/roadmap/FIX-PLAN-2026-10-25.md`.

## T-08 Give every page a real h1
- Touches: `src/components/SectionHeader.astro` and its callers.
- Done means: 28 of 32 `SectionHeader` pages currently render no `h1` at all; after the fix
  every page has exactly one, in the display face at page-title scale.

## T-09 One alignment owner for the page header
- Touches: `src/styles/tokens.css`, `src/styles/components/layout.css`,
  `src/styles/components/primitives.css`.
- Done means: `.section-header` and `.section-description` each exist once, and the
  breadcrumb, title and lede share one left edge at 1440 and 390 (measured, not eyeballed).

## T-10 Remove the About and Contact redirects
- Touches: `src/pages/about.astro`, `src/pages/contact.astro`.
- Done means: both pages render instead of `Astro.redirect('/', 302)`. Owner rule 2026-10-25:
  planned surfaces are built, never removed.

## T-11 Build Careers, Status, Feedback, RSS and the blog index
- Touches: new `src/pages/careers.astro`, `status.astro`, `feedback.astro`, `rss.xml.ts`,
  `src/pages/blog.astro`, footer block in `src/layouts/Layout.astro`.
- Done means: no footer destination returns 404 or bounces home.
- Owner pick recovered 2026-10-25: agent drafts Careers, Status, Feedback and RSS for owner
  review before deployment. Status must use measured facts and Feedback must work; no fake
  uptime or placeholder form. Copy approval is pending, not a blocker to drafting.

## T-12 Rebuild the consent UI
- Replaced 24 Dec 2026 by the owner's 23 Dec answer (LOVED.md): count visits, clicks and page
  errors without cookies, and load Google Analytics only after a yes. "No analytics before
  launch" below no longer holds.
- Touches: `src/components/CookieConsent.astro`, `src/styles/components/cookie-consent.css`.
- Done means: at 390 nothing is covered, focus is managed, a close and a re-open exist, and
  no pure-white surface or raw rgba remains. Shape is the owner's pick in the fix plan.
- Owner pick recovered 2026-10-25: no analytics or advertising before launch. Inventory actual
  scripts and prove no optional tracker requests; do not imply inactive tracking is active or
  turn it on automatically at launch. Legal and retention changes still require approval.

## T-13 Empty states with a standard and a real next step
- Touches: `src/components/EmptyState.astro`, `/sites`, `/new`, `/trending`, `/collections`.
- Done means: each surface says what the library is, what every entry passes, and offers
  submit plus one low-friction alternative; `role="status"` where the state is dynamic.

## T-14 Commit the lockfile and pin the install (PART DONE 2026-10-25)
- Touches: `package.json`, `bun.lock`, `../.gitignore`.
- Done means: `bun.lock` is tracked, `bun install --frozen-lockfile` succeeds from a clean
  cache on the box, and Render installs with Bun.
- 2026-10-25: the dependency set is corrected and the lock regenerated on `astro@7.4.2`; the
  frozen install exits 0 on the box. Still open: `../.gitignore:154` ignores this lock, and
  Render still needs the Bun build command.

## T-15 Finish the Astro 7 strict-compiler sweep
- Touches: `src/components/ClaimForm.astro` first, then the other components with client
  scripts (`SubmitForm`, `Waitlist`, `BoostSlot`, `SlotPicker`, `CheckoutButton`,
  `pages/edit.astro`, `pages/screener/*`).
- Done means: `bun run build` exits 0 on the box under Astro 7.4.2. Current blocker:
  `[CompilerError] Expected \`>\` but found \`Identifier\`` at `ClaimForm.astro:147:38`.
  Reproduced with `@astrojs/compiler-rs`: the markup alone compiles clean, and appending any
  `<script>` reproduces it, so the markup leaves the parser mid-tag.

## T-16 Remove the real `<style>` block in the cookie policy
- Touches: `src/pages/cookie-policy.astro:254`, `src/styles/`.
- Done means: the rules live in the central stylesheets (`AGENTS.md` forbids `<style>` blocks).

## T-17 Honest pricing while checkout is unavailable
- Owner pick recovered 2026-10-25: keep plans visible and label checkout as opening at launch.
- Done means: unavailable checkout does not pretend to charge or make payment requests. No
  new launch date is invented, no live credentials are configured, and prices are unchanged.

## T-18 Owner visual acceptance before deployment
- Owner pick recovered 2026-10-25: after the build passes, capture home, sites, new, trending,
  collections, pricing and consent at 1440 and 390 in light and dark themes.
- Done means: actual rendering and settled normal motion are checked alongside reduced motion,
  screenshots are presented, and the owner approves them. Approval is not yet received and does
  not replace separate production authorization.
- Verified, owned repair changes may be committed on a dedicated agent branch under the lane
  workflow. No main commit, push, merge or deploy is implied; other sessions' edits stay untouched.

## T-07 Cover the site content path
- Touches: `src/lib/content.ts`, `src/content.config.ts`, `src/content/*.json`.
- Done means: the schema rejects a malformed content entry and the test proves it, so a
  bad collection file fails a check rather than silently rendering nothing.
