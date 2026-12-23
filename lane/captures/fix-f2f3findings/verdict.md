# fix-f2f3findings — F2F3-1 badges runtime slug + F2F3-2 mail status verdict (2026-12-13)

Builder session `ses_d922a895cffeWm8iUKu5I2LTtp` (VM3, Ember 1.1 Max), reusing the
finished F2/F3 evidence-builder session. Independent judge after — no self-review.
Fixes only; backend untouched.

- Branch: `agent/whyknot-fix-f2f3findings` in worktree
  `/home/ubuntu/work/lanes/whyknot-fix-f2f3findings` from lane HEAD `a00f87b`
  (verified `git rev-parse HEAD` before branching; worktree absent before).
- Harness (labelled, this run): builds are the real FE/admin builds from the
  worktree. FE capture build used a build-time fixture API (`GET /api/sites`,
  `GET /api/launches`, synthetic rows only: site `fixture.example.com` score 87
  verified, launch `fixture-launch` rank 1 — same slugs as the F2/F3 evidence
  seed) because the checked-in collections are empty locally; the runtime
  behaviour under test is 100% shipped FE JS over that build. Admin mail
  endpoints were served by a labelled same-origin fake mail API on :9000
  (admin's localhost base): POST `/api/mail/send` answers `{ok, recorded:true}`
  and files an in-memory outbound row; no Brevo/Resend contacted, nothing
  persisted. Backend/Mongo were NOT in this capture leg (named NOT RUN below).
- Framing: Playwright 1140×900, reduced motion, light theme, cookie banner
  dismissed via the product's own `[data-cookie-dismiss]`. Every frame below
  was opened by the builder.

## F2F3-1 (MAJOR) — badges unknown-slug warning now paints; known slug selects its own

| Step | Frame | Verdict | Evidence |
|---|---|---|---|
| `?launch=bogus` → warning | `badges-unknown-launch-light.png` | **PASS** | "No launch with that slug — Check the link from your launch page and try again." painted above the example gallery (probe `badges_unknown_launch.warning_visible=true`); `?slug=bogus` twin likewise visible (probe, no frame) |
| `?launch=fixture-launch` known | `badges-known-launch-light.png` | **PASS** | "Badges for **Fixture Launch**…" note, example note hidden, single Rank badge card, preview "#1 on WhyKnot", snippet links `/launches/fixture-launch` (probe `badges_known_launch`) |
| `?slug=fixture.example.com` known | `badges-known-site-light.png` | **PASS** | "Badges for **Fixture Example**…", Score + Verified cards, snippet links `/sites/fixture.example.com` (probe `badges_known_site`) |
| Plain `/badges` default | `badges-default-gallery-light.png` | **PASS** | Example note + example cards (Score/Verified/Rank), both warnings hidden (probe `badges_default`) — the no-JS default is unchanged |

Mechanism (SCR-50 pattern): no build-time `Astro.url.searchParams` read
remains; the example gallery is server-rendered as shipped, and the bundled
runtime script reads `?slug=`/`?launch=` client-side against shipped entity
descriptors — unknown unhides its warning, known clones the card template
and builds its snippets with the shared `embed-badges` builders. Before the
fix, `?launch=bogus` painted the example gallery with no warning (evidence
unit frame `f32-unknown-slug-light.png`).

## F2F3-2 (MINOR) — mail send status survives the post-send reload

| Step | Frame | Verdict | Evidence |
|---|---|---|---|
| Send reply → settle (list reload filed outbound row, reader reopened inbound) | `mail-send-status-persists-light.png` | **PASS** | Status still painted after settle: "Sent. The reply is filed in the list." `data-kind=success`, notice "Reply sent.", 2 list rows (probe `mail_after_send_settled`, read 1.2s after reload settled) |
| Open a DIFFERENT message (the filed outbound row) | (probe only) | **PASS** | Status cleared (`""`, no kind) on the outbound reader — stale status does not follow the operator (probe `mail_after_open_other`) |

**Labelled fake mailer:** the send terminated at the fake mail API above
(success JSON, in-memory filed row). Real Brevo delivery NOT RUN and not
claimed. Mechanism: `setReplyStatus` tracks the owning message
(`replyStatusMessageId`) on success and error alike; `renderMessage` clears
only when the opened message differs, so the reload reopening the same
message keeps the line and moving on clears it.

## NOT RUN

- Real backend/Mongo in this capture leg — NOT RUN by construction; the FE
  leg needs no API at runtime (payload baked at build from the labelled
  fixture rows) and the admin leg's endpoints were the labelled fake. The
  shipped JS under test ran unmodified over real builds either way.
- Real Brevo/Resend delivery — NOT RUN; fake mail API only (above).
- Dark frames / 390px — NOT RUN (1140 light pattern per brief).
- Backend gates — NOT RUN (backend untouched; named in receipt).
- Live-production proof — NOT RUN (local builds).
- Independent judge review — NOT RUN (separate session by brief).

## Cleanup

Fixture API, fake mail API and both static servers stopped; `frontend/dist`
+ `admin/dist` removed; harness scripts under `/tmp/opencode/f2f3cap/`
deleted after the receipt. Ports 9000/4333/14321/14322 verified free.
Worktree clean on `agent/whyknot-fix-f2f3findings` after commits.
