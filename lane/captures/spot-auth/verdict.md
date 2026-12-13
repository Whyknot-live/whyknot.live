# Sponsor ?spot= auth-first — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research/plan step: semantics pinned from existing fields/patterns before code (owner = submission resolved from the order URL; house slug+handle exact match from submit PATCH); eligibility deliberately scoped out to its separate TASKS row and named.
SKILL USED: test-driven-development — tests step: auth/owner/preselect pins written and run RED before implementation (see build receipt).
SKILL USED: ponytail — build step: comments/submit session pattern copied; sponsor router gained the house deps-factory shape; no new auth system or deps.
SKILL USED: visual-proof-delivery — pictures step: real built sponsor page, anon vs session-seeded, every PNG opened before captioning.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest fails named.
SKILL USED: build-boxes — grade step: backend+frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `ea3096699a81a9c41c9022fe4408aeb02f5fae8a` on `agent/whyknot-spot-auth`
(parent `c828e56…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`sponsor-spot-anon-{1140-light,1140-dark,390-light}.png`,
`sponsor-spot-session-{1140-light,1140-dark,390-light}.png`, plus `dom-probe.json`.

Harness, disclosed: clean built dist (checkout switch closed at build, as
deployed) served on 127.0.0.1:8797 scenario page `/sponsor/?spot=newsletter`.
"Session" scenario seeds only the browser's localStorage maker-session key
(`whyknot:maker-session:quiet-mail`) — preselect is a client-side read of
session presence; the backend owner verification itself is proven by the
backend test suite against fake stores, not by these frames. No stub API was
needed: with checkout closed the page fetches no availability (early return),
which is itself part of what the frames show. First capture pass framed the
page top (form below fold); recaptured scrolled to the form — named here so
the reframing is not mistaken for a product change.

## Probe facts behind the captions (`dom-probe.json`, 6 frames, 0 pageerrors)

- Anonymous (no seeded session), all widths/themes: slot label stays the
  default "Boost (₹2,500/day)", `data-value=launch-boost` — `?spot=newsletter`
  did NOT preselect. `data-checkout-available=false`, fieldset disabled,
  closed copy present.
- Session-seeded: slot label becomes "Newsletter (₹15,000/issue)",
  `data-value=newsletter` — preselected. Checkout still closed in every
  frame (`checkoutAttr=false`, fieldset disabled, "Checkout opens at launch"
  copy and button): auth-first did not open checkout.

## The 12 items

1. **Real screen — PASS with disclosure.** The real built sponsor page and
   booking form in context. The session is a seeded localStorage token
   (disclosed); no order was placed in captures — backend auth is test-proven.
2. **Structure/coherence — PARTIAL (pre-existing at 390).** At 1140 the form
   hierarchy is clean (status → eligibility line → preview form) in both
   scenarios. At 390 the pre-existing two-column Slot/Date grid squeezes:
   the Date select label truncates ("Booking not oper…") and the availability
   note clips at the right edge in both 390 frames. That grid markup is
   unchanged base code (inline `1fr 1fr` at sponsor/index.astro), not
   introduced here — named, not hidden.
3. **Breathing space — PASS.** Existing form rhythm; preselect changes only
   the slot label text.
4. **One palette — PASS.** No new colours/styles; existing form controls.
5. **Surfaces — PASS.** Existing card/select surfaces unchanged.
6. **Dark mode — PASS.** Both scenarios legible in dark at 1140.
7. **Text truncation — PARTIAL (pre-existing at 390).** As item 2: the Date
   select's closed-state label truncates at 390 in both scenarios (base
   markup). Slot labels themselves print in full at all widths.
8. **Fixed bars — PARTIAL (pre-existing).** The fixed nav pill overlaps the
   tier card peeking at the top of the scrolled frames (frame 1 of each pair)
   — base site chrome at this scroll position, present before this unit; the
   booking form itself is fully clear of it.
9. **Real data — FAIL by construction, disclosed.** No fixture content was
   needed (sponsor page is static), but the "session" is a seeded stub token
   and no real order/checkout was exercised. Prices/labels shown are the
   page's real copy.
10. **States — PARTIAL.** Pictured: closed-checkout preview (both scenarios),
    preselected vs unpreselected slot. Not pictured: open-checkout state
    (switch false by design; walked against a stub in the money-surfaces
    captures of an earlier unit), order-submission success/error states
    (backend-proven by tests, form disabled while closed).
11. **Motion — PASS by unchanged.** No animation added; preselect is an
    instant label/value swap. Reduced-motion: NOT RUN (nothing moving).
12. **Clutter — PASS.** One preselect behaviour, no new banners or duplicate
    controls; closed-state copy is the existing single honest line.
