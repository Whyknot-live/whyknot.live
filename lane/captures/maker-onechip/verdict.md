# Maker one-chip — capture verdict (12-item, before/after)

SKILL USED: decision-loop — research step: ruling #A (`~/work/orch/ANSWERS.md` whknot-maker-page-simplification) + `ASK.md:941,945` + simplification research Option A read before coding; ruling governs over rec where they differ (variances in receipt).
SKILL USED: design-round/impeccable (look) — look step: one line, one chip executed as ruled (ClaimStatus owns the dated chip inline with the handle line, one sentence beside it, neutral aside after Products); before/after frames are the render-first proof for Jay to judge after landing.
SKILL USED: test-driven-development — tests step: one-chip/change-guard/motion/aside pins written RED (7 fail across verify-badge-dates + maker-page-guards) before production edits; GREEN 29/0 after.
SKILL USED: ponytail — build step: existing VerifyBadge reused as the SSR chip inside ClaimStatus (no new badge), existing SponsoredTag for the aside, existing data-reveal pattern at the ruled duration; no backend or token-colour change.
SKILL USED: visual-proof-delivery — pictures step: real built maker page before/after at 1140 light/dark + 390 light, pending→verified flip sequence, no-JS and API-down frames; every PNG opened before captioning.
SKILL USED: screen-audit — audit step: this verdict vs the 12-item bar, item 2 (one-chip) headline, honest partials named.
SKILL USED: build-boxes — grade step: frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review and lane landing remain NOT RUN.

Code: the one-chip fix on `agent/whyknot-maker-onechip` (parent `4807f5b…`); this captures
commit is the follow-up; it changes no code.
Pictures (all opened by the builder): `before-{1140-light,1140-dark,390-light}.png`,
`after-{1140-light,1140-dark,390-light}.png`, `after-flip-pending-1140-light.png`,
`after-flip-verified-1140-light.png`, `after-nojs-1140-light.png`,
`after-apidown-1140-light.png`, `after-aside-1140-light.png`.

Harness, disclosed: scratch fixture build — claim-derived maker `ada` from the stub
approved-claims list (`PUBLIC_API_BASE_URL` stub on :10000 serving claims/verified and the
claim/status sequence), dist served on :8797. Checked-in content restored to `{}` afterwards.
The flip frames drive the stub pending→approved across one real 15s poll.

## Probe facts behind the captions

- Before (light): static chip beside the name (“VERIFIED · 2026-08-12”), live label line
  below (“Maker-owned: claim approved.”), bio, then “Domain ada.builds · approved Aug 12, 2026”
  — verification stated three ways.
- After (light+dark): exactly one chip, inline on the handle line (“VERIFIED · 2026-08-12”),
  one sentence beside it (“Maker-owned — domain ada.builds verified 2026-08-12.”), no domain
  line, no second note. Claim link present in DOM but hidden while verified (not pictured).
- Flip: pending frame shows PENDING chip + “Claim pending: place the token, then verify.”;
  after one poll with the stub approved, the same slot shows VERIFIED dated + maker-owned
  sentence. Live wins in the same element; unchanged polls repaint nothing (signature guard).
- No-JS: SSR chip dated + SSR sentence visible immediately (no “Checking…” flash).
- API-down: dated chip stands, sentence reads “Claim status unavailable right now.”

## The 12 items

1. **Real screen — PASS with disclosure.** Real built maker page; maker/claim data from the disclosed stub (item 9).
2. **Structure/coherence — PASS (headline: one chip).** Exactly one verification chip on the page, owned by ClaimStatus with SSR state+date; one sentence; no domain line, no claim note, no second statement. Chip+sentence sit on the handle line (ruling’s one-line shape); bio below.
3. **Breathing space — PASS.** Header block reads name → handle/chip/sentence → bio without the deleted lines crowding it.
4. **One palette — PASS.** VerifyBadge/SponsoredTag token styling untouched; no colour change (contrast unit’s tokens preserved, avatar untouched).
5. **Surfaces — PASS.** Existing badge/card surfaces; aside reuses spot-card pattern.
6. **Dark mode — PASS.** Dated chip + sentence legible in dark (after-1140-dark).
7. **Text truncation — PASS.** Long sentence wraps beside the chip without clipping at 1140/390.
8. **Fixed bars — PARTIAL (pre-existing framing).** Storage banner under the fixed nav pill in fresh-profile frames (site chrome this unit does not touch); header content itself fully clear.
9. **Real data — FAIL by construction, disclosed.** Claim-derived fixture maker + stub claim API with a scripted pending→approved sequence; realistic dates/copy, no production data read or written.
10. **States — PASS for this unit.** Verified-dated SSR, pending, flipped-to-verified, API-down (chip stands + unavailable sentence), and no-JS SSR are all pictured. Unverified-with-claim-link state is DOM-present but not pictured (fixture maker is verified).
11. **Motion — PASS with named change.** Sections reveal via existing `[data-reveal]` at the ruled ~350ms (was 0.7s house default — the one global motion change, receipt-named); under `prefers-reduced-motion` reveals are static (existing block, guard-pinned). Chip state changes swap in place with no added animation.
12. **Clutter — PASS.** Two statements deleted (domain line, claim note), static badge deleted; aside is one labeled card after Products, outside both grids.
