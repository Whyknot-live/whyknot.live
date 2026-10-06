# whyknot-launch: resume page

Seeded 2026-10-05T17:19:33+0530 by loopctl from the old campaign books (seed text replaced by this
report under the end-of-run rule; nothing of substance lost - the seed only said "no run yet").

## Run 2026-10-05 22:29 -> 2026-10-06 (role think, ACTION PLAN): units K01, K02, L00, L01 all PLANNED
- Four contracts written and recorded via loopctl --contract: /tmp/K01.json, /tmp/K02.json,
  /tmp/L00.json, /tmp/L01.json (persisted into queue.json by the record command).
- Research leads copied into the books: docs/agent-loops/whyknot-launch/research/l00-truth-table.md
  and research/k01-k02-money-and-auth.md (leads only - every citation is re-read at build time).
- No project code or docs changed this run; no build on the Mac; no env file read or touched;
  no deploy, no DB write, no outward mail. Loop records: the engine also logged a no-record entry at
  01:53 (3-hour ceiling) while review waves were still running - this run's real records follow it.
- Gate questions posted (loopctl ask): 4 total - L01/gate 9 (box env-star leftovers),
  L01/gate 11+12 (two baseline gate fixes), K01/gate 7 (sponsor paid approach),
  K02/gate 12 (edit-endpoint lock-down).

## Verified this run (file:line read in THIS run, not from the research file)
- Sponsor slot orders never reach paid: insert of 'created' at backend/src/routes/sponsor.ts:176;
  readers of 'paid' at :94, :143, :211; repo grep slot_orders hits only sponsor.ts:93,140,176,211
  plus index creation backend/src/utils/mongo.ts:84-91. The unique {slot,date} index (mongo.ts:84-87)
  means ONE abandoned 'created' row permanently 409-blocks its date (sponsor.ts:178-181) while
  availability shows the date free - double defect, both reported.
- Sponsor checkout never verifies: frontend/src/pages/sponsor/index.astro:320-322 redirects to
  /payment/success ignoring the checkout response; no verify/confirm caller anywhere.
- PATCH /api/submissions/:slug has no auth (backend/src/routes/submit.ts:246-308; TODO :36-38);
  zero callers in frontend/ and admin/ (grep run twice this run); CORS allows PATCH and allowHeaders
  lacks any custom header (backend/src/index.ts:66-67).
- Helpers: timingSafeEqualHex/verifyOrderSignature/verifyWebhookSignature exported at
  routes/payments.ts:17-32; VERIFY_TOKEN_RE exported at utils/verify-checks.ts:17;
  isPaymentsConfigured calls validateEnv and can throw (utils/razorpay.ts:15-18); 30s route timeout
  at index.ts:49.
- Baseline gate verdict lines OBSERVED on the box during review (the loop's own gate run is still
  NOT RUN): backend typecheck FAIL - tests/screener.test.ts:1 imports bun:test while
  backend/tsconfig.json:7 whitelists types ['node'] (TS2307); 'bun run test' executes ZERO tests
  (backend/package.json:14 glob src/tests/**/*.test.ts never expanded under bash) while the working
  form 'bun test src/tests' ran 77 pass / 0 fail; lint 31 warnings 0 errors. Frontend/admin gates
  NOT RUN.
- Sync blocked: mini-sync's env-file verification line prints YES-PROBLEM (leftover env-star
  template files on the box, excluded from both transfer and deletion so the check cannot
  self-clear); the env guard blocks even listing env names - stopped and reported, not routed around.

## Mechanical verification run in-session by this planner
- L00 17-check probe matrix (scratch L00-closeout-probe): compliant file passes 17/17; gaming file
  (letter kept, spirit broken) caught by 7/17 - checks 5,6,8,10,11,12,13; zero-byte caught by 13/17;
  zero emoji and zero loop-code hits in the compliant file.
