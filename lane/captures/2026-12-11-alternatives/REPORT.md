# Report — Whyknot unit 26C (VM1): ALTERNATIVES b+i derived-only

Commit: `3368f400148dffbd6b4143090de9e8f7854b0e2a` on `agent/whyknot-vm1-20261211`
(brief base `31215654ffc5`; siblings advanced HEAD during the unit, this commit sits on `8de37caf07`).
Push: DISABLED, not pushed. **landed=NO** (local commit only; landing is the parent's call).

## Plan-section research (read before building)

- Derived fn: `frontend/src/lib/alternatives.ts:64-87` — `alternativeSites(sites, subject, count=3)`
  returns every other site (zero-overlap peers included, as fallback rows), sorted by
  shared-tool count desc, then same-category, then score desc, then slug
  (`alternatives.ts:80-85`), sliced to `count`. Shared tools are matched by `slugify`
  (`alternatives.ts:43-52`). So the profile block is a top-3 slice of this fn
  (`frontend/src/pages/sites/[slug].astro:73`, rendered `:218-223` via `AlternativesGraph`).
- Brief shorthand said "ranked by shared count desc then name"; the fn's actual rule is
  shared → same category → score → slug. The page reuses the fn unchanged (`derivedAlternatives`,
  `frontend/src/lib/alternatives-page.ts:62-68`) so page and profile can never disagree on order;
  the method note states the fn's real rule (`alternatives-page.ts:35-36`), pinned by test.
- Site fields the relation reads: `stack` (tools) + `category` + `score` + `slug`
  (`alternatives.ts:17-23`); `FlatSite.origin/reviewed` carry scan provenance (`lib/content.ts:29-30`).
- Scanned gate mirrored exactly: unreviewed scan = `origin==='scan' && reviewed!==true` is a
  noindex profile (`sites/[slug].astro:52,77`) and is omitted from the sitemap
  (`lib/sitemap-pages.ts:86` pre-change). `isIndexableSite` (`alternatives-page.ts:39-41`) is that rule.
- Sitemap house pattern: pure list builder (`lib/sitemap-pages.ts`), caller in
  `pages/sitemap.xml.ts` passes accessor lists. Wiring follows it: optional `alternatives`
  subjects input (`sitemap-pages.ts:40-41,117-121`), passed as `alternativesPageSubjects(sites)`
  (`sitemap.xml.ts:33`) — the same fn `getStaticPaths` builds from, so no sitemap line can
  point at a page the build skipped, and vice versa for subjects.
- Subjects decision (stated per brief): a slug gets a page iff it is indexable AND has ≥1 derived
  alternative (`alternatives-page.ts:70-72`). No derived alternative → no page (not an empty page,
  not a noindex page). Unreviewed scan → omitted entirely (its profile is noindex; an alternatives
  page for it would contradict that). Rows mirror the profile: every library peer sharing ≥1 tool
  (`alternatives-page.ts:62-68` filter), scanned rows included as on profile/facet pages.
- Reciprocity at relation level: with the ≥1 filter, the relation is symmetric (shared tools are
  symmetric), so A lists B iff B lists A — guarded both ways over the fixture library in tests.
  The old top-3 slice could not guarantee that; the full list can.
- VM2 collision check: `git cat-file -t c21905e` → `fatal: Not a valid object name c21905e`, exit 128.
  No such object on VM1; no collision with this unit's files.
- ASK/batch answer: brief's `(b+i)` answer taken as given (derived-only per-slug full lists,
  reciprocity at relation level, existing `/sites` `/categories/` `/blog` routes kept, no 308 aliases).
  No `/alternatives` index: house sitemap test only requires static lines for top-level pages
  (`lib/sitemap-pages.test.ts:104-146`), and nested per-slug pages are listed per subject.

## Built (5 files, +374/−2)

- `frontend/src/lib/alternatives-page.ts` (new): derived label + method note pinned constants
  (`:31,:35`), `isIndexableSite` (`:39`), `alternativesHref` (`:44`), title/description
  (`:48,:52`), `derivedAlternatives` full-list relation (`:62`), `alternativesPageSubjects` (`:70`).
