# AUDIT-1213 M5 — BoardRail duplicated chips + Rising scheduled ranks — capture verdict (builder)

- Code sha pictured: `2ded78177ae2842cc697ccf08c0004a97e4ecc8a` on
  `agent/whyknot-fix-m5-railrising` (worktree
  `/home/ubuntu/work/lanes/whyknot-fix-m5-railrising`, base
  `535081064ed58c3be04fe758a5018bbc0eec3ecd`). This verdict + frames land in the
  following commit; the pictured code is unchanged since that sha.
- Defects (FIXES.md M5 + M19; screens SCR-24/25/27): the two BoardRail sponsor
  chips rendered the identical sentence twice ("Booking opens at launch.
  Availability is not shown yet." ×2), and Rising ranked scheduled future
  launches (0 possible backings) inside its top ranks on a board sold as
  "gaining fastest backing".
- Root causes (measured in code): `BoardRail.astro:48-49` called
  `sponsorSlotAvailabilityLabel({checkoutOpen, summary:null})` twice with no
  slot name, and the client paint/failure lines did the same; `risingRows`
  sorted every launch (scheduled age clamps to 0 in `ranking.ts`, so a future
  entry gets a 1-day divisor and no decay) and its clock anchored on the newest
  launch of any status (`launch-boards.ts` CLOCKS.rising).
- Choice named: **live-only Rising** (not a separated scheduled tail). The page
  already promises "gaining the fastest community backing" and its empty state
  says momentum is measured from live launches; Upcoming already owns scheduled
  rows; a separated tail would need ranked/unranked page changes outside the
  owned files. Live-only reuses the existing `liveOnly` helper, and the tab
  count follows by construction (`boardCounts` = row lengths).
- Chip names: `Launch boost` / `Newsletter` — from the slot ids
  (`sponsor-availability.ts` `SponsorSlotId`, backend `SPONSORED_SLOTS`) and the
  sponsor page's own tier names. No availability payload field carries a human
  label, and no payload is consulted for the name. The availability sentence
  itself is unchanged (honesty rules intact: closed → no count, no open claim;
  failure → "Availability unavailable.").
- SKILL USED: systematic-debugging (root cause at both seams before editing),
  test-driven-development (RED 5 intended failures → GREEN), ponytail (one
  prefix map + one `liveOnly` filter; the rising clock follows its rows),
  visual-proof-delivery (every frame below opened by the builder; DOM probe),
  build-boxes (gates on this VM, devin-box/VM3), not-done-until-verified
  (independent judge still to come — named, not claimed).

## Seed method (labelled fixtures, not production data)

Throwaway stub API (removed after capture) served `GET /api/launches` with three
labelled fixture rows (`status: approved`; a future `slotDate` derives
`status: scheduled` in `catalog-merge.ts`): `fixture-live-rising-a` (2 days ago,
40 votes), `fixture-live-rising-b` (5 days ago, 30 votes), and
`fixture-scheduled-runaway` (30 days ahead, 999 votes — the old sort ranked it
#1; pinned as the negative control in tests). Build context 2026-12-13.
Stub build exit 0 (61 pages); dist served statically; Playwright 1140×900;
theme via `localStorage.theme` + `color_scheme`; sponsor availability route
intercepted with a valid 30-day payload; waited for the chip/fixture markers
before shooting. Servers stopped after capture.

Stub-dist source probe: `Fixture Scheduled Runaway` appears 0 times in
`dist/launches/rising/index.html`, 1 time in `dist/launches/upcoming/index.html`;
SSR chips in `dist/launches/index.html` read "Launch boost: Booking opens at
launch…" and "Newsletter: Booking opens at launch…".

## Frames (every PNG opened by the builder)

| Frame | What it proves | Verdict |
|---|---|---|
| `launches-light.png` | Rail chips read "Launch boost: Booking opens at launch. Availability is not shown yet." and "Newsletter: Booking opens at launch. Availability is not shown yet." — distinct, each naming its slot; tab counts Rising 2 / Upcoming 1 | PASS |
| `launches-dark.png` | Same two distinctly-labelled chips dark | PASS |
| `rising-light.png` | Ranks 1–2 are the two live fixtures only; the 999-vote scheduled fixture is absent from every ranked position; Rising tab count 2, Upcoming 1 | PASS |
| `rising-dark.png` | Same two live rows dark, same order | PASS |

DOM probe (`dom-probe.json`) agrees in both themes: chips
`["Launch boost: …", "Newsletter: …"]`, rising rows 1=A (40), 2=B (30),
`scheduled_present: false`, 0 page errors. The cookie-consent banner band at the
top of the launches frames is pre-existing page chrome, not this change.

NOT RUN: backend/admin gates (untouched — no backend/admin files changed);
390px frames (brief 1140); independent judge review (separate session, by
brief); live production proof (no deploy).