- K01 delta: stamp-on-pass literal present, old stamp-on-entry form absent; sponsor.ts contains 0
  'reconcileSelf' occurrences so checks 5/6 fail today as designed; throttle simulation in-session -
  stamp-on-pass 13 passes vs stamp-on-entry 1 pass over 12 minutes at 5s request spacing (the round-4
  defect, re-proven fixed).
- Defect found and fixed in-session: inline parenthetical annotations in K01/K02 check strings made a
  naive runner exit 2 (bash parse error at the '('). All annotations converted to '# (' comments;
  every check string in all four contracts now passes bash -n, and the grep checks re-run rc 1 today
  exactly as designed. L00/L01 checks were already bare.

## Reviews per unit (risk -> required passes)
- K01 (money): 4 helper rounds, all fail, 19 findings fixed cumulatively; round-5 delta child died on
  HTTP 429 model concurrency (3 attempts) so the delta pass is IN-SESSION by the planner (labelled,
  weaker than independent eyes) - review array now ends with two in-session passes.
- K02 (security): fail, fail, fail -> round 4 PASS (15 prior fixes quote-confirmed, all five checks
  executed on the box, every planned literal probed).
- L00 (small): rounds 1-2 substantive (12 findings, all fixed, own probe matrices); rounds 3-4
  findings adjudicated invalid (they judged PLAN-run state as defects; details in the review array);
  in-session 17-check matrix closes the mechanical half - OWNER rule 3 met (checks + 1 reviewer).
- L01 (small): fail -> pass -> pass (probe matrix both times, both run paths traced).

## NOT done this run
- All eight box gates are NOT RUN (blocked by the env-file YES-PROBLEM). L01's build writes
  docs/roadmap/status/gates.md with the eight NOT RUN rows either way, then re-runs when unblocked.
- docs/roadmap/STATUS.md not created - that is L00's build, contract ready.
- K01 and K02 builds wait on their gate answers (7 and 12) and on the baseline gate fixes.

## Questions waiting on Jay (4)
1. gate 9 / L01: clear the leftover env-star template files on the box (recommended) or amend
   mini-sync's verification - otherwise every gate stays NOT RUN and the finish line cannot be met.
2. gate 11+12 / L01: approve the two baseline fixes - screener test import to node:test like the
   other seven test files, and the test script to 'bun test ./src/tests' (77 pass verified on box).
3. gate 7 / K01: sponsor paid-transition approach - reconcile-on-read inside routes/sponsor.ts
   (recommended, owned files only), or a frontend confirm call (needs an owned-paths exception),
   or webhook wiring (protected payments.ts, Jay's edit).
4. gate 12 / K02: edit-endpoint lock-down - one-time edit token issued at submit (recommended),
   close editing until maker accounts exist, or build maker-auth now.

## Report-only findings (protected or out of scope; never edited here)
- routes/payments.ts:275-277 grants a free 'verified' entitlement on ANY captured payment including
  a sponsor buyer; :244-246 webhook accepted unsigned when no secret is set (unit K03 owns that fix).
- backend/src/index.ts:66-67: PATCH in allowMethods, allowHeaders lacks x-edit-token - outside owned
  paths; the required custom header also kills the cross-site write path.
- frontend/ has no tracked lockfile (installs unfrozen); record in gates rows.
- Instant sponsor confirmation needs frontend/src/pages/sponsor/index.astro (outside owned paths);
  releasing the burned unique {slot,date} index needs a data decision (deletion or index change).
- Screener pages deleted in the baseline while backend screener route + test remain - L10's question.

## Next
1. Build order after Jay's answers: L01 (unblocks gates) -> L00 (STATUS.md cites gates.md) -> K02
   -> K01. K01/K02 step 0 lists the three baseline prerequisites and forbids weakening any check.
2. K01 build follows its contract order exactly: write failing tests -> sync -> record the red on the
   box -> implement reconcileSelf -> run checks -> record the build commit hash here for verify's
   git show --stat.
3. Verify reads: contracts in queue.json (recorded from the four /tmp files), the research/ files,
   and this page. The engine's 01:53 no-record entry is a ceiling artefact, not a planning failure.
