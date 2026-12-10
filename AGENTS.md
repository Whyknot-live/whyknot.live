# Agent & Contributor Guidelines

This repository contains three independent Bun packages (`bun@1.4.4`):

- `frontend/` — Public Astro static site (`www.whyknot.live`)
- `backend/` — Hono + MongoDB API (`api.whyknot.live`)
- `admin/` — Astro static admin dashboard (`admin.whyknot.live`)

## Local CI Command Parity

GitHub Actions (`.github/workflows/ci.yml`) runs these exact commands with Bun `1.4.4` on every pull request and on pushes to `main`, `develop`, and `staging`. Run them locally before pushing.

### Frontend (`frontend/`)

```bash
cd frontend
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
bun run build
```

### Backend (`backend/`)

```bash
cd backend
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
bun run build
```

### Admin (`admin/`)

```bash
cd admin
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run build
```

## Guardrails

- **Do not run `astro check`**: `astro check` fails on TypeScript 7 (see `docs/DEPLOYMENT.md`). Always use `bun run typecheck` and `bun run lint` instead.
- **Keep design tokens in sync**: `frontend/src/styles/tokens.css` is the source of truth. After editing it, run `cd admin && bun run tokens:sync` and verify with `bun run tokens:check`.
- **Keep `frontend/package.json` npm-compatible**: Render installs `frontend/` with `npm`, so peer dependency ranges must resolve cleanly under `npm` as well as Bun.
- **CI status check**: `.github/workflows/ci.yml` exposes a `ci-status` aggregator job that succeeds only when `frontend`, `backend`, and `admin` all pass.
