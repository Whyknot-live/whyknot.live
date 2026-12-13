# J-22/J-23 loading states — capture verdict

SKILL USED: decision-loop — scope step: J-22 (thread pending affordance) + J-23 (board-stat pending honesty); probe-first cause pinning before any BoardStatFrame change.
SKILL USED: test-driven-development — RED guards first (thread 49 pass/3 fail on the targeted triple), then fix, GREEN targeted 79/0, full lint suite 1099/0.
SKILL USED: ponytail — J-22: one pending node painted before the fetch + clears on silent paths, no new component/CSS. J-23: NO product code change (probe pinned cause elsewhere — see below); one source guard pin added instead of touching BundleFallback semantics.
SKILL USED: visual-proof-delivery — slow-stub builds (comments 2s, stats 6s delays): pending + resolved states pictured light 1140 (+390 thread pending), every PNG opened, probe records timing/state per frame.
SKILL USED: screen-audit — 12-item scoped below; item 9 stub disclosed.
SKILL USED: build-boxes — all compute VM3 in the unit worktree.
SKILL USED: not-done-until-verified — red/green + gate exits + pictured pending + clean worktree; receipt `lane/research/loading-states-build-2026-12-12.md`.

## J-23 cause — PINNED by slow-stub probe (before any fix)
Probe (stats stub delay 6s > 3000ms tripwire, sampled over time): alive flag `true` from first sample; skeleton visible (6 boxes) + readat "Reading the numbers…" + error hidden throughout, including at DCL+3.8s (past the tripwire); grid paints when fetch resolves ~6s. **The BundleFallback tripwire checks the bundle alive-flag, not fetch progress — a slow fetch cannot trip it.** The capture-states `boardstat-loading` frame therefore caught a fetch that had already FAILED fast at capture time (stub mode/state leak in that harness: the error sentence + cleared readat + hidden skeleton in that frame is exactly the catch path, which the probe shows is unreachable during a healthy pending window). ASSUMED part, named: the exact harness sub-cause (mode leak vs stub restart) is not recoverable from surviving logs; PROVED part: current pending state is honest (skeleton + pending copy, error only from catch). Consistent with brief allowance: error appears only on real failure or the genuine 10s timeout abort.

## Frames (opened; stub delays disclosed, 0 pageerrors)
- `thread-loading-1140-light.png` — Discussion shows "Loading the discussion…" (probe `pendingPresent=true`, role=status) instead of the prior blank gap.
- `thread-resolved-1140-light.png` — pending replaced by the fetched comment + Report.
- `thread-loading-390-light.png` — pending line at 390, no overflow/clipping.
- `boardstat-pending-1140-light.png` — shot at DCL+4.2s (past tripwire): KnotSkeleton cells + "Reading the numbers…", NO error sentence (probe flag=true, skeleton visible, error hidden).
- `boardstat-resolved-1140-light.png` — grid painted after stub resolves.

## 12 items (scoped: thread + board-stat loading states)
1. Real screen — PASS with disclosure (built pages vs slow stubs). 2. Structure — PASS (pending replaces nothing; render/error paths replace pending wholesale). 3. Breathing space — PASS. 4. One palette — PASS (existing card-tagline class; no colour touched). 5. Surfaces — PASS. 6. Dark intended — NOT RUN this unit (pending copy is theme-token text; dark capture owed if judge wants it — named, not claimed). 7. Truncation — PASS in frames. 8. Fixed bars — PASS in-frame (pill ghost at frame top is pre-existing J-3 family, unchanged). 9. Real data — FAIL by construction, disclosed (stub delays/figures). 10. States — PASS: thread pending→resolved + board pending (past tripwire)→resolved pictured; genuine-failure error paths stay guarded (existing NCs green, full suite 1099/0) and bundle-dead tripwire semantics untouched (states-skeleton guards green). 11. Motion — NOT RUN (no video; skeleton motion pre-existing). 12. Clutter — PASS (one pending line, replaced on settle).

## NOT RUN
Dark pending frames; reduced-motion capture; live-backend timing; J-23 harness sub-cause reconstruction (named above).

Pending on you: nothing in this unit.
Next for me: independent review, then land on lane receipt.
