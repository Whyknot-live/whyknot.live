# Board-states interim (26B) — week empty-eyebrow suppression: capture manifest

Unit: suppress the week board's epoch-derived eyebrow dates when the board is
empty. Empty-library build is the pictured state (`frontend/src/content/launches.json`
is `{}` at head, so both builds render the Quiet week empty state).

## Method (honest)

- BEFORE: `git archive 31215654ffc5` extracted to `/tmp/opencode/week-before`,
  `frontend/node_modules` symlinked from the working tree, `bun run build`
  (exit 0, 53 pages), served on `http://localhost:8811`. No stash, no checkout
  of the working tree.
- AFTER: working tree with the fix, `bun run build` (exit 0, 53 pages), served
  on `http://localhost:8812`.
- Captures: Playwright (python) house pattern — fresh context per shot,
  `localStorage.setItem('theme', …)` init script, viewport 1280x900 and
  390x844, `/tmp/opencode/week-eyebrow-captures.py`. Diagnostics log in
  `capture-before.txt` / `capture-after.txt` (eyebrow text, bodyHas1970,
  quietWeek, themeAttr, innerWidth per shot).
- Built-HTML extraction in `eyebrow-evidence.txt`.

## Result per shot

| shot | eyebrow (DOM) | body has 1970 | Quiet week |
|---|---|---|---|
| before-1280-light | Launch board · 1970-W01 · 25 Dec – 1 Jan | true | yes |
| before-1280-dark | Launch board · 1970-W01 · 25 Dec – 1 Jan | true | yes |
| before-390-light | Launch board · 1970-W01 · 25 Dec – 1 Jan | true | yes |
| before-390-dark | Launch board · 1970-W01 · 25 Dec – 1 Jan | true | yes |
| after-1280-light | Launch board | false | yes |
| after-1280-dark | Launch board | false | yes |
| after-390-light | Launch board | false | yes |
| after-390-dark | Launch board | false | yes |

H1 "This week", breadcrumb, tabs, and the Quiet week empty state are unchanged
in all eight (verified visually on the 1280-light pair and by DOM diagnostics
on all eight). The site-totals error line visible in both is the pre-existing
no-API frame state, identical before/after.

## Files (12)

before-1280-light.png, before-1280-dark.png, before-390-light.png,
before-390-dark.png, after-1280-light.png, after-1280-dark.png,
after-390-light.png, after-390-dark.png, capture-before.txt,
capture-after.txt, eyebrow-evidence.txt, manifest.md
