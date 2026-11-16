# backend - STATUS

Last updated: 2026-10-22 by a read-only agent session (no builds, no tests, no installs, no commits).

## What this is

The WhyKnot API server: one of three packages in the `whyknot.live` monorepo at `../` (the
others are `frontend/` and `admin/`). It is a Bun service (packageManager `bun@1.3.14`,
engines `node >=22.0.0`) on Hono 4.10.7, with MongoDB 7, Redis 5 for rate limiting,
`razorpay` for payments, `resend` and `nodemailer` for mail, `zod` 4 for validation and
`bcrypt` for password hashing. It serves the launch platform: waitlist, admin, payments,
scrape, submit, slots, sponsor, claim, newsletter and screener. The server starts on
`http://localhost:10000`; `GET /` returns `{ ok: true, service: "whyknot-backend" }` and
`GET /health` probes MongoDB and Redis.

## Current state

- Git root is the monorepo at `../` (`git -C . rev-parse --show-toplevel` returns
  `.../whyknot.live`), 86 commits, latest `d2fff13` dated 2026-10-21 "chore: refresh the
  learned project preferences".
- 41 files under `src/`: 10 route modules under `src/routes/` (waitlist, admin, payments,
  scrape, submit, slots, sponsor, claim, newsletter, screener), 15 utilities under
  `src/utils/` (email, redis, mongo, logger, request, screener, entitlements, razorpay,
  launch-events, maker-session, submit, verify-checks, health-ping, env), 3 middleware and
  helpers under `src/middleware/`, 3 email templates and 9 test files under `src/tests/`.
- `src/index.ts` mounts all ten routers under `/api` (lines 75 to 84), serves
  `robots.txt`, the root health payload and `/health`.
- `package.json` scripts: `dev` (`bun --watch src/index.ts`), `build` (`bun build --compile
  --minify --sourcemap src/index.ts --outfile whyknot-backend`), `start`
  (`NODE_ENV=production bun run src/index.ts`), `typecheck` (`tsc --noEmit`), `lint`
  (`oxlint`), `lint:fix`, `lint:type-aware` and `test` (`bun test src/tests/**/*.test.ts`).
- There is a real test suite: 9 test files under `src/tests/` (claim, launch-events,
  newsletter, payments, schema, screener, sponsor, submit, submit-session).
- Two build artifacts sit in the tree: the compiled binary `whyknot-backend` and
  `index.js.map`. Both are gitignored (`.gitignore:156` for the binary, `.gitignore:157`
  for `*.map`), so they are not tracked, but their presence means a build ran here.
- `.env` and `.env.example` both exist. The `.env` is ignored by the monorepo
  `.gitignore:30` (`.env`).
- `src/routes/claim.ts:184` carries an unfinished marker: a TODO to send the owner an
  email with the claim token and instructions via `sendClaimVerificationEmail`, once the
  email hook lands. That function does not exist: `src/utils/email.ts` exports
  `sendWaitlistWelcomeEmail`, `sendWelcomeEmailIfEnabled`, `getSiteBase`,
  `sendNewsletterEmail` and `sendConfirmEmailIfEnabled`, and the only reference to
  `sendClaimVerificationEmail` anywhere in `src/` is the commented-out line in
  `claim.ts` itself.
- The monorepo CI is two workflows: `auto-label.yml` and `codeql.yml`. No build, test or
  lint workflow exists.
- The monorepo keeps its books at `../docs/roadmap/`. This package had no `pm/` books; this
  set is the package-level set.

## What is unfinished

- The claim owner email is not implemented. A claim succeeds and returns the token to the
  caller, but nobody is emailed.
- The compiled binary and the source map are sitting in the working tree on the Mac, which
  the compute law forbids.
- No CI runs the 9 test files, the lint or the build.
- The payments path (Razorpay, webhook secret, entitlements) has tests in the suite but no
  documented run of them anywhere in the tree.

Next: implement `sendClaimVerificationEmail` and call it from `src/routes/claim.ts`, so the claim flow stops leaving the owner without the token.
