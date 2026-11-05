# WhyKnot.live
## Where this agent runs decides what it may compute (OWNER.md rule 23b; Jay's pick 2026-11-05)

This block is in the repo on purpose: a clone carries no `~/.agents`, so a machine that is not Jay's Mac still reads
the rule. Test first, in one line: if `~/.agents/OWNER.md` exists, this is Jay's Mac; if it does not, it is not.

- On Jay's Mac: the no-compute law stands as written - no builds, test suites, linters, typechecks, formatters,
  installs, renders or background jobs there. Compute goes to a named compute box over ssh.
- Anywhere else - a cloud runner, CI, a container, any machine this repo was cloned onto: compute here. Install the
  toolchains and the project dependencies this project needs and run its own gates and suites. Do not hunt for Jay's
  ssh boxes; their absence is never a blocker and never a reason to report a gate blocked on them.
- Versions come from this project's own pins (`.tool-versions`, the lockfile and engine fields, the CI image, a Flutter
  or SDK version file), or the latest that config allows. Jay's personal LTS parity binds the Mac and his two named
  boxes only; a foreign machine does not chase it, and a project update on his machines happens when he asks for it.
- Proof from a non-Mac machine: a fully green local run may back a landing only when Jay's boxes are unreachable, and
  its receipt says `machine-attested`, names the gate list it ran and quotes each real exit line. A box receipt stays
  the preferred proof. A database, credential or service this machine does not have is reported NOT RUN with its
  reason - never skipped, never waived, never bought green.

`~/.agents/PROJECT-RULES.md` is the canonical text of this block and `~/.agents/MACHINES.md` names the three machine
classes; if a repo copy and PROJECT-RULES.md ever disagree, PROJECT-RULES.md is right and this copy gets corrected.


Jay's law is `~/.agents/OWNER.md`, with `~/.agents/MACHINES.md` and `~/.agents/box-jobs.md`. It wins over this file.
This file holds only WhyknotLive facts: what is here, how to build and check it, its branches, and its risks.
UI acceptance, the Always list and the definition of done: `~/.agents/PROJECT-RULES.md`.

WhyKnot is a curated directory for discovering innovative websites, creative tools and web experiences
(README "About"). Its money loops are self-serve site submissions, launch events, labeled sponsored
slots, Verified/Pro/Team plans and a weekly newsletter (docs/roadmap/README.md, phases/P1). It is for
makers who want their site found and for people who browse the web's hidden gems. Surfaces: `frontend/`
(Astro, static output, the public site), `backend/` (Hono + MongoDB API on Bun), `admin/` (Astro, static,
waitlist and admin dashboard), `scripts/` (deploy check, pre-push). Alpha launch was 2026-09-19; full
launch is 2026-10-09 (README; alpha is done, confirmed by the owner 2026-09-29). Deploy is due one week
before launch (about 2026-10-02) and only when the owner says so.

## What makes it special (never compromise)
- Our own taste: the turquoise/teal token system, the knot mark and easter eggs, the hero gradient text.
  No outside brand palettes or other platforms' component looks.
- Self-reliant trust and money (docs/roadmap/CONSTRAINTS.md): no third-party payments beyond Razorpay,
  no third-party verification. Verification is our DNS checks, our Screener and human review.
- Sponsored is always labeled, neutral in color, and has zero input into ranking (C3).
- Strictly custom components: no third-party UI libraries, no native browser chrome on controls
  (select, details, dialog, checkbox were all replaced with custom ones).
- Honest states: features whose backend does not exist render real empty states and never fake data.
- Planned surfaces are built, never deleted (owner, 2026-10-25). A planned page, link, nav item or
  feed gets researched and built. Deleting one needs an explicit owner decision. A dead link in
  production is a bug, not a cleanup opportunity.

## A note from Jay
I want WhyKnot to feel handmade and premium, not like a template. I stay loyal to WhyKnot's own taste and
get angry when agents copy another platform's colors or fonts. Research first, then build, and ask me
before assuming. Quote: "we stay loyal to whyknot design taste not anyother platfroms".

## Glossary
- Product name: "WhyKnot" / whyknot.live, always without a question mark (owner, 2026-09-29).
- Screener: our own automated site check pipeline (P2). Launch board, Sponsored slot, Maker claim,
  Verified badge (6 states only), 5-3-1 newsletter, Idea-vs-Execution reviews.
- "the loop": user-facing name for the former waitlist (commit 46ec5f8 "rebrand waitlist to public loop").
  Keep the split (owner, 2026-09-29): users see "loop"; API routes, admin and database keep "waitlist".
