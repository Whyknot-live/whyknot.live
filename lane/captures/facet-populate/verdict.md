# FACET-PAGES pick B (data-populate) — builder verdict (2026-12-13)

Builder session `ses_d92d10657ffeo2OY0iMYrwK2dF` (VM3/devin-box, Ember 1.1 Max).
Independent judge after — no self-review. Fix rounds max 3.

- Code commit: `ac91a9e5f6dc20d48f6d0653e3eac030798a0ddf` on
  `agent/whyknot-facet-populate` (base `2340dd6f6d68b15a984ddbd8aab9aa02f6bfd8d0`).
  Nothing merged, pushed or fast-forwarded. Backend untouched.
- **Honest headline: no facet field is derivable from today's evidenced data, so no
  checked-in data was populated and production facet instances stay zero.** What was
  built is the carry seam the pick needs when editorial data states the fields, proved
  with labelled fixture builds (below) — never presented as prod data.

## Research trace — how launch/site data reaches facet pages today

- Facet instances derive only from **site** rows: `facets.ts:37-45` (`facetPaths` →
  `facetTerms`/`sitesForFacet` over `getFlatSites()`), routes
  `industries/[slug].astro:8-11`, `intent/[slug].astro:8-11`, `styles/[slug].astro:8-11`
  via `FacetPage.astro:30-39`. SCR-07 derives from the checked-in collections
  collection: `collections/[slug].astro:11-19` over `getFlatCollections()`
  (`content.ts:185-190`).
- Checked-in path: `sites` collection loads `src/content/sites.json`
  (`content.config.ts:101`) whose schema already carries optional
  `intent`/`industry`/`style` (`:29-31`); curated rows flow through
  `content.ts:104-115` (`...entry.data`). At HEAD `sites.json`, `launches.json`,
  `collections.json`, `makers.json` are all `{}`.
- Promote pipeline: `frontend/scripts/promote-launches.mjs` appends **launches**, not
  sites — it validates submission fields `slug/name/tagline/makerHandle/slotDate/url/story`
  (`:253-284`), builds entries (`:325-349`), and writes only its `--file` launches target
  (`:463-497`). `launchSchema` (`content.config.ts:42-79`) has no facet fields and no
  facet page consumes launches, so promote has no honest facet output to add.
- Store path: `GET /api/sites` rows merge in `site-merge.ts` (see seam below); the
  backend whitelist still sends no facet fields (`backend/src/utils/sites.ts:230-298`,
  M7-proved live) — untouched per ruling B.
- Sitemap: `sitemap.xml.ts` listed categories/stacks/topics/collections but **no**
  industries/intent/styles lines even when instances build — fixed by the seam below.

## Per-field derivability verdicts (decision-loop)

Sources checked for every field: checked-in files (all `{}` except `topics.json` and
the orphan fixture `content/sites/arcade-atlas.md`, which no loader reads —
`content.config.ts:101` loads `sites.json`), submission schema
(`backend/src/routes/submit.ts:32-39`: url/name/tagline/topics/makerHandle/story),
site schema (`content.config.ts:5-40`), and the facet copy (`facets.ts:60-95`).

| Field | Verdict | Why (no evidenced source states it) |
|---|---|---|
| `intent` | **NOT derivable — left absent** | `category` is its own taxonomy with its own route/copy (`facets.ts:48-59`); `type` states format ("Experience" `arcade-atlas.md:5`, "Website" is scanner-assigned `site-merge.ts:16-19`); `stack` states technology; submission `topics` are free maker tags (`submit.ts:24-36`) with no intent vocabulary or mapping anywhere in the repo. Intent copy is "Websites for {v}" (`facets.ts:65`) — no field says what a site is *for*. |
| `industry` | **NOT derivable — left absent** | Same sources. `category` ≠ industry and no repo rule maps category/topics→industry; `topics.json` entries already own `/topics` pages (`facets.ts:124-135`). Deriving industry from either would duplicate an existing taxonomy under a false name. |
| `style` | **NOT derivable — left absent** | No field describes visual style. `accent` is a card-colour enum (`content.config.ts:11`), `stack` is technology, `type` is format. Nothing states "Minimal"/"Bold"/etc. |
| SCR-07 collection | **NOT derivable — left absent** | `collections.json` is `{}`; a collection needs editorial name/description/`siteSlugs`. Inventing one (or repurposing `topics.json` rows that already have pages) would be fabricated curation. |

Mapping any of these by invention (e.g. category→industry, type→intent,
first-topic→industry) was considered and rejected: it would publish classifications
no source states. When an editor states a facet on a checked-in site row, the paths
below build its instance today.

## What was built (smallest seam, backend untouched)

1. **FE merge carry** — `frontend/src/lib/site-merge.ts`: `ApiSiteRow`
   `intent`/`industry`/`style` (`:50-52`), `PublicSite` string|null (`:72-74`),
   `SiteLike` optional (`:101-103`), `parseSiteRow` via the existing `text()` helper
   (`:161-163` — trimmed strings kept, non-string/blank garbage → null, row never
   dropped for a garbage facet), `siteFromRow` carries (`:195-197`), matched-site
   merge keeps the editorial value and fills a missing one (`:241-243`, mirroring
   `category`/`screenshot`). Header comment names that the backend sends none today.
