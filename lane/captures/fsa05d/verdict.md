# FSA-05d admin newsletter preview/send UI — verdict

SKILL USED: decision-loop — scope step: decider pick A (ANSWERS.md whknot-fsa-05d) read at source; B declined, no scheduler built or implied.
SKILL USED: test-driven-development — guard RED first (2 pass/5 fail), then implement, GREEN 18/0 targeted, admin lint 20/0.
SKILL USED: ponytail — one section on the existing mail page reusing window.adminAPI.fetch, .control-button, and page styles; preview via sandboxed iframe srcdoc (named choice: endpoint returns full HTML; sandbox="" keeps it out of the admin DOM with scripts disabled).
SKILL USED: visual-proof-delivery — stub-call counting proves zero sends before confirm; every PNG opened.
SKILL USED: screen-audit — 12-item scoped below; item 9 stub disclosed, NO real send.
SKILL USED: build-boxes — VM3 worktree only.
SKILL USED: not-done-until-verified — red/green + call-count probe + gate exits.

## Frames (opened, 0 pageerrors, dom-probe.json)
- `01-mail-newsletter-filled-1140-light.png` — section filled, stub calls {preview:0, send:0} (nothing fires on load/fill).
- `02-preview-rendered-1140-light.png` — preview HTML rendered inside sandboxed iframe; arm button enabled; calls {preview:1, send:0}.
- `03-confirm-armed-1140-light.png` — arm revealed confirm row ("Send this issue to every confirmed subscriber now? This cannot be undone." + Confirm/Cancel); calls still {preview:1, send:0}.
- `04-sent-success-stub-1140-light.png` — after Confirm click ONLY: calls {preview:1, send:1}; status "Sent to 3 subscribers (3 delivered, 0 failed, 0 skipped)." from stub response — labelled stub, no real mail left this box.
- `05-mail-newsletter-1140-dark.png` — dark section (empty editor, honest disabled arm).

## 12 items (scoped: admin newsletter section)
1. Real screen — PASS with disclosure (real admin build vs stub API; NO real send). 2. Structure — PASS (section below support inbox; two-step flow visible). 3. Breathing space — PASS. 4. One palette — PASS (.control-button + mail.css tokens). 5. Surfaces — PASS (preview pane rule in-page; iframe sandboxed). 6. Dark intended — PASS (dark frame). 7. Truncation — PASS in frames. 8. Fixed bars — PASS in-frame. 9. Real data — FAIL by construction, disclosed (stub preview/send counts). 10. States — PASS for walked set: fill→preview→arm→confirm→sent counts probed at each step; validation copy for malformed lines is client-side (guard + code, not pictured); error copy mirrors endpoint failures. 11. Motion — NOT RUN. 12. Clutter — PASS (one status line).

## NOT RUN
Real send (explicitly unauthorized by this unit — stub only); scheduler (declined per N-0140, none built); recipient pre-count (preview endpoint returns no count — confirm copy invents none; count shown only after send from response); 390px frame.

Pending on you: nothing in this unit.
Next for me: independent review, then land on lane receipt. Production sending remains a human pressing Confirm in this UI.
