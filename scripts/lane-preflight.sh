#!/usr/bin/env bash
# Before a lane branch becomes a publish: does the tree carry every commit the branch carried?
#
# Measured 17 Dec: a three-commit branch was rebased with two of its commits and the gate stayed green -
# the missing commit carried the change and the test that proves it. A rebase that drops a commit looks
# exactly like a rebase that worked, so this prints the count in, the count out, and the subjects that
# went missing, and exits red when they differ.
#
# Usage: scripts/lane-preflight.sh --base <sha> --from <branch-or-sha> --onto <branch-or-sha>
#        (--onto defaults to HEAD)
set -euo pipefail
BASE=""; FROM=""; ONTO="HEAD"
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2;;
    --from) FROM="${2:-}"; shift 2;;
    --onto) ONTO="${2:-}"; shift 2;;
    *) echo "unknown argument: $1" >&2; exit 2;;
  esac
done
if [ -z "$BASE" ] || [ -z "$FROM" ]; then
  echo "usage: $0 --base <sha> --from <branch-or-sha> [--onto <branch-or-sha>]" >&2
  exit 2
fi

subjects() { git log --no-merges --format='%s' "$1" "^$BASE" | sed 's/[[:space:]]*$//'; }
IN_LIST="$(subjects "$FROM" || true)"
OUT_LIST="$(subjects "$ONTO" || true)"
IN_COUNT="$(printf '%s\n' "$IN_LIST" | grep -c . || true)"
OUT_COUNT="$(printf '%s\n' "$OUT_LIST" | grep -c . || true)"
DROPPED="$(comm -23 <(printf '%s\n' "$IN_LIST" | sort -u) <(printf '%s\n' "$OUT_LIST" | sort -u) || true)"

echo "lane-preflight: base=${BASE:0:8} from=$(git rev-parse --short "${FROM}") onto=$(git rev-parse --short "${ONTO}") in=${IN_COUNT} out=${OUT_COUNT}"
if [ "$IN_COUNT" != "$OUT_COUNT" ]; then
  echo "lane-preflight: RED - the tree does not carry every commit the branch carried"
  printf '%s\n' "$DROPPED" | grep . | sed 's/^/  dropped: /' || true
  exit 1
fi
if [ -n "$DROPPED" ]; then
  echo "lane-preflight: RED - same count, different commits"
  printf '%s\n' "$DROPPED" | grep . | sed 's/^/  dropped: /' || true
  exit 1
fi
echo "lane-preflight: GREEN - every commit the branch carried is on the tree"