- `frontend/src/lib/alternatives-page.test.ts` (new): ranking fixture (shared counts + tie-breaks),
  full-not-top3, ≥1 filter, reciprocity both ways, subjects/no-empty/no-unreviewed-scan rules,
  pinned label/title/description/method strings, page-source guard, sitemap wiring.
- `frontend/src/pages/alternatives/[slug].astro` (new): `getStaticPaths` from
  `alternativesPageSubjects` (`:22`), reuses `AlternativesGraph` (`:60`) and the same derived fn
  as the profile, honest derived meta (`alternativesPageTitle/Description`), CollectionPage schema,
  breadcrumbs Discover → site profile → Alternatives, page-scoped ≤600px wrap for the reused
  graph head (`<style>` block, `:74` `flex-wrap`).
- `frontend/src/lib/sitemap-pages.ts`: optional `alternatives` input + `/alternatives/<slug>` lines.
- `frontend/src/pages/sitemap.xml.ts:33`: passes `alternativesPageSubjects(sites)`.

Untouched per brief: `/sites`, `/categories/`, `/blog` routes; `AlternativesGraph.astro` and
`sites/[slug].astro` (profile block) not edited — picture NOTE discloses the pre-existing 390px
graph-head truncation visible on the untouched profile too.

## Receipts (red → green → NC)

- RED first: `bun test src/lib/alternatives-page.test.ts` → exit 1,
  `error: Cannot find module './alternatives-page'`, 0 pass / 1 fail (before lib existed).
- GREEN targeted: `bun test …alternatives-page + alternatives + sitemap-pages + seo-layer` →
  `61 pass 0 fail`, exit 0 (re-run at committed HEAD: same).
- NC ranking: temporarily reversing `derivedAlternatives` order → 13 pass / **2 fail**; restored.
- NC label: temporarily replacing the derived label with "Editor-curated alternatives…" →
  14 pass / **1 fail** (`pins the derived / closest-by-shared-tools label`); restored.
- Typecheck: `bun run typecheck` → exit 0.
- Lint: `bun run lint` → exit 0 (933 tests, 0 fail; 3 pre-existing warnings in untouched files).
  Note: an earlier run mid-flight exited 1 on a sibling WIP file
  (`src/lib/screener-receipt.ts:138` unused var, untracked sibling work) — since fixed by that lane;
  targeted oxlint on my 5 files exit 0 throughout; token guard exit 0.
- Build seeded (fixture sites.json copied over production `{}`, see NOTE): exit 0, 79 pages;
  `dist/alternatives/` = exactly field-notes, good-form, northstar-studio; sitemap had exactly
  those 3 `/alternatives/` lines; good-form page title `Good Form alternatives, closest by shared
  tools | WhyKnot`, no `noindex`, label + method note present; page rows
  [Northstar Studio, Field Notes] agree with profile block's first two rows (profile adds
  zero-overlap Arcade Atlas in its top-3). One build attempt hit a shared-dist race with a sibling
  build (`Cannot find module './chunks/server_*.mjs'`); retry exit 0.
- sites.json restored byte-identical (`cmp` clean, content `{}`), then clean build: exit 0,
  53 pages, no `dist/alternatives/`, 0 `/alternatives/` sitemap lines (no subjects in empty library).
- Backend: **NOT RUN: untouched by this unit** (frontend-only files; backend WIP in tree is a sibling's).
- Pictures: 12 PNGs in this folder (alternatives good-form + reciprocal northstar-studio +
  good-form profile; 1280/390 × light/dark), every frame verified status 200, `data-theme` matched,
  overflow 0; opened and checked (good-form 1280 light, 390 dark before/after wrap, profile 390).
  Full disclosure in `NOTE.txt` beside them.

## Verdict folder

`lane/captures/2026-12-11-alternatives/` — 12 PNGs + `NOTE.txt` + this `REPORT.md`. Not committed
(captures live outside the commit, per lane pattern); the 5 source files are commit `3368f40` above.

landed=NO
