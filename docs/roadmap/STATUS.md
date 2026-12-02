# Status — resume here

Resume here: branch `agent/whyknot-cloud-20261202`; read `docs/roadmap/PROGRESS.md`, then verify the branch head and rerun the package gates before any handoff. Do not deploy, do not use live payment keys, and do not push to `dj/features`.

## Done

- Item 1, refund bar: webhook and verify grants now require a captured payment, exactly zero refunded amount, and amount/currency matching the server-created order. Verify also rejects mixed order/subscription references and binds the server-created order email; the webhook uses the same stored-order email. Negative controls cover fully refunded, partly refunded, uncaptured, amount mismatch, currency mismatch, missing stored order, mixed references, and attacker email substitution.
- Item 2, stranded payments reconciliation: the six findings were re-proved against the live file. The verify route now has a 10/minute limiter; unsigned development webhooks require explicit `RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS=1`; entitlement grants are tier-scoped so Verified, Pro and Team do not overwrite one another. Pause/resume access loss, old-cycle refund cancellation, and provider-calls-inside-transactions were not real as named in the live file; the details are in `docs/roadmap/PROGRESS.md`.
- Item 3, references: `docs/roadmap/REFERENCES.md` contains all 55 public Astro page rows, live reference URLs, and the 2026-12-02 read date. Route reconciliation printed `pages 55 rows 55`, `missing []`, `extra []`.
- Exact-head gates on `39e2834`: backend exit 0 with `173 pass, 0 fail`; frontend exit 0 with 47 pages built; admin exit 0 with 4 pages built.

## Unfinished

- Browser click-through: NOT RUN. The money proof is backend webhook/verify behavior; a browser checkout walk cannot prove the grant bar without real/provider payment state, and live payment keys or real money are forbidden.
- Live Razorpay/Mongo/Render verification: NOT RUN because production writes, live keys and deploys are forbidden.
- Push: succeeded for `agent/whyknot-cloud-20261202`. PR: creation was refused by the local harness before execution and was not retried; use the bundle/patch handoff paths reported by the session.
- Email remains the account identifier because accounts are explicitly out of scope; the exploitable verify-time substitution is fixed, but a future account model can replace email identity.

## Branches

- Active lane: `agent/whyknot-cloud-20261202`, based on `dj/features` at `16b2f0b2e0ae5b5d9e4c654cddf49d5408c8adc2`.
- `agent/whyknot-payments-20261128` at `311ee07` was named in the work order but was absent from origin and from the local object store on 2026-12-02; nothing was ported blind.
- Protected branches not pushed or rewritten: `main`, `master`, `staging`, `testing`, `dj/features`.

## Next

- Review or cherry-pick the pushed lane manually; no draft PR exists because PR creation was refused once and was not retried.
- Use `/tmp/whyknot-cloud.bundle` and `/tmp/whyknot-cloud.patch` as the offline transport copies.
- Never merge or deploy from this lane without Jay's explicit word.
