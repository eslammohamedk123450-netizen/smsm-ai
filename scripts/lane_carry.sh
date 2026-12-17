#!/usr/bin/env bash
# Does the tree under test carry every commit the branch carried?
#
# Measured 17 Dec: a three-commit branch was rebased with two of its commits and the gate stayed
# green. The missing commit carried the change and the test that proved it, and a rebase that drops a
# commit looks exactly like a rebase that worked: same files, same green suite, one commit gone.
#
# Commits are compared by subject, because a rebase rewrites the sha and keeps the message.
#
# Usage: scripts/lane_carry.sh --base <sha> --from <ref> --onto <ref> [--repo <path>]
#
# Every ref is resolved before anything is counted. An unreadable ref makes both lists empty and two
# empty lists are equal, which is how this kind of guard prints green on a typo; the ref checks below
# are the difference between a comparison and a word.
set -u

BASE=""; FROM=""; ONTO=""; REPO="."
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2;;
    --from) FROM="${2:-}"; shift 2;;
    --onto) ONTO="${2:-}"; shift 2;;
    --repo) REPO="${2:-}"; shift 2;;
    *) echo "lane_carry: unknown argument: $1" >&2; exit 2;;
  esac
done
if [ -z "$BASE" ] || [ -z "$FROM" ] || [ -z "$ONTO" ]; then
  echo "usage: $0 --base <sha> --from <ref> --onto <ref>" >&2
  exit 2
fi

# The gate runs its steps inside an extracted tree, which is not a repository: the repo is named, the
# same way scripts/live_tip.sh and scripts/parent_check.sh are told where to look.
cd "$REPO" || { echo "lane_carry: RED - cannot enter $REPO"; exit 1; }

for ref in "$BASE" "$FROM" "$ONTO"; do
  if ! git rev-parse --verify -q "${ref}^{commit}" >/dev/null 2>&1; then
    echo "lane_carry: RED - cannot read ref: $ref"
    exit 1
  fi
done

base_sha="$(git rev-parse --short "$BASE")"
from_sha="$(git rev-parse --short "$FROM")"
onto_sha="$(git rev-parse --short "$ONTO")"

in_list="$(git log --no-merges --format='%s' "$FROM" "^$BASE")"
out_list="$(git log --no-merges --format='%s' "$ONTO" "^$BASE")"
in_count="$(printf '%s\n' "$in_list" | grep -c . || true)"
out_count="$(printf '%s\n' "$out_list" | grep -c . || true)"
# POSIX on purpose: the gate calls its helpers with sh, and process substitution is a bash word.
tmp_in="$(mktemp)"; tmp_out="$(mktemp)"
trap 'rm -f "$tmp_in" "$tmp_out"' EXIT
printf '%s\n' "$in_list" | sed '/^$/d' | sort -u > "$tmp_in"
printf '%s\n' "$out_list" | sed '/^$/d' | sort -u > "$tmp_out"
dropped="$(comm -23 "$tmp_in" "$tmp_out")"

printf 'lane_carry: base=%s from=%s onto=%s in=%s out=%s\n' "$base_sha" "$from_sha" "$onto_sha" "$in_count" "$out_count"

if [ "$from_sha" = "$onto_sha" ]; then
  echo "lane_carry: the branch is the commit under test, so this compared nothing"
  exit 0
fi

if [ "$in_count" != "$out_count" ]; then
  echo "lane_carry: RED - the tree does not carry every commit the branch carried"
  printf '%s\n' "$dropped" | grep . | sed 's/^/  dropped: /' || true
  exit 1
fi
if [ -n "$dropped" ]; then
  echo "lane_carry: RED - same count, different commits"
  printf '%s\n' "$dropped" | grep . | sed 's/^/  dropped: /' || true
  exit 1
fi
echo "lane_carry: GREEN - every commit the branch carried is on the tree"
