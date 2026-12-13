# AUDIT-1213 step-6 R3 cluster C (SCR-68) — capture verdict (13 Dec 2026)

Builder session `ses_d92b16e00ffeIOVahGTsi84P8f` (reused M22 builder, Ember 1.1 Max).
Independent judge after — no self-review claimed. Fix round 3 of max 3.

SKILL USED: visual-proof-delivery — real built admin vs labelled seeded stub API, every frame opened by the builder before captioning, DOM probe per theme (`dom-probe.json`).
SKILL USED: impeccable + unslop — seams judged against rescore2-partB SCR-68 (truncation-by-design, All-default scope, stacked actions, chip/URL/date minors).
SKILL USED: not-done-until-verified — receipts in the books receipt; judge NOT RUN.

Code sha: see books receipt `fix-r3-queues-build-2026-12-13.md` (exact sha recorded there).
This captures commit changes no code.

Harness, disclosed: built admin `dist` served on `localhost:8899` against a throwaway
stub API on `localhost:9000` (labelled fixtures: 3 queued — one with a 64-char name, a
6-line tagline, the `Artificial intelligence` topic and host `decemberopens.example`
seeded on purpose; plus 1 approved, 1 changes_requested, 1 rejected for the disabled
probe). The stub's status filter mirrors the real backend exactly (exact `status`
match, `admin.ts:408-413`). Servers stopped after the run; harness scripts removed
(gate/probe outputs remain here). Page errors: 0 in both frames.

## Per-defect verdict (1140px, every frame opened)

1. **Truncation (both themes) — PASS.** The long name wraps whole over 5 lines and the
   long tagline over 6 lines, no ellipsis anywhere; computed `text-overflow: clip`,
   `white-space: normal`, name/tagline `scrollHeight == clientHeight` (100/100,
   105/105). Titles remain as supplements only. Rows grow; deciding text is on screen.
2. **Default scope (both themes) — PASS.** The queue opens on Queued (chip pressed),
   stat `QUEUED 3` beside result count `1-3 of 3`, all 3 visible rows badge Queued.
   Stat scope == default-view scope by construction (`currentStatus='queued'` →
   `status=queued`; backend exact-status filter). No history on the opening view.
3. **Actions (both themes) — PASS.** Compact 2-row grid: Approve | Reject (67×44)
   over Request changes spanning (140×44); DOM order matches visual order. Disabled
   probe (Approved filter): opacity `1`, muted token text `rgb(72,102,100)` on
   `rgb(242,251,250)` light / `rgb(123,210,198)` on `rgb(28,62,58)` dark — readable,
   not a ghost (was opacity 0.5).
4. **Topic chip (both themes) — PASS.** `Artificial intelligence` sits on one line in
   its pill (h 25, computed nowrap); a second row's chips wrap between pills only.
5. **URL (both themes) — PASS.** `decemberopens.example` paints on one line (h 16);
   the `<wbr>`-after-dot nodes remain as a dot-only backstop, mid-label breaks banned.
6. **Slot date / Created (both themes) — PASS.** 18px of text gap between the columns
   (probe-measured range gap, was ~12px run-together), both nowrap tabular.
   The table fits its container (1074px ≤ 1076px) after step-downs measured by probe;
   token row borders retained (`rgb(207,228,226)` light, `rgb(26,73,70)` dark).
7. **Count + Refresh — PASS (retained).** Still one pill group (188px), `1-3 of 3`
   beside Refresh, now coherent with the queued default.

NOT RUN: 390px frames (brief is 1140; the table container already clipped at narrow
widths pre-R3 and nowrap columns are unchanged in kind), frontend/backend suites
(no backend change — render-side only), independent judge review.
