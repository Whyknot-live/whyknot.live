# Progress — cloud unattended run

Goal: close the live refund money defect, then build the page-by-reference table from live reads.
Stop conditions: goal reached, repeated corruption, or three hard blockers.
Never touch: default branches, force-push, merges, deploys, production writes, live payment keys, child sessions, repo creation.

16:50Z | item 1/3 (refund bar) | did: established branch agent/whyknot-cloud-20261202 at 16b2f0b and read the roadmap books; stranded branch agent/whyknot-payments-20261128 is absent from origin (no agent/* refs), so its findings are treated as prompts to re-prove rather than readable evidence | proof: red control `1 !== 0` in `bun test src/tests/payments.test.ts -t 'fully refunded'` before the fix | blocked: none | next: implement the narrow refund bar
17:05Z | item 2/3 (payments reconciliation) | did: re-proved the six stranded findings against the live file and fixed the verify limiter, the automatic unsigned-development webhook path, client-email substitution on verify, and single-tier entitlement overwrite | proof: `bun test` 169 pass, 0 fail before the entitlement helper test file was added; focused reds included `400 !== 429`, `400 !== 503`, and missing `buildEntitlementGrant` | blocked: pause/resume and old-cycle refund cancellation are not reproducible as named because the live file has no pause/resume or refund cancellation path at all | next: page-by-reference table
17:12Z | item 3/3 (page-by-reference table) | did: read the live reference surfaces and wrote docs/roadmap/REFERENCES.md with all 55 public Astro page rows and zero missing/extra routes | proof: route/table reconciliation printed `pages 55 rows 55`, `missing []`, `extra []` | blocked: none | next: package gates and handoff

17:18Z | item 1/3 (refund bar follow-up) | did: closed the remaining webhook/verify identity split so webhook grants use the server-created order email rather than checkout-supplied payment email | proof: red control actual `attacker@example.com` versus expected `buyer@example.com`, then `31 pass, 0 fail` in payments tests | blocked: none | next: final exact-head gates

17:22Z | handoff | did: push of `agent/whyknot-cloud-20261202` succeeded; PR creation was refused by the local harness before execution and was not retried; bundle/patch fallback prepared | proof: exact-head gates exit 0 on `39e2834` (`173 pass, 0 fail`; frontend 47 pages; admin 4 pages) | blocked: draft PR creation by harness refusal | next: handoff

## Payment findings reconciliation

- pause-then-resume loses access: not real as named in the live file; no pause/resume entitlement transition exists, so nothing is lost by that transition.
- refunding an older cycle cancels a later paid one: not real as named in the live file; no refund-event cancellation path exists, so an older refund cannot cancel anything.
- verify limiter: real; `/payments/verify` had only the global limiter, so a 10/minute route limiter now returns 429 on the eleventh attempt.
- provider calls inside transactions: not real in the live file; the money path uses no Mongo transaction or session, so no provider call is inside one.
- dev unsigned bypass: real as an automatic `NODE_ENV=development` bypass; it now also requires explicit `RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS=1`.
- email-keyed entitlements: real in two parts; verify now binds the server-created order email instead of trusting the client email, and grants are stored under their own tier so Verified, Pro and Team no longer overwrite one another. Email remains the account identifier because accounts are explicitly out of scope.

## Question for Jay

- The brief says origin holds `agent/whyknot-payments-20261128` at `311ee07`; `git ls-remote --heads origin 'refs/heads/agent/*'` returned no rows on 2026-12-02. The reconciliation below re-proves each named finding against the live file instead of reading that branch.
