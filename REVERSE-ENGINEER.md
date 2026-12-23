# ProductsBoost reverse-engineered for WhyKnot — 11 Dec 2026

Commission (Jay, 11 Dec 2026, via Claude lead): *"https://productsboost.com/ is the Whyknot production reference from 0 to 100: all animations, every single thing; just colour will be ours and certain design; motion, components, layouts, user journey, everything to be like them … research and reference, find the best in them, and simply get it sorted, built in ours."*

Status: research only. No code changed, no form submitted, no account created, no billing touched. Patterns, mechanics and timings are described in our own words; no reference logo, text blocks, images or trademark assets are reproduced for build use — captures below are research evidence only, referenced by path.

| | |
|---|---|
| Method today | Live browser (Dia MCP, own claimed tabs, closed after: 5 tabs released, window removed), free public pages only; plus the 14 Nov CSS-level inventory in YardA (`research/productsboost-motion-2026-11-14.md`, 164 motion rules quoted verbatim from served CSS) re-verified live where Dia allowed |
| Screencast | NOT RUN — Dia screencast tools report "Not available on Dia"; replaced by sequential screenshots + in-page animation probes (`document.getAnimations()`) |
| Prior art read | [PRODUCTSBOOST-PARITY-2026-11-14.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/PRODUCTSBOOST-PARITY-2026-11-14.md:1), [PRODUCTSBOOST-SPEC-2026-11-14.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/PRODUCTSBOOST-SPEC-2026-11-14.md:1), [productsboost-motion-2026-11-14.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:1), Whyknot DESIGN.md, [2026-12-11-GOAL.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/memories/jay/drafts/whyknot/2026-12-11-GOAL.md) |

## 1. Coverage — what was seen live today

| Page | Live today (Dia) | Capture (`captures/`) | Animation objects live |
|---|---|---|---|
| `/` home board | Yes | `productsboost-home.png`, `productsboost-home-fullpage.png`, `productsboost-home-hover-vote.png`, `productsboost-splash-early.png` (mid-load-in frame) | 234 |
| `/p/saaslaunchcheck` product | Yes | `productsboost-product.png` (caught the loading skeleton before content swap — see §6) | 40 |
| `/pricing` | Yes | `productsboost-pricing.png` | 31 |
| `/sponsor` | Yes | `productsboost-sponsor.png` | 25 |
| `/leaderboard` (hall of fame) | Yes | `productsboost-leaderboard.png` | 26 |
| `/submit` | Yes, logged-out view only, nothing submitted | `productsboost-submit.png` | 22 |
| `/products` (review directory) | Yes | `productsboost-products.png` | 22 |
| `/search` | Yes | `productsboost-search.png` | 36 |
| `/guides` | Yes | `productsboost-guides.png` | 24 |
| `/week/2026/49` archive | Navigated; screenshot saved in a later failed probe | `productsboost-week49.png` | NOT RUN (debugger detached) |
| Vote hover (live transform) | NOT RUN — vote control does not surface as a named button in the accessibility snapshot; CSS + computed transition stand as proof (§6) | — | — |
| Video screencast | NOT RUN — unavailable on Dia (above) | — | — |

Nov 14 baseline (still the deep inventory): 67 liveable URLs crawled, home/week/leaderboard/pricing/product markup + both CSS chunks read verbatim ([PRODUCTSBOOST-SPEC-2026-11-14.md:16](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/PRODUCTSBOOST-SPEC-2026-11-14.md:16), [productsboost-motion-2026-11-14.md:6](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:6)). What today adds over Nov: splash element bound live in the DOM, skeleton-before-content captured, per-page live animation counts, vote-button live dimensions + computed transition, current route set (`/products`, `/guides`, `/week/<year>/<n>` path style — Nov saw query-param weeks).

## 2. Route inventory (observed)

