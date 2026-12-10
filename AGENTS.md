# Repository Guidelines

## Runtime & Tooling

- Package manager / runtime: `bun@1.4.4` (matches `backend/package.json`, `frontend/package.json`, and `.circleci/config.yml`).
- Note: Unit tests use `node:test` imports to match `tsconfig.json` (`"types": ["node"]`). Older Bun versions (such as `1.2.14`) may drop tests after the first file when running multi-file `bun test`; use Bun `>=1.4.4` (or run individual test files if on an older local Bun).

## Local CI Checks

Run the same checks locally that execute in CircleCI (`.circleci/config.yml`) and `scripts/pre-push.ts`:

### Backend (`backend/`)

```bash
cd backend
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun test
bun run build
```

### Frontend (`frontend/`)

```bash
cd frontend
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun test
bun run build
```

### Pre-push Validation

Run the full local validation script (backend + frontend checks and security audit):

```bash
bun scripts/pre-push.ts
```
