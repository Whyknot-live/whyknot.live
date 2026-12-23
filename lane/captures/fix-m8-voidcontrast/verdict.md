# AUDIT-1213 M8 — void + contrast + legal H1: builder verdict (2026-12-13)

Builder session `ses_d92da759dffewRu5i2Sdw4oLev` (VM3/devin-box, Ember 1.1 Max).
Independent judge after — no self-review. Fix round 1 used (button stretch, below).

- Code branch tip: `ac81c9409fc475e9cd49ac24676a0273a87ca24c`
  (base `e5955d3bf73f8dd6319337e4d3f963146c5b65ac`; commits B `d722aac`,
  A `640f04f`, C `64fbbeb`, fix-round-1 `ac81c94`). Captures commit sits on top.
- Method: real frontend builds (plain 55pp; seeded-newsletter 56pp harness-only,
  seed reverted, never committed), Python Playwright + Chromium, served
  `127.0.0.1:18741`, viewport 1280×1400 (tall, matching the audit void pattern),
  theme via localStorage. Every frame below was opened by the builder.
- Probes: `probe-plain.json` (void geometry + contrast + H1), `probe-seeded.json`
  (newsletter taglines), `probe-report.json` (report panel). 0 pageerrors all runs.

## Per-page checklist (brief A/B/C)

| Screen | Verdict | Evidence |
|---|---|---|
| SCR-39 scan | FIXED (centred) | `scan-full-{light,dark}.png`: step block centred (content 470→1042 in 1400vh, gaps 394/358). Frame shows error-after-503 state (route-delayed fetch did not hold loading state — loading frame NOT RUN, shell centrings identical in both states). Dark waiting-step dimness (`.scan-step` opacity .55, screener.css:344) DEFERRED — not in brief B list. |
| SCR-40 report empty | FIXED (panel) | `report-empty-{light,dark}.png` = unavailable sibling (same `.report-empty` class/rule; API unreachable in harness → unavailable branch). Computed panel both branches: 1px solid border, 12px radius, bg-alt (light rgb(233,251,250), dark rgb(15,38,36)) — `probe-report.json` + probe-plain hidden-branch values. Empty-branch frame itself NOT RUN (needs reachable empty report id). |
| SCR-43 confirm | FIXED (centred) | `confirm-full-{light,dark}.png` centred (577→951, gaps 501/449; frame shows network-error outcome, API unreachable in harness). Static-H1-per-state minor NOT in brief A scope — untouched. |
| SCR-45 status | FIXED (centred) | `status-full-{light,dark}.png` idle block centred (594→918). Checked/error branches unchanged (B8/M7 owned). |
| SCR-49 success | FIXED (centred + tagline) | `success-full-{light,dark}.png` centred (586→942); tagline muted: light #486664 6.25:1, dark #7bd2c6 7.66:1 on surface (DOM computed). |
| SCR-50 failure | FIXED (centred + grouped + guidance) | `failure-full-{light,dark}.png`: block centred (630→885, gaps 554/515), actions grouped left primary + ghost secondary, retry guidance line present. Worst baseline (bottom 350px) gone. |
| SCR-53 about | FIXED (centred + prose cap) | `about-full-{light,dark}.png` centred (416→1112); paragraphs cap 66ch (2-line measure in frames). Knot-scribble minor NOT in brief scope — untouched. |
| SCR-55 careers | FIXED (panel + centred + cap) | `careers-full-{light,dark}.png`: shared EmptyState panel ("No open roles yet" + page's own future-roles sentence), block centred (473→1055), prose capped. No fabricated roles copy. |
| SCR-56 contact | FIXED (centred + cap) | `contact-full-{light,dark}.png` centred (497→1015), prose capped. No invented response-time copy (centring only). |
| SCR-57 feedback | FIXED (centring only) | `feedback-full-{light,dark}.png` centred (539→973). Form/retitle is M22, separate later unit — deliberately NOT built here. |
| SCR-70 comments empty | ALREADY DONE — skipped | M10 (`6d60658`) landed filter-aware copy + standard token panel (`admin/src/pages/comments.astro:13-15,57-60,182-185`). Verified at HEAD; no M8 change. |
| SCR-41/42 newsletter body | FIXED (muted role) | Seeded harness frames `newsletter-archive-full-*`, `newsletter-issue-full-*`: card/deal/sponsor taglines muted. DOM: light 6.25:1, dark 7.66:1 on surface (probe-seeded). Seed was harness-only, reverted. |
| SCR-47 pricing buttons | HARDENED + pinned | Featured accent-card outline: accent-600 (4.53:1 on accent-100 stop) → accent-700 light-scoped (7.29:1 worst stop, 5.48→on accent-50 higher). DOM dark unchanged white 8.31:1. Plain outline (blue-700 on-secondary) 8.19:1 light pinned. `pricing-featured-{light,dark}.png`. |
| SCR-48 sponsor buttons | PINNED (already ≥4.5) | Light outline DOM rgb(20,84,119) on white 8.19:1; dark white 11.66:1. No colour change needed — pins hold it. `sponsor-outline-{light,dark}.png` (element clips). |
| SCR-59/60/61 legal H1 | FIXED (fill reset) | Root cause measured: `-webkit-text-fill-color: rgba(0,0,0,0)` both themes (gradient `.page-title` fill never reset by legal override); nav clearance was already fine (H1 top 160 vs nav bottom 76). After: fill = text token (light rgb(9,42,40), dark rgb(197,239,233)), H1 visible above date line. `privacy-top-{light,dark}.png` (terms/cookie share the one rule; pins cover all three). |

## Void numbers (1280×1400, light; dark within ~5px)

Baseline (pre-fix probe): failure bottom 350, careers bottom 462, confirm panel
bottom 481, success grid bottom 484, status bottom 503, contact bottom 646,
feedback bottom 553, scan shell 159→707, about bottom 836 — all top-pinned.

After (content span, gaps above/below in viewport): failure 630→885 (554/515),
success 586→942 (510/458), careers 473→1055 (397/345), scan 470→1042 (394/358),
confirm 577→951 (501/449), status 594→918 (518/482), about 416→1112 (340/288),
contact 497→1015 (421/385), feedback 539→973 (463/427). No page top-pinned.

## Scope notes / honesty

- Fix round 1 (own frames): stage column stretched direct-child CTAs
  (careers/status/feedback) full width → `.stage-center > .btn { align-self:
  flex-start }` + pin; frames re-shot. First report capture hit the static
  server's 404 (wrong path) → re-shot via the prerendered shell.
- Scan frames show the error state, not loading (labelled above).
- Confirm frames show network-error outcome (no API in harness); centring is
  state-independent (panel position), outcome copy variants NOT RUN here.
- Featured-outline DOM ratio (9.30:1 light) composites over page bg and
  ignores the gradient image; the binding number is the source pin's
  worst-stop token math (7.29:1 on accent-100).
- 390px frames NOT RUN (tall-desktop void pattern per brief).
- Backend/admin gates NOT RUN (untouched; SCR-70 verified by source read).

Pending on you: nothing approval-gated in this unit.
Next for me: independent judge review of `ac81c94` + captures commit.
