#!/usr/bin/env bash
# Does the tree under test carry every commit the branch carries?
#
# Measured 17 Dec: a three-commit branch was rebased with two of its commits and the gate stayed
# green. The missing commit carried the change and the test that proved it, and a rebase that drops a
# commit looks exactly like a rebase that worked: same files, same green suite, one commit gone.
#
# The question is answered by reachability, not by counting two lists: the tree carries the branch if
# the branch's tip is an ancestor of the commit under test. Counting subjects from a base was the first
# version and it was wrong in both directions - a normal publish (eight commits on top of the live tip)
# came out red because the base was the tip itself, and an empty range came out green because two
# empty lists are equal.
#
# Usage: scripts/lane_carry.sh --branch <ref> --tree <ref> [--live <ref>] [--repo <path>]
set -u

BRANCH=""; TREE=""; LIVE="origin/release/v1"; REPO="."
while [ $# -gt 0 ]; do
  case "$1" in
    --branch) BRANCH="${2:-}"; shift 2;;
    --tree) TREE="${2:-}"; shift 2;;
    --live) LIVE="${2:-}"; shift 2;;
    --repo) REPO="${2:-}"; shift 2;;
    *) echo "lane_carry: unknown argument: $1" >&2; exit 2;;
  esac
done
if [ -z "$BRANCH" ] || [ -z "$TREE" ]; then
  echo "usage: $0 --branch <ref> --tree <ref> [--live <ref>] [--repo <path>]" >&2
  exit 2
fi

# The gate runs its steps inside an extracted tree, which is not a repository: the repo is named, the
# same way scripts/live_tip.sh and scripts/parent_check.sh are told where to look.
cd "$REPO" || { echo "lane_carry: RED - cannot enter $REPO"; exit 1; }

# An unreadable ref makes every comparison below meaningless, and a comparison of two nothings is how
# this kind of guard prints green on a typo.
for ref in "$BRANCH" "$TREE" "$LIVE"; do
  if ! git rev-parse --verify -q "${ref}^{commit}" >/dev/null 2>&1; then
    echo "lane_carry: RED - cannot read ref: $ref"
    exit 1
  fi
done

branch_sha="$(git rev-parse --short "$BRANCH")"
tree_sha="$(git rev-parse --short "$TREE")"
live_sha="$(git rev-parse --short "$LIVE")"
carried="$(git rev-list --count "$LIVE..$BRANCH")"
printf 'lane_carry: branch=%s (%s) tree=%s live=%s carried=%s\n' "$BRANCH" "$branch_sha" "$tree_sha" "$live_sha" "$carried"

if ! git merge-base --is-ancestor "$BRANCH" "$TREE"; then
  missing="$(git log --no-merges --format='%s' "$TREE..$BRANCH" | head -20)"
  echo "lane_carry: RED - the tree does not carry every commit the branch carries"
  printf '%s\n' "$missing" | sed '/^$/d' | sed 's/^/  dropped: /'
  exit 1
fi

if [ "$carried" = "0" ]; then
  echo "lane_carry: $BRANCH carries no commit beyond $LIVE - nothing to compare, and this is not a green claim"
  exit 0
fi

echo "lane_carry: GREEN - the tree carries all $carried commit(s) $BRANCH carries beyond $LIVE"
