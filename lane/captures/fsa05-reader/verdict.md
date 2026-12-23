# FSA-05 reader journey walk — verdict

SKILL USED: decision-loop — scope step: audit §11 + TASKS FSA-05 row; captures-only, no mail sent of any kind.
SKILL USED: visual-proof-delivery — real browser walk of built FE vs stateful stub; every PNG opened; probe JSON records URL/status/DOM text per hop; computed-style probe pinned the FSA-05b mechanism.
SKILL USED: screen-audit — 12-item scoped below; item 9 harness disclosed.
SKILL USED: not-done-until-verified — NOT RUN named (admin send, real mail, Mongo persistence).

## Harness honesty (item 9 up front)
- **NO real mail was sent** (explicit): the stub records confirm "sends" to a local maillog; the walk reads the token from there. Email sending is disabled-equivalent in this harness by construction.
- **Stub, not real backend:** `backend/src/routes/newsletter.ts` is a plain router over real Mongo (connectMongo in every handler; no deps factory), and `newsletter.test.ts` exercises utils/templates/jobs, not route-with-fake-db. Stub shapes transcribed from source: subscribe (newsletter.ts:187 → `{ok,pending,id,emailSent}`), confirm token = 32-byte hex (:89, :269), unsubscribe HMAC token (:72, :299), issues list (:336). Admin `/check` mirror + stats/views chrome helpers are named scratch glue.
- Archive issue pictured is the **stub-served** issue #7 (build-time fetch `GET /api/newsletter/issues?limit=` merge over empty seed — verified in built dist HTML), not seed fallback. Seed `newsletter.json` has 0 issues at this HEAD.

## Hop table (probe walk-probe.json, 0 pageerrors)
1. Subscribe form filled (fixture email) — `01`.
2. Submit → API 201-equivalent; success text set in DOM ("Check your inbox to confirm. See you Sunday.") **but never paints — FSA-05b**; form cleared. `02`.
3. Confirm seam: token read from stub maillog record (not a real inbox). `03` light confirmed ("You are subscribed…"), `04` dark ("Already confirmed" — second visit of same link, honest already-state), `05` 390 light already-confirmed.
4. Archive: stub issue #7 card rendered ("Seven: quiet weeks, loud launches", 5·3·1 counts). `06`.
5. Unsubscribe: signed link (HMAC token from store record) → `{ok:true}` JSON pictured (no FE unsubscribe page exists — the email link lands on the API route). `07`.
6. Re-subscribe same address: store stays `unsubscribed`; form sets "That address is already on the list." (invisible per FSA-05b) — **FSA-05c copy defect**. `08`.
7. Admin send seam: admin mail page pictured (support inbox, mailbox API 404 on stub — honest error state); **no roundup-send UI exists** (grep: no admin page calls `/admin/newsletter/send`). Send itself NOT RUN — see decision proposal. `09`.

## 12 items (scoped: reader journey)
1. Real screen — PASS with disclosure (built FE; stub API; no mail). 2. Structure — PASS (archive card, confirm panel states). 3. Breathing space — PASS. 4. One palette — PASS. 5. Surfaces — PASS except FSA-05b (notes never paint). 6. Dark intended — PASS (confirm dark). 7. Truncation — PASS in frames. 8. Fixed bars — PARTIAL carry-out (pill ghost, pre-existing J-3 family). 9. Real data — FAIL by construction, disclosed (stub store/mail log; seeded issue is stub-served, named). 10. States — PARTIAL: subscribe/pending/confirm/already/archive/unsubscribe all probed; success+error form notes broken (FSA-05b), 409 copy misleading for unsubscribed (FSA-05c). 11. Motion — NOT RUN. 12. Clutter — PASS.

## Proposed sending-schedule decision (evidence, no behaviour change here)
Current truth: sending is **admin-triggered only** — `POST /api/admin/newsletter/send` (admin.ts:462) assembles via `buildIssueFromContent` (send-newsletter.ts:30) and sends to confirmed subscribers (:103-124); the code itself records "No cron wiring in this slice — admin endpoint is scheduler" (send-newsletter.ts:10). **There is no admin UI for it** (grep zero in admin/src) — triggering today means a hand-made authenticated API call. Proposal for the lane/Jay: either (a) wire a small admin send button+preview in mail.astro calling the existing preview (:443)/send (:462) endpoints (matches the admin inbox pattern already pictured), or (b) add a scheduled job. (a) matches current architecture and the "5-3-1 written from our data every Sunday" copy only if a human keeps the Sunday habit; (b) is the honest fix if Sunday cadence is promised. Filed as proposed row FSA-05d in receipt; NOT decided or built here.

## Defects found (proposed rows, NOT fixed — captures-only)
- **FSA-05b (proposed, major): subscribe success/error notes never paint.** Computed probe: after successful POST, `[data-nl-success]` has `hidden=false` but computed `display:none`, 0×0 rect. Mechanism: `frontend/src/styles/tokens.css:5370` `.form-success,.form-error{display:none}` (shown only by `.show{display:flex}` :5381) wins the cascade over `forms.css:137` `display:flex`, while `NewsletterSubscribe.astro` show() (:105-110) only flips `hidden`, never adds `.show`. Reader gets NO confirmation copy (frame 02: cleared form, silence) and no error copy either. Fix direction: align mechanism (add `.show` in show()/hide(), or drop the display:none block) + guard + recapture.
- **FSA-05c (proposed):** after unsubscribe, re-subscribing the same address sets copy "That address is already on the list." while the store row is `unsubscribed` (probe hop 8/9) — route 409 conflates confirmed+unsubscribed (NewsletterSubscribe.astro 409 handler comment admits the route can't distinguish). Misleading for a removed reader.

## NOT RUN
Real mail delivery (explicitly forbidden this unit); admin-triggered send execution (no UI; endpoint pictured by source only); Mongo persistence; honeypot/duplicate-resend visual frames (logic probed at stub level only); issue detail page `/newsletter/[slug]` walk.

Pending on you: nothing approval-gated in this captures-only unit.
Next for me: independent review, then land on lane receipt. The sending-schedule pick (FSA-05d) is yours/lane's to take.
