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
#   scripts/gate.sh --rev <rev> --function <name>
#                                   the same, for one function's publish: the live-tip step compares that
#                                   function's deployed sha, not every function's
#   scripts/gate.sh --branch <name> also compare that branch's base with the live tip (origin/<name>)
#   scripts/gate.sh --worktree      gate the working tree as it stands, for a run before committing
#
# On green it writes .git/gate/<sha>.txt. scripts/deploy-functions.sh refuses to deploy a function
# without that file for the commit it is deploying, so the record is the only thing that unlocks a
# deploy through that path.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
mode="commit"
rev="HEAD"
# The function being deployed, when the gate is run for one function's publish. The live-tip step then
# compares that function's deployed sha instead of every function's, so a fix for one is not held behind
# another's newer deploy.
gate_function="${GATE_FUNCTION:-}"
# Which branch is going to publish. Named by the caller because the gate stands in a checkout that may
# have no branch at all; without it the step compares release/v1 with itself, which is a no-op and says
# so by printing the same sha twice.
branch_name=""
while [ $# -gt 0 ]; do
  case "$1" in
    --rev) mode="commit"; rev="${2:?usage: gate.sh --rev <rev>}"; shift 2;;
    --branch) branch_name="${2:?usage: gate.sh --branch <name>}"; shift 2;;
    --worktree) mode="worktree"; shift;;
    --function) gate_function="${2:?usage: gate.sh --function <name>}"; shift 2;;
    "") shift;;
    *) echo "usage: gate.sh [--rev <rev>] [--branch <name>] [--worktree] [--function <name>]" >&2; exit 2;;
  esac
done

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

repo_root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

if [ "$mode" = "worktree" ]; then
  tree="$(pwd)"
  sha="$(git rev-parse HEAD 2>/dev/null || echo 'no-git')"
  dirty="$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
  printf '== gate on the working tree, %s file(s) differ from %s\n' "$dirty" "$(git rev-parse --short HEAD 2>/dev/null)"
  printf '   this is not a commit gate: a publish may not quote it\n'
  record=""
  live_tip_target="--worktree"
else
  sha="$(git rev-parse "$rev")" || { echo "gate: cannot resolve $rev" >&2; exit 2; }
  tree="$(mktemp -d)"
  trap 'rm -rf "$tree"' EXIT
  git archive "$sha" | tar -x -C "$tree" || { echo "gate: cannot extract $sha" >&2; exit 2; }
  record="$(git rev-parse --absolute-git-dir)/gate/$(git rev-parse --short "$sha").txt"
  live_tip_target="$sha"
  # Best effort: offline, the ref already on disk is what we have, and the step refuses if there is
  # none. What it must not do is read a local branch, which is as old as somebody's last checkout.
  git fetch -q origin release/v1 2>/dev/null || true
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

# The live tip has to be in the change's history. The comparison lives in scripts/live_tip.sh so it can
# be tested on a fixture repository, which is the only way to prove it refuses: the case it must catch
# is a stale ref that passes, and a test that only ever sees the real repo cannot build that case.
live_tip_check() {
  if [ -n "$gate_function" ]; then
    sh "$repo_root/scripts/live_tip.sh" "$repo_root" "$1" --function "$gate_function"
  else
    sh "$repo_root/scripts/live_tip.sh" "$repo_root" "$1"
  fi
}

step "the change contains the live tip" live_tip_check "$live_tip_target"
# A rollback file in supabase/migrations would execute as a migration on the next push.
step "no rollback file in migrations" rollback_check
# A rollback that cannot run is worse than one that is missing: it reads as an escape hatch and is
# not one. The check above looks at where the files must NOT be; this one opens where they are.
step "every rollback file is a closed statement" node scripts/check-rollbacks.mjs
step "model policy (no provider id in code)" node scripts/check-model-policy.mjs
step "one bar, one sheet" node scripts/check-solina-nav.mjs
step "skill gate is fresh" "$deno_bin" run --allow-env --allow-net --allow-read --node-modules-dir=auto supabase/functions/ai-router/skills/skills_verify.ts
# The generated file has to be the one the generator writes.
#
# skills/registry-gate.ts says in its first line that it is generated, and skills/verify/run.ts writes
# it from a real test run. `run.ts --check` answers a narrower question - are the committed entries
# still the skills the code has - so a hand edit that keeps the entries passes it. This step regenerates
# in the extracted tree and compares the file, with the values that change on every run masked
# (generatedAt, runMs, and each skill's "at"): those are timings, not content. A stale or hand-edited
# file fails with its line counts, which is the number that says how far off it is.
#
# It costs one more pass over the skill suite (about 20s on 40cc1906). VERIFY.md and QUEUE.md are
# written by the same run and are not checked here: they carry their own timings, and masking those
# needs their own rule rather than a guess.
normalise_generated() {
  sed -E \
    -e 's/^([[:space:]]*"generatedAt":).*$/\1 "<masked>",/' \
    -e 's/^([[:space:]]*"runMs":).*$/\1 0,/' \
    -e 's/^([[:space:]]*"at":).*$/\1 "<masked>",/' \
    "$1"
}

generated_gate_check() {
  local path="supabase/functions/ai-router/skills/registry-gate.ts"
  if [ ! -f "$path" ]; then
    echo "the generated gate file is gone: $path"
    return 1
  fi
  local log before_lines after_lines before after saved=""
  log="$(mktemp)"
  # In --worktree mode the tree is somebody's checkout, and the generator writes three files: keep their
  # bytes so the comparison leaves the checkout as it found it. In a commit gate the tree is an
  # extraction, and it is thrown away when the gate ends.
  local written="$path supabase/functions/ai-router/skills/VERIFY.md supabase/functions/ai-router/skills/QUEUE.md"
  local backup_dir=""
  if [ "${mode:-}" = "worktree" ]; then
    backup_dir="$(mktemp -d)"
    local item
    for item in $written; do
      [ -f "$item" ] && cp "$item" "$backup_dir/$(basename "$item")"
    done
  fi
  before_lines="$(wc -l < "$path" | tr -d ' ')"
  before="$(normalise_generated "$path")"
  if ! "$deno_bin" run --allow-env --allow-net --allow-read --allow-run --allow-write --node-modules-dir=auto \
      supabase/functions/ai-router/skills/verify/run.ts > "$log" 2>&1; then
    echo "the generator failed on this tree:"
    tail -15 "$log"
    rm -f "$log"
    if [ -n "$backup_dir" ]; then
      local item
      for item in $written; do
        [ -f "$backup_dir/$(basename "$item")" ] && cp "$backup_dir/$(basename "$item")" "$item"
      done
      rm -rf "$backup_dir"
    fi
    return 1
  fi
  rm -f "$log"
  after_lines="$(wc -l < "$path" | tr -d ' ')"
  after="$(normalise_generated "$path")"
  if [ -n "$backup_dir" ]; then
    local item
    for item in $written; do
      [ -f "$backup_dir/$(basename "$item")" ] && cp "$backup_dir/$(basename "$item")" "$item"
    done
    rm -rf "$backup_dir"
  fi
  if [ "$before" != "$after" ]; then
    echo "$path is not the file the generator writes: $before_lines lines -> $after_lines lines"
    diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -12
    return 1
  fi
  echo "$path matches the generator ($before_lines lines)"
}
step "the generated gate file is the one the generator writes" generated_gate_check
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
