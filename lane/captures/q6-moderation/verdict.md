# Q6 comments moderation — capture verdict (12-item screen audit bar)

Code commit: `941811c6ce80c0c15c4a8991c67a0bf8a9285b55` on `agent/whyknot-q6-moderation`
(parent `0bd568f…`). Captures commit is the follow-up; it changes no code.
Final code sha after review fix: `24a5794889589201384f073d7cefc84751e15830`
(visible-delta count fix; verdict addendum below the NOT RUN list).

SKILL USED: decision-loop — research ( q6 research §3 slice + VM3 re-verification at `0bd568f`: `routes/comments.ts:85` unfiltered, no status field; receipt `lane/research/q6-moderation-build-2026-12-11.md`)
SKILL USED: decision-loop — plan (`lane/plans/q6-comments-moderation-2026-12-11.md`, tests-first slice + gates for DONE)
SKILL USED: test-driven-development — tests red-first (backend RED 27 pass/5 fail/1 error, frontend RED 9/3/1; legacy-row negative control green throughout; fix RED 39/3 → GREEN 42/0)
SKILL USED: ponytail — build (smallest copy-the-reviews-precedent slice; visible-delta helper; no new deps)
SKILL USED: ponytail-review — independent review (round 1 REQUEST-CHANGES §3 parent-count; round 2 APPROVE, `lane/research/q6-moderation-review-2026-12-11.md`, reviewer re-runs 37/0 → 42/0)
SKILL USED: visual-proof-delivery — pictures (light+dark launch thread with Report control + reported state; admin queue light/dark + hidden-after-Hide; all opened before captioning)
SKILL USED: screen-audit — audit (this 12-item verdict against `books/_shared/screen-audit-bar.md`)
SKILL USED: build-boxes — grade (VM3 box gates at exact shas: BE 541→546 pass/0 fail, FE 1033/0, AD 2/0, typecheck/lint/build EXIT=0)
SKILL USED: not-done-until-verified — done (DONE only after round-2 APPROVE + lane ff + TASKS row-6 receipts; live Mongo / live admin cookie / motion NOT RUN named)
Pictures (all opened and checked by the builder before captioning):
`launch-thread-light.png`, `launch-thread-dark.png`,
`launch-thread-reported-light.png`, `admin-comments-light.png`,
`admin-comments-dark.png`, `admin-comments-hidden-light.png`, plus `dom-probe.json`.

Harness, disclosed: scratch fixture build (`launches/makers/sites.json` fixture rows,
restored to `{}` afterwards, never committed) at
`PUBLIC_API_BASE_URL=http://127.0.0.1:8796`, built dists served on 127.0.0.1
(frontend 8797, admin 8798), stateful stub API on 127.0.0.1:8796/:9000 serving the
comments/report/admin shapes and `/admin/check {authenticated:true}`. Maker session
seeded in the harness browser (`whyknot:maker-session:quiet-mail`). Admin frames are
the real built admin page rendering stub data through the production code path; live
admin cookie auth was NOT exercised (see NOT RUN in the build receipt). Fixture first
pass caught a real flaw — Report buttons stretched full-width because `.comment-main`
is a grid — fixed in the owned client file (`justify-self:start`, `btn-sm`) and
recaptured before this verdict.

## The 12 items

1. **Real screen — PASS with disclosure.** Real launch page and real admin queue page,
   in context, with the new controls in place. Data is fixture + stub (item 9).
2. **Structure/coherence — PARTIAL.** Hierarchy is clear in every frame (title →
   controls → table; Discussion → thread → rule line → form), nav highlights Comments,
   one action button per row. Against it: the filter select's selected text is
   vertically clipped in the light admin frames — inherited admin select styling copied
   from the reviews/claims pages, not new CSS from this unit (no admin stylesheet is in
   the owned files); and on the launch frames the fixed nav pill overlaps the
   pre-existing "Questions" heading above the discussion (item 8).
