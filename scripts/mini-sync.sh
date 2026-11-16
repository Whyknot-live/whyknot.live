#!/usr/bin/env bash
# mini-sync.sh - mirror the Mac working tree to the compute-mini build box.
#
# The box is a BUILD TARGET, not an editor. It has no git remote and never becomes a git master.
# The Mac is the source of truth; this copies bytes so the box can build and preview.
# Same pattern as ba2a/scripts/mini-sync.sh.
#
# WHAT IT EXCLUDES AND WHY:
#   .git                    git is Mac-only.
#   .env, .env.*            secrets never leave the Mac.
#   node_modules, dist,     build output and installs are generated ON the box, never copied.
#   .astro
#   backend binary         compiled 64MB artifact; not a source file.
#   .verify/, .preview-pids box-only evidence and process ids; --delete would otherwise wipe them.
#
# USAGE:
#   scripts/mini-sync.sh            dry run, prints what would transfer
#   scripts/mini-sync.sh --apply    actually sync
#
# RUNS FROM THE MAC ONLY. It never invokes a build.
# If a formatter runs on the box, copy the formatted files back to the Mac by hand, or the next
# sync overwrites them.

set -euo pipefail

REMOTE="${WHYKNOT_MINI:-compute-mini}"
REMOTE_DIR="${WHYKNOT_MINI_DIR:-dev/whyknot}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPLY=0
[ "${1:-}" = "--apply" ] && APPLY=1

EXCLUDES=(
  --exclude='.git/'
  --exclude='.git.*/'
  --exclude='--delete-excluded'
  --exclude='.env'
  --exclude='.env.*'
  --exclude='*secrets*'
  --exclude='node_modules/'
  --exclude='dist/'
  --exclude='.astro/'
  --exclude='.DS_Store'
  --exclude='.verify/'
  --exclude='.preview-pids'
  --exclude='.preview-logs/'
  --exclude='backend/whyknot-backend'   # 64MB compiled binary, not needed for frontend/admin builds
  --exclude='backend/index.js.map'
)

echo "repo    : $REPO_ROOT"
echo "target  : ${REMOTE}:~/${REMOTE_DIR}"
echo "mode    : $([ $APPLY -eq 1 ] && echo APPLY || echo DRY-RUN)"

RSYNC_CMD=(rsync -az --delete "${EXCLUDES[@]}" -e "ssh -o BatchMode=yes")

if [ $APPLY -eq 1 ]; then
  ssh -o BatchMode=yes "$REMOTE" "mkdir -p ~/${REMOTE_DIR}"
  echo "--- syncing (this DELETES on the remote anything absent locally, within the excludes) ---"
  "${RSYNC_CMD[@]}" "$REPO_ROOT/" "${REMOTE}:~/${REMOTE_DIR}/"
  echo "--- sync complete ---"
  echo "--- verifying the exclusions held on the box ---"
  ssh -o BatchMode=yes "$REMOTE" "cd ~/${REMOTE_DIR} && \
    printf '    .env present:   %s (want absent)\n' \"\$(find . -name '.env' -not -path '*/node_modules/*' | head -1 | grep -q . && echo YES-PROBLEM || echo no)\"; \
    printf '    .env.* present: %s (want absent)\n' \"\$(find . -name '.env.*' -not -path '*/node_modules/*' | head -1 | grep -q . && echo YES-PROBLEM || echo no)\"; \
    printf '    .git present:   %s (want absent)\n' \"\$([ -d .git ] && echo YES-PROBLEM || echo no)\""
  echo "    (any YES-PROBLEM above means an exclusion failed: stop and investigate, do not build)"
else
  echo "--- dry run: files that would change on the remote ---"
  "${RSYNC_CMD[@]}" --dry-run --itemize-changes "$REPO_ROOT/" "${REMOTE}:~/${REMOTE_DIR}/" | head -80
  echo
  echo "(dry run - nothing was written. Re-run with --apply to sync.)"
fi
