# AGENTS.md

Guidelines for coding agents and developers working in `Whyknot-live/whyknot.live`.

## Repository Layout

This repository contains three independent packages deployed as separate Render services:

- `backend/` — Hono + MongoDB API (`whyknot.live-backend`), compiled with `bun build --compile`
- `frontend/` — Astro static site (`whyknot.live`)
- `admin/` — Astro static admin console (`admin.whyknot.live`)

## Critical Constraints

1. **Do NOT add a root `package.json`.** Render builds each service in isolation from its own package directory (`backend/`, `frontend/`, `admin/`). A root `package.json` has previously broken package resolution during isolated builds (see `docs/DEPLOYMENT.md`).
2. **Do NOT invoke `astro check`.** This repository uses TypeScript 7 (`typescript: ^7.0.2`), which is incompatible with `astro check` and `@astrojs/check`. Always use `bun run typecheck` and `bun run lint` instead.
3. **Keep design tokens in sync.** `frontend/src/styles/tokens.css` is the single source of truth. If you edit it, run `cd admin && bun run tokens:sync` and verify with `bun run tokens:check`.

## Local Git Hooks Setup

Enable the versioned `.githooks/` once per clone:

```bash
./scripts/setup-hooks.sh
```

This configures `git config core.hooksPath .githooks` and activates:
- `.githooks/pre-commit`: Runs fast lint and token checks for staged packages.
- `.githooks/pre-push`: Runs `bun scripts/pre-push.ts` across `backend/`, `frontend/`, and `admin/` (set `PRE_PUSH_CHANGED_ONLY=1` to validate only modified packages).

## Local Validation Commands

Run all CI-equivalent checks across all packages:

```bash
bun scripts/pre-push.ts
```

Validate only modified packages:

```bash
bun scripts/pre-push.ts --changed
```

Run pre-deployment environment and static checks (requires `backend/.env` and installed dependencies):

```bash
node scripts/check-deployment.mjs
```

### Per-Package Commands

**Backend (`backend/`):**
```bash
cd backend
bun install
bun run typecheck
bun run lint
bun test
bun run build
```

**Frontend (`frontend/`):**
```bash
cd frontend
bun install
bun run typecheck
bun run lint
bun test
bun run build
```

**Admin (`admin/`):**
```bash
cd admin
bun install
bun run typecheck
bun run lint
bun run tokens:check
bun run build
```