3. **Breathing space — PASS.** Discussion spacing follows the page's existing rhythm;
   Report buttons hug their labels after the fix above. The admin frames show a large
   empty area below the single-row table: that is the viewport under a one-row fixture
   queue, not crowding or a dead gap inside the page structure.
4. **One palette — PASS.** Existing tokens only (`btn btn-ghost`, admin table classes);
   frontend token check and admin token sync both exit 0 in the gates.
5. **Surfaces — PASS.** Hairline borders and faint shadows are the existing card/table
   surfaces; the Report button is the existing ghost button.
6. **Dark mode — PASS.** `launch-thread-dark.png` and `admin-comments-dark.png`:
   intended dark surfaces, all text legible, no light slab or ghost layer.
7. **Text truncation — PASS.** Author names, handles and comment bodies print in full
   in both launch frames; the admin comment cell shows the whole sentence.
8. **Fixed bars — PARTIAL.** The discussion section itself sits fully below the fixed
   nav pill in the launch frames and nothing in the thread is cut. But the pill does
   overlap the "Questions" heading at the top of those frames — pre-existing page
   behaviour at this scroll position, not introduced by this diff, named here rather
   than cropped away.
9. **Real data — FAIL by construction, disclosed.** Fixture launch/maker/site and stub
   comments/admin rows. Wording is realistic (no "Fixture A" test copy, dates are
   internally consistent: 5 Dec 2026), but it is not production data.
10. **States — PARTIAL.** Pictured: filled thread, reported-success
    (`launch-thread-reported-light.png`: button flips to Reported, status line
    "Thanks. A moderator will look at that comment."), admin reported list, admin
    hidden list after a real Hide click, and the empty reported list after hiding
    (probe text "No comments are waiting for a moderator.", not pictured). Exists in
    code but not pictured as a set: loading and error states on both surfaces.
11. **Motion — PASS by unchanged.** This unit adds no animation. Reduced-motion
    behaviour: NOT RUN (nothing new to switch off).
12. **Clutter — PASS.** One Report control per comment, one rule sentence beside the
    thread, one Hide/Restore per queue row. No duplicate controls.

## Probe facts behind the captions (`dom-probe.json`)

- Launch light + dark: 3 Report buttons (root, reply, second root); rule line present
  (`a moderator can hide`); `data-theme` matches the frame; 0 pageerrors.
- Clicking Report on `c1` (light): button becomes "Reported", stub recorded the report
  for `c1` (`reportsSeen: ["c1"]`).
- Admin light + dark: nav includes `/comments` with aria-current on this page; reported
  list shows the one reported comment, status `published`, 2 reports, Hide button.
- Light flow continued: Hide → reported list empty ("No comments are waiting for a
  moderator.") → Hidden filter shows the same comment `hidden` with Restore →
  Restore returns it to the reported list with Hide. 0 pageerrors throughout.

## Addendum — review §3 count fix (2026-12-11)

Independent review (`q6-moderation-review-2026-12-11.md` §3) found REQUEST-CHANGES:
hiding a root orphaned its replies in `readThread` while the board count moved by
only 1, so `submissions.comments` counted invisible replies, and acting on a reply
under a hidden parent moved the count with no visibility change. The pictures above
are unchanged by the fix (they show screens, not the count), but the count claim
this verdict now carries is the **visible-delta invariant**, fixed in
`24a5794889589201384f073d7cefc84751e15830` (`visibleDeltaOfModeration`,
`backend/src/utils/comments.ts`): the count moves by the reader-visible difference —
hide a root `-(1 + currently-published replies)`, restore recomputes at restore
time, a reply under a hidden parent moves 0 (status still changes), a reply under a
published parent moves ±1, aggregate floored at 0. Proven by the five family tests
in `backend/src/tests/admin-comments.test.ts` (RED 39 pass/3 fail before, GREEN
targeted 42/0 and full backend 546/0 after). The original verdict above did not
mention the count; this addendum is the correction it lacked.
