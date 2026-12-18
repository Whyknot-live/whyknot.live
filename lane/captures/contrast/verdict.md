# Contrast family (J-2/J-5/J-15) — capture verdict (12-item, scoped to touched surfaces)

SKILL USED: decision-loop — research step: judge rows J-2/J-5/J-15 (`TASKS.md:1325,1328,1343`) read at source; token chains traced before browser probe; J-5/J-15 judge token assumptions tested, not adopted blindly.
SKILL USED: test-driven-development — tests step: `contrast-tokens.test.ts` written and run RED (5 pass / 2 fail, the two J-2 light pairs at 1.55:1) before the CSS edits; GREEN 7/0 after.
SKILL USED: ponytail — build step: light-scoped `accent-600` overrides in the two owned CSS files only; no new token, no dark change, no sponsor page edit.
SKILL USED: visual-proof-delivery — pictures step: real built frontend + admin at 1140, light/dark probe frames opened before captioning; computed-style probe JSON before/after in this folder.
SKILL USED: screen-audit — audit step: this verdict scoped to the touched surfaces (nav pill, admin queue headers/links, sponsor inline links); honest refutations named.
SKILL USED: build-boxes — grade step: all gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at the exact sha + these captures + receipt; independent review and lane landing remain NOT RUN.

Code commit: the contrast fix on `agent/whyknot-contrast` (parent `b927fe4…`); this captures
commit is the follow-up; it changes no code.
Pictures (all opened by the builder before captioning): `launch-nav-pill-1140-light.png`,
`admin-comments-1140-light.png`, `admin-comments-1140-dark.png`, `sponsor-1140-dark.png`,
`sponsor-links-1140-dark.png`, plus `probe-before.json` / `probe-after.json`.

Harness, disclosed: clean built dists served on 127.0.0.1:8797 (frontend) / :8798 (admin)
with the scratch admin stub API on :9000 (prior units’ stub, stateful hide/restore not
exercised here — queue reads only). Sponsor page captured read-only; no sponsor file edited.
Effective backgrounds in the probe are composited in-page from ancestor rgba/gradient
layers over the page bg, then WCAG luminance applied — the same method before and after.

## Probe table (browser computed colour + composited effective bg, WCAG ratio)

| Element | Before | After | Rule |
|---|---|---|---|
| Nav active pill, light | rgb(47,221,204) on rgb(229,248,247) = **1.55** | rgb(18,113,103) = **5.34** | J-2 fixed |
| Nav hover, light | rgb(47,221,204) on rgb(225,247,245) = **1.53** | rgb(18,113,103) = **5.26** | J-2 fixed (same rule family) |
| Admin th headers, light | rgb(47,221,204) on rgb(229,248,247) = **1.55** | rgb(18,113,103) = **5.35** | J-2 fixed |
| Nav active pill, dark | rgb(47,221,204) on rgb(14,48,44) = 8.38 | 8.38 (unchanged) | dark preserved |
| Nav hover, dark | 8.05 | 8.05 (unchanged) | dark preserved |
| Admin th, dark | rgb(47,221,204) on rgb(31,64,60) = 6.66 | 6.66 (unchanged) | dark preserved |
| Admin slug link, dark (J-5) | rgb(58,159,216) on rgb(31,49,47) = **4.63** | 4.63 (no edit) | **REFUTED** — actual token is blue-300 via `--color-link`, not judge’s assumed anchor #0B72B0 (3.29) |
| Sponsor “How we prove it”, dark (J-15) | rgb(58,159,216) on rgb(12,31,29) = **5.80** | 5.80 (no edit) | REFUTED at ≥4.5 |
| Sponsor “slot metrics”, dark (J-15) | rgb(58,159,216) on rgb(22,51,48) = **4.60** | 4.60 (no edit) | REFUTED at ≥4.5 (sits on dark surface, the tighter pair — pinned in guard) |
| Sponsor links, light | 5.93 / 6.01 | unchanged | regression pin holds |
| Admin slug link, light | 5.94 | unchanged | regression pin holds |

## The 12 items (scoped)

1. **Real screen — PASS with disclosure.** Real built pages in context; admin data from the disclosed stub (item 9).
2. **Structure/coherence — PASS.** No layout change; only text colour steps in light. Dark frames byte-identical in computed colours to before.
3. **Breathing space — PASS.** Unchanged (colour-only change).
4. **One palette — PASS.** Existing token (`--color-accent-600`) only; no new hues, no raw hex outside tokens.css (token guard green).
5. **Surfaces — PASS.** Pill/header fills untouched; only the text step changed in light.
6. **Dark mode — PASS.** Every dark pair re-measured ≥4.5 after (8.38 / 8.05 / 6.66 / 5.80 / 4.63 / 4.60) — dark did not regress; J-5/J-15 needed no edit.
7. **Text truncation — PASS.** No text/layout change; all pictured labels print in full.
8. **Fixed bars — PARTIAL (pre-existing framing).** The storage-notice banner under the fixed nav pill shows in the frontend frames (fresh-profile site chrome, untouched by this unit); nothing contrast-scoped is cut by it.
9. **Real data — FAIL by construction, disclosed.** Static built pages (no fixtures needed); admin queue rows are stub data with realistic copy. No production data read or written.
10. **States — PARTIAL.** Pictured: nav active (light), admin headers+link (light+dark), sponsor inline links (dark, scrolled frame). Hover measured by probe (light 5.26 after) though the nav frame is post-hover; keyboard focus state for the pill not pictured (same colour rule as hover, guard-pinned).
11. **Motion — PASS by unchanged.** No animation added or touched. Reduced-motion: NOT RUN (nothing animated changed).
12. **Clutter — PASS.** Two scoped override rules added; nothing duplicated.
