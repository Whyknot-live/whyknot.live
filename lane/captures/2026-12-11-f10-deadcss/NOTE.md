# F10 wording + dead .card-icon — unit 26A (VM1)

Branch agent/whyknot-vm1-20261211, base head 3121565. Push disabled; landed=NO.

1. Files (mine only): frontend/src/components/BoostSlot.astro, frontend/src/pages/sponsor/index.astro,
   frontend/src/lib/paid-placement-wording.test.ts (new), frontend/src/styles/tokens.css
   (.card-icon rule only). Parallel children files in same tree untouched/unadded.
2. Dead-CSS pre-check at head: `grep -rn -w card-icon frontend/src` exit 0, sole hit
   frontend/src/styles/tokens.css:4557 (block 4557-4561). Deleted that rule only;
   .feature-card untouched (tokens.css:270,2519 remain). After: same grep exit 1 (no hits);
   `grep -rl card-icon frontend/dist` exit 1.
3. BoostSlot:45 exact churner sentence now:
   `<p class="card-tagline">Paid placement. Above the board, never ranked: it cannot change scores, ranks or badges.</p>`
4. Sponsor meta (:21) choice: fuller true clause kept, paid claim = faithful compression —
   "Paid placement above the board, never ranked: it cannot change scores, ranks or badges."
   inside the existing listed+screened meta sentence.
5. Sponsor Boost blurb (:29) choice: "Your launch, pinned in a labeled slot above the board.
   Paid placement — never ranked: it cannot change scores, ranks or badges."
6. Sponsor header (:61) choice: exact churner sentence first, then kept "Always labeled, and
   only for listed + screened launches. Scores, ranks, and badges have no sponsored field."
   Money-bar tail survives at :21/:29/:61 plus untouched :104 eligibility sentence.
7. BoostSlot:3 code comment updated to "kept ABOVE the board, never ranked:" (allowed choice);
   guard strips comments (house withoutComments) so comment cannot false-red/false-green.
   Stats lines untouched; BoostSlot:27 open-slot body already above-board/never-ranked, untouched.
8. Tests first: guard red on head — `bun test src/lib/paid-placement-wording.test.ts` exit 1,
   3 pass / 5 fail. NC honest fixture: planted banned phrase and planted dead-class rule both
   thrown by guard logic (assert.throws cases inside the same file, green in item 9).
9. Targeted green: `bun test paid-placement-wording+money-surfaces+sponsored-separation+boost+
   boost-control+launches-board-copy` = 119 pass / 0 fail, exit 0 (new guard 8 pass).
   Re-grep banned phrase in BoostSlot+sponsor: exit 1.
10. Gates: build `bun run build` exit 0 (53 pages; dist sponsor+launches carry exact sentence,
    banned phrase exit 1). Lint stages: `bunx oxlint` exit 0, `bun scripts/check-tokens.mjs`
    exit 0. Typecheck: first two project runs exit 1 with sole errors in parallel untracked
    files (alternatives-page.test.ts:195, then screener-receipt.test.ts:9 missing module);
    retry after those landed: `bun run typecheck` exit 0. Isolated tsc on my guard file exit 0.
    Full `bun run lint` exit 1 at oxlint stage, sole error parallel screener-receipt.ts:138
    unused var (no errors in my files; targeted oxlint/check-tokens above exit 0 — shared-tree
    race, files change between runs). Backend NOT RUN (untouched, per brief).
11. Pictures (Playwright Chromium, real built dist served locally; opened+checked visually):
    before/ + after/ each sponsor+launches 1280 light+dark, sponsor 390 light+dark.
    Before: old phrase present all frames (script check has_old_phrase=true).
    After: has_exact_new=true, has_old_phrase=false all frames; BoostSlot open slot renders
    on launches with empty library (no seeded launch needed).
12. Commit own 4 files only, message "F10 wording + dead .card-icon"; sha recorded in final
    report (verdict dir lane/ is untracked on-disk evidence, not committed). Status BUILT landed=NO.
