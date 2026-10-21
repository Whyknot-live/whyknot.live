# General / Communication
- Writes in terse, lowercase, typo-heavy shorthand and pastes raw terminal output; answer with structured, scannable output (short headers + bullets) instead of mirroring the terse style. Confidence: 0.7
- Gives a one-word go-ahead ("go") and expects the whole chain run to completion without further check-ins — store the key, deploy, verify live, then report back with what landed and the open owner decisions. Confidence: 0.75
- Asks to be told what is actually happening before changes are made in ambiguous or system-level situations ("or just check whats happening rn to tell me first"). Confidence: 0.75
- Expects a verified end state after cleanup — no leftover duplicate installs, one active binary on PATH — not just "done". Confidence: 0.65
- Comfortable with long autonomous runs: launches the CLI with a large turn budget (`--max-turns 1000`) and wants the job carried through rather than paused early. Confidence: 0.7
- Wants concrete next actions and caveats surfaced explicitly (what to run instead, what was left alone and why). Confidence: 0.65
- Wants status reports to end in a short plain-text list of the decisions that need an owner call, each with a recommended option, rather than an open-ended question. Confidence: 0.7
- Treats production, money and refunds as the owner's line: expects to be asked and to give the go-ahead, and expects the agent to stop at that gate rather than act on its own. Confidence: 0.8
