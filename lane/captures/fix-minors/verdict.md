# AUDIT-1213 MINOR+POLISH sweep — capture verdict (fix-minors)

Builder capture, real builds (`bun run build` exit 0 each package) served
statically on this box (ephemeral ports, shut down after), Chromium via
Playwright, viewport 1140×1400, theme pinned before load. Every frame below
was opened and read by the builder. Probes in `dom-probe.json` +
`upcoming-probe.json`, 0 pageerrors on every page.

## Frames (each opened and read by the builder)

- `launch-status-1140-light.png` / `-dark.png` — the NO LISTING badge is now a
  chip (86px wide in a 1012px card, probe) instead of a full-width bar.
- `edit-1140-light.png` / `-dark.png` — the no-key dead end now shows
  "Contact us" + "Submit a launch" buttons under the message (probe:
  actionsVisible true, hrefs /contact, /submit, both themes).
- `404-1140-light.png` / `-dark.png` — one primary pill (Home) + two quiet
  ghost buttons, one radius family (probe classes: btn / btn btn-ghost ×2).
- `topics-1140-light.png` / `-dark.png` — every topic card ends with a →
  affordance (probe: 4 arrows / 4 cards, both themes). Card interior void
  leg deferred (see receipt).
- `upcoming-1140-light.png` / `-dark.png` — SEEDED BUILD (disclosed): the
  clean build's launches collection is `{}` (no API seed on this box), so
  the capture build was seeded with one scheduled fixture launch
  (`src/content/launches.json`, restored to `{}` afterwards, never
  committed). The scheduled card shows SCHEDULED badge + opens date, name
  and tagline — and NO vote capsule and NO comment count (probe:
  scheduledBoostButtons 0, scheduledCommentLinks 0, both themes).
- `scan-1140-light.png` / `-dark.png` — no backend in harness, so the run
  settled to its honest Failed state; the WAITING steps keep full opacity
  (probe stepOpacity "1" both themes; dark desc rgb(123,210,198) =
  --color-text-muted #7bd2c6 on #163330 = 7.66:1 computed; light
  rgb(72,102,100) on white = 6.25:1). At the old 0.55 opacity the same
  pairs measured 3.39:1 (dark) / 2.41:1 (light) — token math in the pin.

## NOT RUN frames (named, with evidence)

- Winner detail (SCR-30): no built instance exists at HEAD — `weeks` come
  from live launches and the checked-in seed is `{}`; `frontend/dist/
  launches/winners/` holds only `index.html`. The full-width seam is pinned
  at source (`frontend/src/lib/fix-minors.test.ts`); re-shoot when live
  week data exists.
- Confirm per-state heading (SCR-43): no API in harness; the confident
  outcome is driven by the API response, so only the script seam is pinned
  at source (h1 write from `outcome.copy.title`).
- 390px frames: NOT RUN (brief pattern 1140).

Pending on you: nothing approval-gated in this unit.
Next for me: independent judge review of the fix-minors code shas + this
verdict; land through the landing tool on its receipt.
