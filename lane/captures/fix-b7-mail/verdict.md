# AUDIT-1213 B7 — mail panel spacing/wrap/fields/header (SCR-71, 4/10) — capture verdict

SKILL USED: systematic-debugging — read mail.astro in full (header, list rows, reader, roundup), mail.css (resize, header, panel, row-from), and the B6 `.admin-header` slab in admin.css before editing; grepped `.mail-head`/`.cluster`/`resize` consumers.
SKILL USED: test-driven-development — `admin/src/mail-visuals.test.ts` first: RED 7 pass / 6 fail exit 1 on parent `91a37c9`; two test-helper corrections mid-round (comment-stripping in rule lookup; joining all exact-selector rules incl. the grouped textarea rule — implementation unchanged in both cases); GREEN 13/13, neighbours (newsletter-send-ui + queue-visuals + chrome-visuals) 39/39, full lint suite 71/71.
SKILL USED: ponytail — smallest hunks on existing classes; choice named: **compact stacked** roundup fields (not two-column) because each line is `Name | tagline | URL` and needs full width; heights now come from the rows attributes. Reused the shared `.admin-header` slab instead of duplicating it in mail.css. Declined: two-column panel, custom resize grip, touching subject truncation (not sender), tokens.css (synced, untouched).
SKILL USED: visual-proof-delivery — real built admin dist served statically on this box (ephemeral port inside the harness, shut down after), APIs route-stubbed seeded mail (labelled below), `/mail` full-page 1140 light+dark, every frame opened by the builder; computed-style DOM probe in `dom-probe.json`, 0 pageerrors.
SKILL USED: build-boxes — all compute on this box (`devin-box`, VM3 slot): install/typecheck/lint/build real exit lines in the builder receipt.
SKILL USED: not-done-until-verified — RED/GREEN + gate exits at code sha `0a86f7bd35f1e62b9d304270124e1c79df7b9366`; FE/backend NOT RUN (untouched, named). Independent judge review pending (no self-review).

## What the frames show (builder-opened, both themes identical layout)

- `mail-1140-light.png` / `mail-1140-dark.png`: MAIL now sits in the shared solid slab header (surface bg, hairline border, 12px radius, subtitle under the heading — no right-floating text, no bare bottom rule).
- Roundup section is visibly separated from the list/reader cards: clear gap above, heading inside the panel with padding, intro copy below it. Probe: `margin-top: 24px` (measured gap to `.mail-layout` bottom = 24px), `padding-top: 20px` (heading top sits 21px inside the panel incl. border), grid `row-gap: 16px` between children.
- Sender names wrap in full in the list: the long seeded sender wraps over 4 lines with no ellipsis; "Fixture Person <person@example.com>" wraps to 2 lines in full (previously "Fixture Person <person@exam…"). Probe for every sender: `white-space: normal`, `text-overflow: clip`, `overflow: visible`, `overflow-wrap: anywhere`.
- Roundup fields are compact and proportionate to their content: Rising (rows 5) 115.5px, Deals (rows 3) 76.5px, Underdog (rows 1) 37.5px — none forced to the reply field's old 140px minimum; no native resize handles (computed `resize: none`, `min-height: 0px` on all three). Preview sits 16px below the last field, Send 12px right of Preview — nothing flush.
- Probe: header computed `background` = surface token (light `rgb(255,255,255)`, dark `rgb(22,51,48)`), 1px border, radius 12px, padding-top 32px; scrollWidth = clientWidth = 1140 in both frames; 0 pageerrors. The seeded reader renders subject/from/body and the reply form prefilled, so the frame is a real data state, not chrome.

## Harness honesty

Playwright route stubs answered `/api/admin/check` `{authenticated:true}`, `/api/mail` and `/api/mail/m1` with seeded fixture messages (no real backend on this box); roundup textareas were filled with seeded `Name | tagline | URL` lines by the harness. Fixture copy in the frames is seed data (M11 recapture hygiene) — no product copy was rewritten. Two harness bugs were found and fixed during capture (seed message missing `attachments`; theme init script throwing inside the sandboxed preview iframe) — both in the harness, neither in product code; final frames have 0 pageerrors and no notice banner. Real-backend round-trips NOT RUN. Live production serves the old build until landing + deploy.

## Boundary held

FSA-05d arm/send wiring untouched (ids, rows, preview/arm/confirm handlers unchanged; `newsletter-send-ui.test.ts` green inside lint). Subject-line truncation in list rows is unchanged — the defect was sender name/email only.

Pending on you: nothing in this unit.
Next for me: independent judge review of `0a86f7b` (+ artefacts) and the builder receipt; land through the landing tool on its receipt.
