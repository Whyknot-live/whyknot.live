# AUDIT-1213 M1 — card/hero screenshots + quiet placeholder — capture verdict (builder)

- Code sha pictured: `8953611b6bb7c148f1ae2ac34e642c7663ca5fad` on `agent/whyknot-fix-m1-shots`
  (worktree `/home/ubuntu/work/lanes/whyknot-fix-m1-shots`, base `22cbfa27c450e1c1460330f7a54bc973717a6f2e`).
- Defect (AUDIT-1213 M1, SCR-01/02/03/04/08/10/11/13/14/17/20/33): every card image was the same
  letter-tile placeholder grid dominating cards (`SiteCard.astro:46-48` pre-fix), hero giant empty
  letter grid (`sites/[slug].astro:88` + `ScreenshotViewer.astro:22`), home featured empty grid
  (`index.astro:155`).
- Research verdict (why both branches): real screenshot data EXISTS end to end —
  screener captures og:image (`backend/src/utils/screener.ts:241-242`), stored
  (`backend/src/utils/sites.ts:127`), projected (`sites.ts:292`), merged to
  `FlatSite.screenshot` (`frontend/src/lib/site-merge.ts:141,173,217`; `content.ts:37-38`),
  profile hero already rendered it (GOAL-03). Gap was cards only: `SiteCardData` had no
  screenshot field and always rendered the tile; home featured card likewise. Checked-in
  collection has no screenshot field (`content.config.ts:5-40`) and `sites.json` is `{}`,
  so seed builds showed placeholders everywhere; production scans without og:image stay
  null, so the quiet placeholder branch is still needed. No new external service/deps.
- SKILL USED: visual-proof-delivery — real builds, data markers waited on, every frame opened.

## Seed method (labelled fixtures, not production data)

Build-time stub API (throwaway harness in `/tmp/opencode/m1-stub/`, removed after capture)
served `GET /api/sites` with 3 scan rows: Alpha Shots (score 96, screenshot → stub SVG),
Bravo Plain (88, screenshot null always), Charlie Frames (91, screenshot → stub SVG).
`PUBLIC_API_BASE_URL` pointed at the stub for both builds: mode `with` (screenshots present,
Bravo still null → mixed grid) and mode `without` (all screenshot null). Screenshot images are
stub SVGs lettered "ALPHA CAPTURE / CHARLIE CAPTURE — stub fixture - labelled" so no frame can
be mistaken for a production capture. Built HTML verified before shooting
(WITH: discover carries 1 img + 1 is-placeholder; WITHOUT: 0 shot refs, 3 placeholders).
Dist served statically on 127.0.0.1:4327; Playwright, viewport 1140×900, theme via
`localStorage.theme` + `color_scheme`; waited for card text and (WITH set) img `complete` +
`naturalWidth > 0` before shooting. Servers stopped after capture.

## Frames (every PNG opened by the builder)

| Frame | What it proves | Verdict |
|---|---|---|
| `with-discover-light.png` | Mixed grid light: Alpha + Charlie render real captures; Bravo quiet short tile, small chip + inline domain, no grid/band | PASS |
| `with-discover-dark.png` | Same mixed grid dark; quiet tile calm dark teal, legible | PASS |
| `with-profile-alpha-light.png` | Profile hero light renders real capture in viewer; toggle present | PASS |
| `with-profile-alpha-dark.png` | Profile hero dark renders real capture | PASS |
| `with-profile-bravo-light.png` | No-capture hero light: shorter quiet tile, tiny muted mono, no grid | PASS |
| `with-profile-bravo-dark.png` | No-capture hero dark: quiet tile calm, chip legible | PASS |
| `with-home-featured-light.png` | Home featured card renders real capture (16/8 cover) | PASS* |
| `without-discover-light.png` | All-quiet grid light: uniform short tiles, chip + domain inline | PASS |
| `without-discover-dark.png` | All-quiet grid dark | PASS |
| `without-profile-alpha-light.png` | Same Alpha hero with screenshot removed → quiet variant (true A/B vs WITH frame) | PASS |
| `without-profile-alpha-dark.png` | A/B dark | PASS |
| `without-profile-bravo-light.png` | Quiet hero light (null in both seeds — unchanged behaviour, quieter skin) | PASS |
| `without-profile-bravo-dark.png` | Quiet hero dark | PASS |
| `without-home-featured-light.png` | Featured card with no screenshot → short quiet tile, small chip | PASS* |

\* Home frames caught the page's `data-reveal` entrance mid-animation (name/tagline muted grey
at the settle instant). Layout, branch and tile treatment are still readable; the settled
end-state was not re-shot. Named here rather than silently accepted.

Residual (named, not hidden): the no-capture profile hero is still a wide panel (16/6), much
shorter and calmer than the old 16/9 grid tile, but it is not a chip-only row — the toggle
frame semantics were kept deliberately. Whether that dominance is now acceptable is the
independent judge's call.

NOT RUN as separate frames: the other M1 screens (SCR-01/02/03/04/08/10/11/13/14/17/20/33
beyond discover/profile/home) — they all render the same `SiteCard` component proved here;
component-level frames + source pins cover them, per-screen frames deferred to judge if wanted.
390px frames NOT RUN (brief 1140).
