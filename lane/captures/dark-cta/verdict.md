# Dark CTA contrast — capture verdict (12-item, scoped to .btn surfaces)

SKILL USED: decision-loop — research step: pill-disabled carry-out (`pill-disabled-review-2026-12-12.md` §3: white on accent-400 = 2.16:1 ceiling) + contrast receipt tables read; pick made from browser probe evidence per variant, not from token assumptions.
SKILL USED: test-driven-development — tests step: dark-CTA pins added to `contrast-tokens.test.ts` and run RED (2 fail: primary rest 2.16, ghost hover 4.30) before the token edits; GREEN 11/0 after.
SKILL USED: ponytail — build step: one scoped dark token line (`--btn-primary-fg`) + one ghost-hover alpha (40%→28%) in the existing dark button block; mirror synced by the generator; no page edits.
SKILL USED: visual-proof-delivery — pictures step: real built sponsor + launch pages at 1140, dark frames plus light regression, every PNG opened before captioning; computed-style probe JSON before/after in this folder.
SKILL USED: screen-audit — audit step: this verdict scoped to .btn surfaces across sponsor/launch/homepage/design-system as rendered; measured remainders named, not hidden.
SKILL USED: build-boxes — grade step: frontend+admin gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at the exact sha + these captures + receipt; independent review and lane landing remain NOT RUN.

Code: the dark-CTA fix on `agent/whyknot-dark-cta` (parent `c2aa2ae…`); this captures commit
is the follow-up; it changes no code.
Pictures (all opened by the builder before captioning): `sponsor-cta-1140-dark.png`,
`launch-cta-1140-dark.png`, `sponsor-cta-1140-light.png`, plus `probe-before.json` /
`probe-after.json`.

Harness, disclosed: clean built frontend dist served on 127.0.0.1:8797 (checkout closed, as
deployed — sponsor submit is the disabled “Checkout opens at launch” button; its enabled
pair is measured on the nav/launch CTAs with identical classes). No stub API was needed for
the frontend pages; no fixture content was created. Effective backgrounds composited
in-page from ancestor rgba/gradient/color-mix layers (parser handles `color(srgb …)`);
hover measured per element after a real mouse move.

## Probe table (browser computed, before → after) — sponsor + launch pages

| Variant × theme | Before (rest / hover) | After (rest / hover) |
|---|---|---|
| `.btn` primary, dark | 2.16 / 1.56 (white on accent-400 / accent-200) | **5.52 / 7.64** (accent-800 on same fills) |
| `.btn` primary, light | 9.22 / 5.52 | 9.22 / 5.52 (unchanged) |
| `.btn-ghost` (cookie), dark | 5.94 / 4.05 | 5.94 / **5.50** |
| `.btn-ghost`, light | 7.89 / 7.19 | unchanged |
| `.btn-outline`, dark (sponsor) | 11.66 / 11.66 | unchanged |
| `.btn-outline`, light | 8.19 | unchanged |
| Disabled sponsor submit, dark | 2.16 pair at opacity .85 | 5.52 pair at .85 (disabled practique exemption; pair itself now passes) |

Measured but **not touched** (outside the carry-out pair, named honestly): `.btn-secondary`
is not rendered on sponsor/launch clean builds (homepage/404/screener only; dark rest there
11.18 passes, hover not engaged in probe — token-calc white-on-blue-300 ≈2.94 recorded as
NOT RUN remainder, not a silent pass); homepage hero ghost “See the bar” dark rest 3.94 on
its gradient (page-specific surface, out of this unit’s pages); design-system catalogue
swatches/status buttons measure oddly in light (catalogue-only, untouched).

## The 12 items (scoped)

1. **Real screen — PASS with disclosure.** Real built sponsor/launch pages; checkout closed as deployed.
2. **Structure/coherence — PASS.** Colour-only change; layout untouched. Dark CTA text now reads as dark-on-bright, matching the light pairing pattern.
3. **Breathing space — PASS.** Unchanged.
4. **One palette — PASS.** Existing tokens only (`--color-accent-800` text step, ghost alpha); token guard green.
5. **Surfaces — PASS.** Button fills unchanged in dark (vibrant accent-400/200 kept); only the text step changed.
6. **Dark mode — PASS for this slice.** Every dark .btn pair rendered on sponsor/launch re-measured ≥4.5 after (above); light pairs byte-identical numbers before/after.
7. **Text truncation — PASS.** No label/layout change.
8. **Fixed bars — PARTIAL (pre-existing framing).** Storage banner under the fixed nav pill in launch frames (fresh-profile site chrome, untouched); CTA surfaces themselves fully clear.
9. **Real data — FAIL by construction, disclosed.** Static built pages, no fixture content; the dark CTA pair is proven by computed probe + source guard, not by a placed order.
10. **States — PARTIAL.** Pictured: dark primary CTA (sponsor submit scrolled + launch submit), light regression submit. Hover measured by probe per element (not pictured as a set); focus-visible shares the hover colours by CSS construction (guard-pinned pairs).
11. **Motion — PASS by unchanged.** No animation touched.
12. **Clutter — PASS.** Nothing added; one token line + one alpha value in the dark block, mirrored to admin by generator.
