# AUDIT-1213 deferred minors legs — capture verdict (fix-minors2)

Builder capture, real build (`bun run build` exit 0, 55 pages) served
statically on this box (ephemeral port, shut down after), Chromium via
Playwright, viewport 1140×1400, theme pinned before load. Every frame below
was opened and read by the builder. Probe in `dom-probe.json`, 0 pageerrors
on every page.

## Frames (each opened and read by the builder)

- `blog-1140-light.png` / `-dark.png` — the Subscribe/RSS line now sits
  INSIDE the empty panel, directly under the "Read the methodology" CTA
  (probe: panel links in order Read the methodology → Subscribe to the
  newsletter → follow the RSS feed, both themes).
- `methodology-1140-light.png` — inline code chips one token step up
  (probe: computed 15.2px = --text-md on the formula chip, `lang`, `h1`;
  was .9em). Formula chip wraps cleanly, no overflow.
- `launch-status-1140-light.png` — "See the board" is now the solid primary
  pill; "Submit a launch" stays the quiet ghost (probe classes: `btn` /
  `btn btn-ghost`, hrefs unchanged; the hidden maker edit link stays ghost).
- `edit-1140-light.png` — the no-key fail message reads as a standard body
  message: 16px sans, full-strength text, left-aligned, no pill chrome
  (probe: fontSize 16px, Outfit stack, rgb(9,42,40), textAlign left,
  background transparent, border 0px; actions visible below).

## NOT RUN frames (named, with evidence)

- Methodology dark frame — NOT RUN (brief asked light); dark chip contrast
  proved by token math in the pin (accent-150 on dark surface-alt 7.95:1).
- Edit dark frame — NOT RUN (brief asked light); dark contrast proved by
  token math (text on dark surface 10.90:1).
- Launch-status dark frame — NOT RUN (brief asked light); classes pinned at
  source + probe.
- 390px frames — NOT RUN (brief pattern 1140).

Pending on you: nothing approval-gated in this unit.
Next for me: independent judge review of the fix-minors2 code sha + this
verdict; land through the landing tool on its receipt.
