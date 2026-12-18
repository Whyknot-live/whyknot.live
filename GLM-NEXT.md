> REFRESHED 17 Dec 2026: this file was a 17 Nov next-steps pointer. The newer surface is DESIGN.md (6 Dec) - read it before acting on any visual or product step. Sections below are history unless DESIGN.md defers to them.

# WhyKnot.live — start here (GLM/ZCode handoff, 2026-10-29)

Written for the next Z.ai ZCode (GLM) agent. Three ZCode sessions have worked this repo; the books
are thin, and that is the first thing to fix.

## 1. Read order

1. `~/.agents/OWNER.md`.
2. `AGENTS.md` here — it is long and it carries the taste locks and the deploy rules.
3. `docs/roadmap/README.md`, `docs/roadmap/CONSTRAINTS.md`, `docs/roadmap/DECISIONS.md`.
4. `DESIGN.md`. Then the transcript, section 2.

## 2. Your transcript

```
cd /Users/jay/Development/Projects/CrossPlatform/Hackathon/idunno
python3 zcode-tail.py <session_id> 10
```

| Session | When | Messages | What it was |
|---|---|---|---|
| `sess_e7c4d6b0-395e-4dbf-a65d-e7e3fd4893a7` | 2026-08-24 00:41 | 149 | the agent-readiness pass; newest and largest |
| `sess_cf4c7ea5-1495-42ef-8105-4d29de65cffb` | 2026-08-24 01:22 | 101 | Mint Cool vs WhyKnot design-system comparison |
| `sess_fca93f40-f613-42d8-adba-6c80fc8eef08` | 2026-08-24 01:37 | 4 | GitHub push status |

The newest session closed eight audit items: real HTTP redirects via `_redirects` plus stub
stripping, an agent-friendly 404, homepage heading structure, markdown negotiation
(`acceptmarkdown`), `llms.txt` and `llms-full.txt`, JSON-LD on every page, and a 22-test agentic
readiness suite with a CI job. It ends with the exact `npm test` run passing and the build clean at
0 type errors. One Node 24 trap it fixed: `node --test scripts/` fails with a directory argument, so
`package.json` and the CI job use explicit files.

Note the path drift: those sessions ran in `Personal Projects/whyknot.live`. The repo is now
`PersonalProjects/WhyknotLive`. Nothing in the transcript is invalidated by the move.

## 3. Measured resume point

- `pm/` does not exist here. `AGENTS.md` says `docs/roadmap/STATUS.md` (with a "resume here" block)
  is to be created by the next working session from a real status pass, and that `pm/DECISIONS.md`
  is created on first change. So the first unit is: read the code, write that status page and the
  books. Do not invent a resume point from the August transcript.
- Known constraints from `AGENTS.md` that a newcomer breaks: `output: 'static'` only, no SSR; Bun
  only; oxlint, not eslint; no new dependencies without Jay; never deploy or push staging without
  his word; keep the turquoise/teal tokens, Bebas Neue / Outfit / Caveat, and the hero gradient.
- Alpha launched 2026-09-19. Full launch was planned for 2026-10-09; verify the live state, do not
  assume it.
- The audit recommendations that stayed with Jay: Cloudflare bot/brand settings and the real phone
  and postal address for structured data. They are dashboard or content decisions, not code.

## 4. The loop (max two sub-agents)

- One surface at a time: frontend, backend, admin, docs. One unit inside one surface.
- At most TWO sub-agents running at once, never nested. Each gets: objective, owned files, output
  file, stop rule.
- The main agent owns the books; a sub-agent writes only its own output file.
- No build, test, lint or install on the Mac. Gates on a box; `bun run typecheck`, `bun run lint`
  and `bun run build` in the touched package, `bun test` in `backend/`.
- Judge a gate by its real exit line. An unrun gate is NOT RUN.
- Every pass updates the books and ends with a Next line.
- Rewrite sections 2 and 3 of this file before you stop.

## 5. Paste-ready prompt

```
You are the next GLM agent on WhyKnot.live at /Users/jay/Development/Projects/PersonalProjects/WhyknotLive.
Read ~/.agents/OWNER.md, AGENTS.md, DESIGN.md, docs/roadmap/README.md and CONSTRAINTS.md, then
GLM-NEXT.md. Read your predecessor's transcript:
cd /Users/jay/Development/Projects/CrossPlatform/Hackathon/idunno && python3 zcode-tail.py sess_e7c4d6b0-395e-4dbf-a65d-e7e3fd4893a7 10
First unit: a real status pass, then write docs/roadmap/STATUS.md with a resume block and create
pm/DECISIONS.md, because neither exists. Then run the loop in GLM-NEXT.md section 4: one unit at a
time, at most TWO sub-agents at once, never nested. No deploy, no push, no new dependency. Gates on a
box, quoted by the real exit line. Update section 2 and 3 of GLM-NEXT.md and the books before you
stop. Report what changed, the gate line, what is NOT RUN, then Pending on you and Next for me.
```
