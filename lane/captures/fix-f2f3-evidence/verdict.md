# fix-f2f3-evidence — FLO-32 badges + F3 cross-flow verdict (2026-12-13)

Builder session `ses_d92da759dffewRu5i2Sdw4oLev` (VM3, Ember 1.1 Max), reusing the
finished M7 builder harness pattern. Independent judge after — no self-review.
Evidence only: **no product code changed**; broken branches are named findings below.

- Branch: `agent/whyknot-fix-f2f3-evidence` from lane HEAD
  `f8e1549` (verified `git log` before branching). Artefacts commit is this folder.
- Harness: ONE seeded scratch store for every flow below — TLS Mongo 7 container
  (`whk-f2f3-mongo`, db `whyknot_f2f3`) + real backend (`backend/src/index.ts`, Bun)
  + real frontend build (`PUBLIC_API_BASE_URL=http://localhost:14321`) + real admin
  build, both served by a scratch same-origin proxy forwarding `/api/*` byte-for-byte
  (same disclosed proxy as M7; fabricates nothing). Seeded rows are labelled fixtures,
  synthetic only: `site_scans` slug `fixture.example.com`, approved `submissions` slug
  `fixture-launch`, approved `claims` row for `fixturemaker`@`fixture.example.com`,
  one inbound `mail_messages` row, one confirmed `newsletter_subscribers` row
  (seeded late, for the FLO-42 send count only).
- Maker sessions were minted with the product's own signer
  (`backend/src/utils/maker-session.ts:signMakerSession`) against the scratch
  `MAKER_SESSION_SECRET` and planted in the harness browser's localStorage under the
  product's own keys (`whyknot:maker-session:<slug>`, `frontend/src/lib/maker-session.ts:10,25`).
  Every write below still went through the real FE forms and real routers.
- **Fake mailer (labelled stub, the only stub):** backend mail env pointed at a local
  HTTPS CONNECT proxy (scratch CA, certs for `api.brevo.com`/`api.resend.com`) that logs
  each provider request and answers provider-shaped success JSON. Real Brevo/Resend were
  never contacted. Counts: 8 logged provider requests (1 connectivity probe, 2 confirm
  mails, 2 Brevo replies, 2 newsletter sends, 1 watch re-save confirm). Summary in
  `probe.json:fakeMailerLogSummary`.
- Framing: Playwright 1140×900, reduced motion, cookie banner dismissed via the product's
  own `[data-cookie-dismiss]`. Every frame below was opened by the builder.

## Task 1 — FLO-32 badges driven (F2 remaining leg)

| Step | Frame | Verdict | Evidence |
|---|---|---|---|
| Copy button → "Copied" | `f32-copied-light.png` | **PASS** | Clipboard permission granted in harness; button text `Copy snippet` → `Copied` painted in frame; clipboard read-back length 1305 chars (snippet) |
| `?launch=bogus` → "No launch with that slug" | `f32-unknown-slug-light.png` | **FAIL — cannot paint (finding F2F3-1)** | Page paints the example gallery + example note; warning absent from DOM (`probe.json:badges.unknown_slug_present=false`, `role_alert_count=0`) |

**Finding F2F3-1 (MAJOR, product bug — code present but unreachable at runtime):**
the warning branches in `frontend/src/pages/badges.astro:137-148` read
`Astro.url.searchParams` at `:24-25`, but the site builds static
(`frontend/astro.config.mjs:8` `output: 'static'`), so the params are frozen at
prerender (empty) and neither warning can ever paint in the built site — the built
`dist/badges/index.html` contains zero occurrences of the warning text (grep-verified
this run). Same for the `?slug=` twin at `:137-142`. Smallest honest fix shape (owning
lane, not this unit): move the slug check client-side (read `location.search` in the
existing inline script) or prerender per-slug pages. Evidence frame shows the example
gallery on `?launch=bogus`, identical to the plain page.

## Task 2 — F3 cross-flow, single store end-to-end

### Comments FLO-11 → FLO-38 (hide half)

| Step | Frame | Verdict | Mechanism |
|---|---|---|---|
| FE post comment on launch | `c1-launch-thread-before-light.png`, `c2-comment-posted-light.png` | PASS | Real FE form + reader session → "Posted.", comment live (`20261213052540reader`) |
| FE report comment | `c3-comment-reported-light.png` | PASS | Report button → "Reported" + "Thanks. A moderator will look at that comment." |
| Admin queue, SAME store, shows it pending reported | `c4-admin-reported-queue-light.png` | PASS | Real admin login → Comments queue: `fixture-launch / readermaker / Fixture comment… / REPORTS 1 / published / Hide` |
| Admin Hide driven | `c5-admin-after-hide-light.png` (Reported → 0), `c6-admin-hidden-filter-light.png` (Hidden → 1 row) | PASS | Real Hide button in admin UI |
| FE reflects hidden | `c7-fe-after-hide-light.png` | PASS | Reloaded launch page: "No comments yet", comment absent |

This closes the FLO-38 evidence break: the earlier empty queue was a capture-phase
store reset, not wiring — in one store the loop is intact end-to-end.

### Reviews + maker replies FLO-12/14 → FLO-39

| Step | Frame | Verdict | Mechanism |
|---|---|---|---|
| FE submit review (5★) | `r1-site-reviews-before-light.png`, `r2-review-pending-note-light.png` | PASS | Real FE form + maker session → "Your review was sent. An editor reads it before it appears." |
| Admin reviews queue shows pending | `r3-admin-review-pending-light.png` | PASS | Same store: `fixture.example.com / fixturemaker / 5/5 / pending / Approve·Reject` |
| Admin Approve → FE published | `r4-admin-after-approve-light.png`, `r5-fe-review-published-light.png` | PASS | Approve driven; FE reload shows card, summary "5.0 from 1 review" |
| Verified maker reply submitted | `r6-reply-pending-note-light.png` | PASS | Reply form on published card (verified-claim gate passed against seeded approved claim) → "Your reply was sent…" |
| Admin Maker replies queue → Approve | `r7-admin-reply-pending-light.png`, `r8-admin-reply-after-approve-light.png` | PASS | Real Approve in replies section |
| FE card shows reply | `r9-fe-reply-published-light.png` | PASS | "Maker reply · @fixturemaker" + reply text under the review |

