# backend - TODO

Backlog derived from what was actually observed on 2026-10-22. Each item lists the files it
touches and what "done" means.

## T-01 Implement the claim owner email
- Touches: `src/utils/email.ts`, `src/routes/claim.ts:184-186`, `src/tests/claim.test.ts`.
- Done means: `sendClaimVerificationEmail` exists and is called with the owner email,
  maker handle, domain, method and token, the call is no longer commented out, and the
  claim test asserts the email is sent (or deliberately skipped when the provider is off).

## T-02 Add CI for the service
- Touches: new workflow file at the `../` repository root.
- Done means: a push runs `bun run lint`, `bun run typecheck`, `bun test` and
  `bun run build` for this package and a failure turns the run red. The repository's only
  workflows today are auto-label and CodeQL.

## T-03 Clear the build artifacts from the Mac (DONE 2026-10-25)
- Touches: `whyknot-backend`, `index.js.map`.
- Done means: both are gone from the working tree. OWNER.md rule 23 says the Mac never
  computes, and `AGENTS.md` says a build artifact in the repo means a build ran here and
  must be reported.
  Done 2026-10-25: both deleted and verified absent.

## T-04 Record a real run of the existing suite
- Touches: `pm/STATUS.md`.
- Done means: the 9 test files have been run on the build box and the real exit line and
  counts are written down, so the suite's status is a fact and not an assumption.
  Done 2026-10-25: `bun test` exit 0, 148 pass, 0 fail on compute-mini
  (`../docs/roadmap/logs/2026-10-25-gates-compute-mini.log`).

## 2026-10-25 audit additions

## T-08 Make the frozen install pass again (DONE 2026-10-25)
- Touches: `package.json` overrides, `bun.lock`.
- Done means: `bun install --frozen-lockfile` exits 0 from a clean cache. Today it exits 1
  with "overrides in package.json changed since bun.lock was saved". The lock is stale
  against the new override block, so the backend is not reproducible from the repo.
  Done 2026-10-25: overrides stripped to packages the backend can actually reach, the lock
  regenerated, frozen install 0. `hono@4.13.14` also required `verify(token, secret, 'HS256')`
  in `admin.ts`, `sponsor.ts` and `maker-session.ts`; typecheck, lint and 148 tests green.

## T-09 Answer wrong methods with 405
- Touches: `src/index.ts`.
- Done means: `GET /api/submit` returns 405 instead of the catch-all 404, and the same
  holds for every POST-only route.

## T-10 Make the money state honest in production
- Touches: env on the Render service, `pm/STATUS.md`.
- Done means: either Razorpay, Resend and Redis are configured and `/api/payments/config`
  reports `configured: true`, or the pricing surface states that checkout is not open yet.
  A live pricing page with no keys is a trust bug.

## T-05 Check the payments path end to end
- Touches: `src/routes/payments.ts`, `src/utils/razorpay.ts`, `src/utils/entitlements.ts`,
  `src/tests/payments.test.ts`.
- Done means: the webhook verifies its signature, the subscription state transitions are
  covered, and a negative control shows a forged webhook is rejected. Money is a Tier 1
  gate item, so the change itself waits for Jay.

## T-06 Verify the health endpoint covers every dependency
- Touches: `src/index.ts:107-115`, `src/utils/health-ping.ts`, `src/utils/redis.ts`.
- Done means: the health payload names every dependency the server uses, and the degraded
  states are distinguishable from the healthy ones.

## T-07 Check the scrape route
- Touches: `src/routes/scrape.ts`, `src/utils/screener.ts`, `src/tests/screener.test.ts`.
- Done means: the route states what it scrapes, respects the target sites' limits, and the
  test covers the failure path rather than only the happy one.
