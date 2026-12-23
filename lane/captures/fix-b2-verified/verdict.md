# AUDIT-1213 B2 — lapsed verification listed/ranked as verified — capture verdict

SKILL USED: systematic-debugging — root cause: `applyVerifiedClaims` sets `verified: true` for every approved claim including recheck-lapsed ones (`frontend/src/lib/claim-merge.ts`, now lines 224/238 in this tree; `verified: true` beside `verifyState: claim.badgeState`), while the badge reads `verifyState`. Surfaces filtering/ranking/pitching on the boolean alone therefore called expired/stale profiles verified. Badge derivation itself untouched.
SKILL USED: test-driven-development — `frontend/src/lib/verify-surfaces.test.ts` written first: RED 0 pass / 1 fail / 1 error (helpers absent), then GREEN 19 pass; existing badge pins (`verify-badge-dates`, `claim-merge`, `discover`, `sponsored-separation`) stay green in the full lint run (1210 pass).
SKILL USED: ponytail — one shared derivation in `claim-merge.ts` (`effectiveVerifyState` mirrors the badge fallback exactly; `isCurrentlyVerified`, `isLapsedVerification`, `rankByScoreTrustFirst`) reused by every fixed surface; no new module, no badge-semantics change, no backend change. Declined: changing `verified` boolean at the setter (would rewrite claim-merge/content semantics product-wide), and touching browse grids whose cards already carry accurate badges (named in the receipt).
SKILL USED: visual-proof-delivery — real seeded build (stub store API, labelled fixtures below) served statically; all 8 frames opened by the builder; DOM probes beside the frames (`dom-probe.json`), including post-client-sort discover order.
SKILL USED: build-boxes — all compute on this box (`devin-box`, VM3 slot; no builds on the Mac).
SKILL USED: not-done-until-verified — RED/GREEN + gate exit lines at exact sha `1f321e8c47c6ddc57bf87bf192220c07a61f4237` (typecheck 0, lint 0 with 1210 pass, unseeded build 0 / 55 pages) + pictured frames + clean worktree. Independent judge review pending (no self-review).

## What changed (code sha `1f321e8` = `b1ca0a0` + test-typing fix)

| Surface | Choice | Fix |
| --- | --- | --- |
| `/verified` (BLOCKER) | **exclude** | Filter on `isCurrentlyVerified(site)` — only effective `verified` profiles listed; expired/stale/failed excluded. |
| `/trending` (SCR-09) | **demote + annotate** | `rankByScoreTrustFirst` (lapsed after current, score inside groups, name tiebreak kept); intro now says "ranked by score with current verification first"; method note states the rule. |
| `/discover` (SCR-02) | **demote + annotate** | Loader demotes before the cap slice; cards carry `data-lapsed` and the client re-sort keeps lapsed behind current in every sort; method note states it. |
| `/makers` (SCR-19) | **soften pitch copy** | Intro no longer claims "with their domains verified" — now "Each profile shows its current domain-verification state." Cards/list unchanged (alphabetical, per-card badges already accurate). |
| Home picks + trending rail | **demote** | Same helper: an expired 90+ row no longer takes the feature slot, and the badgeless rail ranks current rows first. Same contradiction class as trending, found in the sweep. |
| `/badges` verified-badge offer | **exclude lapsed** | Offer only when `isCurrentlyVerified` (site and example paths) — an expired site is no longer offered a "Verified badge". |
| `llms-full.txt` verification line | **report effective state** | `verified domain ownership` only for effective `verified`; otherwise the state word (expired/stale/…). |
| Hero constellation | **count effective only** | HUD count and teal payload use `isCurrentlyVerified`; `MapSite` gains optional `verifyState`. |

Untouched by design: badge derivation everywhere (`SiteCard.astro:55` and peers already prefer `verifyState`); `report.md.ts` (editorial-only data, `domainClaimState` never expires); `sites/[slug]` provenance `SourceLine` (historical source label beside an accurate badge, not a verified claim); full-library browse grids (`/sites`, `/new`, `/rising`, collections, similar) where every card carries its badge.

## Real run (seeded build, labelled fixtures)

Seed: stub store API (temporary, not committed) serving claims + site rows through the production merge path — **B2 Expired Fixture** (score 96, expired claim), **B2 Stale Fixture** (97, stale), **B2 Verified Fixture** (82, verified), **B2 Plain Fixture** (74, no claim); maker handles B2Expired/B2Stale/B2Verified sort expired-first on /makers (SCR-19 shape). Pre-fix order would have been stale 97 → expired 96 → verified 82 → plain 74 on ranked surfaces, and /verified would have listed expired+stale+verified.

- `verified-1140-light/dark.png` (builder-opened): directory lists **only** "B2 Verified Fixture" with a Verified · 2026-12-01 chip. DOM probe: cards `["B2 Verified Fixture"]` both themes.
- `trending-1140-light/dark.png`: order 01 Verified 82 · 02 Plain 74 · 03 Stale 97 · 04 Expired 96 — lapsed rows demoted below current rows despite higher scores, badges accurate, method note + intro state the rule. DOM probe rows match in both themes.
- `discover-1140-light/dark.png`: painted order (after the client re-sort settles) Verified → Plain → Stale → Expired, `data-lapsed` 0/0/1/1; note under the grid states the rule.
- `makers-1140-light/dark.png`: intro reads "Each profile shows its current domain-verification state." over B2Expired (Expired · 2026-01-01), B2Stale, B2Verified cards — claim and listing no longer contradict. (DOM probe `description` field captured a footer paragraph; the intro evidence is `headerText` in `dom-probe.json` plus the frames.)
- Gates at `1f321e8`: `bun run typecheck` exit 0; `bun run lint` exit 0 (oxlint + check-tokens + 1210 tests pass / 0 fail across 77 files); unseeded `bun run build` exit 0 (55 pages). Backend/admin untouched — NOT RUN, named.

## NOT RUN

Live production verification (production serves the old build until landing + deploy); backend/admin gates (untouched); 390px frames (rows/cards are width-independent existing components; pictured at 1140 both themes per brief); discover non-default sorts pictured (client-sort demotion proved by DOM probe + source pin, default sort pictured); home picks/rail, /badges, llms-full and hero surfaces pictured (source-pinned + covered by the seeded build's dist output; not in the brief's capture list). Independent judge review pending.

Pending on you: nothing in this unit.
Next for me: independent judge review of `1f321e8`; land on its receipt.
