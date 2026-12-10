#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(git rev-parse --show-toplevel)"
HOOKS_DIR="$ROOT_DIR/.githooks"

if [ ! -d "$HOOKS_DIR" ]; then
  echo "Error: .githooks directory not found at $HOOKS_DIR" >&2
  exit 1
fi

if [ -x "${HOME:-}/.bun/bin/bun" ]; then
  export PATH="$HOME/.bun/bin:$PATH"
fi

if ! command -v bun >/dev/null 2>&1; then
  echo "Error: bun is required for git hooks but was not found in PATH." >&2
  echo "Install Bun from https://bun.sh and re-run scripts/setup-hooks.sh." >&2
  exit 1
fi

chmod +x \
  "$HOOKS_DIR/pre-commit" \
  "$HOOKS_DIR/pre-push" \
  "$ROOT_DIR/scripts/setup-hooks.sh" \
  "$ROOT_DIR/scripts/pre-push.ts" \
  "$ROOT_DIR/scripts/check-deployment.mjs"

git -C "$ROOT_DIR" config core.hooksPath .githooks

ACTIVE_PATH="$(git -C "$ROOT_DIR" config --get core.hooksPath)"
echo "Git hooks configured successfully."
echo "  core.hooksPath: $ACTIVE_PATH"
echo "  bun version:    $(bun --version)"
echo "  active hooks:"
echo "    - .githooks/pre-commit (fast lint and token checks for staged packages)"
echo "    - .githooks/pre-push   (runs bun scripts/pre-push.ts across backend, frontend, and admin)"
