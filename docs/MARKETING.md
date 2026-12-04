# Marketing: what actually blows up, and what to post

**One file, three copies.** This lives in Vibe Check, in SickCv and in Whyknot on purpose — the pattern is
the same for every product we launch, and Jay asked for it in all three books.

Sources: `vibecheck-platform-patterns-2026-12-03.md` and `vibecheck-money-and-launch-2026-12-03.md`, both
read 3 December 2026. Every number below was on a page opened that day. Where a number is an inference, it
says so.

---

## 1. The correction, first

Jay's working figures were "36M views, 2M users in 72 hours" (jellykit). What the pages actually say:

| Claim | What was found | Status |
|---|---|---|
| 36M views | Main post 12M / 15.9M / 17.6M depending on capture; his own replies add 2.5M, 2M, 690K and more. Summed across his posts it plausibly reaches the mid-30s of millions | **Partly true** — true as a total, not as one post |
| 2M users in 72 hours | "300k+ users in past 24 hours", "crossed 1,000,000 users" (~2 Dec), site counter "850k+ users" | **False as stated.** About 1M in 60 hours |

Plan on **~1M users in 60 hours**. The difference matters, because the user number is the sales pitch for a
sponsor slot.

---

## 2. The mechanic, stated exactly

It is not "post a product". It is: **give a named group something free that works in four seconds with no
signup.**

Same account, same product, one month apart:

| Post | Views |
|---|---|
| Polished demo video of jellykit | 33.9K |
| "college students thank me later jellykit.site" — four words and a link | 12–17.6M |

That is roughly 450× on the *same* account. The format did the work. But the honest other half: **the
mechanic alone, from zero followers, tops out around 30–50K views.** AgentCloak's 2.2M needed a paid agency
plus the founder DMing his own network; Tom Orbach's 22M needed an artefact people screenshot and send to
each other in Slack. Neither was a cold start.

---

## 3. The five formats, with real numbers

| Format | Real example | Numbers |
|---|---|---|
| **a. The favour to a group** | "college students thank me later" | 12–17.6M views, 92K likes, **390K bookmarks** |
| **b. The before/after screen** | AgentCloak, AI privacy extension | 2.2M views, 8.7K bookmarks → **3,000 downloads** (0.14%) |
| **c. "I built this in N hours"** | r/SideProject weekend builds | 10K visitors in 12h; 3,000 signups / 34 paying in month one |
| **d. The receipt/proof post** | levelsio's MRR screenshots | 233.8K, 1.1M, 713.9K views each, and they compound |
| **e. The milestone quote** | Rippling compliance launch | 4.3M views but replies 0.2/10k vs 3.9 median |

**The one that matters for a trust product: (d), the receipt.** Two screenshots side by side — the same
change with the signed evidence pack, and the same change with nothing behind it. The number *is* the
content, and the reader can check it themselves.

**The failure mode of (d) is brutal and worth memorising:** the purest "we are verified" content that exists,
SOC 2 announcement posts, got **186 to 8,100 views** on real company accounts (Shadeform, Hacktron,
Asymptote, CodeSandbox, ElevenLabs). A compliance receipt reads as a press release, not a post. So the
receipt has to be shown as *two states of the same thing*, never as an announcement.

**Not to use:**
- **"I built this in a weekend"** on a trust product — it signals toy. Nobody signs an audit artefact from
  someone advertising a weekend build.
- **The milestone quote** — "we verified 10,000 changes" is a number about us, not about the reader's risk.
  It lands only after the first wave, never before.

---

## 4. What the buyer actually wants at 2 a.m.

| Buyer | Their own words | The trigger |
|---|---|---|
| Free-utility user | *"almost every one wanted me to upload my files, sign up or sit through ads first"* | **Resentment at friction** |
| Dev-tool user | *"you probably try to hide details before asking... but then the answer's useless"* | **The workaround costs them the thing they wanted** |
| AI product buyer | *"100% synthetic AI models and do not exist"* | **"I could never afford the real version"** |
| Compliance buyer | *"if this goes wrong, it is my name on it, and I cannot show what I did"* | **Blame avoidance** |

The last one is our buyer. Note what it is **not**: curiosity, or a wish for a free toy. Which is exactly why
the jellykit mechanic cannot be copied straight across.

---

## 5. How launches fail

