# AUDIT-1213 B3 — claim/submit form steps (SCR-22 blocker, SCR-35/M7, FLO-21) — capture verdict

SKILL USED: systematic-debugging — root cause proved by computed-style probe on the pre-fix build: claim `<ol>` computed `list-style: decimal` with 40px native indent beside manual `1 ·` text; fieldsets computed `border: 2px groove` (no reset exists in any stylesheet); inputs computed 600px wide because `.form-group` carries `max-width: 600px` from tokens.css inside a ~930px fieldset; submit Preview/Continue sat in two stacked clusters.
SKILL USED: test-driven-development — `frontend/src/lib/form-steps.test.ts` written first and run against the original code: RED 6 fail / 5 pass (passes = negative controls + behaviour pins), GREEN 12/12 after. One test-helper bug found and fixed in the RED pass (class extraction read `.foo` dots in raw markup instead of the `class=` attribute); the corrected helper was re-run against the stashed original to confirm RED before GREEN.
SKILL USED: ponytail — one shared `.form-steps`/`.form-step` rule set in `forms.css`; both forms keep their existing handlers, ids and `.form-group/.form-input` primitives. Declined: swapping every field to the `FormField` component (demo-page-only today; the width defect was the 600px cap, not the label markup), and a new step-indicator component.
SKILL USED: visual-proof-delivery — real build served statically on this box, 1140px light+dark, every frame below opened by the builder; computed-style probes beside the frames in `dom-probe.json`.
SKILL USED: build-boxes — all compute on this box (`devin-box`, VM3 slot).
SKILL USED: not-done-until-verified — RED/GREEN + gate exit lines at exact code sha `82031b91b7c8d7eec2415032b87c6f5185461838` (typecheck 0, lint 0 with 1222 pass, build 0 / 55 pages). Independent judge review pending (no self-review).

## What changed (code sha `82031b9`)

| Surface | Defect | Fix |
| --- | --- | --- |
| Claim step indicator (BLOCKER) | Native `<ol>` markers + manual numbers, fused `1. 1·Profile2.…` | `.form-steps`: `list-style: none`, margin/padding 0, flex gap; manual numbers kept as the only numbering |
| Claim + submit fieldsets (M7) | Bare native fieldset groove box, legend on the border | `.form-step` reset (border/margin/padding/min-width 0), legend styled as the step heading |
| Claim + submit inputs | Short 600px pills half-row | `.form-step .form-group { max-width: none }`, inputs `width: 100%` inside the step |
| Submit step 1 actions | Preview/Continue touching in stacked clusters | Both buttons in one `.cluster` row (12px gap); preview result card now follows the action row |
| Submit step indicator | Native markers only, stacked block list, no gap | Same `.form-steps` treatment + manual `1 · Link` numbering, one row |
| /submit stage rows (same-touch) | Stage 04 index/name wrapped (`STAGE\n04`, `Preflight\nverification`) | Page-scoped `@media (min-width: 700px)` nowrap on `.step-index`/`h3`; detail wraps instead |

Shared CSS named precisely: `frontend/src/styles/components/forms.css` gains the `.form-steps`, `.form-step`, `.form-step legend`, `.form-step .form-group`, `.form-step .form-input` rules (components keep their no-style-block, global-classes-only law). Owned component files: `ClaimForm.astro`, `SubmitForm.astro`, `pages/submit/index.astro` (stage rows only).

## Real run (built dist, static serve)

- `claim-step1-light.png` / `claim-step1-dark.png` (builder-opened): indicator reads `1·Profile  2·Method  3·Owner email  4·Verify` once, gapped, no native markers; no fieldset box (legend is the heading inside the card); both inputs span the card. Probe: `olListStyle none`, fieldset border `0px none`, input 959px in a 1012px form (was 600px).
- `claim-step3-light.png` / `claim-step3-dark.png`: **driven** — filled handle `ada-b3` + domain `example.com`, Continue to step 2, Continue to step 3. Distinct frame (email step, Back/Get my token gapped), hash differs from step 1 in both themes.
- `claim-step4-stubbed-light.png`: **driven with a stubbed start response** (Playwright route fulfil for `POST /api/claim/start` returning fixture token `B3FIXTURETOKEN`, labelled stub, not a live backend) — token step shows the fixture token, instruction and gapped Back/Verify now. Distinct from steps 1 and 3, closing the FLO-21 byte-identical-frames failure for steps 3–4. Probe `visibleStep: 4`.
- `submit-step1-light.png` / `submit-step1-dark.png`: indicator `1·Link  2·Details  3·Slot` one row; borderless step (no box at all); URL input 1012px = form width; Preview + Continue in one gapped row; stage row 04 reads `STAGE 04  Preflight verification` on one line with the detail wrapping.
- Gates at `82031b9`: `bun run typecheck` exit 0; `bun run lint` exit 0 (oxlint + check-tokens + 1222 tests pass / 0 fail across 78 files; +12 new pins, one oxlint escape fix in the test during the run); `bun run build` exit 0 (55 pages). Backend/admin untouched — NOT RUN, named.

## NOT RUN

Live production verification (production serves the old build until landing + deploy); backend/admin gates (untouched); real claim-start backend round-trip (step 4 pictured against a labelled stubbed response; the handler code is unchanged and behaviour-pinned); submit steps 2–3 and claim step 2 pictured (step mechanics unchanged, driven through in the step-3/4 captures); below-700px stage-row layout (nowrap intentionally gated to ≥700px); 390px frames (brief specified 1140). Independent judge review pending.

Pending on you: nothing in this unit.
Next for me: independent judge review of `82031b9` + this verdict; land through the landing tool on its receipt.
