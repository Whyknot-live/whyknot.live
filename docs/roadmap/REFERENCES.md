# Page-by-reference table

Live reads on 2026-12-02. This file compares the public Astro pages under `frontend/src/pages` with the nearest public surface read on the four reference products. A reference is evidence for a pattern, not a mandate. Where `CONSTRAINTS.md` or `DECISIONS.md` already rules, the ruling wins and the row names it.

## Reference reads

| Id | Live URL read on 2026-12-02 | What the read showed |
| --- | --- | --- |
| LL home | https://launchlist.si/ | One current weekly batch, product count, compact launch cards, previous week's top launches. |
| LL about | https://launchlist.si/about | Human review before publication, free or paid submission, community votes, top launches earn visibility and a permanent dofollow backlink. |
| LL batches | https://launchlist.si/batches | Weekly batches grouped in an archive. |
| LL pricing | https://launchlist.si/pricing | Free placement, paid faster placement, transparent feature differences, separate sidebar sponsorship. |
| LL blog | https://launchlist.si/blog | Empty blog state: “No posts yet. Check back soon.” |
| LL FAQ | https://launchlist.si/faq | Eligibility, submission, voting and tier questions answered directly. |
| TS home | https://www.tinystartups.com/ | Dense daily list with category, maker, verification/revenue claims and many metadata signals. |
| TS archive | https://www.tinystartups.com/archive | Lifetime archive, sort/scroll framing, compact rows and backlinks into listing pages. |
| TS trending | https://www.tinystartups.com/trending | Fifty entries ranked by a blend of upvotes and recency. |
| TS best | https://www.tinystartups.com/best | Category leaderboards presented as editorially reviewed and community ranked. |
| TS submit | https://www.tinystartups.com/submit | URL-first submission, metadata read from the URL, backlink and newsletter benefit copy. |
| TS about | https://www.tinystartups.com/about | Monday–Sunday leaderboard, hand approval, rank is upvotes only, top two earn badges, paid queue/SEO/newsletter upgrades. |
| TS blog | https://www.tinystartups.com/blog | SEO-oriented founder guides and comparison articles with dates and read time. |
| WA home | https://www.workatastartup.com/ | Sparse landing shell for the jobs product; most useful content is behind the jobs index. |
| WA jobs | https://www.ycombinator.com/jobs | Single-profile apply promise, dense job rows with company, batch, role, type, function, salary, location and Apply action. |
| WA job | https://www.workatastartup.com/jobs/107158 | Individual job URL exists; the live text extraction exposed only the title shell, so no deeper pattern was used. |
| OA home | https://openalternative.co/ | Evidence-rich cards: stars, 30-day star growth, last commit, license, description and “alternative to”. |
| OA about | https://openalternative.co/about | Transparent ranking algorithm using stars/forks, project age, recent activity and a small verified-listing bonus. |
| OA collections | https://openalternative.co/collections | Curated collections such as latest and self-hosted tools. |
| OA categories | https://openalternative.co/categories | Category index with concise category descriptions. |
| OA latest | https://openalternative.co/collections/latest | Newest tools sorted by publish date with the same evidence card shape. |
| OA submit flow | https://openalternative.co/submit/flow | Free queue plus paid faster processing; packages separate backlink, featured placement and subscription extras; audience numbers and FAQs beside checkout. |
| OA advertise | https://openalternative.co/advertise | Sponsor tiers with exact prices, impressions, placements, audience geography/devices and examples. |
| OA blog | https://openalternative.co/blog | Comparison/guide articles with dates, read time and evidence-oriented titles. |

## Table

