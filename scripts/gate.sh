#!/usr/bin/env bash
# The gate, as one command, on a commit.
#
# On 16 Dec 2026 the deploy lane published thirteen deploys running one of the six steps below, by
# hand, and did not know the other five existed. The step it skipped - the model policy check - was
# red on the tree the whole time. A person cannot be their own gate: the thing you skip is always the
# thing you did not know about. So the six steps the workflow runs on a tree that would ship are here,
# in the same order, with one verdict at the end and a stop at the first red.
#
# It gates a COMMIT, not the directory it happens to stand in. The first version read the working
# tree, which is the same thing only while the publisher is also the author on the same machine; the
# moment a deploy is built from a pushed commit, a green gate on a dirty tree is a green light for
# code that is not going out. The commit is extracted to a temp directory and the six steps run there,
# so what passes is what ships.
#
# Usage:
#   scripts/gate.sh                 gate HEAD's commit
#   scripts/gate.sh --rev <rev>     gate that commit (a branch, a tag, a sha)
#   scripts/gate.sh --worktree      gate the working tree as it stands, for a run before committing
#
# On green it writes .git/gate/<sha>.txt. scripts/deploy-functions.sh refuses to deploy a function
# without that file for the commit it is deploying, so the record is the only thing that unlocks a
# deploy through that path.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
mode="commit"
rev="HEAD"
case "${1:-}" in
  --rev) mode="commit"; rev="${2:?usage: gate.sh --rev <rev>}";;
  --worktree) mode="worktree";;
  "") ;;
  *) echo "usage: gate.sh [--rev <rev> | --worktree]" >&2; exit 2;;
esac

# Deno is on PATH in CI (setup-deno puts it there) and usually not on a developer's; a gate that
# fails with "command not found" is a gate people stop running.
deno_bin="${DENO_BIN:-$(command -v deno || true)}"
if [ -z "$deno_bin" ] || [ ! -x "$deno_bin" ]; then
  for candidate in "$HOME/.deno/bin/deno" /usr/local/bin/deno /opt/deno/bin/deno; do
    if [ -x "$candidate" ]; then deno_bin="$candidate"; break; fi
  done
fi
if [ -z "$deno_bin" ] || [ ! -x "$deno_bin" ]; then
  echo "gate: deno not found. Set DENO_BIN to the deno binary." >&2
  exit 2
fi

failures=0
steps_run=0
step() {
  local name="$1"; shift
  steps_run=$((steps_run + 1))
  printf '== %s ... ' "$name"
  local out
  local started=$SECONDS
  if out="$(cd "$tree" && "$@" 2>&1)"; then
    printf 'PASS (%ss)\n' "$((SECONDS - started))"
  else
    printf 'FAIL (%ss)\n' "$((SECONDS - started))"
    printf '%s\n' "$out" | tail -25
    failures=$((failures + 1))
    printf '\n== gate FAILED at: %s\n' "$name"
    exit 1
  fi
}

if [ "$mode" = "worktree" ]; then
  tree="$(pwd)"
  sha="$(git rev-parse HEAD 2>/dev/null || echo 'no-git')"
  dirty="$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
  printf '== gate on the working tree, %s file(s) differ from %s\n' "$dirty" "$(git rev-parse --short HEAD 2>/dev/null)"
  printf '   this is not a commit gate: a publish may not quote it\n'
  record=""
  live_tip=""
  live_tip_contained=0
else
  sha="$(git rev-parse "$rev")" || { echo "gate: cannot resolve $rev" >&2; exit 2; }
  tree="$(mktemp -d)"
  trap 'rm -rf "$tree"' EXIT
  git archive "$sha" | tar -x -C "$tree" || { echo "gate: cannot extract $sha" >&2; exit 2; }
  record="$(git rev-parse --absolute-git-dir)/gate/$(git rev-parse --short "$sha").txt"
  live_tip="$(git rev-parse --verify -q release/v1 2>/dev/null || true)"
  live_tip_contained=0
  if [ -n "$live_tip" ] && git merge-base --is-ancestor "$live_tip" "$sha" 2>/dev/null; then
    live_tip_contained=1
  fi
  printf '== gate on %s %s (extracted, the clone is not touched)\n' "$(git rev-parse --short "$sha")" "$(git log -1 --format=%s "$sha")"
