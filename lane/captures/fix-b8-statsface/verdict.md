# B8 captures verdict — /stats error face + board stat frame retry (2026-12-13)

Builder-opened frames, real frontend build (`bun run build`, exit 0) served
statically on 127.0.0.1:4399, Playwright chromium, viewport 1140×900.

## Harness (labelled)
- Route stub on `**/api/stats`: mode `abort` aborts the request (fetch rejects
  → the real error path in both fetchers); mode `ok` fulfils the B0 envelope
  `{ok:true, readAt:<now Z>, stats:{launches:2,sites:3,votes:5,claims:3,views:119,viewsByDay:[0×12,7,12]}}`.
  No production backend contacted. Happy-path stub replaces B0's real-Mongo
  harness (the data path is B0's, untouched here; the stub fulfils its envelope).
- Retry proof is runtime, not source-only: each retry click increments the
  stub hit counter and the painted result is shot after.

## Frames (each opened and looked at by the builder)
- `stats-error-1140-light.png` — stub abort. Compact centred panel: honest
  sentence verbatim + "Try again" button. No grid, no zeros, no dead void face.
  Stub hits: 1.
- `stats-error-1140-dark.png` — same, dark. Panel/button legible on dark tokens.
- `stats-retry-success-1140-light.png` — same page, stub flipped to ok, real
  click on #stats-retry. Hits 1→2, grid painted 2/3/5/3/119, "Counted today.",
  error panel hidden (asserted in harness).
- `stats-happy-1140-light.png` — direct ok stub. Grid identical to the
  retry-success frame (happy path unchanged).
- `board-stats-error-light.png` — /launches, stub abort, section shot. Honest
  sentence + Try again inside the notice panel; skeleton gone, no figure.
- `board-retry-success-light.png` — real click on the board retry, stub ok.
  Hits 1→2, figures 2/5/119 painted, "Counted today.", error hidden.
  (Sparkline label at the crop edge is the pre-existing series SVG, untouched.)
- `board-stats-stale-light.png` — figures loaded, stub then aborting, stale
  notice's retry dispatched by the harness (`element.click()` on the hidden
  stale control — labelled: no visible post-load trigger exists on the frame
  today, so the stale branch is exercised by re-invocation, not a user click
  from the happy face). Loaded figures stay, notice reads "Showing the last
  totals we could read (Counted today). They may no longer be current." with
  its own Try again; read-at timestamp preserved, nothing redrawn/invented.

## Not pictured
- BundleFallback forced path (bundle never runs): button carries the inline
  `wkBoardStatsAlive` reload guard — source-pinned, not pictured (a dead-bundle
  shot would need chunk blocking; the same panel paints via the fetch-fail path above).
- 390px frames: panels wrap (flex-wrap); brief named 1140.
- Live production: NOT RUN (deploy is the lead's push, J-21).
