# AUDIT-1213 step-6 R2 cluster C (SCR-67/68/69) — capture verdict (13 Dec 2026)

Builder session `ses_d92b16e00ffeIOVahGTsi84P8f` (reused M22 builder, Ember 1.1 Max).
Independent judge after — no self-review claimed. Fix round 1 of max 3.

SKILL USED: visual-proof-delivery — real built admin vs labelled seeded stub API, data-marker waits per screen, every frame opened by the builder before captioning, DOM probe per surface (`dom-probe.json`).
SKILL USED: impeccable + unslop — seams judged against the rescore-part2 defects (count coherence, separator visibility, orphan chips, section collision).
SKILL USED: not-done-until-verified — receipts in the books receipt; judge NOT RUN.

Code sha: `69a552ab4d0610dcbb9342cbd491522abf9351be` (parent `349f8aaf52f5fb6d2fea76d4a838091340ab9442`).
This captures commit changes no code.

Harness, disclosed: built admin `dist` served on `localhost:8899` against a throwaway
stub API on `localhost:9000` (`/admin/check` authenticated + labelled seeded fixtures:
2 awaiting claims — 1 pending + 1 verified — plus 1 approved; 3 submissions
queued/changes_requested/approved with one long tagline seeded on purpose to prove the
clamp; 2 pending reviews + 1 pending maker reply). The stub's awaiting filter mirrors the
real backend scope exactly (`status=awaiting` → pending+verified, same set as
`CLAIM_REVIEWABLE_STATUSES`); that scope is independently proven against the real router
by `backend/src/tests/admin-claims.test.ts` (633 backend tests pass). No production data.
Stub and static servers stopped after the run; harness scripts in `/tmp/opencode/r2q/`
removed with the run (gate/probe outputs remain here).

## Per-defect verdict (1140px, every frame opened)

1. **SCR-67 counts (claims light+dark) — PASS.** Stat `ALL AWAITING REVIEW 2` now sits
   beside the default filter `Awaiting review` showing `1-2 of 2` with both rows visible
   (statuses `pending`, `verified`). One scope, one number, both themes. Probe: stat `2`,
   filter value `awaiting`, resultCount `1-2 of 2`.
2. **SCR-68 separators (submissions light+dark) — PASS.** Row separators are the token
   border in both themes: computed `1px rgb(207, 228, 226)` light (was invisible
   white-alpha on white), `1px rgb(26, 73, 70)` dark. Rows separate cleanly in light.
3. **SCR-68 SITE/dates (submissions light) — PASS.** Names sit on one line (title carries
   the full name), taglines clamp to 2 lines with ellipsis (full text in title; seeded
   long tagline proves it). Slot date paints whole `2026-12-12`, created paints one line
   `Dec 11, 2026, 10:00 AM` — computed `white-space: nowrap`, tabular numerals.
4. **SCR-68 chips + count (submissions light) — PASS.** Choice named: **wrap-even** —
   flex rows whose chips grow to fill the row (row 1: 3 × 162px, row 2: 2 × 248px, probe
   y=463/515), so no empty orphan cell exists. `1-3 of 3` and Refresh now sit inside one
   fit-content bordered pill (188px wide, probe), no longer floating mid-panel.
5. **SCR-68 topics/actions (submissions light) — PASS.** Topic chip text is `rgb(13, 79, 72)`
   (accent-700, computed ≥4.5:1 on the wash; was pale accent-200). Row actions are one
   deliberate equal-width stack: every button 136×44px, same x, labels whole on one line
   (`Request changes` included). Table fits the container (1074px ≤ 1076px; an earlier
   1122px draft clipped the buttons and was caught in round-1 self-check, then trimmed).
6. **SCR-69 section seam (reviews light) — PASS.** Clear 32px gap between the reviews
   table card and the Maker replies slab (probe: table bottom 654 → reply top 686;
   computed `margin-top: 32px` = `var(--space-8)`). No more sticker-on-sticker.

Page errors: 0 in every probed frame. NOT RUN: 390px frames (brief is 1140), reviews dark
(brief: reviews light; token border + seam are theme-independent and pinned by test),
independent judge review.
