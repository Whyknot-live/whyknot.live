# admin - TODO

Backlog derived from what was actually observed on 2026-10-22. Each item lists the files it
touches and what "done" means.

## T-01 Make token drift fail the lint gate
- Touches: `package.json` (the `lint` script), `scripts/sync-tokens.mjs`, `AGENTS.md`
  section "Gates".
- Done means: `bun run lint` exits 1 when `admin/src/styles/tokens.css` differs from
  `frontend/src/styles/tokens.css`, and the `AGENTS.md` Gates section names the strict
  command. Today the lint runs `--check`, which always exits 0.

## T-02 Add a test for this package
- Touches: `package.json` (add a `test` script), new test files.
- Done means: at least one test exercises a page or a helper in `src/`, and the script's
  real exit line is recorded from the build box.

## T-03 Make the token sync part of the build
- Touches: `package.json`, `scripts/sync-tokens.mjs`.
- Done means: the build or a documented pre-step regenerates the admin token copy, so the
  generated file cannot silently fall behind the frontend source.

## T-04 Add CI for the package
- Touches: new workflow file at the `../` repository root.
- Done means: a push runs `bun run lint`, `bun run typecheck` and `bun run build` for this
  package and a failure turns the run red. The repository's only workflows today are
  auto-label and CodeQL.

## T-05 Check the four pages against the backend contract
- Touches: `src/pages/dashboard.astro`, `src/pages/claims.astro`,
  `src/pages/submissions.astro`, `src/pages/index.astro`, `../backend/src/routes/admin.ts`.
- Done means: every field the pages read is produced by the admin route, and the pages
  handle the empty and error responses without rendering undefined.

## T-06 Give the package its own README
- Touches: new `README.md`.
- Done means: it states what the admin surface is, how to run it on the box, which
  environment variables it needs and how the token sync is meant to be used.

## 2026-10-25 audit additions

## T-07 Drop the impossible `astro check` script
- Touches: `package.json:15`.
- Done means: the `check` script is gone or replaced by `tsc --noEmit`, because `astro check`
  cannot run on TypeScript 7 (`AGENTS.md:53-55`).

## T-08 Make the frozen install pass again (DONE 2026-10-25)
- Touches: `package.json` overrides, `bun.lock`.
- Done means: `bun install --frozen-lockfile` exits 0 from a clean cache. Today it exits 1
  with "overrides in package.json changed since bun.lock was saved".
  Done 2026-10-25: overrides corrected (yaml 2, diff 9, picomatch 4, devalue 6, ajv pin
  dropped, hono/nodemailer/dompurify removed), lock regenerated on `astro@7.4.2`, frozen
  install 0, typecheck 0, lint 0, build 0 (4 pages).

## T-09 Prove the Astro 7 build stays green
- Touches: `pm/STATUS.md`.
- Done means: typecheck, lint and build (4 pages) all exit 0 on compute-mini against the
  dependency set chosen in `../docs/roadmap/FIX-PLAN-2026-10-25.md`, with the log recorded.