| WhyKnot page | What the references do | What we do | What we should borrow | What we deliberately will not |
| --- | --- | --- | --- | --- |
| `/` (`index.astro`) | LL opens on the current weekly batch; TS opens on dense startup rows; OA opens with evidence-rich alternatives. | Editorial hero plus discovery, launches and proof-led positioning. | Make the first content rows sooner and keep one evidence signal visible on every card. | Dense metadata noise, revenue claims, or leaderboard-first design; homepage launch choice follows recency+rank in DECISIONS 2026-10-08. |
| `/404` | No direct analogue read. | Short “Coordinates Unresolved” error page. | Keep a direct route back to discovery and search if absent. | A clever or pun-heavy error page; interface puns are barred by DECISIONS 2026-09-29. |
| `/about` | LL explains mechanics, numbers and contact; TS explains ranking precisely; OA explains ranking inputs. | Explains editorial judgment, verification, maker submission and money separation. | Add a small “by the numbers” block only when the numbers are real. | Claims of scale or community size we have not measured. |
| `/badges` | LL/TS use backlink badges as launch rewards; OA gives verified listings a small ranking bonus. | Provides embeddable badges linking back to profiles. | State exactly what each badge proves and link methodology beside embed code. | Ranking benefit for embedding or buying a badge; C2 limits proof to our own verification and C4 defers expanded badge work. |
| `/blog` | LL honestly shows an empty blog; TS/OA publish SEO comparison guides with dates and read time. | Honest empty journal with methodology link and newsletter/RSS routes. | Keep dates and read time once real articles exist. | Filler posts, invented articles, or comparison copy on main pages. |
| `/careers` | WA is the direct reference: jobs need role, salary, location, type and one application path. | States no open roles and gives a collaboration email route. | When a role exists, publish the full fact row before applying. | Fake open roles or a generic “join us” form with no position. |
| `/categories/[slug]` | OA categories carry concise explanatory copy; TS best uses category leaderboards. | Thin taxonomy wrapper over FacetPage: heading, curated sites, empty state. | Add one or two lines of human category description where we have editorial knowledge. | SEO doorway text generated only to fill the page. |
| `/collections` | OA collections group tools by a clear editorial angle. | Hand-built collections grouped around one point of view. | Keep each collection thesis visible above the grid. | Automated collections without an editorial reason. |
| `/collections/[slug]` | OA collection pages reuse consistent evidence cards. | One curated collection detail page. | Reuse the same fact/evidence card shape across collection and discovery surfaces. | Sponsored placement inside editorial collections unless labeled and separated under C3. |
| `/contact` | LL puts a contact address inside About; no richer analogue read. | One inbox, guidance for reproducible reports, safety note and links to specific routes. | Keep the “what to include” guidance; it is already strong. | A form that pretends to send but has no backend behavior. |
| `/cookie-policy` | No direct analogue read. | Detailed cookie policy. | Keep plain-language storage and consent explanation aligned with the implemented banner. | Advertising or tracking copy before the feature exists; D-03 bars pre-launch analytics/ads. |
| `/design-system` | No direct analogue read. | Public design-system reference. | Keep it internal-facing and complete; do not optimize it as a marketing page. | Exposing experimental tokens as user-facing product claims. |
| `/discover` | TS/OA put dense browsable inventory first; LL stays batch-first. | Curated library ranked by editorial/technical evidence. | Borrow OA’s consistent evidence rows and stronger filter affordances. | Infinite dense feed, unverified self-reported metrics, or paid ordering. |
| `/edit` | No direct analogue read. | Maker edit route protected by browser-held submission key. | Explain expiry and recovery plainly if present. | Open editing; maker-only editing is DECISIONS 2026-10-21. |
| `/editors-picks` | TS best frames category leaders as editorially reviewed and community ranked. | Sites scoring 90+ presented as editors’ picks. | Publish the pick rule and date/refresh cadence near the heading. | Letting sponsorship or payment affect inclusion; C3. |
| `/feedback` | No direct analogue read. | Email-based feedback with reproducibility instructions and secret-safety note. | Keep the reproducibility checklist. | A dead placeholder form; D-01 requires real behavior. |
| `/industries/[slug]` | OA categories provide concise definitions. | FacetPage industry taxonomy. | Add concise industry context when editorially true. | Thin duplicated taxonomy copy. |
| `/intent/[slug]` | No direct analogue read; closest is OA’s problem-oriented “alternative to” framing. | Intent-based facet pages. | Borrow OA’s “use case first” wording. | Manufacturing intents without inventory. |
| `/launches` | LL current weekly batch; TS home/leaderboard updated daily. | Today’s launches backed by community and screened by WhyKnot. | Borrow LL’s clear current-batch framing and count. | Ranking inputs from sponsorship; C3. |
| `/launches/[slug]` | TS lifetime listing pages preserve long-term value; LL product pages sit inside weekly batches. | Launch detail with maker story, audit evidence, backing, discussion state and related launches. | Keep the permanent evidence-rich listing; make external link and backing state impossible to miss. | Fake discussion activity or unproven audit claims. |
| `/launches/month` | TS archive gives lifetime historical browsing. | Rolling thirty-day launch list. | Add count/period wording so the window is unambiguous. | Calling a rolling window a month-end leaderboard. |
| `/launches/rising` | TS trending blends upvotes and recency. | Velocity-ranked rising launches. | Publish the simple velocity rule in methodology/link nearby. | Opaque manipulation-resistant claims we cannot prove. |
| `/launches/upcoming` | LL shows the next weekly batch only after review; no direct scheduled-board read. | Scheduled launches with countdowns. | Keep countdowns honest and state when backing opens, as the page already does. | Charging for rank in upcoming order; C3. |
| `/launches/week` | LL weekly batches and TS Monday–Sunday leaderboard are the direct pattern. | Rolling seven-day launch list. | Consider ISO week labels/counts like LL while preserving our rolling rule. | Pretending rolling seven days is a fixed contest week. |
| `/launches/winners` | TS awards weekly badges to top two; LL highlights last week’s top launches. | One winner per week by backing velocity. | Borrow the visible winner badge/archive continuity. | Multiple invented award categories without evidence. |
| `/launches/winners/[week]` | Same weekly-winner pattern as TS/LL. | Per-week winner archive detail. | Show the exact week and selection rule beside the winner. | Rewriting history when a winner changes or data is missing. |
| `/legal/methodology` | OA publishes ranking inputs and penalties; TS publishes “rank is upvotes, nothing else”. | Explains scoring, verification, ownership, sponsorship and fact provenance. | Borrow OA’s precise algorithmic factor list where our scoring is algorithmic. | Exact scores or penalties we do not implement; every claim must match code. |
| `/maker/[handle]` | TS rows expose maker handles; no full maker-profile analogue read. | Maker profile with launches and verification state. | Add maker links/products only when verified from real data. | Scraped or invented maker biographies. |
| `/maker/claim` | OA gives verified listings a small bonus; TS marks unverified states visibly. | DNS/file/meta ownership claim flow. | Keep method comparison and expiry/audit rules prominent. | Third-party verification APIs or treating email as ownership proof; C2. |
| `/new` | OA latest sorts by publish date. | Newest additions to the library. | Keep pure publish-date ordering obvious. | Labeling paid or queued items as new editorial additions. |
| `/newsletter` | TS sells newsletter reach as a maker benefit; LL gives newsletter mention only to top launches. | 5-3-1 Sunday roundup archive and subscription route. | Keep the fixed 5-3-1 promise explicit and archive every issue. | Paid newsletter inclusion without a Sponsored label; C3. |
| `/newsletter/[slug]` | TS/OA blog posts carry date and read time. | Newsletter issue detail. | Add sender date, issue number and permanent archive metadata consistently. | SEO filler inside a newsletter archive. |
| `/payment/failure` | OA submit flow answers payment/package questions beside checkout. | Explains cancelled versus signature-verification failure and routes back/support. | Keep the distinction precise and include safe support instructions. | Saying “no charge” when verification failed after a charge; current copy already avoids that. |
| `/payment/success` | OA checkout emphasizes invoice and package persistence. | Confirms plan, receipt/GST invoice and next actions. | Add payment/reference retrieval guidance without exposing secrets. | Claiming entitlement before server verification; money truth stays backend-first under C1. |
| `/pricing` | LL and OA publish exact tiers and what payment changes; TS about explains free plus queue/upgrade economics. | Visible plans with honest checkout availability and Razorpay/INR direction. | Borrow the exact feature comparison and FAQ placement. | USD-first checkout, hidden availability, or fake working charges; C1 and D-02. |
| `/privacy-policy` | No direct analogue read. | Detailed privacy policy. | Keep policy synchronized with implemented first-party counting and consent. | Claiming no measurement while first-party counters exist; D-09 allows real first-party counts. |
| `/rising` | TS trending blends upvotes and recency. | Recently added sites climbing the library. | Publish what “climbing” means or link the rule. | Using engagement metrics we do not collect. |
| `/screener` | OA’s evidence cards make technical facts visible at the listing level. | Public technical-audit front door with transparent score receipts. | Keep the input simple and show examples of the evidence categories. | Third-party verification outsourcing or fabricated scores; C2 and DECISIONS 2026-10-09. |
| `/screener/scan` | No direct analogue read. | Live scan progress page. | Keep progress truthful and resumable; show failure clearly. | Fake progress or a loading animation that gates use. |
| `/screener/report/[id]` | OA puts stars, license and last commit directly on cards. | Transparent per-scan technical report with evidence and expiry/unknown states. | Borrow compact evidence-at-a-glance rows while retaining detailed receipts. | Scores without raw evidence or invented historical reports. |
| `/search` | WA jobs rows optimize scan/filtering; TS/OA inventory pages are dense but consistent. | Library search across sites, collections and topics. | Borrow WA’s dense structured result rows and useful filters. | Search ranking influenced by payment; C3. |
| `/sitemap` | No direct analogue read. | Redirects to canonical XML sitemap. | Nothing; this is correct utility behavior. | A duplicate HTML sitemap that can drift. |
| `/sites` | OA latest/category pages use consistent evidence-rich cards; TS archive is compact. | Complete library, newest first. | Borrow OA’s evidence consistency and compact scanning. | Lifetime “archive” positioning while the library is editorial rather than exhaustive. |
| `/sites/[slug]` | OA tool pages/cards expose concrete repository facts and license; TS preserves lifetime listing value. | Verified site profile with screenshot, provenance, score breakdown, tech badges, markdown report and related content. | Keep evidence/source confidence beside every fact and consider OA-style “alternative/use case” framing. | Repository metrics for sites that are not repositories, or unproven screenshots/data. |
| `/sponsor` | LL separates sidebar sponsorship from launch ranking; OA exacts placements, prices, impressions and audience. | Sponsor inventory explicitly labeled, outside ranking, with INR modest rate-card shape. | Borrow OA’s concrete placement map and audience numbers only after first-party measurement exists. | Rank movement, merit colors, newsletter or category capture without label; C3 and DECISIONS rate-card ruling. |
| `/stack/[slug]` | OA uses license/activity evidence rather than generic stack pages. | FacetPage for detected technologies, with heuristic confidence called out. | Keep detection confidence visible per profile; link methodology. | Presenting heuristic stack detection as certain. |
| `/status` | No direct analogue read. | Browser-initiated API health check with explicit limits. | Keep the limited-scope disclaimer; add historical uptime only if measured. | Fake green uptime or third-party status theater; D-01 requires measured information. |
| `/styles/[slug]` | No direct analogue read. | Visual-style taxonomy pages. | Add editorial style descriptions when useful. | Taste claims presented as objective measurements. |
| `/submit` | TS reads metadata from a URL; LL uses account + review + weekly batch; OA packages speed/visibility separately. | Ten-stage launch explanation and submission flow. | Borrow TS’s URL-first autofill and LL/OA transparency about what payment does and does not buy. | Paid rank, guaranteed editorial approval, or hiding review; C3/C5. |
| `/terms-of-service` | No direct analogue read. | Detailed terms. | Keep payment/sponsorship/verification language aligned with implementation. | Copying another product’s legal terms or making unsupported refund promises. |
| `/topics` | OA category index gives concise descriptions. | Topic index. | Borrow one-line topic descriptions where they help selection. | Large taxonomy pages without inventory. |
| `/topics/[slug]` | OA categories tie description to matching tools. | Topic facet detail using shared FacetPage. | Keep parent breadcrumb and description consistent with topic inventory. | Keyword-stuffed programmatic copy. |
| `/trending` | TS trending is explicitly upvotes+recency. | Highest-scored websites right now. | Rename or explain the difference: ours is score-led, not traction-led. | Calling editorial score “traction” or mixing sponsored inputs. |
| `/verified` | OA verified listings get only a small transparent bonus; TS displays unverified states rather than hiding them. | Public list of ownership-verified profiles with narrow meaning. | Keep the “ownership only, not endorsement” warning prominent. | Verification as a paid endorsement or broad trust claim; C2/C4. |
| `/verify` | OA/TS treat verification as a listing-quality signal. | Explains DNS/file/meta domain proof, states, expiry and audit rules. | Keep method-by-method effort, failure states and expiry precise. | Third-party verification outsourcing or email-only proof; C2. |

## Cross-page rulings that win over the references

- C1 and the 2026-09-09 decision keep launch payments Razorpay-first and INR-only; OpenAlternative’s Stripe invoice language is evidence of a pattern, never a reason to copy Stripe.
- C2 keeps trust self-built: DNS/file/meta, Screener and human review; no external verification API or outsourcing pattern is borrowed.
- C3 keeps sponsored inventory labeled and outside ranking even where references sell homepage/category prominence.
- C4 defers expanded verification-badge work; badge references are recorded, not authorization to build more badge surfaces.
- C5 is satisfied for this comparison only by the live reads and dates above; implementation of any borrowed pattern needs its own feature research checklist before code.
- DECISIONS 2026-10-08 keeps homepage launches recency+rank; 2026-10-08 keeps relaunch eligibility at six months plus significant update; D-02 keeps pricing visible but honest when checkout is unavailable; D-03/D-09 keep advertising out and measurement first-party.
