# Fix M22 — feedback page purpose (SCR-57): visual verdict

Builder capture, real build (`bun run build`, exit 0) served from
`frontend/dist`, Chromium via Playwright, viewport 1140×1400, theme pinned
before load. Route stays `/feedback`; the page is retitled “Email us”.

## Frames (each opened and read by the builder)

- `feedback-1140-light.png` — light theme. Eyebrow “EMAIL US”, H1
  “EMAIL US ABOUT WHAT GETS IN THE WAY.”, description “Broken pages, missing
  context and better ideas reach us by email. There is no form on this page —
  email is the channel.” Primary pill “Email hello@whyknot.live”. Method note
  “Nothing is sent until the message is sent there…” plus the
  never-include-passwords line. Block is vertically centred (M8
  stage-center retained). The cookie notice at the top is untouched site
  chrome, present on every page.
- `feedback-1140-dark.png` — dark theme, same copy, CTA, centring and
  legibility. No clipped or invisible text in either frame.

No form success/error frames exist because no form was built — deliberately:
the research gate found no honest existing public sink (see the books
receipt), so an in-page form would have pretended a submission happened.

## Probe (`probe.json`, both themes agree)

- `title`: “Email us | WhyKnot” (was “Feedback | WhyKnot”)
- `h1`: “Email us about what gets in the way.” · `eyebrow`: “Email us”
- `cta`: text “Email hello@whyknot.live”, href
  `mailto:hello@whyknot.live?subject=WhyKnot%20feedback`
- `footerLabel` for `/feedback`: [“Email us”]
- `bodyTextHasNoForm`: true · `theme`: matches the frame
- The one `<form>` counted in the DOM is the footer newsletter subscribe in
  the shared layout, not anything on this page’s article.

## Built link sweep (dist HTML, not just source)

- `/contact`: `href="/feedback"` → “Email us about a problem or an idea”
- `/status`: `href="/feedback"` → “Email us about a problem”
- footer (all three pages): “Email us”

## Verdict

The page now promises exactly what it does: email us. No fake submission, no
delivery or reply-time promise (hello@ delivery proof is still open, C-069).
