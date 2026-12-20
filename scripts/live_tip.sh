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
# A recorded sha the checkout does not have, with a verified equivalent that it does.
#
# Measured 20 Dec: telegram-webhook was recorded as deployed at 1be9eaf0, a branch that was cut from
# 4e7fd3b5, carried one change, and was never pushed - so the sha exists nowhere and this check refused
# every publish of that function from 17 Dec onwards. The refusal was right (passing blind is how five
# branches went through on 16 Dec) but it made the door people actually use unpublishable.
#
# So the equivalence is written down and checked, not assumed: scripts/deploy-equivalents.txt holds
# "<recorded-sha> <equivalent-sha> <how it was verified>" lines, and the equivalent has to be a commit in
# this checkout AND in the change's history. A row with no equivalent still refuses exactly as before.
equivalents_file="$repo/scripts/deploy-equivalents.txt"
equivalent_for() {
  [ -f "$equivalents_file" ] || return 1
  awk -v want="$1" '$1 == want { print $2; exit }' "$equivalents_file"
}
note_for() {
  [ -f "$equivalents_file" ] || return 1
  awk -v want="$1" '{ if ($1 == want) { $1=""; $2=""; sub(/^[ \t]+/, ""); print; exit } }' "$equivalents_file"
}

shas_file="${DEPLOYED_SHAS_FILE:-$(git -C "$repo" rev-parse --absolute-git-dir)/deploy-shas.txt}"
if [ -f "$shas_file" ]; then
  checked=0
  stale=""
  while read -r deployed fn rest; do
    case "$deployed" in ''|'#'*) continue;; esac
    [ -n "${fn:-}" ] || continue
    if [ -n "$only" ] && [ "$fn" != "$only" ]; then continue; fi
    if ! git -C "$repo" cat-file -e "$deployed^{commit}" 2>/dev/null; then
      equivalent="$(equivalent_for "$deployed" || true)"
      if [ -n "${equivalent:-}" ] && git -C "$repo" cat-file -e "$equivalent^{commit}" 2>/dev/null; then
        echo "  $fn: recorded at $deployed, which this checkout does not have; the verified equivalent $equivalent is used instead ($(note_for "$deployed"))"
        deployed="$equivalent"
      else
        # The claim in the message is "not in the repo or on origin", so origin is asked before the claim
        # is made. One fetch, only on the failure path: GitHub answers for a commit reachable from some ref
        # and fails for a commit that was never pushed, which is the case this names.
        git -C "$repo" fetch -q origin "$deployed" 2>/dev/null || true
        if git -C "$repo" cat-file -e "$deployed^{commit}" 2>/dev/null; then
          echo "  $fn: recorded at $deployed was not in this clone; fetched it from origin"
        else
          echo "$fn is recorded at $deployed, which is not in the repo or on origin, and no verified equivalent exists"
          echo "  the record is $shas_file; a line in scripts/deploy-equivalents.txt with the measurement is how this door reopens"
          exit 1
        fi
      fi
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
    # The same equivalence the shas file uses, for the same reason: a recorded deploy can be a branch
    # that was cut, deployed and never pushed, and when that record is the only one for a function the
    # door people use is unpublishable for good. The line is held to the same two facts - the equivalent
    # exists in this checkout, and it is in the change's history.
    equivalent="$(equivalent_for "$deployed" 2>/dev/null || true)"
    if [ -n "${equivalent:-}" ] && git -C "$repo" cat-file -e "$equivalent^{commit}" 2>/dev/null; then
      echo "  $fn: recorded at $deployed, which this checkout does not have; the verified equivalent $equivalent is used instead ($(note_for "$deployed"))"
      deployed="$equivalent"
    else
      echo "$fn has a deploy record ($file) whose sha is not in this checkout - refusing rather than passing blind"
      exit 1
    fi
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