| Case | What happened | Lesson |
|---|---|---|
| **Aidlab** on HN's front page | ~6k page views, 500+ unique visitors, 170+ shop visits, **zero conversions, zero feedback** | A front page is not a funnel. Nothing to do at the bottom = nothing left behind |
| **Obim** | 400K+ views, 400+ quote posts in a day → 1,061 installs, **$222** | A free app cannot charge a wave of curiosity |
| **Instagram cohort** | 100K Reels views → 350 downloads → **$49**; one case did 4M views and **zero** installs | *"Views with no path to the app are worth very little"* |
| **jellykit** itself, on Product Hunt | **4 upvotes, #88 of the day**, "not featured" — same week as 17.6M views on X | Product Hunt is a graveyard for things that need no explanation |
| **jellykit**, 3 days after 1M users | Monetised via a pumpfun coin. Top reply, 1.8K likes: *"you have a million users and out of all the ways you could monetise..."* | For a **trust** product this is fatal, not merely tacky |

**What jellykit got right:** value before any ask; the ask was "here, take this"; the audience was named in
the first four words; the artefact was worth *saving* (390K bookmarks against 92K likes — the signature of a
utility); and nothing needed a store listing to make sense.

---

## 6. Which platform, by buyer

**Blunt version: LinkedIn is where the buyer is and nearly useless as a broadcast channel.** Best-evidenced
measurement: a 430K-impression LinkedIn post converted to ~400 followers from a 15.3K base — **0.1%** — and
its author's conclusion is that you need ~1M impressions per 1,000 followers.

**X is where this argument is already happening**, and where a *visual* proof travels: a 12K-follower account
did 10M views on 1 Dec; a 2.8K-follower account did 1.6M. Small accounts win when there is something to look
at. But X's dev audience skews early-career and student, which is why a free student tool hits 17M and a
$99/month compliance pack will not.

| Buyer | Post where | What will not work |
|---|---|---|
| CTO / compliance lead | X from Jay's own account, plus **1:1 DMs to a hand-made list**; LinkedIn only to comment and DM | A LinkedIn broadcast (0.1%), any "we are SOC 2 verified" style post (186–8,100 views) |
| Student / junior dev | X replies and quote-posts; r/InternetIsBeautiful, r/webdev, r/SideProject | Instagram and TikTok for anything dev-facing |
| HN | Show HN **once, framed as a lesson, not a launch** | Treating HN as a launch channel — median Show HN gets 2 points; 8.4% reach 10+ |

Two agency sources disagree on the median X launch (193K vs 586K). Both sell launches. **Plan on the lower
one.**

---

## 7. The rules we take from this

1. **Name the group in the first four words.** "college students thank me later" beats any description.
2. **Value before any ask.** No signup, no email, no card to see the thing work.
3. **The artefact must be worth saving.** Bookmarks over likes is the signal of a utility.
4. **One platform, one post, one audience.** Then DMs, individually, by hand — that is measurably where
   signups come from, and influencers only supply views.
5. **Never a milestone about ourselves.** Never "we are verified". Never a weekend-build framing on a trust
   product.
6. **Do not touch a memecoin, ever, on a product whose asset is trust.**
7. **Sponsor slots are month two, not day one.** A homepage slot is an impression product. Below ~30k monthly
   page views it is worth $20–100/month and asking cheapens the brand. At 30k–100k, $100–300/month. At
   500k+, $500–2,000.
8. **Calm copy.** No shouting, no exclamation marks, no urgency. That is Jay's taste and, for a compliance
   buyer, it is also the correct register.

---

## 8. Day one, concretely

One post on X, from Jay's own account, two screenshots side by side: the same feature, once with the signed
evidence pack showing every check that ran and passed, once with the AI-written version that shipped with
nothing behind it. Caption names the group precisely and links last:

> if you merged AI-written code this month and cannot prove it was reviewed, this is free and takes 30 seconds

No build story. No MRR. No "excited to announce". Same day: **DM 20 named people individually**, not a
copy-paste. Then one Show HN framed as a lesson, and one post in one real subreddit. Nothing on Instagram.
Nothing on TikTok. No LinkedIn broadcast.

---

Pending on Jay: nothing in this file. It records what the research found, not a decision.
Next: re-read before any launch post, and check the numbers are still current — they age fast.
