# Owner decisions (append-only)

- 2026-09-09: constraints locked (C1–C5, see CONSTRAINTS.md).
- 2026-09-09: implement first = **P0 cleanup sweep**.
- 2026-09-09: Razorpay scope = **INR only at launch** (UPI + cards); USD later.
- 2026-09-09: sponsored rate card = **start modest** (TrustMRR-ladder shape in INR).
- 2026-09-29: product name = plain **WhyKnot** (no question mark) everywhere.
- 2026-09-29: **loop** is the user-facing name for the waitlist; API routes, admin and the database keep "waitlist".
- 2026-09-29: **Alpha Community** is hero marketing copy only, not a product surface or feature name.
- 2026-09-29: full launch = **2026-10-09** (alpha on 2026-09-19 is done).
- 2026-09-29: **glass only on overlays**: no backdrop-filter glass on cards; a subtle blur stays only on the navigation bar, dialogs and the cookie banner. Cards are solid surfaces with a hairline border and the shadow tokens.
- 2026-09-29: light page background = **soft teal-white** (`--color-bg` #fbfefe); cards and surfaces stay white. Dark theme unchanged.
- 2026-09-29: **puns only in easter eggs** (knot puns, console eggs), never in interface copy.
- 2026-10-08: **maker-reply norm is ours** — WhyKnot defines and publishes its own reply-speed norm
  in the methodology page instead of citing Product Hunt's unpublished 2-2-2 consensus (owner pick).
- 2026-10-08: **homepage launches section = recency + rank**: top-ranked launch among the last
  7 days, falling back to plain rank when the week is empty (owner pick Q1=C; makes the
  "Launches of the week" label honest and gives every slot day homepage exposure).
- 2026-10-08: **relaunch eligibility = 6-month gap + significant update**, Product Hunt-aligned
  (owner pick Q2=A; Uneed publishes no window, so this rule is ours and must be published in
  the methodology/relaunch copy).
- 2026-10-09: **Screener is public.** The technical-audit tool gets a public front door (landing,
  live scan, per-scan report) instead of staying internal or being deleted. Rebuilt clean: emoji
  icons replaced with the project Icon set (zero-emoji + DESIGN.md), and the fabricated per-site
  audit scores removed — the report shows only real scans, with an empty state when expired/unknown.
  Static-only preserved via a `_redirects` rewrite to one prerendered report shell. Engine proven live.
- 2026-10-09: **sponsor metrics dashboard = admin-only.** `/api/sponsor/metrics` returns lifetime
  revenue and CTR, so it 401s for anonymous callers before any env or DB read. The public
  methodology explanation stays at `/legal/methodology#sponsored-metrics`. (Owner: "fix everything";
  leaking revenue was the safe-to-lock default.)
- 2026-10-09: **loop wording unified.** Every user-facing CTA (nav desktop + mobile, footer, submit,
  verify, contact) now reads "Join the loop"; the "Get early access" / "Join Waitlist" / "Join the
  maker list" variants are gone. Internal section id and `#waitlist` anchors stay by design.
- 2026-10-21: **the dirty tree lands as one commit.** The 118 uncommitted paths (91 modified,
  27 new) from the parallel sessions are gated on the build box first, then committed to main in
  one commit with explicit paths (owner pick). The tree is load-bearing: the untracked files are
  required by the tracked ones, so a partial commit breaks the build.
- 2026-10-21: **deploy once the gates are green.** The 2026-10-09 full-launch date passed with no
  deploy and no real payment ever tested; the live backend was still running the pre-expansion
  build with no submit, payments, sponsor, screener or newsletter routes (owner pick).
- 2026-10-21: **submissions are edited by their maker, not by anyone.** `PATCH
  /api/submissions/:slug` closes behind an owner-scoped maker session — a signed token minted at
  submit time, bound to that one listing, with its own audience claim so an admin token can never
  be replayed as a maker token (owner pick). The admin review queue keeps its own admin-authed
  route. The maker story is returned only to the owning maker, so the edit form can never save
  over a story it never read.
- 2026-10-21: **an abandoned checkout stops blocking a slot date.** Uniqueness on slot+date
  applies to paid orders only (partial unique index). A checkout in flight holds its date for 15
  minutes so two sponsors cannot pay for the same date; after that the date frees itself. The
  paid-only index is created before the legacy all-statuses index is dropped, so a failed
  migration keeps the stricter index instead of leaving no uniqueness at all (owner pick).
- 2026-10-22: **the placeholder library comes down.** The six `.example` sites, three launches,
  three collections, three makers and the seeded newsletter issue are removed rather than relabeled.
  Verified badges are no longer a stored boolean: a site badge needs an approved `domainClaim` on
  the exact host (dns, file or meta per C2), and a maker badge needs a claimed profile with a
  recorded domain. Empty surfaces show honest empty states, and zero-filled proof metrics are hidden.
- 2026-10-25: **planned surfaces are built, never removed.** A planned page, link, nav item or feed
  is researched and built; deleting one needs an explicit owner decision. The seven dead footer
  destinations (About, Contact, Blog, Careers, Status, Feedback, RSS) get real pages instead of
  being deleted from the footer (owner pick, recorded in `AGENTS.md`).
- 2026-10-25: **production gets one clean deploy after the P0 fixes land.** No partial deploy of
  the empty-library build on its own (owner pick).
- 2026-10-25: **Render builds the frontend with Bun.** Static service, build command
  `bun install --frozen-lockfile && bun run build`, `SKIP_INSTALL_DEPS=true`, Bun version pinned,
  and the lockfiles committed so the deploy installs what the box tested (owner instruction).
- 2026-10-25: **dependency and design changes come with researched options first.** The Astro 7
  bump broke the build through the `yaml` override; the next move is a researched version set with
  cited sources, not another guess (owner instruction).
- 2026-10-25: **the coordinated latest dependency set is the one to land** (owner pick, O-1 A):
  astro 7.4.2, @astrojs/react 7.1.1, react and react-dom 19.3.1, astro-pagefind 2.0.1, Node
  >=22.23.4, and overrides corrected so no package is forced onto an old major (yaml 2, diff 9,
  picomatch 4, devalue 6, the global ajv pin dropped, and Astro/Vite-only overrides removed from
  the backend that never imports them).
- 2026-10-25: **consent becomes an in-flow banner with a preferences dialog** (owner pick, O-2 A).
  Nothing is sticky over content, Accept and Reject are peers, and a permanent Cookie settings link
  in the footer reopens the choice.
- 2026-10-25: **empty states get one designed composition with a per-surface action** (owner pick,
  O-3 A): what the library is, the three checks every entry passes, submit as the primary action,
  newsletter as the low-friction alternative, and one handwritten note per surface.

## Recovered owner answers (2026-10-25)

The interrupted question round returned all five picks below. These are decisions, not proof
of implementation. Reasons were not supplied separately; the option descriptions are context,
not attributed owner explanations. Do not ask the same choices again.

### D-01 Page drafts require owner review

- Question: who writes Careers, Status, Feedback and RSS content?
- Options: agent drafts for review; owner specifies each page first; scaffold now and copy later.
- Recommendation: agent drafts for review.
- Blocks: publication of those pages before copy approval, not research or drafting.
- Pick: agent drafts working pages in WhyKnot's voice; owner reviews before deployment.
- Reason: not separately supplied.
- Verbatim: "I draft, you review (Recommended)".
- Date: 2026-10-25.
- Status: decided; drafts and owner review pending. Status must report measured information and
  Feedback must have real behaviour, not a placeholder form.

### D-02 Pricing stays visible with honest checkout availability

- Question: what should pricing show while checkout is not configured?
- Options: label checkout as opening at launch; configure live Razorpay keys now; hide pricing CTAs.
- Recommendation: label pricing as opening at launch.
- Blocks: pretending checkout can charge before it is configured. Does not authorize payment
  configuration, live transactions, price changes or production writes.
- Pick: keep plans visible, clearly explain checkout availability, and do not offer a working
  charge action when checkout cannot charge.
- Reason: not separately supplied.
- Verbatim: "Label pricing as opening at launch (Recommended)".
- Date: 2026-10-25.
- Status: decided; implementation and copy review pending. No new launch date was supplied;
  do not reuse an elapsed date or invent an opening date.

### D-03 No analytics or advertising tracking before launch

- Question: what tracking is planned before launch?
- Options: nothing until launch; privacy-friendly aggregate analytics; Google Analytics and/or AdSense.
- Recommendation: nothing until launch.
- Blocks: loading optional analytics or advertising before launch. This is not approval to enable
  tracking automatically at launch or to change legal or retention policy.
- Pick: no analytics or ads until launch; preserve the already approved in-flow consent and
  preferences direction without suggesting that inactive tracking is active.
- Reason: not separately supplied.
- Verbatim: "Nothing until launch (Recommended)".
- Date: 2026-10-25.
- Status: decided; script inventory, implementation and negative network checks pending.

### D-04 Dedicated agent branch after verification

- Question: where should verified changes be committed?
- Options: dedicated agent branch; leave uncommitted; commit straight to main.
- Recommendation: dedicated agent branch.
- Blocks: commits before remote verification passes, and commits containing another session's work.
- Pick: verified dependency and repair changes may be committed on a dedicated agent branch.
- Reason: not separately supplied.
- Verbatim: "Commit to a dedicated agent branch (Recommended)".
- Date: 2026-10-25.
- Status: authorized conditionally; no branch change or commit made in this decision-recording pass.
  Follow the owner's lane-tool rule, stage explicit owned changes only, and do not push, merge,
  commit to main or deploy under this authorization. This supersedes the earlier main-commit
  instruction for this repair work, without rewriting the historical entry.

### D-05 Desktop and mobile screenshots require owner sign-off

- Question: should a screenshot set be reviewed before the P0 deployment?
- Options: 1440 and 390 review set; changed pages only; skip visual review.
- Recommendation: 1440 and 390 review set.
- Blocks: deployment before visual approval; does not block implementation or remote checks.
- Pick: capture home, sites, new, trending, collections, pricing and consent at 1440 and 390
  in both themes after the build passes, then wait for owner approval.
- Reason: not separately supplied.
- Verbatim: "Yes, 1440 and 390 for review (Recommended)".
- Date: 2026-10-25.
- Status: decided; captures and approval pending. Verify the browser is actually rendering and
  animations have settled; reduced-motion captures alone do not prove normal-motion behaviour.
  Visual sign-off does not replace separate production authorization.

Next: finish the existing compiler blocker and remote verification before preparing the approved
page drafts, checkout state, tracking checks and screenshot review set.

D-09 — Real visitor counters allowed (reverses the tracking half of the 2026-10-25 recovery decision;
the "no advertising" half unchanged).
- Blocks: nothing; feature 15 may show real visitor counts once a first-party counter exists.
- Pick: in the picker of 2026-11-14, options were first-party events only / real visitor counts /
  no stats frame; owner picked "Real visitor counts".
- Verbatim: "Real visitor counts".
- Scope: page-view and live-user counting uses first-party instrumentation only; nothing is sold
  or handed to third parties before launch. Analytics feature parity stays parked until built.
- Date: 2026-11-14. Status: decided; counting implementation not started.

## Launching is free, with no votes or badge asked for

- Nobody has to vote for other launches or show our badge to launch. A person reviews each launch,
  and the badge is a free choice.
- Date: 2026-12-24. Status: decided. No page, form, email or server check ever asked for either.
