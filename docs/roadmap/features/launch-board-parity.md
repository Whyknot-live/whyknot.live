# 15 — Launch-board parity with ProductsBoost (P1)

Goal: make the launch board a real weekly rank with counts, winners and live-feeling motion, on
whyknot's own tokens. The reference is productsboost.com (fetched live 2026-11-14); its mechanics and
flows are the spec, its look is not — whyknot tokens, fonts and copy voice stay.

## Constraints honored
C3 (sponsored never a ranking input), C5 (this file is its live-source research), honesty law (no fake
numbers), 2026-10-25 decision (no analytics or advertising before launch).

## Research done with live sources (2026-11-14)
- [x] Board anatomy: weekly board ranked by upvotes, week query-param archive
      (`?year=2026&week=45`), 15 free spots per week, Boost rows above standard (productsboost.com,
      /pricing).
- [x] Product page facts block: launch week + date range, current rank ("#1 of 15"), upvotes count,
      maker name; "More from week N" strip with counts; embed-badge CTA with badge HTML snippet
      (productsboost.com/p/toolghar, /p/iris).
- [x] Winners: "Hall of fame: top products of every finished week", honest empty state
      ("No finished weeks yet. Winners show up here every Monday.") (productsboost.com/leaderboard).
- [x] Money ladder: Free launch $0 / Boost $4.99 one-time (gold badge, highlighted row, above
      standard) / Featured banner $29 per week, one slot / right sidebar $9 per week, four slots,
      availability counters ("1 open this week") (productsboost.com/pricing, /sponsor).
- [x] Trust surfaces: full refund policy with a merchant of record (Creem), 14-day EU/UK withdrawal
      handling, outage make-up week (productsboost.com/refunds).
- [x] Growth mechanics: free unlock requires "upvote 3 launches or add our badge"; badge on homepage
      keeps the product link dofollow (productsboost.com/pricing, /p/toolghar).
- [ ] Their motion internals (class/CSS level) — extractor strips styles; screenshots are a metered
      browser run, deferred to the build pass (owner's call on the wallet).

## Build spec (whyknot files)
- Board weeks: `frontend/src/pages/launches/week.astro` exists; add prev/next week pager + current
  week default; surface in nav.
- Winners: `frontend/src/pages/launches/winners/index.astro` and `winners/[week].astro` exist; add
  nav/footer link, winner badge on LaunchCard, weekly winner selection from `lib/launch-events.ts`.
- Counts on cards: upvote/backing count from the existing backing events (no invented numbers; zero
  renders as an honest 0); mirror the week rank next to the count.
- Site and launch pages: add launch-week / rank / upvotes / maker facts row to
  `frontend/src/pages/sites/[slug].astro` and `launches/[slug].astro` (provenance lines stay,
  per SourceLine.astro).
- Availability counters: sponsor page (`frontend/src/pages/sponsor/`) renders live slot counts from
  the existing availability API (`backend/src/routes/slots.ts`, `sponsor.ts`); capacity stays 1/day
  Boost, 1/issue newsletter.
- Dashboard (maker analytics) and stats-hub: feature 12 stays parked unless the owner moves parity
  scope; pricing copy must not sell unbuilt pieces (see open questions).
- Motion: count-up on rank/vote deltas ~100 ms; row/panel transitions 200-300 ms ease-out; bespoke
  shimmer skeletons mirroring real card dims (no stock spinners); every beat has a
  reduced-motion/instant fallback; no continuous marquee.
- Copy: Nolan-minimalist voice throughout; nothing copied from the reference site's wording.

## Metrics
- Launches per week, upvotes per launch, week-page entrances, winners-page entrances, sponsor-slot
  fills.

## Acceptance
- [ ] Week view, winners and search reachable from site chrome.
- [ ] Every count on screen traces to a recorded event; zero states render honestly.
- [ ] Sponsored labels untouched and outside ranking inputs (C3 spot-check in tests).
- [ ] Gates green on the box for the touched package before any merge; deploy only on the owner's
      line.

## Open questions (owner)
- Analytics: visitor counters need an analytics decision (2026-10-25: none before launch), or use
  first-party event counts only.
- Badge-unlock ("upvote 3 or embed our badge" to unlock launch spots): adopt, soften, or drop.
- Dofollow on embed badges (their core SEO perk): keep link nofollow (default), or owner accepts the
  Google paid-link exposure and grants dofollow.
- Free-spot scarcity (15 spots/week in the reference) versus free submission with screening.
