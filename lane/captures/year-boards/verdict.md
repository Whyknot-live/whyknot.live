# Screen audit verdict — GOAL-15 year archive boards + pager

- Production sha pictures rendered from: `ac78d9c31b2393875c353888168062d12eeebec4`
- Base note: Pictures rendered from this sha (scratch fixture catalogue: live launches in 2024, 2025, 2026; scheduled-only 2026/2028 rows; bounded by the designed-empty next year 2027). Fixture names say "Fixture" — item 9 below is FAIL-by-construction and disclosed, never dressed as real data.
- Pictures (all 1140 wide, opened by the builder): `year-2026-1140-light.png`, `year-2026-1140-dark.png`, `year-2025-1140-light.png`, `year-2025-1140-dark.png`, `year-2027-empty-1140-light.png`, `year-2027-empty-1140-dark.png`, `week-archive-2026w46-1140-light.png`, `week-archive-2026w46-1140-dark.png` (week frame = regression evidence; no nav component was touched).
- Bar: `~/work/books/_shared/screen-audit-bar.md` items 1–12, scoped to this unit. Verdicts compiled 2026-12-12 by opening every picture.

1. **Real screen, never a loose component kit** — **PASS**: Real pages (`/launches/years/2026`, `/2025`, `/2027`, `/launches/week/2026-W46`) in full chrome.
2. **Structure/coherence, no duplicate badges** — **PASS**: Year pages carry no tab bar by design (NON_BOARD archive, the winners/[week] shape) so no tab can lie about being current; ranked rows 1–6 sequential on 2026 with no winner claim; week regression frame still shows one current tab (This week) and its winner line.
3. **Breathing space, 8pt grid** — **FAIL (inherited)**: single-row 2025 and empty 2027 frames leave a large dead band between the pager and the footer. This is the shared Layout section spacing every archive page has (the week-archive verdict item 3 failed the same way); this unit adds no spacing of its own and does not fix the inherited one.
4. **One palette (DESIGN.md colours)** — **PASS**: Existing tokens only, both themes.
5. **Surfaces: hairline + faint shadow** — **PASS**: Hairline row cards only, identical to the week archive.
6. **Dark mode intended, contrast ≥4.5:1** — **PASS (visual legibility)**: Dark frames legible end-to-end, no light slab; token-pair contrast computation NOT RUN in this unit.
7. **Text never truncates important names** — **PASS**: Row names/taglines wrap in full; eyebrow year + 1 Jan – 31 Dec range complete.
8. **Nothing hides behind fixed bars** — **PASS**: Pager and method note sit in normal flow below rows, not cut by bars (the cookie notice is pre-existing chrome in every frame).
9. **Real data, no test copy** — **FAIL-by-construction, disclosed**: Fixture launches by design ("Fixture Tie Charlie", "Fixture Maker", seeded taglines visible in every picture). The real catalogue is merged at build (`content.ts` getFlatLaunches); the clean build at this sha generates only the designed-empty 2027 page.
10. **States: empty/loading/error/success designed** — **PASS for reachable states**: Populated (2026, 2025) and designed-empty (2027 "Nothing scheduled yet" + Submit a launch) pictured in both themes. Loading/error are not reachable states of a static archive page — NA, not claimed.
11. **Motion ~350ms, reduced-motion static** — **NA**: No motion added by this unit.
12. **Clutter: every element earns its place** — **PASS**: Eyebrow range, ranked rows, method note with methodology + winners links, and the prev/next pager each earn their place; no competing element added.

## What the pictures prove beyond the bar

- Calendar-year split at the ISO boundary: the 2025 page's only row is the launch published 2025-12-31 (ISO week 2026-W01), and the 2026-01-01 launch sits on the 2026 page at rank 5 — grouping is by calendar year, pinned in `year-archive.test.ts`.
- Velocity tie order on 2026: ranks 1–3 are the equal-velocity trio ordered Charlie (10 votes) → Alpha → Bravo (slug asc), matching the week-archive rule.
- Scheduled rows never appear: neither the scheduled 2026 row nor the scheduled-only 2028 year has a row or a page (2028 is not generated at all).
- Week regression frame: tabs, counts, winner line and W01/W51 pager unchanged in shape.
