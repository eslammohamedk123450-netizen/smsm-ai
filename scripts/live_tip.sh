#!/bin/sh
# Is what is deployed in this change's history?
#
# On 16 Dec five branches were cut on a tree that had already been rolled back, and the gate passed
# every one: the suite is green on both trees, so nothing in it can see a branch that silently reverts
# live work. This is the check.
#
# 17 Dec: the comparison moved from the branch head to the bytes that are deployed, per function. The
# gate exists to stop "publishing something that was not measured", and what decides "measured" is what
# is published, not what sits on a branch. A branch head carries work that has never run anywhere; a
# hotfix for one function could not ship without dragging every unreviewed commit behind the head with
# it, which is how a held commit (36d8bf16, 17 Dec) came to block a fix for a live defect.
#
# So: every function with a deploy record (scripts/deploy-functions.sh writes one on each successful
# deploy) must have its recorded sha in the target's history. A function with no record has never been
# deployed, so there is nothing for the change to be stale against. When there are no records at all,
# the old branch-head comparison runs and the output says so - a gate that silently changes which
# comparison it made is the failure this file was written to prevent.
#
# Usage: live_tip.sh <repo-dir> <rev|--worktree>
# Env:   DEPLOY_RECORDS_DIR  where the per-function records live (default: <git-dir>/deploy)
#        LIVE_TIP_REF        the ref used when there are no records (default: origin/release/v1)
#        LIVE_TIP_MODE=ref   force the branch-head comparison, whatever the records say
# Exit 0: every deployed sha is in the change, or there is nothing to compare (a working-tree gate).
# Exit 1: a deployed sha is missing from the change, or nothing can be established - a refusal either
#         way, because passing blind is how the five branches got through.
set -eu
repo="${1:?usage: live_tip.sh <repo-dir> <rev|--worktree> [--function <fn>]}"
target="${2:?usage: live_tip.sh <repo-dir> <rev|--worktree> [--function <fn>]}"
# The function being deployed, when there is one. deploy-functions.sh deploys one function at a time,
# and a change for one function must not be held behind another function's newer deploy: comparing all
# of them turns a one-function fix into "take every commit since the newest deploy of anything", which
# is the branch-head trap again, one level down.
only="${GATE_FUNCTION:-}"
shift 2
while [ $# -gt 0 ]; do
  case "$1" in
    --function) only="${2:?--function needs a name}"; shift 2;;
    *) echo "live_tip.sh: unknown argument $1" >&2; exit 2;;
  esac
done
ref="${LIVE_TIP_REF:-origin/release/v1}"
mode="${LIVE_TIP_MODE:-deployed}"

if [ "$target" = "--worktree" ]; then
  echo "a working-tree gate is not a commit gate: the live tip is not compared"
  exit 0
fi

short() { git -C "$repo" rev-parse --short "$1" 2>/dev/null || printf '%s' "$1"; }

# The old comparison, kept whole: the branch head has to be in the change.
compare_ref() {
  tip="$(git -C "$repo" rev-parse --verify -q "$ref" 2>/dev/null || true)"
  if [ -z "$tip" ]; then
    echo "$ref is not in this checkout, so the live tip cannot be compared - refusing rather than passing blind"
    exit 1
  fi
  if git -C "$repo" merge-base --is-ancestor "$tip" "$target" 2>/dev/null; then
    echo "the change contains $ref $(short "$tip")"
    exit 0
  fi
  echo "the change does not contain $ref $(short "$tip"): it was cut on an older tree and would revert live work"
  exit 1
}

[ "$mode" = "ref" ] && compare_ref

# The deployed sha per function, from the most authoritative source that is present:
#   1. DEPLOYED_SHAS_FILE - one "<sha> <function>" line per function, written by scripts/deployed-shas.sh
#      from public.deploy_log, which is what a deploy actually records.
#   2. the per-function files scripts/deploy-functions.sh writes on a successful deploy.
#   3. nothing - and then the branch-head comparison runs and says so.
shas_file="${DEPLOYED_SHAS_FILE:-$(git -C "$repo" rev-parse --absolute-git-dir)/deploy-shas.txt}"
if [ -f "$shas_file" ]; then
  checked=0
  stale=""
  while read -r deployed fn rest; do
    case "$deployed" in ''|'#'*) continue;; esac
    [ -n "${fn:-}" ] || continue
    if [ -n "$only" ] && [ "$fn" != "$only" ]; then continue; fi
    if ! git -C "$repo" cat-file -e "$deployed^{commit}" 2>/dev/null; then
      echo "$fn is recorded as deployed at $deployed ($shas_file), a commit this checkout does not have - refusing rather than passing blind"
      exit 1
    fi
    checked=$((checked + 1))
    if git -C "$repo" merge-base --is-ancestor "$deployed" "$target" 2>/dev/null; then
      echo "  $fn: deployed $(short "$deployed") is in the change"
    else
      echo "  $fn: deployed $(short "$deployed") is NOT in the change - it would revert what is running now"
      stale="$stale $fn"
    fi
  done < "$shas_file"
  if [ -n "$stale" ]; then
    echo "the change does not contain what is deployed for:$stale"
    exit 1
  fi
  if [ "$checked" -gt 0 ]; then
    echo "the change contains what is deployed for all $checked function(s) in $shas_file${only:+ (compared $only only)}"
    exit 0
  fi
  echo "$shas_file names no deployed function, so it says nothing"
fi

records="${DEPLOY_RECORDS_DIR:-$(git -C "$repo" rev-parse --absolute-git-dir)/deploy}"
if [ ! -d "$records" ] || [ -z "$(find "$records" -maxdepth 1 -name '*.txt' -print -quit 2>/dev/null)" ]; then
  echo "no deploy records under $records, so nothing says what is deployed per function"
  compare_ref
fi

checked=0
stale=""
for file in $(find "$records" -maxdepth 1 -name '*.txt' -print | sort); do
  fn="$(basename "$file" .txt)"
  if [ -n "$only" ] && [ "$fn" != "$only" ]; then continue; fi
  deployed="$(awk 'NR==1{print $1}' "$file")"
  if [ -z "$deployed" ] || ! git -C "$repo" cat-file -e "$deployed^{commit}" 2>/dev/null; then
    echo "$fn has a deploy record ($file) whose sha is not in this checkout - refusing rather than passing blind"
    exit 1
  fi
  checked=$((checked + 1))
  if git -C "$repo" merge-base --is-ancestor "$deployed" "$target" 2>/dev/null; then
    echo "  $fn: deployed $(short "$deployed") is in the change"
  else
    echo "  $fn: deployed $(short "$deployed") is NOT in the change - it would revert what is running now"
    stale="$stale $fn"
  fi
done

if [ -n "$stale" ]; then
  echo "the change does not contain what is deployed for:$stale"
  exit 1
fi
echo "the change contains what is deployed for all $checked function(s) with a record${only:+ (compared $only only)}"
exit 0
