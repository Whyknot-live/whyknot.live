# frontend - STATUS

Last updated: 2026-10-22 by a read-only agent session (no builds, no tests, no installs, no commits).

## What this is

The WhyKnot public site: one of three packages in the `whyknot.live` monorepo at `../` (the
others are `admin/` and `backend/`). It is an Astro 5.16.4 site with React 19.3 islands
(`@astrojs/react`), Pagefind for search, DOMPurify for sanitising, `three` for the
constellation hero and TypeScript 7. It is the largest surface in the repository: 168 files
under `src/`, 40 entries under `src/pages/` (the launch library with launches, rising,
discover, sites, collections, topics, industries, editors-picks, categories, verified,
badges, trends, stack, plus the maker, submit, sponsor, search, intent, newsletter,
pricing, legal, contact and account pages). All styles are centralised in
`src/styles/global.css`, which imports the tokens and the component styles.

## Current state

- Git root is the monorepo at `../` (`git -C . rev-parse --show-toplevel` returns
  `.../whyknot.live`), 86 commits, latest `d2fff13` dated 2026-10-21 "chore: refresh the
  learned project preferences".
- The working tree at the monorepo root is heavily modified: 24 paths changed, including
  `frontend/src/content/sites.json`, `launches.json`, `makers.json`, `collections.json`,
  `newsletter.json` and `topics.json`, `frontend/src/lib/content.ts`,
  `frontend/src/pages/index.astro`, `discover/index.astro`, `launches/rising.astro`,
  `collections/index.astro`, `badges.astro`, `design-system.astro`,
  `legal/methodology.astro`, `new/index.astro`, `sites/[slug]/report.md.ts`, the two hero
  components and `content.config.ts`, plus the deletion of
  `frontend/src/content/sites/arcade-atlas.md`. The monorepo `docs/roadmap/STATUS.md` and
  `docs/roadmap/DECISIONS.md` are also modified.
- `package.json` scripts: `dev` (`astro dev`), `start` (`astro preview`), `build`
  (`astro build`), `build:production`, `preview`, `typecheck` (`tsc --noEmit`), `lint`
  (`oxlint && bun scripts/check-tokens.mjs`), `lint:fix`, `lint:type-aware` and `analyze`
  (`astro build --verbose`).
- There is no `test` script, but four test files exist under `src/lib/`:
  `domain-claim.test.ts`, `embed-badges.test.ts`, `launch-events.test.ts` and
  `maker-session.test.ts`. They exist but nothing in `package.json` runs them.
- `scripts/check-tokens.mjs` guards the single-source token architecture. It fails if any
  stylesheet other than `tokens.css` redefines the brand foundation at `:root`, and it
  runs in WARN mode by default: `const WARN_ONLY = true;` at line 67 and line 144 only
  counts a failure when `WARN_ONLY` is false. The three warning classes are raw hex
  colors, backdrop-filter outside the overlay files, and font-family values outside the
  Bebas Neue / Outfit / Caveat / system mono stack.
- `scripts/promote-launches.mjs` sits next to `scripts/fixtures/`, which holds 10 JSON
  fixtures (approved-mixed, bad-pagination, empty-page, infinite-pagination,
  invalid-submissions, long-story, maker-handle-at, maker-handle-invalid, no-pagination,
  pagination-2page).
- `.env` and `.env.example` both exist. The `.env` is ignored by the monorepo
  `.gitignore:30`.
- The `.astro/` directory holds a full build output (compiled pages, chunks, the search
  index, `robots.txt`, `_headers`, `_redirects`). It is gitignored by `.gitignore:41`.
- The monorepo CI is two workflows: `auto-label.yml` and `codeql.yml`. No build, lint or
  test workflow exists for any package.
- The monorepo keeps its books at `../docs/roadmap/`. This package had no `pm/` books; this
  set is the package-level set.

## What is unfinished

- Four test files exist under `src/lib/` and nothing runs them: there is no `test` script
  in `package.json`.
- The token guard runs in WARN mode, so the three warning classes it detects cannot fail
  the lint gate today.
- The `README.md` is the stock Astro template README. It still says "Base Astro project"
  and tells the reader to run `bun install` and `bun run dev`, while the project uses Bun
  and is a full product site.
- The build output sits in the working tree on the Mac under `.astro/`.
- The monorepo `docs/roadmap/STATUS.md` records that the placeholder content was removed
  and the library now shows honest empty states, and that the live site still serves the
  placeholder build because nothing is committed or deployed. That deployment gap is
  outside this package but is what the next session inherits.

Next: add a `test` script that runs the four existing test files under `src/lib/`, so `domain-claim`, `embed-badges`, `launch-events` and `maker-session` are actually checked.