- Do not say: "Product Hunt style" or "Cloudflare style" in user-facing work. Do not add the word
  "parent company" on consumer surfaces (see profile).
- "Alpha Community" is marketing copy only (the hero's main gradient phrase), never a product tier
  (owner, 2026-09-29).

## Ways to hurt yourself here
- Secrets: never copy keys, secrets or OTPs from chat into docs, code or commits. Keys live only in gitignored `backend/.env`. Live mode keys never touch this repo.
- Deploys: the owner said "Deployment will only happen 1 week before launch not before that". Do not
  deploy, and do not push staging/development Render changes, unless told.
- Design drift: agents added Cloudflare orange and Product Hunt style components and changed fonts; the
  owner objected loudly. Reuse the existing tokens and fonts only.
- Parallel writers: sessions have split ownership by file list ("you own ONLY these files"). Another
  session may be editing. The working tree is dirty; check `git status` and do not revert others' edits.
- Ranking: never add a sponsored field to a ranking input; never make Sponsored use merit colors.
- Tooling trap: `astro check` is gone. It cannot run on TypeScript 7 (Astro's own check needs the
  TypeScript programmatic API, which TS 7 does not ship), and it also broke on the path with spaces
  (docs/roadmap/payments-local-test). Use `bun run typecheck` and `bun run lint`.
- Deploy trap: Render installs the frontend with **npm**, not bun, and npm refuses peer conflicts
  outright. A package that pins an old TypeScript peer (@astrojs/check wanted TS 5) failed the
  whole production build. Keep peer ranges installable by npm, and keep a dependency in the
  package that imports it (astro-pagefind belongs to frontend/, not to a root package).

## Hit every surface
Before calling a change done, say which of these applied:
- Surfaces: frontend (public site), backend (API), admin, docs, design-system page.
- Entry points: navigation, search input, footer, cookie consent, pricing CTAs, submit and claim flows.
- Reverse states: every way in has a way out and a way to see it (create/delete, open/close, watch/unwatch).
- Light and dark theme, each interactive state (default, hover, active, focus-visible, disabled, loading,
  success, error, empty), reduced-motion and no-WebGL fallbacks for animated pieces.
- Contracts: content shapes in `frontend/src/content.config.ts` and `frontend/src/lib/content.ts`; Zod
  schemas and routes in `backend/src/routes/`; tokens in `frontend/src/styles/tokens.css`, which is the
  single source and is synced to admin by a generated copy.
- Docs: does this make existing guidance wrong (README, docs/, docs/roadmap, this file)?

## Build, run and verify
- Bun only. Personal project: builds and tests run on the remote build box, not the Mac (see profile).
- Frontend (`frontend/`): `bun run dev`, `bun run build`, `bun run typecheck`,
  `bun run lint` (oxlint plus `scripts/check-tokens.mjs`). Backend (`backend/`): `bun run dev`,
  `bun run typecheck`, `bun run lint`, `bun test`. Admin (`admin/`): `bun run dev` (port 4322),
  `bun run build`, `bun run typecheck`.
- Smallest proof: typecheck and lint in the touched package, plus a frontend build for any page or CSS
  change, plus `bun test` for backend changes.
- CI owns full pipelines (.circleci/config.yml, .github/workflows codeql and labeler); `scripts/pre-push.ts`
  mirrors them.
- Static or SSG only. The owner said "keep it static or ssg but not ssr". `output: 'static'` in
  frontend/astro.config.mjs and admin/astro.config.mjs.
- Styling rules: no `<style>` blocks, no inline styles, centralized CSS under `frontend/src/styles/`
  (import order in `components/index.css` matters). No new npm dependencies without the owner.
- Backend rules: TypeScript strict, Zod on every input, generic client errors (`{ error: 'server_error' }`),
  detailed errors logged only, env validated in `backend/src/utils/env.ts`, rate limiting and security
  headers via middleware. Copy the patterns in `routes/waitlist.ts` and `routes/payments.ts`.
- Lint is oxlint (the owner: "ditch eslint use oxlint"); TypeScript 7 native is the target.
- Git: commit only when told, to `development` unless the owner names another branch. Branches: main,
  staging, development (there is no `develop`). Stage explicit paths only.
- Docs tone: address the general public ("users", "contributors"), not "you". No emojis (owner rule
  overrides the old guide's sparing-emoji allowance).

## Taste
See DESIGN.md (the full system; it wins on conflict). Direction: WhyKnot's own turquoise/teal system, soft not harsh colors (no pure white or
black surfaces, contrast at least 4.5:1, light and dark pair for every token), sleek not bulky (8pt grid,
hairline borders, small radii, pill shapes only for CTAs), exactly three fonts: Bebas Neue (display),
Outfit (body), Caveat (hand), plus system mono. Fonts are locked: "no font change".
What the owner has praised or demanded:
- The hero text gradient: "the gradit of the hero text was lovel keep that in for both light adn dark".
  The "Alpha Community" gradient is "the main gradient".
- The knot mark should be the hero of the brand (owner: "the knot shall be the best of the thing"), used in many places as props, with handwriting font and
  human touches and easter eggs. Section-to-section Three.js and React-Bits-style islands are welcome.
- Cloudflare-like animation and immersion is liked for motion and polish only, never its colors.
- Copy in a Christopher Nolan cinematic-minimalist voice: short, declarative, no puns, no exclamations,
  no emojis.
- Owner dislikes: glass cards ("not glass smtg else"), split hero layouts, empty backgrounds, generic
  "AI slop" chips and breadcrumbs, native browser controls, other platforms' looks.
- Existing components to build on: `frontend/src/components/` (SiteCard, LaunchCard, HeroKnot, Select,
  Switch, Modal, Drawer, Icon, ThemeToggle and others); showcase in `frontend/src/pages/design-system.astro`.

## Books
- Roadmap and phases: `docs/roadmap/README.md`, `phases/P0..P2`, `features/*.md`.
- Locked constraints C1 to C5: `docs/roadmap/CONSTRAINTS.md` (change only by owner decision, dated).
- Owner decisions, append-only: `docs/roadmap/DECISIONS.md`.
- Test logs: `docs/roadmap/payments-local-test-2026-09-09.md`.
- Old, partly stale: `docs/ROADMAP.md` (2025 timeline), `docs/API.md`, `docs/ARCHITECTURE.md`,
  `.workbuddy-ai/memory/`. Older notes cite docs/PROJECT_STATUS.md, which no longer exists.
- Status: `docs/roadmap/STATUS.md` with a "resume here" block, to be created by the next working session
  from a real status pass. Until then, the roadmap README is the scoreboard.
- Research rule (C5): no feature starts until its feature md research checklist is done with live sources.
  Unanswered questions go to the owner, never silently resolved.
- This file replaced the old `agent.md` (2026-09-29; the old text is in git history). Tool-specific
  instruction files, if ever added, contain only a pointer to this file.

## Never

- Commits on an agent lane branch are allowed; commits on dj-features, testing, staging or main and every push need Jay's ask (OWNER rule 10). Never pair a commit state with a request or a reminder.
- Never suppress a finding. No `ignore`, `eslint-disable`, `oxlint-ignore`, `@ts-ignore`, skipped or focused test, or downgraded rule. Fix the code.
- Never leave `target/`, `node_modules/`, `.next/`, `.dart_tool/`, `build/` or `Pods/` in this repo. If one appears, a build ran here. Report it, do not quietly clean it up.
- Never revert another session's work, and never put secrets, keys or tokens in this file, in code, or in a commit.
- Never delete a planned page, link, nav entry or feed to make a check pass. Build it instead; removal
  needs the owner's decision (owner, 2026-10-25).

## What this is

The backend is built with Hono, a lightweight and ultra-fast web framework.

## Stack

- Mixed. Each surface keeps its own stack, its own gates and its own AGENTS.md.

## Compute

- Sync Mac to box: `./scripts/mini-sync.sh`. It excludes `pm/`, `.env*`, build output and `.git`.

## 2026-10-29 estate upgrade pass (agent)
Dependencies/toolchains bumped to latest and verified on mini-arm; per-project results, evidence and the NOT-DONE list: Development/Projects/UPGRADES-2026-10-29.md. Nothing committed or pushed.

## Shared database (2026-11-05)
`whyknot-pg` (Aiven, 0919) is the one shared free Postgres for the WhyKnot umbrella, with one db per project: `whyknot`, `mintcool`, and since 2026-11-05 `arms` (owner user `arms`). If WhyKnot.live connects to its `whyknot` db, the URL belongs in this repo's own gitignored `.env`, never in the vault (OWNER rule 25). arms.whyknot.live's static site now runs from the 0919 Render workspace "ARMS". Recorded from the portfolio session (its `pm/DECISIONS.md` D-99, D-115).