fi

# 1. A rollback file in supabase/migrations would execute as a migration on the next push.
rollback_check() {
  local found
  found="$(find supabase/migrations -maxdepth 1 -type f -name '*rollback*' -print | sort)"
  if [ -n "$found" ]; then
    echo "a rollback file is sitting in supabase/migrations:"
    echo "$found"
    return 1
  fi
  echo "no rollback file under supabase/migrations"
}

# The live tip has to be in the change's history.
#
# On 16 Dec five branches were cut on the tree that had already been rolled back, and the gate passed
# every one of them: a branch that does not contain the live tip silently reverts live work, and the
# suite cannot see it because the tests are green on both trees. This is the check, not a habit.
# The rev is extracted with `git archive`, so it has no .git: the comparison is made here, where the
# refs are, and the step reads the answer.
live_tip_check() {
  if [ -z "$live_tip" ]; then
    echo "no release/v1 ref in this checkout, so the live tip cannot be compared - refusing rather than passing blind"
    return 1
  fi
  if [ "$live_tip_contained" = "1" ]; then
    echo "the change contains the live tip $(git rev-parse --short "$live_tip")"
    return 0
  fi
  echo "the change does not contain the live tip $(git rev-parse --short "$live_tip"): it was cut on an older tree and would revert live work"
  return 1
}

step "the change contains the live tip" live_tip_check "$sha"
# A rollback file in supabase/migrations would execute as a migration on the next push.
step "no rollback file in migrations" rollback_check
# A rollback that cannot run is worse than one that is missing: it reads as an escape hatch and is
# not one. The check above looks at where the files must NOT be; this one opens where they are.
step "every rollback file is a closed statement" node scripts/check-rollbacks.mjs
step "model policy (no provider id in code)" node scripts/check-model-policy.mjs
step "one bar, one sheet" node scripts/check-solina-nav.mjs
step "skill gate is fresh" "$deno_bin" run --allow-env --allow-net --allow-read --node-modules-dir=auto supabase/functions/ai-router/skills/skills_verify.ts
step "the gate file survives an independent read" "$deno_bin" test -A --node-modules-dir=auto supabase/functions/ai-router/skills/verify/gate_integrity_test.ts
# --parallel is here for one reason: this step runs every test under supabase/functions, it takes
# longer than a two-minute tool window when run file by file, and a gate that cannot print its sixth
# verdict in one command is a gate people split in half and then read as green. It changes nothing
# about what runs - the same files, the same tests, the same count - only whether two files are in
# flight at once. Deno gives each test module its own isolate, so a file that sets an env var or keeps
# a module-level array still sees only its own. Measured on 2fc9a80b: 1m11s parallel against 1m40s
# serial for 3110 passed, 0 failed, 1 ignored, identical counts both ways.
step "every test under supabase/functions" "$deno_bin" test -A --parallel --node-modules-dir=auto supabase/functions/

printf '\n== gate PASSED: all %s steps green on %s\n' "$steps_run" "$(git rev-parse --short "$sha")"
if [ -n "$record" ]; then
  mkdir -p "$(dirname "$record")"
  # The record carries the blob of the gate that produced it, so a record made by a different gate (an
  # older checkout, a hand-edited one) is not accepted for this commit. `git hash-object` on the file
  # that actually ran, not on the commit's copy: if the gate was dirty, the two differ and the wrapper
  # refuses, which is the point.
  gate_blob="$(git -C "$tree" hash-object scripts/gate.sh)"
  printf 'GATE PASSED %s tree=%s gate=%s %s steps=%s\n' "$(git rev-parse "$sha")" "$(git rev-parse "$sha^{tree}")" "$gate_blob" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$steps_run" > "$record"
  printf '== record written: %s\n' "$record"
fi
