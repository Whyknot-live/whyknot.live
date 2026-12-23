# Repository Guidelines

## Package Management & Runtime

- This repository uses **Bun (`bun@1.4.4`)** across all three standalone packages: `backend/`, `frontend/`, and `admin/`.
- Do not mix npm or yarn lockfiles; keep `backend/bun.lock`, `frontend/bun.lock`, and `admin/bun.lock` updated with `bun@1.4.4`.

## Dependency Security Audits

- Strict dependency security audits are enforced using `bun audit --audit-level=high` for all three packages: `backend/`, `frontend/`, and `admin/`.
- **CircleCI (`.circleci/config.yml`)**:
  - The `security-scan` job runs `bun audit --cwd <pkg> --audit-level=high` for `backend`, `frontend`, and `admin`, checks all three packages before exiting, and fails the job on any high-severity vulnerability or audit CLI error.
  - `security-scan` is scheduled in all four workflows: `development`, `staging-deployment`, `production-deployment`, and `tagged-release`, and gates `deploy-staging`, `hold-for-production`, and `deploy-production`.
- **Local pre-push validation (`scripts/pre-push.ts` -> `scripts/verify-all.ts`)**:
  - `runSecurityAudits()` runs `bun audit --audit-level=high` in `backend/`, `frontend/`, and `admin/` and fails the pre-push check with a non-zero exit code if any package has high-severity vulnerabilities or if `bun audit` fails (for example, when running an older Bun version without `bun audit`).
- Before merging dependency changes, run `bun audit --audit-level=high` in `backend/`, `frontend/`, and `admin/` using `bun@1.4.4` and resolve any high-severity advisories.
