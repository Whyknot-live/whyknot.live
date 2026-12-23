# AUDIT-1213 M6 small-code bundle — capture verdict (2026-12-13)

Builder frames, every one opened and read by the builder. Real seeded build:
throwaway stub API (sites/launches rows at build time; reviews, watches and
comments at runtime), 1140px, light unless named. DOM probe: `dom-probe.json`.

- `profile-reviews-light.png` — "Grace Hopper @grace" with a clear gap (probe:
  meta class `review-author-meta`, display flex, gap 8px). Before the fix the
  name and handle collided.
- `alertprefs-light.png` — all four switches paint OFF (thumb left, pale track,
  no halo) beside "Turn on Watch to save an alert choice." The stub watches
  answer carries watching:false with three default alerts ON; probe shows all
  four switches aria-checked=false + disabled after paint, track box-shadow none.
  (The email field reads pale by the J-14 disabled-legibility floor; it is
  disabled by paintEmail and the note says why. Not an M6 seam.)
- `alternatives-light.png` — each row names its site once; rings read
  "WHYKNOT SCORE" (probe ring labels ×3), no panel hint, and the page body
  carries the derived explanation exactly once (probe: "Derived automatically"
  ×1, "Not curated" ×0 in body text; meta description keeps pinned wording).
- `comment-form-light.png` — signed-out: Post comment paints muted pale
  (probe background rgb(229,247,245), the surface-container-highest token, text
  the muted token) beside Sign in to comment, which stays present. No session
  in the browser context, thread painted from the stub first.
- `boost-pill-light.png` — horizontal pill: arrow chip then 42 in one row,
  same height as Visit website beside it (probe flex-direction row, 78×46px).
- `profile-reviews-dark.png` / `alternatives-dark.png` — same surfaces in dark:
  author gap present, rings labelled once each.

NOT RUN: 390px frames (brief did not ask); dark for alertprefs/comment/boost
(brief: dark for profile + alternatives); live production (no deploy — landing
is the lead's on a green receipt for the exact code sha).