| Route family | Purpose in one line |
|---|---|
| `/` | Current-week launch board (the spine) |
| `/week/<year>/<n>` + prev/next rail | Past/future week boards, same template, 4 render states (§6) |
| `/p/<slug>` | Product detail: facts sheet, alternatives, FAQ, more-from-week strip, embed badge |
| `/products`, `/c/<category>` | Review directory + category landers (SEO layer) |
| `/search` (+ Ctrl-K) | Search lander, category browse chips |
| `/guides`, `/leaderboard` | Editorial guides; hall of fame (winners archive) |
| `/pricing`, `/sponsor` (+ `?spot=…#book`) | 4-tier money ladder; slot booking with availability counts |
| `/submit`, `/login`, `/dashboard` | Maker workspace; submit sits behind sign-in |
| `/alternatives`, `/refunds`, legal trio, `/contact` | SEO comparison, refund policy, trust pages |

## 3. User journeys (observed, free tier only)

**Visitor.** Lands on the current week board → reads the week rail (current week chip with time-left) → scans ranked rows (rank, logo, name, tagline, category, domain, visits, maker) → opens a product page (facts: week, rank of week, upvotes, maker; description; alternatives; sibling launches) → searches or browses categories → reads guides. Every count on screen is a real computed number (week totals in the stat frame: page views, products, upvotes).

**Maker submitting.** Hero URL field ("your product website" + one button) → `/submit` stepped form (step 1 of a numbered flow, "Submit your product", promises a week on the board + its own page) → sign-in required before it completes. The pitch beside the form names the loop: free launch collects upvotes; visibility benefits unlock by voting on 3 launches or embedding the badge.

**Launch day / week.** Launches compete inside a Monday→Sunday week (stated on the board: "ranked from Monday to Sunday"). The week rail shows past weeks, current week with a live countdown-to-close, and future weeks. Winners roll into the hall of fame; last week's winner is pinned in the right rail ("King of the week" card with crown, most-upvoted count).

**Upvote.** Each row carries a raised vote button at its right edge (arrow chip over a rolling count). Feedback system is fully specified in CSS (§6): hover lift, press squash, click rewards (arrow flick, chip wobble, count roll, floating "+1", sparks, burst ring). Vote state is `aria-pressed`, labelled with the count.

**Profile / product page.** Facts sheet first (week + dates, rank "of N", upvotes, maker), descriptive sections and FAQ under it, "More from week N" sibling strip, alternatives block, embed-badge block with a copyable snippet. Outbound links carry attribution parameters.

**Sponsor / paid.** Four-step ladder on `/pricing`: 1 free launch → 2 one-time boost (badge + raised placement + backlink) → 3 featured banner (1 slot/week, sits under the top 3) → 4 right-sidebar ads (4 slots, shown on every page). Sale pressure is structural, not loud: a persistent sale card in the left rail with a ticking countdown, availability chips per slot ("Spot 1 · Open"), prices beside every slot, booking gated through sign-in with a return-to-spot round-trip.

## 4. Layout grid and page frame (home, desktop 1458px viewport)

Three-column app frame, dotted hairline separators between columns (a recurring separator device — every panel edge is a dotted hairline, not a shadow):

| Zone | Contents, top→bottom |
|---|---|
| Left rail | Search box (Ctrl-K hint) · EXPLORE nav (Launch weeks, Product reviews, Guides, Hall of fame, Search, Alternatives, Pricing, Advertise) · YOUR WORKSPACE (Submit launch, My launches) · persistent boost/sale card with countdown + price · theme switch (light/system/dark) |
| Centre column | Header row (wordmark, current-week pill with time-left, Sign in, Submit launch) · week rail (prev/next arrows, node line W45…W3, current node enlarged with floating label) · hero panel (headline, one-line promise, URL field + button, maker/product/visit counts, AI-read-by row) · "Product launches this week" + one-line explainer · stat frame (24h traffic sparkline with live dot, selected-week page views / products / upvotes) · featured sponsor strip · ranked rows |
| Right rail | Advertise header + "All prices" · sidebar ad card (slot chips 1–4 open, price, Book a spot) · Last week's best (winner card + 2nd/3rd place cards, Share the winners) · footer links |

