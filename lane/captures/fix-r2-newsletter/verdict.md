# AUDIT-1213 step-6 cluster B — capture verdict (fix-r2-newsletter)

Builder captures, real frontend builds served statically on this box
(scratch server honouring the `/screener/report/*` rewrite), Chromium via
Playwright, viewport 1140×1400, theme pinned before load, cookie notice
pre-dismissed via its own key. Every frame below was opened and read by the
builder. Probes in `probe.json`, 0 pageerrors on every page.

Seeded disclosures (labelled, never committed):
- Newsletter: the checked-in seed ships 0 issues, so the capture build
  carried ONE labelled fixture issue (`fixture-week-50`, restored to the
  empty seed afterwards; `git status` clean of it). Archive/issue frames
  are from that seeded build.
- Report body: no backend in this harness, so the audit payload was
  injected through the page's own sessionStorage cache path (shape-checked
  by `isRenderableAudit`) — the real render code ran end to end. The
  unknown-id empty state was driven with a labelled 404 stub answering the
  real fetch (request/router real; only the not-found answer stubbed).
- Search: clean-build Pagefind index (55–56 pages). Query "Launch" (21
  results) proves the showing cue; query "Rising" proves duplicate-title
  disambiguation on this build's real duplicate pair ("Rising" on
  `/rising/` and `/launches/rising/`).

## Frames (each opened and read by the builder)

- `search-light.png` / `search-dark.png` — status line reads "Showing 12 of
  21 results for “Launch”." (was a bare "21 results" over 12 rows). QUERY
  label now strong text colour. Excerpts lead with real content: the
  skip-link chrome ("Skip to main content…", its mid-phrase tails "main
  content…" / "content…") is stripped at the segment level; highlights
  still paint as marks. Residual: some excerpts still open mid-sentence
  ("already tangled enough…", "by email with GST invoice…") — those are
  genuine Pagefind window fragments of real content, not chrome; left
  honest rather than trimmed further.
- `search-rising-light.png` / `search-rising-dark.png` — the two "Rising"
  rows now read "Rising — /rising/" and "Rising — /launches/rising/":
  distinguishable by the real URL from the index data. No title invented
  (Pagefind meta carries only {title, image, image_alt} — verified in the
  built fragments).
- `report-light.png` / `report-dark.png` — breadcrumb clears the shell by
  16px in body state (probe crumbGap 16); the long fixture domain
  "example-newsletter-for-makers.com" renders on ONE line (probe 434×41)
  beside the ring, the URL wraps only at its path. Root cause found by the
  capture: `.report-header` was defined twice and the later security-row
  grid rule won the cascade, crushing the header cell to 5rem — the rule
  is now scoped to `.report-headers .report-header`.
- `report-shortdomain-light.png` / `report-shortdomain-dark.png` — control
  frames with domain "example.com": the receipt canvas draws clean. With
  the long domain the CANVAS footer lines overprint (visible in
  `report-light.png` receipt card): that is the receipt lib's
  long-domain canvas layout (`layoutReceiptCard`), outside this lane's
  owned files — routed as an adjacent finding in the build receipt, not
  fixed here.
- `report-empty-light.png` / `report-empty-dark.png` — empty panel now
  carries a companion ghost route ("Browse the library instead") beside
  the one button; crumbGap 16 in this state too.
- `failure-default-light.png` / `failure-default-dark.png` — no param:
  cancelled copy, with the new "What to do next" list.
- `failure-verify-light.png` / `failure-verify-dark.png` — `?reason=verify`
  now paints "We could not verify the payment signature…" (probe text
  read back from `.section-description` in both themes). The dead
  build-time read is gone; the swap is the runtime pattern from
  `payment/success.astro`. Guidance list reuses only the page's existing
  sentences. The tall stage-centred void remains — the same pattern the
  re-score passed at 6 on SCR-55/57; not widened here.
- `newsletter-archive-light.png` / `newsletter-archive-dark.png` (seeded
  build, one fixture issue) — grid follows count (`data-cols="1"`, card
  capped at 36rem/576px, no void right column), date humanised ("Dec 6,
  2026"), and heading/card/subscribe description+form now share ONE left
  edge (subscribe wrapper capped at the 440px form width; the dead
  `heading` prop the footer variant never rendered was dropped).
- `newsletter-issue-light.png` / `newsletter-issue-dark.png` (seeded
  build) — deal cards size to content (probe heights 175/258/263px, no
  equal-height stretch, no dead bottoms); subscribe block shares the
  heading's left edge; underdog name/tagline/blurb sit on one spaced
  baseline.

## NOT RUN here

- Backend/admin gates: untouched by this cluster (frontend-only seam).
- Real-backend report body: the audit harness's real scan path was not
  re-run; body rendering is evidenced through the page's real
  sessionStorage render path with a labelled fixture payload (above).
- Settled-state photography of /search with the audit's seeded "Acme"
  corpus: the clean build has no Acme pages; the duplicate-title seam is
  instead proven live on this build's "Rising" pair.
