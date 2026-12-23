# AUDIT-1213 B0 — /api/stats aggregate Cursor fix — capture verdict

SKILL USED: systematic-debugging — root cause traced before fixing: real driver `aggregate()` returns a Cursor synchronously; `backend/src/routes/stats.ts` awaited it and treated the cursor as the row array (`rows[0]` → silent 0; `viewsByDaySeries` → `"{} is not iterable"` → route 503). Tests passed because the fake returned an Array.
SKILL USED: test-driven-development — driver-shaped fake RED first (3 pass / 7 fail, exit 1, route 503 `"{} is not iterable"`), then fix GREEN; negative control MUTATION-B0-ARRAY-ACCESS (both `.toArray()` reverted) reds 3/7 exit 1, mutation reverted.
SKILL USED: ponytail — `.toArray()` on the two aggregate reads + driver-shaped `StatsCollection.aggregate` type; semantics preserved exactly (empty/missing = honest zero, non-finite → 0, zero-filled 14-day series). Skipped: touching siblings (sweep below — none had the bug).
SKILL USED: visual-proof-delivery — real compiled backend binary + real seeded local mongod (8.2.6, TLS scratch instance) + real frontend build; waited for the painted grid (data marker) before shooting; every PNG opened by the builder; probe JSON kept beside the frames.
SKILL USED: build-boxes — all compute on VM3 (this box; no `~/.agents/OWNER.md`, rule 23b applies); nothing built on the Mac.
SKILL USED: not-done-until-verified — red/green + mutation + gate exit lines + pictured success frames + clean worktree; receipt `/home/ubuntu/work/books/whyknot/lane/research/fix-b0-stats-build-2026-12-12.md`. Independent judge review pending (no self-review).

## What changed (fix sha `ef1a1e2a915cd8635384c351c43408587cbd8968`)
- `backend/src/routes/stats.ts`: `readViewTotal` (:75) and `readViewsByDay` (:83) now call `.toArray()` on the aggregate cursor; `StatsCollection.aggregate` retyped `{ toArray(): Promise<Row[]> }` so array access is a type error.
- `backend/src/tests/stats.test.ts`: fake `aggregate()` returns a Cursor-like `{ toArray() }` (NOT an array) — deliberate pin; new `driver-shaped aggregate cursor (AUDIT-1213 B0)` tests (seeded total + series through cursor; empty-store honest zeros). No assertion weakened.

## Pattern sweep — every `aggregate` call site in `backend/src`
- `backend/src/routes/stats.ts:75` — BUG (fixed).
- `backend/src/routes/stats.ts:83` — BUG (fixed).
- `backend/src/routes/admin.ts:310` → `.toArray()` at :315 — correct, untouched.
- `backend/src/routes/slots.ts:31` → `.toArray()` at :35 — correct, untouched.
- `backend/src/routes/submit.ts:145` → `.toArray()` at :149 — correct, untouched.
No other aggregate call sites exist in `backend/src` (comments/test names excluded). No sibling needed fixing.

## Real run (probe + frames)
- Backend: compiled binary from this worktree (`bun run build` exit 0), env pointed at a scratch mongod 8.2.6 (`--tlsMode requireTLS`, self-signed scratch cert; backend `utils/mongo.ts:36` hardcodes `tls: true`, so a plaintext local mongod cannot serve it — disclosed, scratch-only).
- Seed (scratch DB `whyknot_fix_b0`): submissions 2 approved + 1 pending; site_scans 3; launch_votes 5; claims 3 approved + 1 pending; page_views today 10+2, yesterday 7, 20-days-ago 100.
- API probe (`api-probe.json`, HTTP 200): `{"ok":true,...,"stats":{"launches":2,"sites":3,"votes":5,"claims":3,"views":119,"viewsByDay":[0,0,0,0,0,0,0,0,0,0,0,0,7,12]}}` — exactly the seed (lifetime 119 incl. the out-of-window 100; series today 12, yesterday 7).
- Frames (1140, real build, builder-opened): `stats-1140-light.png` — grid PAINTED 2 / 3 / 5 / 3 / 119, "Counted today.", no error sentence. `stats-1140-dark.png` — grid PAINTED, dark intended, views 120 (the layout beacon on that load incremented the live counter — the counter working, not drift). Each frame: exactly one `GET /api/stats`, 0 page errors, error paragraph hidden.

## Screen bar (scoped: /stats success state)
1. Real screen — PASS (real pages, full chrome). 2. Structure — PASS (unchanged markup). 3. Breathing space — PASS. 4. One palette — PASS (tokens untouched). 5. Surfaces — PASS. 6. Dark intended — PASS (dark frame pictured, legible). 7. Truncation — PASS in frames. 8. Fixed bars — PASS in-frame (cookie notice is pre-existing chrome). 9. Real data — PASS with disclosure (figures are the seeded scratch counts named above, read live from real Mongo by the real backend; not production data). 10. States — PASS for success; empty-store honest zeros proved by unit pin (cursor-shaped fake), not pictured. 11. Motion — NOT RUN (unchanged code). 12. Clutter — PASS.

## NOT RUN
Live production verification (deploy pending — production still serves the old build until this lands + deploys); FE/admin gates (untouched by this fix); 390px frames (route fix is width-independent; success pictured at 1140 both themes). Independent judge review pending.

Pending on you: nothing in this unit.
Next for me: independent judge review of `ef1a1e2a915cd8635384c351c43408587cbd8968`; land on its receipt.