### Mail branches FLO-16 / 19 / 41 / 42 (fake-mailer labelled per step)

| Flow / step | Frame | Verdict | Stub label |
|---|---|---|---|
| FLO-16 watch PUT + alert email (FE) | `m1-watch-before-light.png`, `m2-watch-email-saved-light.png` | PASS | Real FE Watch + AlertPrefs → "Watching · 1 watching", "Confirmation sent — check your inbox…", "Saved with your watch." |
| FLO-16 confirm link driven | `m3-watch-confirm-json-light.png` | PASS | Token taken from the **labelled fake mailer's logged confirm mail** (real Resend-shaped mail the backend composed); real GET confirm route painted `{"ok":true}`; store probe: `emailStatus:"confirmed"` |
| FLO-16 FE after confirm | `m4-watch-confirmed-fe-light.png` | PARTIAL | Reload paints watch state; the email-state line only renders while the field holds the just-saved address (empty after reload) — confirmed state proved by store probe + confirm answer, not by FE copy |
| FLO-16 per-type unsubscribe | `m15-watch-unsub-json-light.png` | PASS | Token = HMAC computed in-harness from the scratch instance's own secret (**labelled**: in prod this token rides in the alert mail; no alert mail was triggered this run). Real route answered `{"ok":true}`; store probe: `alerts.reviews` flipped true→false on both rows for that email+slug |
| FLO-19/FLO-17 subscribe + confirm landing | `m5-newsletter-subscribed-light.png`, `m6-newsletter-confirm-landing-light.png` | PASS | Real FE subscribe → "Check your inbox to confirm. See you Sunday."; token from fake-mailer-logged confirm mail → FE `/newsletter/confirm` painted "You are subscribed" |
| FLO-19 unsubscribe (API-only by design) | `m14-newsletter-unsub-json-light.png` | PASS | Real stored unsubscribe token (read from the same store row) → GET answered `{"ok":true}` painted; store probe: status `unsubscribed`. No FE landing exists for this route by design |
| FLO-41 admin reply composer | `m8-admin-mail-reply-composer-light.png` | PASS | Real admin UI, prefilled To/Subject from seeded inbound row |
| FLO-41 send success | `m9-admin-mail-reply-sent-light.png` (post-send UI) + probe | PASS with finding F2F3-2 | **Labelled fake Brevo**: real route POSTed to the fake provider (logged), answered `{"ok":true}`; UI status read at wait = "Sent. The reply is filed in the list."; outbound row filed in store (`direction:"out"`, fake messageId) |
| FLO-42 preview → iframe | `m10-newsletter-preview-light.png` | PASS | Real admin preview route, sandboxed iframe rendered |
| FLO-42 edit disarms | `m11-newsletter-disarm-light.png` | PASS | "Content changed since the preview — preview again before sending." |
| FLO-42 arm → confirm row | `m12-newsletter-arm-confirm-light.png` | PASS | "Send this issue to every confirmed subscriber now?…" + Confirm/Cancel |
| FLO-42 confirm send → counts | `m13-newsletter-sent-counts-light.png` | PASS (fake-delivered) | **Labelled fake Resend**: "Sent to 2 subscribers (2 delivered, 0 failed, 0 skipped)." — 2 logged provider sends; recipients = the FE-confirmed subscriber + 1 labelled seeded confirmed fixture |

**Finding F2F3-2 (MINOR, paint lifetime):** the FLO-41 success status paints then is
erased by the post-send list reload — send handler sets the status
(`admin/src/pages/mail.astro:625-629`) then `await loadList()` (`:630`), which re-opens
the selected message (`:529-531`) and the reader painter clears `replyStatus`
(`:448`). Evidence: stage-5 DOM read captured "Sent. The reply is filed in the list."
at the wait moment; frames `m9`/`m9b` taken after settle show the status blank. The
notice toast ("Reply sent.") and the filed outbound row carry the durable evidence;
the inline status copy does not survive. Fix shape for owning lane: set the status
after `loadList()`, or skip the re-open clear when it is the just-sent row.

## NOT RUN

- **FLO-23/24 Razorpay open checkout — NOT RUN, env-gated by row.** No Razorpay fake was
  used and none was faked; purchasable paths stay exactly as gated. (Not attempted at all
  in this unit.)
- Real Brevo/Resend delivery — NOT RUN by construction; every send above terminated at
  the labelled local fake mailer. Delivered-to-inbox is unproven and not claimed.
- FLO-16 alert **sends/drain** (watch-alert mail actually sending on a review event) —
  NOT RUN: no alert event was triggered for a confirmed watcher in this run (the review
  was approved before the watch existed). Confirm/unsubscribe halves are driven above.
- 390px frames — NOT RUN (1140 pattern, per brief).
- Live-production capture proof — NOT RUN (local real builds against scratch store).
- Independent judge review — NOT RUN (separate session by brief).

## Cleanup

Backend, both proxies and the fake mailer stopped; TLS Mongo container removed;
`frontend/dist` + `admin/dist` removed; harness scripts/secrets under
`/tmp/opencode/f2f3/` deleted after the receipt. Ports 9000/14321/14322/18080/27019
verified free. Worktree clean on `agent/whyknot-fix-f2f3-evidence`.