Board row anatomy (centre column): rank medallion → logo tile (crowned + corner sparkle when boosted) → name + verified/boosted chips → tagline (wraps to 2 lines max) → meta line (category chip, domain, visits, maker avatar+name) → external-link square button → vote button (arrow chip over count). Boosted rows sit above standard rows but below the top 3, in a gold-wash treatment.

## 5. Type, spacing, surfaces (their system — for pattern reading only)

- Faces (live computed): Geist for UI, Geist Mono for micro-labels/countdowns; Nov CSS also loads Bricolage Grotesque + Inter Tight appears in live computed styles on some surfaces. Scale is tight: board headline ≈17px/600, hero ≈16-20px/600 — density comes from small type + tabular numbers, not from large display type ([productsboost-motion-2026-11-14.md:16](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:16) for the font chunks; live computed fonts probed 11 Dec).
- Spacing: consistent small-radius cards (`rounded-xl` tiles), hairline/dotted borders, flat dark surfaces (#0a0a0a family in screenshots), volt-lime accent reserved for live/paid signals, gold reserved for boosted/winner treatment.
- The design language is "console-dark": near-black ground, mono micro-labels in tracked uppercase, dotted rules, glow only on paid/winner elements.

## 6. Motion system — the full spec

Counts today (live `getAnimations()`): home 234, product 40, pricing 31, sponsor 25, leaderboard 26, search 36, guides 24, submit/products 22. Nov CSS census: 164 motion rules, 59 keyframes blocks, 15 transition declarations, 85 animation declarations, 17 reduced-motion blocks ([productsboost-motion-2026-11-14.md:23](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:23)).

### 6.1 Load-in and navigation (live-verified 11 Dec)

| Beat | Spec | Live proof |
|---|---|---|
| Boot splash | Full-screen overlay; mark rises with overshoot and flies up, per-letter word lift at 45ms/letter, progress bar scaleX 0.95s, overlay exit 0.48s | Element present live; computed `splash-out 0.4s cubic-bezier(0.7,0,0.3,1) 1.45s forwards` (Nov CSS read delay 1.05s — ASSUMED changed, live value wins); early-frame screenshot `productsboost-splash-early.png` caught the veil mid-fade with content still loading |
| Page mount | `page-in` 0.38s `cubic-bezier(0.2,0.8,0.2,1)`, opacity 0 + translateY(8px) → rest, on page root | Computed live: `0.38s cubic-bezier(0.2, 0.8, 0.2, 1) both page-in` |
| List stagger | Children rise 0.52s, delay = base + `--i × 55ms` | One `.stagger` container live on home; 55ms cadence from CSS |
| Route transitions | View Transitions crossfade+slide 0.32s `cubic-bezier(0.2,0.8,0.2,1)` | CSS-proven (Nov); live trigger points NOT RUN |
| Header/column entrances | `enter-down` 0.64s, `enter-up` 0.76s (+60ms), `enter-left/right` 0.72s (+120/+200ms), blur(6px)+slide in | CSS-proven; **absent on live home** (0 `enter-` elements) — auth/marketing surfaces only, ASSUMED |
| Scroll reveal | Scroll-driven rise, `animation-timeline: view()`, entry→55% | CSS + one product-page binding (Nov); 0 on live home today |
| Ambient backdrop | Aurora blobs 26/32/38s infinite, floor grid 2.4s, horizon pulse 5s, streaks | CSS-proven; 1 backdrop-family element matched live on home — placement still largely UNPROVEN; rejected for WhyKnot (§8) |

### 6.2 Vote system (the centrepiece)

Live today: button bounding box 56×66px; computed transition `transform 0.24s cubic-bezier(0.3,1.4,0.5,1), background-color 0.22s, border-color 0.22s, color 0.22s, box-shadow 0.26s, filter 0.22s`. (Nov SSR classes read h-12 w-11 — size discrepancy ASSUMED responsive/restyled since; timings agree.)

| Beat | Spec |
|---|---|
| Hover (pointer devices only) | Button rises −2px; arrow chip scales 1.08 with accent wash + inset highlight; arrow −1.5px |
| Press | `scale(0.9)` |
| Click rewards, in order | Arrow flick up 0.46s `cubic-bezier(0.3,1.5,0.5,1)` → chip wobble (scale .7 rotate −8° → 1.18/4° → 1) 0.46s → count odometer roll 0.28s (digit cell 1.2em overflow-hidden) → floating "+1" rise 0.78s → radial sparks 0.62s (angle per spark via custom property) → burst ring scale 1→1.45 fade 0.52s |
| Un-vote | Arrow drops 0.32s; count rolls down 0.28s |
| Idle | Slow shine sweep across the chip, 5.5s loop with pause |

Full verbatim table: [productsboost-motion-2026-11-14.md:126-143](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:126).

### 6.3 Loading, empty, live states

- **Skeleton ("Boosting…" panel):** character loop (rise 18px → squash → fly −64px, fade) 1.3s infinite, synced ground shadow, 3 speed streaks at 0/0.3/0.6s delays, mono tracked label with pulsing ellipsis, inside an `aria-live="polite"` status region. Skeleton boxes pulse background colour sunk↔line 1.4s ease-in-out (a colour pulse, deliberately not a gradient sweep), rows fade by level (opacity 1 / 0.8 / 0.6), per-box delays 0–330ms. **Captured live today** in `productsboost-product.png` before the content swap — swap timing observed only as "skeleton first, content replaces it"; exact millisecond trigger NOT RUN.
- **Board render states (4):** finished-empty (zeroed stat frame + ads), current/finished with data, next-week (lined-up count + scheduled rows), far-future ("Opens Monday" + fact→invitation→CTA empty state). ([PRODUCTSBOOST-SPEC-2026-11-14.md:37-41](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/PRODUCTSBOOST-SPEC-2026-11-14.md:37))
- **Live presence:** ping dot 1s loop, blinking LIVE 1.6s, countdown chips ticking per second (sale card + week pill both live today: "3d 00:25:17" ticking between probes).
- **Indeterminate bar:** translateX sweep 1.1s; static dimmed bar under reduced motion.
- **Reduced motion:** 17 blocks — every custom family killed explicitly, ambient layers off, smooth scroll off, view transitions off. This completeness is itself a pattern to copy 1:1 ([productsboost-motion-2026-11-14.md:206-215](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:206)).

### 6.4 Paid/winner treatments

Gold wash flow 9s alternate, sheen sweep 4.8s, 3px gold edge runner 3s linear with glow, badge glow pulse 2.6s, gold button hover lift −1px with deepening shadow. Spotlight (advertised) rows: gradient pan 14s, word drift 16s, item float 5s, rule draw 0.9s. (CSS-proven Nov; gold placement on live home rows visible in today's screenshot.)

### 6.5 Micro-interactions

Buttons: press `scale(0.95)`, primary sheen sweep on hover 0.7s, glow halo 0.24s. Cards: hover border strengthening + shadow lift, pointer-devices only (`@media (hover:hover)` gates all hover transforms — touch never gets stuck hover states). Header: shadow/background transition 0.24s on scroll state. FAQ disclosure: height animation 0.28s via `details` + `interpolate-size`. Focus: one global 2px outline, offset 2.

## 7. Five more launch/directory sites — best pattern from each

Visited live 11 Dec (Dia screenshots in `captures/ref-*.png`, or fetch where Dia refused). Patterns described, nothing copied.

| Site | What it is | Best pattern to take |
|---|---|---|
| MicroLaunch (`ref-microlaunch.png`, 8 live animations) | Monthly launch platform, light theme | **Multi-axis scored rows**: each leaderboard row carries separate Idea / Product / Roasts star ratings beside one-line verdicts, plus a Month/Week toggle with a big mono countdown ("20d 09h LEFT"). Take: sub-scores per row + period toggle with tabular countdown. |
| Uneed (`ref-uneed.png`) | Daily launchpad, serif-display light theme | **Countdown-to-next-board chips**: "New launches in -- hours -- mins -- secs" + Daily/Weekly/Monthly/Yearly tabs + avatar stack with maker count under the hero CTA. Take: the next-launch countdown trio as the week pill's visual anchor. (Live animation count 0 at capture — its strength is layout/copy, not motion.) |
| BetaList (`ref-betalist.png`) | Daily curated startups | **Date-headed day board with labelled card trio**: "Today" + date eyebrow, topic pill rail, then Editor's pick / Boosted / Sponsor large cards with the label chip on the media corner, "New today — N startups, newest first" honest count line. Take: the pick/boost/sponsor labelling discipline (matches our C3 neutral-sponsored law) and the dated board heading. |
| TrustMRR (fetch, 11 Dec) | Verified-revenue marketplace + Top-100 table | **Fact-card anatomy**: every card carries exactly three numeric facts (Revenue / Price / Multiple) in a labelled grid; the Top-100 is a strict rank table with medal ranks and MoM growth %. Take: the 3-fact labelled grid for launch facts rows (rank / upvotes / visits) and medal-rank table for the hall of fame. |
| Product Hunt (`ref-producthunt.png`) | Daily product board (studied as reference only) | **Dual-counter right rail**: each row ends with two fixed pill counters (comments, upvotes) aligned in columns down the whole board, name-first hierarchy with topic line under the tagline, promoted row shaded and labelled. Take: fixed two-counter column (vote + comment count) — WhyKnot rows gain a comment counter beside the vote button. |

(Uned's serif face and MicroLaunch's purple are theirs; we take structure only — same rule as ProductsBoost, colour/fonts stay ours.)

## 8. Map onto WhyKnot

WhyKnot today (from [2026-12-11-GOAL.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/memories/jay/drafts/whyknot/2026-12-11-GOAL.md): board features 01–15 mostly built on `dj/features`, week archive + screenshot + badge hardening built 11 Dec on lane `c21905e` not yet landed; DESIGN.md locks turquoise/blue tokens, Bebas/Outfit/Caveat, knot hero, hairline borders, ranked rows not cards, sponsored always neutral and never rank-affecting).

| WhyKnot screen | ProductsBoost pattern to adopt | Motion spec (their numbers → our tokens) | Build notes | What stays ours |
|---|---|---|---|---|
| Home / week board (`/launches`, `/launches/week`) | 3-zone frame: nav rail + centre board + right rail with last-week winner + slot availability; week rail with current-week pill + time-left; stat frame (traffic sparkline + week totals) | Page-in 0.38s `cubic-bezier(0.2,0.8,0.2,1)` → new `--ease-out-soft`; row stagger 0.52s at 55ms/row; week-change crossfade 0.2s | Board rows already ranked; add right rail (winner card + 4 slot chips with live counts), stat frame wired to first-party counts only | Turquoise/blue tokens, Bebas display headings, knot in hero/empty states, ranked rows (Jay's pick), no dotted-volt styling — hairlines in `--color-border` |
| Vote button (board rows) | Full anatomy §6.2: arrow chip over odometer count, `aria-pressed`, count in label | Hover −2px + chip 1.08 (0.22–0.26s, press curve `cubic-bezier(0.3,1.4,0.5,1)`); press `scale(0.9)`; click: arrow flick 0.46s → chip wobble 0.46s → roll 0.28s → "+1" 0.78s → sparks 0.62s → ring 0.52s; un-vote mirror 0.28–0.32s | Build/verify `VoteButton` against this anatomy (wave 1 audit); odometer digit cell 1.2em; rewards never block re-click; reduced-motion: all off, count swaps instantly | Our arrow icon (custom set), accent-400 chip, pill radius only here as CTA; counts tabular mono |
| Product/site detail (`/p/<slug>` equivalent: launch + site pages) | Facts sheet first: week + dates, rank "#N of M", upvotes, maker; "more from this week" strip; embed-badge block; FAQ | Facts row rise 0.42s; strip items stagger 55ms; scroll-reveal for lower sections (`animation-timeline: view()`, entry→55%) | Facts row from real events (already partly there); sibling strip excludes self; embed block with copyable snippet | Gradient only on hero text (DESIGN.md), VerifyBadge 6 states in our tokens, no gold-wash rank treatment |
| Maker profile | Simplify per Jay's 11 Dec pick: one badge story, no duplicates; TrustMRR-style fact grid for maker facts | Rise 0.42s sections; number pop 0.32s bounce on stat tiles | Remove duplicate badge surfaces first (audit-bar item 2), then layout: header facts grid (launches / best rank / claims), then launch rows | Knot mark, Caveat hand notes for maker voice, colours/gradient untouched |
| Submit flow | Stepped form, week promise up front ("stays up seven days, collects upvotes, gets its own page"), URL-first entry on home hero | Step transitions 0.28s height/opacity; step-complete tick pop 0.26s bounce at +0.7s (their read-step) | URL field on home posts to existing submit; honest gate copy if sign-in required | Our form components (no native controls), honest empty/status states |
| Pricing | 4-step ladder with "where each option shows" comparison + FAQ disclosure | FAQ `details` 0.28s; chart legend hover cascade (desktop only); tier cards rise 0.42s staggered | Prices only when checkout switch opens (already built closed); comparison table rows = real placement facts | ₹/USD strings must match Razorpay config before any price shows; no scarcity theatre beyond real slot counts |
| Sponsor slots | Slot cards with live availability chips ("1 of 4 open"), featured-under-top-3 + sidebar-every-page placements, booking via sign-in round-trip | Slot chip pulse on availability change; featured card spotlight pan — **ours reduced**: static accent tint, no 14s pan | Availability from existing slots API; every slot labelled Sponsored in neutral ink | C3 law: sponsored never in merit colours, never affects rank — no gold treatment, no edge-runner glow |
| Search | Nav search (Ctrl-K) + category chip browse + results in board-row shape | Focus ring instant; results rows stagger 55ms; loading = colour-pulse skeleton | Mount existing SearchInput in nav (parity plan #9) | Our search component states (empty/error designed) |
| Hall of fame / winners | Permanent winners archive, medal ranks, honest empty state | Winner card boom 0.56s with bounce settle on first view; crown/icon spring 0.7s | Week-archive build (11 Dec, unlanded) becomes the archive spine; winners index year grouping row already queued | Crown → knot/rosette in accent token, no gold-purple gradients |
| Loading / empty (all boards) | Character skeleton panel as `aria-live` status region; 4 board states (empty-current, empty-finished, next-week lined-up, far-future) | Character loop 1.3s infinite (ours: knot tighten/loosen), colour-pulse boxes 1.4s, graded opacity 1/0.8/0.6, delays 0–330ms; indeterminate bar 1.1s | Rebuild skeleton with knot character (N-0172 bespoke states); copy pattern fact→invitation→CTA in our voice | HeroKnot assets, Caveat notes; static poster under reduced motion |
| Header / nav | Sticky header with scroll-state shadow swap; week pill with live time-left; theme switch | Header transition 0.24s; pill countdown ticks 1s (tabular mono, no animation) | `data-scrolled` pattern; pill from real week clock (F13 fix already landed on lane) | Our navigation components, blur ≤12px only on nav (DESIGN.md) |

**Deliberately not adopted:** boot splash (1.9s of theatre before content — optional at most; if ever built, knot-draw not rocket), aurora/floor-grid/streaks ambience (taste-flunk per Nov spec D.11), gold rank-buying treatment (violates C3 + audit-bar item 4 one-palette), volt-lime accent, their fonts, their copy, countdown sale theatre beyond real slot/week clocks, dofollow-for-badge trade and buy-#1 mechanics (racks R1/R2 still Jay's picks, unchanged).

## 9. What changed since the Nov 14 spec (live deltas)

| Item | Nov 14 (CSS) | 11 Dec (live) |
|---|---|---|
| Splash exit | 0.48s at delay 1.05s | 0.4s at delay 1.45s (computed) |
| Splash element | Not captured in scoped DOM | Present in live DOM on every visited page |
| Enter/stagger/reveal on home | CSS-ready, binding unproven | `.stagger` present (1), `enter-*` 0, `.reveal` 0 on home |
| Vote button size | SSR classes h-12 w-11 | Live bounding box 56×66px |
| Week URLs | Query params seen | Path style `/week/2026/49` live (both may coexist) |
| Skeleton | SSR-preloaded, swap unproven | Swap observed live (skeleton frame captured, then content) |
| Live fonts computed | Geist stack from CSS chunks | Geist + Inter Tight + Geist Mono observed |

## 10. Build sequence (updates Nov spec §I with 11 Dec state)

1. **Land what's built:** 11 Dec lane stack (`c21905e` incl. week archive, screenshot, badges) after the week-archive look pick — the archive/board spine the rest hangs off.
2. **Motion tokens + vote:** add `--ease-out-soft` (0.2,0.8,0.2,1) and `--ease-bounce` (0.3,1.6,0.5,1) beside existing 120/200ms tokens; VoteButton full anatomy §6.2; page-in 0.38s on page roots; stagger 55ms.
3. **Board frame:** right rail (winner + live slot chips), stat frame on first-party counts, week pill countdown, dual-counter rows (vote + comments, from the Product Hunt pattern).
4. **Maker-page simplify** (Jay's 11 Dec pick): de-duplicate badges, TrustMRR-style facts grid, colours untouched — before any new surface on that page.
5. **States:** knot skeleton (1.3s character loop + colour-pulse boxes), 4 board states, reduced-motion parity block-for-block with the reference's 17 kills.
6. **Money surfaces:** pricing ladder honesty + sponsor availability/booking round-trip; boost treatment in accent tokens with SponsoredTag neutral (no gold).
7. **SEO layer:** product-page facts completion, more-from-week, embed block, alternatives page, meta templates.

## 11. NOT RUN / open

- Screencast video: unavailable on Dia (tool-stated). Motion evidence = screenshots + live animation probes + Nov verbatim CSS.
- Live vote-click reward sequence: CSS-proven, not clicked through (no account; hover uid unavailable). Build wave must click-verify ours against §6.2 visually.
- Splash composition (mark/letters/bar internals): CSS-proven Nov, live computed style only today; `.splash-mark` selector returned null live — class naming may have changed.
- Skeleton swap millisecond timing; live-counter poll cadence; countdown tick source — observed ticking, mechanism unproven.
- `/week/2026/49` evaluate counts; BetaList/Peerlist in-page animation counts (debugger refused — screenshots + fetch used).
- Racks R1 (unlock gate), R2 (link rel), R3 (counters) from Nov spec §H remain Jay's picks — nothing here decides them.

## 12. Sources

- Live today (11 Dec 2026, Dia): productsboost.com `/`, `/p/saaslaunchcheck`, `/pricing`, `/sponsor`, `/leaderboard`, `/submit`, `/products`, `/search`, `/guides`, `/week/2026/49`; microlaunch.net, uneed.best, betalist.com, producthunt.com (screenshots); trustmrr.com (fetch). Captures in `captures/` beside this file.
- [productsboost-motion-2026-11-14.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/research/productsboost-motion-2026-11-14.md:23) — 164-rule CSS census, verbatim timings.
- [PRODUCTSBOOST-SPEC-2026-11-14.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/PRODUCTSBOOST-SPEC-2026-11-14.md:94) — component + motion port map, racks R1–R3.
- [PRODUCTSBOOST-PARITY-2026-11-14.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/projects/whyknot-live/PRODUCTSBOOST-PARITY-2026-11-14.md:28) — mechanics teardown, trust ceiling.
- `/Users/jay/Development/Projects/PersonalProjects/WhyknotLive/DESIGN.md:6-28` — tokens, knot, gradient, motion tokens (120/200ms), never-list.
- [2026-12-11-GOAL.md](/Users/jay/Development/Projects/PersonalProjects/YardA/yarda/memories/jay/drafts/whyknot/2026-12-11-GOAL.md) — feature states 01–15, screen-audit bar, TrustMRR/simplify pick.
