# AUDIT-1213 M3 — "NEW" badge on everything — capture verdict (builder)

- Code sha pictured: `aaf5ff2b7fa58f478e73af62ab6f69aa33430713` on
  `agent/whyknot-fix-m3-newbadge` (worktree `/home/ubuntu/work/lanes/whyknot-fix-m3-newbadge`,
  base `e7ca6f55a18afa9fc5af383081966a613fc2ea86`). This verdict + frames land in the
  following commit; the pictured code is unchanged since that sha.
- Defect (AUDIT-1213 M3, screens SCR-26/27/29/30/32): the "NEW" badge defaulted onto
  everything, including past winners and spring archives.
- Root cause (measured in code): `launchFromPublic` stamped `badge: 'New'`
  unconditionally (`frontend/src/lib/catalog-merge.ts:179` at base) for every API
  catalog row, whatever its age; `LaunchCard.astro:39` then rendered it as the
  fallback badge. A stored 'New' from static/promoted rows had the same defect —
  nothing ever aged it out.
- SKILL USED: decision-loop (window pick, below), test-driven-development (RED
  22 pass/5 fail/1 error → GREEN), ponytail (one shared helper, reused by derivation
  and render mapping), visual-proof-delivery (every frame below opened by the
  builder; DOM probe per row), build-boxes (gates on this VM), not-done-until-verified
  (independent judge still to come — named, not claimed).

## The window (decision-loop: house clock reused, named)

**Current ISO week: Monday 00:00 UTC inclusive to now** — the Week board's own
window (`launch-boards.ts` `CLOCKS.week`/`weekRows`, inclusive start, exclusive
end) and the cycle weekly winners are crowned on (`weekKey`/`weeklyWinners`).

- Trailing 7 days rejected: last Sunday's launch would still read NEW on
  Wednesday, after its week already crowned a winner — the defect's "past winners"
  case. Pinned in tests (2026-11-29 Sunday vs now Thu 2026-12-03 → no badge).
- Trailing 30 days (Month board) rejected: a month-old winner would still be NEW.
- 14-day velocity half-life (`ranking.ts VELOCITY_HALF_LIFE_DAYS`) is a ranking
  decay, not a freshness claim; not reused as a badge window.
- Boundary is inclusive at Monday 00:00:00.000Z, exclusive one millisecond
  before; future/scheduled rows are never NEW-live (they render Scheduled).
  Missing/invalid dates are never fresh — at derivation they throw and the row
  is dropped; at render they suppress the badge. Never default-on.

## Fix seam

| Site | Change |
|---|---|
| `lib/launch-badge.ts` | New `isNewBadgeFresh(publishedAt, now)` (reuses house `isoWeekBounds`); `shownBadgeFor(launch, now)` windows a stored 'New' → `null` outside the week, Sponsored still outranks; `LaunchCardData.badge` widened to `LaunchBadge \| null` |
| `lib/catalog-merge.ts` | `launchFromPublic`: `badge: isNewBadgeFresh(published, now) ? 'New' : null` (was unconditional `'New'` at :179); `LaunchLike.badge` gains `\| null` |
| `components/LaunchCard.astro`, `components/LaunchRow.astro` | Render nothing when the shown badge is null (final else-branch guarded) |
| `pages/launches/[slug].astro` | Third render site (grep found it rendering `launch.badge` directly): same window via `isNewBadgeFresh`, span omitted when stale |

Only 'New' is windowed: older Screened/Verified/Editor's Pick rows keep their
badge (pinned). No existing badge-expectation pin changed: the one at
`catalog-merge.test.ts` ('never invents votes or a screening badge', row dated
2026-12-01 vs now 2026-12-03) is still inside its ISO week, so 'New' stands.

## Seed method (labelled fixtures, not production data)

Throwaway stub API (removed after capture) served `GET /api/launches` with five
labelled fixture rows, `GET /api/sites` → `{ok:true, sites:[]}`,
`GET /api/claims/verified` → `{claims:[]}`. Build context: Sun 2026-12-13,
ISO W50 = Mon 2026-12-07…Sun 2026-12-13.

| Fixture | Published | Expectation |
|---|---|---|
| `fixture-fresh-new` | Fri 2026-12-11 (W50) | NEW |
| `fixture-boundary-monday` | Mon 2026-12-07 00:00Z (W50 boundary) | NEW (inclusive) |
| `fixture-last-sunday` | Sun 2026-12-06 (W49) | no badge |
| `fixture-past-winner` | Wed 2026-12-02 (W49 winner) | no badge |
| `fixture-spring-archive` | Mon 2026-03-16 (W12 winner) | no badge |

Stub build exit 0 (67 pages); dist served statically; Playwright 1140×900;
theme via `localStorage.theme` + `color_scheme`; waited for fixture row text
before shooting. Servers stopped after capture.

## Frames (every PNG opened by the builder)

| Frame | What it proves | Verdict |
|---|---|---|
| `month-light.png` | NEW chip on Fresh + Boundary Monday rows only; Last Sunday + Past Winner rows start at "by fixturemaker" | PASS |
| `month-dark.png` | Same four rows dark, same two NEW chips | PASS |
| `winners-light.png` | W50 winner card carries NEW; W49 past-winner and W12 spring-archive cards carry no badge (only the Winner chip above each card) | PASS |
| `winners-dark.png` | Same three winner cards dark | PASS |
| `month-light-fresh-row.png` / `month-dark-fresh-row.png` | Close-up: fresh row's NEW chip renders painted in both themes | PASS |

DOM probe (`dom-probe.json`, per row `.badge` texts) agrees in both themes:
month — fresh `["New"]`, boundary `["New"]`, last-sunday `[]`, past-winner `[]`;
winners — fresh `["New"]`, past-winner `[]`, spring-archive `[]`.
Detail-page source probe (stub dist): `fixture-fresh-new` shows the New badge;
`fixture-past-winner` and `fixture-spring-archive` detail pages carry no badge span.

NOT RUN: backend/admin gates (untouched — no backend/admin files changed);
390px frames (brief 1140); independent judge review (separate session, by brief);
live production proof (no deploy).
