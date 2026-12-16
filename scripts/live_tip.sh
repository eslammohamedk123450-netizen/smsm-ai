#!/bin/sh
# Is the live tip in this change's history?
#
# On 16 Dec five branches were cut on a tree that had already been rolled back, and the gate passed
# every one: the suite is green on both trees, so nothing in it can see a branch that silently reverts
# live work. This is the check.
#
# The ref it reads is the one on origin, never a local branch. A local release/v1 is as old as the last
# time somebody checked it out, and a stale ref passes a branch cut from an older tree - the exact
# failure this exists to catch. Measured on 16 Dec, with the first version of this step: the local ref
# was 453056fd while the live tip was ebb0a04d, and the step passed and called 453056fd "the live tip".
#
# Usage: live_tip.sh <repo-dir> <rev|--worktree>
# Exit 0: the change contains the tip, or there is no commit to compare (a working-tree gate).
# Exit 1: the change does not contain it, or the tip cannot be established - a refusal either way,
#         because passing blind is how the five branches got through.
set -eu
repo="${1:?usage: live_tip.sh <repo-dir> <rev|--worktree>}"
target="${2:?usage: live_tip.sh <repo-dir> <rev|--worktree>}"
ref="${LIVE_TIP_REF:-origin/release/v1}"

if [ "$target" = "--worktree" ]; then
  echo "a working-tree gate is not a commit gate: the live tip is not compared"
  exit 0
fi

tip="$(git -C "$repo" rev-parse --verify -q "$ref" 2>/dev/null || true)"
if [ -z "$tip" ]; then
  echo "$ref is not in this checkout, so the live tip cannot be compared - refusing rather than passing blind"
  exit 1
fi
if git -C "$repo" merge-base --is-ancestor "$tip" "$target" 2>/dev/null; then
  echo "the change contains $ref $(git -C "$repo" rev-parse --short "$tip")"
  exit 0
fi
echo "the change does not contain $ref $(git -C "$repo" rev-parse --short "$tip"): it was cut on an older tree and would revert live work"
exit 1