2. **Sitemap seam** — `sitemap-pages.ts:43-45,126-136` (optional
   `industries`/`intents`/`styles` term lists, mirroring the `alternatives` pattern)
   and `sitemap.xml.ts:34-36` passing `facetTerms(sites, …)`. Empty data → no lines.
3. **Promote pipeline — no code change, preservation proved.** Declined extending
   `buildEntry` to copy facet fields: submissions carry none to copy, and adding the
   fields to `launchSchema` would be typed dead data with no consumer. The existing
   guarantees are the seam: promote never overwrites an existing entry
   (`promote-launches.mjs:428-430` same-product skip, `:351-353` append-only) and
   writes only its launches `--file` target, so hand-edited checked-in data
   (`sites.json` included) survives every run. Proof (scratch fixture server +
   scratch copy, this run): run 1 promoted 2 + skipped context-canvas with its
   hand-edited field intact; run 2 reported "0 changes … untouched", byte-identical
   SHA-256 `4ff540a3…`; `sites.json` SHA-256 unchanged across both runs.

## Tests (RED → GREEN)

- RED first: new pins in `site-merge.test.ts` (carry / absent→null / garbage→null /
  store-only page shape / editorial-wins-fill-missing) and `sitemap-pages.test.ts`
  (facet terms → `/industries|intent|styles/<slug>` lines) — **7 fail, 34 pass, exit 1**.
- GREEN targeted: **41 pass / 0 fail, exit 0**. Existing category/topic/stack pins in
  both files unchanged and green inside the full lint below.

## Captures — three labelled builds (every frame opened by the builder)

Harness: real frontend builds served by a scratch static server, Playwright
1140×900, theme via the product's own `localStorage theme` key (probe-verified),
0 pageerrors on every frame. Probes: `probe.json` (DOM per frame),
`probe-buildA-real.json`, `probe-buildB-seeded-checkedin.json`,
`probe-buildC-stubapi.json`.

- **Build A — real checked-in data (empty-build proof): exit 0, 55 pages.**
  No `dist/industries|intent|styles` directories; `dist/collections/` index-only;
  sitemap 40 URLs with industries/intent/styles/categories/stack = **0**. This is
  the honest current-data result: zero instances, no crash.
- **Build B — seeded checked-in fixture (labelled, reverted, never committed as
  data): exit 0, 62 pages.** One fixture site (`facet-fixture.example`, facets
  portfolio/SaaS/Minimal stated in its own tagline as a fixture) + one fixture
  collection were written to `sites.json`/`collections.json` for this build only,
  then both files were restored to `{}`. Frames (light+dark, all opened):
  `scr07-collection-{light,dark}.png` — "Facet Fixture Collection", 1 site card;
  `scr15-industry-{light,dark}.png` — "SaaS websites" (SCR-15), 1 card;
  `scr16-intent-{light,dark}.png` — "Websites for portfolio" (SCR-16), 1 card;
  `scr18-style-{light,dark}.png` — "Minimal design" (SCR-18), 1 card.
  Sitemap: 47 URLs (delta +7 = site + collection + category + stack + 3 facets);
  facet counts industries/intent/styles = 1/1/1.
- **Build C — stub-API transport fixture (labelled; proves the new merge seam in a
  real build): exit 0, 61 pages.** A scratch server answered `GET /api/sites` with
  one row carrying the same three facets (`reviewed:true`); the real FE merge built
  `dist/industries/saas`, `dist/intent/portfolio`, `dist/styles/minimal` and the
  sitemap lists all three (46 URLs, facet 1/1/1, collections detail 0). No frames
  claimed from C; the production backend sends no facets, so C proves mechanism
  only — exactly the labelling M7 used for its seeded builds.
- Category/topic/stack unchanged: Build A/B/C category+stack behaviour matches
  HEAD (A: none, empty data; B/C: one each from the fixture row); topics come from
  `topics.json` untouched; existing pins green in lint.

## Gates (VM3, code sha `ac91a9e`)

- `bun install --frozen-lockfile` exit 0 (223 packages).
- `bun run typecheck` exit 0. `bun run lint` exit 0 — **1316 pass / 0 fail, 84 files**
  (oxlint + tokens + full bun test).
- Builds: A exit 0 (55pp), B exit 0 (62pp), C exit 0 (61pp).
- Backend/admin gates: **NOT RUN** — untouched tree (no backend file in the diff).

## NOT RUN

- Production facet instances: NOT RUN / still zero — backend whitelist sends no
  facets (ruling B forbids changing it) and no checked-in row states any field.
  First honest population needs an editor stating facet values on checked-in site
  rows (or a future backend-carry pick); the seam then builds + lists them.
- Live-prod captures/sitemap beyond M7's read: NOT RUN (prod API timed out on
  read this run; no claim made from it).
- 390px frames: NOT RUN (1140 pattern).
- Independent judge review: NOT RUN (separate session by brief).

Cleanup: stub/fixture/static servers stopped (ports 18123/18751 verified free),
fixture `sites.json`/`collections.json` restored to `{}`, `dist/` removed,
scratch under `/tmp/opencode/facet-populate/` left outside the repo.

Pending on you: nothing approval-gated in this unit.
Next for me: independent judge review of `ac91a9e` + captures commit.
