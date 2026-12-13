# Agent & Contributor Verification Commands

This repository contains three independent Bun packages: `frontend/`, `backend/`, and `admin/`. Each package tracks its own `bun.lock` as the single source of truth — do not commit `package-lock.json` files.

## Frontend (`frontend/`)

Render installs `frontend/` using **npm**, which fails with `ERESOLVE` on peer dependency conflicts that Bun ignores. Always run the npm peer check alongside the Bun gates when modifying `frontend/package.json` or dependencies:

```bash
cd frontend
bun run check:npm-peers   # npm install --dry-run --no-audit --no-fund --ignore-scripts
bun run lint              # oxlint && bun scripts/check-tokens.mjs
bun run typecheck         # bun --bun astro sync && tsc --noEmit
bun run test              # bun test
bun run build             # bun --bun astro build
```

- `bun run check:npm-peers` mirrors the `frontend-npm-peer-check` CircleCI job without modifying `frontend/node_modules` or creating a `package-lock.json`.

## Backend (`backend/`)

```bash
cd backend
bun run lint              # oxlint
bun run typecheck         # tsc --noEmit
bun run test              # bun test ./src/tests
bun run build             # bun build --compile --minify --sourcemap src/index.ts --outfile whyknot-backend
```

## Admin (`admin/`)

```bash
cd admin
bun run lint              # oxlint && bun scripts/sync-tokens.mjs --check
bun run typecheck         # bun --bun ./node_modules/astro/bin/astro.mjs sync && tsc --noEmit
bun run build             # bun scripts/sync-tokens.mjs --check && bun --bun ./node_modules/astro/bin/astro.mjs build
```
