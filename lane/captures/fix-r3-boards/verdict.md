# Fix round 3 boards (cluster A) — builder verdict

Code: worktree `whyknot-fix-r3-boards`, branch `agent/whyknot-fix-r3-boards`, base 957001f.
Frames built by me (seeded harness: scratch Mongo whyknot_r3 :27029, backend :9003,
static :4334, frontend build 94 pages, Playwright 1140x1000, data-marker waits found,
0 pageerrors on all 8 frames — probe-r3.json).

## SCR-04 profile (light + dark) — FIXED, opened both
- Alternatives names no longer run under rings: "Pulseboard", "Loomwork", "Clarity AI"
  render whole on their own line, ring+label below-left, clear in both themes.
- Viewer empty state is a compact 16/3 panel (thin labelled strip), not the 16/6 slab.
- Reviews: svg stars, one collapsed "Reply" toggle per review instead of 3 stacked forms.
- Audit history: one compact line, no oversized EmptyState slab.

## SCR-05 alternatives (light; dark also captured) — FIXED, opened
- Same name/ring fix (Loomwork whole, ring clear). Cards now carry category + shared-tool
  chips read only from fields already on the rows (category, shared).
- Page closes with a next-step row (Back to Acme Studio / Browse all sites), reusing
  links already on the page.

## SCR-25 week board (light; dark also captured) — FIXED, opened
- Rows intact three-column: numeral at the left edge, name/tagline beside it, vote pill
  and comments on the same row. The stale :not([data-rank]) 2-col rule no longer applies
  to position rows; month (no numeral) keeps the 2-col contract. Today/rising data-rank
  rows byte-unchanged.

## SCR-33 launch detail (light; dark also captured) — FIXED, opened
- Viewer compact (same 16/3 panel). Facts label reads "Week backing rank #2 of 4"
  (the decayed-velocity measure) while the board numeral is labelled position of the
  newest-first list (aria + title) — the two measures no longer contradict silently.
- Maker section spans the full row (data-cols=1); MakerCard shows the name link once,
  no duplicate @handle line.

Verdict: READY for independent judge. No self-review performed.
