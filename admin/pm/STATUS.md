# admin - STATUS

Last updated: 2026-10-22 by a read-only agent session (no builds, no tests, no installs, no commits).

## What this is

The WhyKnot admin dashboard: one of three packages in the `whyknot.live` monorepo at `../`
(the others are `frontend/` and `backend/`). It is an Astro 5.16.4 site with TypeScript 7 and
oxlint. It is a small surface: four pages (`src/pages/index.astro`, `dashboard.astro`,
`claims.astro`, `submissions.astro`), one layout (`src/layouts/AdminLayout.astro`), four
stylesheets (`src/styles/admin.css`, `admin-nav.css`, `submissions.css` and the generated
`tokens.css`) and one script (`scripts/sync-tokens.mjs`). Its job is the operator view of
the WhyKnot launch platform: the dashboard, the site claims and the submissions queue.

## Current state

- Git root is the monorepo at `../` (`git -C . rev-parse --show-toplevel` returns
  `.../whyknot.live`), 86 commits, latest `d2fff13` dated 2026-10-21 "chore: refresh the
  learned project preferences".
- The working tree at the monorepo root is heavily modified: 24 paths changed, including
  `docs/roadmap/STATUS.md` and `docs/roadmap/DECISIONS.md`, the frontend content JSON
  files, `frontend/src/components/HeroConstellation.astro`, `HeroKnot.astro` and
  `content.config.ts`, and the deletion of `frontend/src/content/sites/arcade-atlas.md`.
  This admin package itself is clean.
- `package.json` scripts: `dev` (`astro dev --port 4322`), `build` (`astro build`),
  `preview`, `astro`, `check` (`astro check`), `typecheck` (`tsc --noEmit`), `lint`
  (`oxlint && bun scripts/sync-tokens.mjs --check`), `tokens:check`, `tokens:sync`
  (`bun scripts/sync-tokens.mjs --write`) and `lint:fix`.
- There is no `test` script and no test file anywhere in this package.
- `scripts/sync-tokens.mjs` keeps `src/styles/tokens.css` in step with the single token
  source, `frontend/src/styles/tokens.css`. Its default mode is check-only and always
  exits 0; `--strict` is the mode that exits 1 on drift, and `--write` overwrites the
  admin copy from the frontend source.
- `.env` and `.env.example` both exist here. The `.env` is ignored by
  `admin/.gitignore:15` (`.env`).
- The monorepo CI is two workflows: `.github/workflows/auto-label.yml` and
  `.github/workflows/codeql.yml`. There is no build, test or lint workflow for any of the
  three packages.
- `AGENTS.md` states that the sync script "excludes `pm/`, `.env*`, build output and
  `.git`" when syncing the Mac to the box.
- The monorepo keeps its books at `../docs/roadmap/` (`STATUS.md`, `DECISIONS.md`,
  `CONSTRAINTS.md`, `phases/`, `features/`). This package had no `pm/` books; this set is
  the package-level set.

## What is unfinished

- There is no test for this package. The four pages and the token sync are unchecked.
- The token drift check can never fail the lint gate: `sync-tokens.mjs` in its default and
  `--check` modes always exits 0, and `AGENTS.md` names `--check` as the lint command.
- The token sync is a manual step. The admin copy of `tokens.css` is regenerated only when
  someone runs `--write`, and the file header says to edit the frontend file first.
- No CI builds or lints this package. The only workflows in the repository are auto-label
  and CodeQL.

Next: switch the lint gate to `bun scripts/sync-tokens.mjs --strict`, so token drift between `admin/src/styles/tokens.css` and `frontend/src/styles/tokens.css` fails the lint instead of printing a warning.
