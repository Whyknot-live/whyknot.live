# Avatar contrast J-6 — capture verdict (12-item screen audit bar)

SKILL USED: decision-loop — research step: computed-style measurement first (both themes failed ≥4.5 against at least one stop), fix scoped component-local per the parallel-unit disjointness rule.
SKILL USED: test-driven-development — tests step: token-resolving contrast guard in `frontend/src/lib/avatar-contrast.test.ts`, RED at the measured 2.16/4.20 before the fix.
SKILL USED: ponytail — build step: one `.avatar` rule change (existing token stops + white initials); no token edits, no new components.
SKILL USED: visual-proof-delivery — pictures step: real built maker + launch pages vs stub API, every PNG opened before captioning; per-stop contrast probed in browser.
SKILL USED: screen-audit — audit step: this verdict vs ~/work/books/_shared/screen-audit-bar.md, honest partials named.
SKILL USED: build-boxes — grade step: frontend gates on VM3 in the worktree, real exit lines in the receipt.
SKILL USED: not-done-until-verified — done step: builder-DONE only with gates at exact sha + these captures + receipt; independent review/lane landing remain NOT RUN.

Code commit: `bd010f1aa215fad52ea08de2be11ed6039d3404f` on `agent/whyknot-avatar-contrast`
(parent `a5ef55d…`). This captures commit is the follow-up; it changes no code.
Pictures (all opened and checked by the builder before captioning):
`maker-1140-{light,dark}.png`, `launch-1140-{light,dark}.png`, plus `dom-probe.json`.

Harness, disclosed: fixture build (one launch this week + its maker/site,
restored to `{}` after) served on 127.0.0.1:8797 with the Q6 stub API on
8796 serving the quiet-mail comment thread (AB/BC/CD client avatars).
First launch capture pass ran after the stub had died (discussion error
state pictured) — caught on opening, stub restarted, frames recaptured;
named here so the recapture is not mistaken for a product change.

## Probe table (browser-computed initials colour vs EACH gradient stop)

| Theme | Before (white/near-black on accent-400→blue-500) | After (white on accent-600→blue-600) |
|---|---|---|
| Light | 2.16:1 / 4.37:1 — **fail both stops** | **5.86:1 / 6.01:1 — pass** |
| Dark | 8.51:1 / 4.20:1 — **fail blue stop** | **5.86:1 / 6.01:1 — pass** |

Stops after: rgb(18,113,103) → rgb(26,105,148) in both themes (tokens are
theme-invariant; initials no longer flip with `--color-text-inverse`).
An intermediate literal-hex version measured 5.47/5.43, then the token guard
(`check-tokens`: no raw hex outside tokens.css) moved the same darkening
onto existing token stops, which measure slightly better (above).

## The 12 items

1. **Real screen — PASS with disclosure.** Real built maker profile and
   launch discussion in context; fixture launch + stub comments (item 9).
2. **Structure/coherence — PASS.** Avatar size/placement unchanged; only
   its colours changed. (Frame-top pill overlap on the launch frame is the
   pre-existing fixed-nav design, J-13 family, not introduced here.)
3. **Breathing space — PASS.** Unchanged layout rhythm.
4. **One palette — PASS.** Stops are existing brand tokens (accent-600,
   blue-600) darkened within the same teal→blue family; initials white in
   both themes instead of flipping.
5. **Surfaces — PASS.** Same circle/gradient surface, darker stops.
6. **Dark mode — PASS for this slice.** Measured 5.86/6.01 per stop in dark
   (was 8.51/4.20 with near-black initials — the flip is gone).
7. **Text truncation — PASS.** Initials are 2 glyphs at every size; legible
   at sm (comments) and md (maker hero) in both themes in-frame.
8. **Fixed bars — PARTIAL (pre-existing).** The fixed pill ghosts the prior
   section heading at the top of the scrolled launch frames (base chrome,
   J-13 family — its scroll-offset fix landed separately on another branch
   and is not in this base; named, not introduced here).
9. **Real data — FAIL by construction, disclosed.** Fixture launch/maker +
   stub comments; realistic copy, internally consistent dates.
10. **States — PARTIAL.** Both themes pictured for both avatar contexts
    (server Avatar.astro + client comment-thread monograms — same `.avatar`
    rule, both probed). No hover/focus state applies (decorative,
    aria-hidden).
11. **Motion — PASS by unchanged.** Existing avatar hover pulse in tokens.css
    untouched; no new animation. Reduced-motion: NOT RUN.
12. **Clutter — PASS.** One initials treatment everywhere; nothing added.
