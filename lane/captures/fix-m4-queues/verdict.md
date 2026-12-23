# AUDIT-1213 M4 queue rows — capture verdict (13 Dec 2026)

Builder session `ses_d92fff33ffferX2kAum7HMPTYY` (VM3/devin-box, Ember 1.1 Max).
Independent judge after — no self-review claimed. Fix round 1 of max 3.

SKILL USED: visual-proof-delivery — real built admin vs stub API, data markers
waited on, every frame opened by the builder before captioning, DOM probe per
surface (`dom-probe.json`).
SKILL USED: build-boxes — admin gates on this VM (rule 23b; no `~/.agents/OWNER.md` here).
SKILL USED: not-done-until-verified — receipts in the books receipt; judge NOT RUN.

Code sha: `8cc8cfc14d0bda654fc04d371c770b75c92fce0c` (parent `0a35ed0176c513a2e793165ab43dc51fa56e488d`,
base `1fde7be8621cc1f685c0430ada6325025cadeed2`). This captures commit changes no code.

Harness, disclosed: built admin `dist` served on 127.0.0.1:8798 against a throwaway
stub API on localhost:9000 (`/admin/check` authenticated + labelled seeded fixtures:
claims stats pending=2 / median 25d with one pending row visible under the Pending
filter; submissions `changes.example.com` + `very-long-subdomain-name.example.org`;
comments reported = empty; one pending seeded review). No production data. Stub and
static servers stopped after the run; harness scripts deleted with their logs
(gate logs remain in `/tmp/opencode/m4-*.log`).

## Per-defect verdict (1140px, every frame opened)

1. **Counts (claims light+dark) — PASS.** Stat reads `ALL AWAITING REVIEW 2` beside the
   Pending filter's `1-1 of 1`: the stat is the unfiltered awaiting-review total
   (pending+verified, backend `admin-claims.ts:65,105`), labelled distinctly, so the two
   numbers no longer contradict. Probe: label `All awaiting review`, value `2`,
   resultCount `1-1 of 1`, both themes.
2. **Duration (claims light+dark) — PASS.** `25.0 DAYS` spelled out and readable in both
   themes; computed `font-variant-numeric: tabular-nums` on the median value. Probe agrees.
3. **Actions (claims light+dark, reviews light) — PASS.** Approve and Reject are equal
   84×44px, same baseline (probe x/y identical per pair), in a `.queue-actions` flex row.
   Reject carries the danger treatment in both themes: light border `rgb(224,79,68)`
   (token `--color-danger`), dark `rgb(255,135,124)`; computed text/surface pairs are
   token mixes pinned ≥4.5:1 by `queue-rows.test.ts` (light 6.28, dark 6.06 at rest).
4. **URL hosts (submissions light) — PASS.** Choice named: **full host visible, breaks
   only at dots**. `changes.example.com` sits whole on one line; the long seeded host
   wraps after `very-long-subdomain-name.` — never mid-word. Probe: link text intact
   with dots, 2 `<wbr>` per host, URL cell 215px, `overflow-wrap: normal`, full URL in
   `title`. Round 1 caught and fixed a self-inflicted variant of this defect (dots
   dropped by a bare `<wbr>`; see receipt).
5. **Filter chips (submissions light) — PASS.** Deliberate two-row grouping: row 1
   All/Queued/Approved, row 2 Changes requested/Rejected, every cell 162px wide
   (probe x/y/w per chip). No orphan.
6. **Comments empty copy (light) — PASS.** Filter `Reported` + `0 comments` above the
   panel body `No reported comments.` — the copy names the active filter. Panel probe:
   surface `rgb(255,255,255)`, hairline `rgb(207,228,226)`, radius 12px (standard token panel).

Minors: comments empty-state panel **included** (frame 6). Submissions current-status
action **deferred with evidence** — on the seeded approved row, Approve is disabled at
0.5 opacity while Request changes/Reject stay enabled; that is correct, because the
backend revises decisions by slug with no status guard (`backend/src/routes/admin.ts:429-432`),
so the other actions are real choices, not decoration. Visible in the submissions frame.

Page errors: 0 in every probed frame. NOT RUN: 390px frames (brief is 1140),
submissions/comments dark frames (brief: submissions light, comments light; claims
covers both themes for the shared action/duration treatments), independent judge review.
