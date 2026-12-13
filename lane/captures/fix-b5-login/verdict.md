# AUDIT-1213 B5 — admin login (SCR-65, 4/10) — capture verdict

SKILL USED: systematic-debugging — root causes proved at source: glass card `backdrop-filter: blur(32px)` + `clamp(1.5rem,3vw,2.5rem)` radius (admin.css login card), radial-gradient orbs behind it, filled check-tile logo, and the misaligned form traced to tokens.css `.form-group { display:flex }` (a row) with no column override in admin.css, so label and input sat on one row; heading word took `.gradient-text` (accent-200/300 stops) = well under 4.5:1 on the pale light surface.
SKILL USED: test-driven-development — `admin/src/login-visuals.test.ts` written first and run against the parent code: RED 4 pass / 12 fail, exit 1. A same-control-height pin was then added (RED 16 pass / 1 fail, exit 1; the first run of its helper also exposed a test-target bug — the new scoped `.login-card .form-input` selector shadowed the plain `.form-input` lookup, fixed by anchoring the helper, code unchanged). GREEN 17/17, exit 0, after the fix.
SKILL USED: ponytail — smallest login-scoped seam: restyle the existing login classes onto shared token values, delete login-only orb/glow rules, swap the check tile for the existing knot asset. Declined: adding the shared `.card`/`.btn` component classes (their hover lift / pill radius / shine sweep are off-brief for this route; the token values they use are applied directly), and any dashboard glass cleanup (B6/M9 scope).
SKILL USED: visual-proof-delivery — real built admin dist served statically on this box (own ephemeral-port server inside the harness, shut down at cleanup), 1140px light + dark, every frame below opened by the builder; DOM/computed probe beside the frames in `dom-probe.json`. Error frame is a labelled harness paint (see below).
SKILL USED: build-boxes — all compute on this box (`devin-box`, VM3 slot): install 0, typecheck 0, lint 0 (42 pass incl. tokens-sync OK), build 0 / 7 pages, at code sha `b244c18d698053d36ade1943af253d122524d13d`.
SKILL USED: not-done-until-verified — RED/GREEN + gate exit lines at exact code sha `b244c18d`; FE/backend gates NOT RUN (untouched, named below). Independent judge review pending (no self-review).

## What changed (code sha `b244c18d`)

| Surface | Defect | Fix |
| --- | --- | --- |
| Login card (BLOCKER) | Glass: `rgba(255,255,255,.08)` + `backdrop-filter: blur(32px)`, radius up to 2.5rem, glow inset shadows, gradient top hairline | Solid `var(--color-surface)`, `1px solid var(--color-border)`, `border-radius: var(--radius-lg)` (12px), `var(--shadow-sm)`; `::before` gradient hairline deleted |
| Background (BLOCKER) | Three animated radial-gradient orbs (`orbFloat`) over a flowing gradient wash (`backgroundFlow`) | Orb markup and all `.floating-orbs`/`.orb*`/`orbFloat`/`backgroundFlow` rules deleted from admin.css (incl. the responsive `.orb-*` sizes); container is plain `var(--color-bg)` |
| Logo (BLOCKER) | Filled check-tile SVG in a pulsing gradient tile (`logoPulse`) | Existing knot asset `/images/logo-y-knot-transparent.png` at 48×48 display size, centred, no tile/glow |
| Heading (MAJOR) | "ADMIN" in bright turquoise gradient text, under 4.5:1 on light | Plain `<h1>Admin Login</h1>` in solid `var(--color-text)`: 15.29:1 light / 10.90:1 dark on the card surface (token math in test + browser probe agree) |
| Form column (MAJOR) | Label left of input on one row (tokens flex-row `.form-group`), input narrower than the button | Scoped `.login-card .form-group` column; label above full-width input; input and submit button both 100% wide and both `var(--input-height-lg)` tall (44px, probe-measured equal) |
| Input / button / error | Translucent glass surfaces, animated gradient button, glass error box | Token solids: `--input-bg`/`--input-border`/`--input-radius` + focus ring tokens; button `--btn-primary-bg`/`-fg`/`-border` + `--radius-lg` (hover `--btn-primary-bg-hover`); error `--color-error-container`/`--color-on-error-container`. No `backdrop-filter` in any login rule |

Consumer grep before touching shared CSS (admin/src pages + layouts):

- `floating-orbs` / `.orb*` / `orbFloat` / `backgroundFlow`: **login-only** (only `pages/index.astro` consumed them) — admin.css rules deleted.
- `.gradient-text`: **not login-only** — dashboard, submissions, comments, claims, reviews (×2) still use it. The shared rule is **kept untouched**; only the login heading's use was removed. Its cleanup belongs to B6/M9.
- `.form-*` / `.btn-primary` / `.error-message` / `.login-*`: login-only in astro pages/layouts, so restyling those admin.css rules changes no other page. (tokens.css also defines `.form-input`/`.btn-primary` variants from the synced frontend system; untouched — see boundary.)
- `logoPulse` / `buttonGradientShift` keyframes: only the login logo/button rules used them — deleted with those rules.

Boundary (named, per brief): tokens.css is synced from frontend and was **not** hand-edited (sync contract; lint's tokens-sync check passes). It still contains `.orb`/`.gradient-text` definitions, but the login route no longer renders any orb element or gradient heading, so nothing glass/orb paints on this route. Dashboard glass cards/headers in admin.css (`.admin-header`, `.stat-card`, controls, etc.) are untouched — B6/M9 scope, not B5.

Owned files touched: `admin/src/pages/index.astro` (orb markup, knot img, plain heading), `admin/src/styles/admin.css` (login-scoped hunks only, listed above; responsive orb sizes removed), `admin/src/login-visuals.test.ts` (new).

## Real run (built dist, static serve; error frame harness-labelled)

- `login-1140-light.png` (builder-opened): white solid card, hairline border, knot mark centred, solid dark "ADMIN LOGIN", PASSWORD label above the full-width input, pale-teal Sign In button exactly the input's width. No glow, no glass, no orbs.
- `login-1140-dark.png` (builder-opened): same column on the dark surface token; heading, label, input and button all legible; knot mark visible.
- `login-1140-light-error.png` (builder-opened): **harness paint, labelled** — Playwright route stub answered `POST /admin/login` with 401 `{error: invalid_credentials}` (no real backend on this box), and the page's own script painted "Invalid password. Please try again." on the solid token error surface, cleared and refocused the input. The backend's real wrong-password response was not exercised.
- Probe (`dom-probe.json`, 0 pageerrors, no horizontal overflow: scrollWidth = clientWidth = 1140 in all frames): card computed `backdrop-filter: none`, radius 12px, border 1px token colour in both themes; heading `background-image: none`; 0 `.orb`/`.floating-orbs` elements; knot img complete at 48×48; label above input, same left edge; input width = button width = 347px, height = button height = 44px; heading contrast on card 15.29:1 light / 10.90:1 dark; admin nav stays hidden on the login route.

## NOT RUN

Live production verification (production serves the old build until landing + deploy); a real wrong-password round-trip against the backend (error frame is the labelled route-stub paint above); FE/backend gates (untouched); 390px frames (brief specified 1140; the card is `width:100%`/`max-width:440px` with the existing ≤768px padding rule kept, not pictured); dashboard glass/orb cleanup and the shared `.gradient-text` rule (B6/M9 scope, named above). Independent judge review pending.

Pending on you: nothing in this unit.
Next for me: independent judge review of `b244c18d` + this verdict; land through the landing tool on its receipt.
