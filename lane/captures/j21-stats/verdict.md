# J-21 stats /api/stats fix — capture verdict

SKILL USED: decision-loop — scope: J-21 row (TASKS.md tail) + capture-states receipt; smallest fix = house-pattern `/api/...` path, no render.yaml change, no backend change.
SKILL USED: test-driven-development — guards updated first (RED 26 pass / 4 fail), then fetchers fixed (GREEN targeted 35/0; full lint suite 1094 pass / 0 fail).
SKILL USED: ponytail — two one-line path changes + two guard pins; skipped: path-helper refactor in stats-format.ts (no second caller needs it), backend aliases (backend /api/stats is correct).
SKILL USED: visual-proof-delivery — real built frontend vs production-shaped stub (serves ONLY `/api/stats`, bare `/stats` returns 404, verified by curl before capture); every PNG below opened by builder; probe records the request path per frame.
SKILL USED: screen-audit — 12-item bar scoped below; item 9 stub disclosed; live production still serves the old build (404) until this fix deploys — named NOT RUN.
SKILL USED: build-boxes — all compute on VM3 (this box) in the unit worktree; nothing built on the Mac.
SKILL USED: not-done-until-verified — DONE only with red/green + gate exit lines + pictured success frames + clean worktree; receipt `lane/research/j21-stats-build-2026-12-12.md`.

## What changed
- `frontend/src/components/BoardStatFrame.astro:70` and `frontend/src/pages/stats.astro:73`: `` fetch(`${getApiBaseUrl()}/stats`) `` → `` fetch(`${getApiBaseUrl()}/api/stats`) ``.
- Guards: `board-frame.test.ts` ("reads GET /api/stats…") + bare-path negative control; `stats-format.test.ts` (same pin + NC). Both previously pinned the wrong bare `/stats` path — deliberately updated and named here.

## Base-convention evidence (suffix-less base is house pattern)
- `render.yaml:19-20`: `PUBLIC_API_BASE_URL=https://api.whyknot.live` (no `/api` suffix).
- Build-time caller: `frontend/src/lib/catalog-merge.ts:293` fetches `` `${base}/api/launches?limit=…` `` with base from `PUBLIC_API_BASE_URL` (`content.ts:121`) — appends its own `/api/...`.
- Client caller: `ClaimStatus.astro:129` fetches `` `${apiBase}/api/claim/status?…` ``. Stats fetchers were the only bare-path callers.

## Frames (1140, stub-disclosed, 0 pageerrors, probe in dom-probe.json)
- `boardstat-success-1140-light.png` / `-dark.png` — BoardStatFrame grid PAINTED (1,284 / 90,210 / 12,34,567), "Counted today." readat, no error sentence. First production-shaped success frame (prior unit needed a stub root-alias).
- `stats-success-1140-light.png` / `-dark.png` — /stats five-figure grid painted (1,284 / 3,421 / 90,210 / 217 / 12,34,567), no error sentence.
- Request paths (probe + stub log): every stats fetch in all four frames is `GET /api/stats`; bare `/stats` never requested by the fixed build (stub returned 404 for it in the pre-capture curl check).

## 12 items (scoped: board stat frame + /stats success state)
1. Real screen — PASS with disclosure (built pages vs stub API, item 9). 2. Structure — PASS (unchanged markup; grid reveals on readable counts as before). 3. Breathing space — PASS. 4. One palette — PASS (tokens untouched). 5. Surfaces — PASS. 6. Dark intended — PASS (dark pair pictured). 7. Truncation — PASS in frames. 8. Fixed bars — PASS in-frame. 9. Real data — FAIL by construction, disclosed (stub figures; live deploy still old-build 404 until this fix lands+deploys — NOT RUN). 10. States — PASS for success now pictured in production shape; error state unchanged (prior unit frames). 11. Motion — NOT RUN (unchanged code, no video). 12. Clutter — PASS.

## NOT RUN
Live production verification (deploy pending); 390px frames (path fix is width-independent; success state pictured at 1140 both themes); backend gates (backend untouched — no backend file in diff).

Pending on you: nothing in this unit.
Next for me: independent review, then land on lane receipt; J-21 row closes at landing.
