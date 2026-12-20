#!/bin/sh
# Is the commit being published in dev?
#
# Measured 20 Dec 2026: the deploy lane committed on release/v1, release/v1 became what serves, and
# nothing merged it back into dev. The live tree sat three days outside dev, telegram-webhook became
# unpublishable because a recorded sha was not in the repo, and 38 files existed on one side only. The
# rule - "every commit on release/v1 merges back to dev the same day" - lived in one person's head, and
# a rule in a head holds until the first person forgets.
#
# So it is a step instead of a rule: a publish may come from dev, or from a branch that is already in
# dev. Answered by reachability - git merge-base --is-ancestor - because that is the question the rule
# asks, and two shas cannot be argued with. The shas are printed either way, so a red and a green show
# the same evidence.
#
# Usage: dev_branch_check.sh --repo <path> --rev <ref> [--dev <ref>] [--branch <ref>]
#   --rev     the commit being published (the gate's sha under test)
#   --dev     the branch that describes what serves; default origin/dev, or DEV_REF
#   --branch  the branch the publisher names; when given it must be in dev too
#
# Exit 0 when the publish is in dev, 1 when it is not, and 1 when either ref cannot be read: a guard
# that cannot see the refs must not print green.
set -u

REPO="."; REV=""; DEV="${DEV_REF:-origin/dev}"; BRANCH=""
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:-}"; shift 2;;
    --rev) REV="${2:-}"; shift 2;;
    --dev) DEV="${2:-}"; shift 2;;
    --branch) BRANCH="${2:-}"; shift 2;;
    *) echo "dev_branch_check: unknown argument: $1" >&2; exit 2;;
  esac
done
if [ -z "$REV" ]; then
  echo "usage: $0 --repo <path> --rev <ref> [--dev <ref>] [--branch <ref>]" >&2
  exit 2
fi

cd "$REPO" || { echo "dev_branch_check: RED - cannot enter $REPO"; exit 1; }

dev_sha="$(git rev-parse --verify -q "${DEV}^{commit}" 2>/dev/null || true)"
rev_sha="$(git rev-parse --verify -q "${REV}^{commit}" 2>/dev/null || true)"
if [ -z "$dev_sha" ] || [ -z "$rev_sha" ]; then
  echo "cannot read both refs, so whether this publish is in dev cannot be compared - refusing rather than passing blind"
  echo "  $DEV: ${dev_sha:-<not in this checkout>}"
  echo "  $REV: ${rev_sha:-<not in this checkout>}"
  exit 1
fi
printf 'dev=%s rev=%s\n' "$(git rev-parse --short "$dev_sha")" "$(git rev-parse --short "$rev_sha")"

if ! git merge-base --is-ancestor "$rev_sha" "$dev_sha" 2>/dev/null; then
  echo "publishing from a branch that is not in dev - merge it first"
  echo "  $REV $(git rev-parse --short "$rev_sha") is not in $DEV $(git rev-parse --short "$dev_sha")"
  exit 1
fi

if [ -n "$BRANCH" ]; then
  br_sha="$(git rev-parse --verify -q "${BRANCH}^{commit}" 2>/dev/null || true)"
  if [ -z "$br_sha" ]; then
    echo "cannot read the branch the publish names - refusing rather than passing blind"
    echo "  $BRANCH: <not in this checkout>"
    exit 1
  fi
  printf 'branch=%s %s\n' "$BRANCH" "$(git rev-parse --short "$br_sha")"
  if ! git merge-base --is-ancestor "$br_sha" "$dev_sha" 2>/dev/null; then
    echo "publishing from a branch that is not in dev - merge it first"
    echo "  $BRANCH $(git rev-parse --short "$br_sha") is not in $DEV $(git rev-parse --short "$dev_sha")"
    exit 1
  fi
fi

echo "in dev: this publish is on $DEV ($(git rev-parse --short "$dev_sha"))"
exit 0
