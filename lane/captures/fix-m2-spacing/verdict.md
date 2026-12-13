# AUDIT-1213 M2 — fused count+label spacing — capture verdict (builder)

- Code sha pictured: the commit carrying this verdict on `agent/whyknot-fix-m2-spacing`
  (worktree `/home/ubuntu/work/lanes/whyknot-fix-m2-spacing`, base `6f6d4c542bb18c2303cada320165b968f34f3f77`).
- Defect (AUDIT-1213 M2 + same-root minors): number+word pairs read fused —
  topics card "1SITE"/"3SITES", maker stats "0PRODUCTS", provenance
  "Writtenby editor", board tabs tight ("Today 2"), embed badge preview
  "92WhyKnot score".
- Root cause (measured BEFORE, stub build, 1140px, Playwright box gaps):
  separation relied on a collapsed whitespace text node or a sub-word flex
  gap under uppercase letter-spaced labels — maker pair 3px, source
  dot→label 3.6px, tab 5.3px, embed 6px. Gaps doubled as the only separator,
  so text extraction fused or line-broke the pair.
- SKILL USED: systematic-debugging (Phase 1 measured gaps before any fix),
  test-driven-development (RED 0 pass/5 fail → GREEN), ponytail (one seam per
  site, shared class only where sites share it), visual-proof-delivery
  (every frame below opened by the builder), build-boxes (gates on this VM),
  not-done-until-verified (independent judge still to come — named, not claimed).

## Per-site seam

| Site | Seam (smallest) | Before → After (measured gap) |
|---|---|---|
| `pages/topics/index.astro` | Number and word split into separate spans; page-scoped `.collection-count{display:inline-flex;gap:0.5em}` (CollectionCard's shared class untouched) | text-node space → 0.5em flex gap |
| `components/MakerCard.astro` | Outer spans gain `.stat-pair`; component-scoped `display:inline-flex;gap:0.45em` | 3px → 7.19px |
| `components/SourceLine.astro` via shared `primitives.css` | `.source-line` gap `0.45ch` → `var(--space-2)` (all SourceLine uses share it); editors-picks row keeps `.card-meta-row` flex gap | dot→label 3.59px → 8px; label→Bar 8px |
| `components/LaunchBoardTabs.astro` | Scoped `.tab` gap `0.35em` → `0.5em` | 5.31px → 7.59px |
| `lib/embed-badges.ts` | Snippet CSS gaps bumped (sm 4→6px, md 6→8px, lg 8→10px) **in the snippet's own `<style>`** + explicit space between accent/muted spans in all five inner templates (score, verified, editor's pick, rank ×2) | 6px → 8px (md) |

## Seed method (labelled fixtures, not production data)

Throwaway stub API (`/tmp/opencode/m2-stub.mjs`, removed after capture) served
`GET /api/sites` (4 rows: 3 × Design score 92–96, 1 × Artificial intelligence
95 → topics counts "3 SITES"/"1 SITE", editors-picks bar met) and
`GET /api/claims/verified` (1 claim → derived maker `fixturemaker`,
"Owner of fixture.example."). `PUBLIC_API_BASE_URL` pointed at the stub for
the capture build only. Dist served statically; Playwright 1140×900; theme via
`localStorage.theme` + `color_scheme`; waited for each page's data marker
(`.collection-count`, `.stat-pair`, `.source-line`, `.tab-count`,
`.wk-embed-accent`) before shooting. Servers stopped after capture.

## Frames (every PNG opened by the builder)

| Frame | What it proves | Verdict |
|---|---|---|
| `topics-light.png` + `topics-light-clip.png` | "1 SITE", "3 SITES", "0 SITES" spaced in cards | PASS |
| `topics-dark.png` + `topics-dark-clip.png` | Same counts spaced dark | PASS |
| `makers-light.png` + `makers-light-clip.png` | "0 PRODUCTS" / "0 LAUNCHES" spaced (stub fixturemaker card) | PASS |
| `makers-dark.png` + `makers-dark-clip.png` | Same stats spaced dark | PASS |
| `editors-picks-light.png` + `editors-picks-light-clip.png` | "● Written by editor  Bar: 90+ overall score" — dot, label and Bar note each separated | PASS |
| `launches-light.png` + `launches-light-clip.png` | Tabs "Today 0 … Winners 0" label→count spaced | PASS |
| `badges-light.png` + `badges-light-clip.png` | Preview "96 WhyKnot score" spaced; snippet code shows `gap:8px` in its own `<style>` | PASS |

Named, not hidden: the launches frame's "Site totals could not be read" note is
the honest client-fetch failure against the build-time stub (no `/api/stats`
in the stub) — the tab bar under test renders above it. Badges capture included
because the snippet gap bump shifts preview layout by design.

NOT RUN: backend/admin gates (untouched — no backend/admin files changed);
390px frames (brief 1140); independent judge review (separate session, by brief).
