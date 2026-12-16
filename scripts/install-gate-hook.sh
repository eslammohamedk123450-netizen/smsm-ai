#!/usr/bin/env bash
# A pre-push hook that gates the commit being pushed.
#
# It is a convenience, not an enforcement: git hooks live in .git/hooks, are not cloned, and
# `git push --no-verify` walks past them. The enforcement that does not walk past anything is the
# record scripts/deploy-functions.sh demands; this hook is here so that a person pushing normally
# finds out about a red gate before the commit is on the server rather than after.
set -euo pipefail
cd "$(dirname "$0")/.." || exit 1
hook="$(git rev-parse --absolute-git-dir)/hooks/pre-push"
cat > "$hook" <<'INNER'
#!/bin/sh
# Written by scripts/install-gate-hook.sh. Bypassable with --no-verify, on purpose: a hook that cannot
# be bypassed is a hook people uninstall.
exec "$(git rev-parse --show-toplevel)/scripts/gate.sh" --rev "$(git rev-parse HEAD)"
INNER
chmod +x "$hook"
echo "installed $hook"
