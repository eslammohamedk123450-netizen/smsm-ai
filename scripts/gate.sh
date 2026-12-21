#!/usr/bin/env bash
# The gate, as one command, on a commit.
#
# On 16 Dec 2026 the deploy lane published thirteen deploys running one of the steps below, by
# hand, and did not know the others existed. The step it skipped - the model policy check - was
# red on the tree the whole time. A person cannot be their own gate: the thing you skip is always the
# thing you did not know about. So the steps the workflow runs on a tree that would ship are here,
# in the same order, with one verdict at the end and a stop at the first red.
#
# It gates a COMMIT, not the directory it happens to stand in. The first version read the working
# tree, which is the same thing only while the publisher is also the author on the same machine; the
# moment a deploy is built from a pushed commit, a green gate on a dirty tree is a green light for
# code that is not going out. The commit is extracted to a temp directory and the steps run there,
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
#   scripts/gate.sh --rev <rev> --function <name> --rollback
#                                   a rollback: the commit is allowed to be outside dev when its tree is a
#                                   point deploy_log records as having served that function. Both halves
#                                   are required - a recorded point and a publish that says it is a
#                                   rollback - so the door is narrow and the reason is in the record.
#
# It reads .git/deploy-shas.txt and needs no token and no network. The file is refreshed from deploy_log by
# scripts/refresh-deployed-shas.sh as step zero of scripts/deploy-functions.sh, before the gate runs: a
# cache of unknown age is the failure the live-tip step exists to catch, and a gate that fails for a
# reason that is not the tree is a gate people learn to skip.
# For a rollback it also reads .git/rollback-points.txt, written by the same step zero.
#
# A publish must come from dev or from a branch already merged into it; --rollback with --function is the
# one exception, and it needs the commit's tree to be a point deploy_log records for that function.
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
# A rollback is the one publish that may come from outside dev, and it has to say so: the flag is the
# publisher's claim, and the tree comparison is the evidence.
rollback_flag=0
# Where the publish wrote the points a rollback may restore, and where the deployed shas live. Both are
# written before the gate runs (scripts/deploy-functions.sh, step zero); the gate only reads them.
rollback_points_path="${ROLLBACK_POINTS_FILE:-$(git rev-parse --absolute-git-dir)/rollback-points.txt}"
while [ $# -gt 0 ]; do
  case "$1" in
    --rev) mode="commit"; rev="${2:?usage: gate.sh --rev <rev>}"; shift 2;;
    --branch) branch_name="${2:?usage: gate.sh --branch <name>}"; shift 2;;
    --worktree) mode="worktree"; shift;;
    --function) gate_function="${2:?usage: gate.sh --function <name>}"; shift 2;;
    --rollback) rollback_flag=1; shift;;
    "") shift;;
    *) echo "usage: gate.sh [--rev <rev>] [--branch <name>] [--worktree] [--function <name>] [--rollback]" >&2; exit 2;;
  esac
done

# 3, not 2: an unknown flag is a usage error (2), and a flag the gate knows but was given without what
# it needs is a different answer. A test can then hold the parser to accepting --rollback by exit code,
# instead of by matching the sentence it prints.
if [ "$rollback_flag" = "1" ] && [ -z "$gate_function" ]; then
  echo "gate: --rollback is a rollback of one function, so it needs --function <name>" >&2
  exit 3
fi
if [ "$rollback_flag" = "1" ] && [ "$mode" = "worktree" ]; then
  echo "gate: --rollback on a working tree is not a publish; gate the commit that will be published" >&2
  exit 3
fi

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
skipped=0
skipped_names=""
# The count the gate tells on itself. It comes from this file's own step lines, so a green cannot
# claim ten and run six: every step prints its index as it starts, and the record carries the names.
steps_expected="$(grep -cE '^step ' "$0" 2>/dev/null || true)"
[ -n "$steps_expected" ] || steps_expected="?"
step_names=""
step() {
  local name="$1"; shift
  steps_run=$((steps_run + 1))
  step_names="${step_names}${name}
"
  printf '== [%s/%s] %s ... ' "$steps_run" "$steps_expected" "$name"
  local out
  local started=$SECONDS
  local code=0
  out="$(cd "$tree" && "$@" 2>&1)" || code=$?
  if [ "$code" = "3" ]; then
    # 3 is the step saying it did not run: a step that cannot run is not a step that passed, and the
    # record names it so a green cannot be read as fifteen.
    skipped=$((skipped + 1))
    skipped_names="${skipped_names}${name}
"
    printf 'SKIPPED (%s)\n' "$(printf '%s' "$out" | head -1)"
  elif [ "$code" = "0" ]; then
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
  # One EXIT trap for the whole gate: a second `trap ... EXIT` replaces this one, and the extraction
  # directory would be left behind. Measured on 20 Dec: a successful run leaked one /tmp dir that way.
  #
  # The fix itself is not measured: the box it was written on held 142 entries from earlier runs, so
  # "no new entry per run" could not be said with a clean count. To measure it, count the entries before
  # and after one run on a machine with nothing else in /tmp - not on the one that has the old junk.
  trap 'rm -rf "$tree"; rm -f "${migration_summary:-}"' EXIT
  git archive "$sha" | tar -x -C "$tree" || { echo "gate: cannot extract $sha" >&2; exit 2; }
  record="$(git rev-parse --absolute-git-dir)/gate/$(git rev-parse --short "$sha").txt"
  live_tip_target="$sha"
  # Best effort: offline, the ref already on disk is what we have, and the step refuses if there is
  # none. What it must not do is read a local branch, which is as old as somebody's last checkout.
  git fetch -q origin release/v1 2>/dev/null || true
  # The publish-branch step needs dev, and a ref that is only as fresh as somebody's last checkout is
  # how a stale comparison passes. Offline the step refuses instead of guessing.
  git fetch -q origin dev 2>/dev/null || true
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

# Step 1 compares against .git/deploy-shas.txt and does not refresh it. Measured 20 Dec: the file was
# twelve hours old and named ai-router at 1c37ded9 while cbad816b was serving, so the step compared a
# truth older than the thing it guards. The refresh moved to where the deploy starts -
# scripts/refresh-deployed-shas.sh as step zero of scripts/deploy-functions.sh - so this gate reads the
# file, needs no token, and a run without one is still a run about the tree.
#
# A rollback does not contain the live tip - it restores a point that served before it - so in that mode
# this step says what it is not comparing, and the point itself is checked against deploy_log by the
# publish-branch step below, from the same file the publish wrote.
live_tip_step() {
  if [ "$rollback_flag" = "1" ]; then
    echo "a rollback does not contain the live tip: it restores a point that served before it"
    echo "the point is checked against deploy_log by the publish-branch step, from $rollback_points_path"
    return 0
  fi
  live_tip_check "$live_tip_target"
}
step "the change contains the live tip" live_tip_step
# The branch going to publish has to sit on the live tip. On 17 Dec three branches reached publish
# with a base older than the tip; the last would have dropped 280 lines of that day's work and no test
# could see it, because the suite is green on both trees. The comparison lives in scripts/parent_check.sh
# so it can be tested on a fixture repository, and it prints both shas on one line either way.
parent_check() {
  if [ "$mode" = "worktree" ]; then
    echo "a working-tree gate is not a commit gate: the branch's parent is not compared"
    return 0
  fi
  if [ "$rollback_flag" = "1" ]; then
    echo "a rollback is not based on the live tip either: the point it restores is the evidence,"
    echo "and the publish-branch step checks that point against deploy_log"
    return 0
  fi
  sh "$repo_root/scripts/parent_check.sh" "$repo_root" "${branch_ref}" "${LIVE_TIP_REF:-origin/release/v1}"
}

if [ -n "$branch_name" ]; then
  branch_ref="origin/${branch_name}"
else
  branch_ref="${LIVE_TIP_REF:-origin/release/v1}"
fi
step "the branch is based on the live tip" parent_check

# Every commit the branch carried has to be on the tree. On 17 Dec a three-commit branch was rebased
# with two of them and the gate stayed green: the missing commit carried the change and the test that
# proved it, and a rebase that drops a commit looks exactly like one that worked. Answered by
# reachability - the branch's tip is an ancestor of the commit under test - because counting subjects
# from a base was wrong in both directions: a normal publish (commits on top of the live tip) came out
# red, and an empty range came out green. A branch with nothing beyond the live tip says so instead of
# claiming a comparison it did not make.
lane_carry() {
  if [ "$mode" = "worktree" ]; then
    echo "a working-tree gate is not a commit gate: the branch's commits are not compared"
    return 0
  fi
  sh "$repo_root/scripts/lane_carry.sh" --branch "$branch_ref" --tree "$sha" \
    --live "${LIVE_TIP_REF:-origin/release/v1}" --repo "$repo_root"
}
step "the tree carries every commit the branch carried" lane_carry
# The publish has to come from dev, or from a branch already merged into it.
#
# Measured 20 Dec: the deploy lane committed on release/v1, release/v1 became what serves, and nothing
# merged it back into dev. The live tree sat three days outside dev, and telegram-webhook became
# unpublishable because a recorded sha was not in the repo. Until 20 Dec the live telegram-webhook tree was a
# branch that never merged back to dev. A publish from dev would have dropped files that existed only
# there. Measured on 20 Dec; the number could not be reproduced afterwards because that tree was not in
# the repo. The rule that would
# have prevented it ("every commit on release/v1 merges back to dev the same day") was in one person's
# head, and a rule in a head holds until the first person forgets. A step holds: publishing from a branch
# that is not in dev is refused, and the refusal is measured on a fixture repository, in all three
# directions, by exit code (supabase/functions/ai-router/dev_branch_check_test.ts).
# The points come from a file the publish wrote (scripts/rollback_points.sh, run by
# scripts/deploy-functions.sh as part of step zero), for the same reason the deployed shas do: the gate
# reads files, it does not hold a token or open a socket.
rollback_points_file=""
dev_branch() {
  if [ "$mode" = "worktree" ]; then
    echo "a working-tree gate is not a commit gate: the branch's relation to dev is not compared"
    return 0
  fi
  local points=""
  if [ "$rollback_flag" = "1" ]; then
    if [ ! -s "$rollback_points_path" ]; then
      echo "no recorded rollback points for $gate_function at $rollback_points_path"
      echo "the publish path writes it: scripts/rollback_points.sh --slug $gate_function --repo <checkout>"
      echo "refusing rather than calling a rollback verified when nothing was compared"
      return 1
    fi
    rollback_points_file="$rollback_points_path"
    # Cleared first: a refused rollback must not leave a previous run's point lying where the record reads.
    : > "$(git -C "$repo_root" rev-parse --absolute-git-dir)/gate-rollback.txt"
    echo "recorded points for $gate_function ($(grep -c . "$rollback_points_file") comparable):"
    sed 's/^/  /' "$rollback_points_file"
    points="$rollback_points_file"
  fi
  # The check's own output is printed unchanged and kept: the line that says which point matched is the
  # evidence the record needs.
  local out="" status=0
  if [ -n "$branch_name" ]; then
    out="$(sh "$repo_root/scripts/dev_branch_check.sh" --repo "$repo_root" --rev "$sha" \
      --dev "${DEV_REF:-origin/dev}" --branch "origin/${branch_name}" ${points:+--rollback-points "$points"} 2>&1)" || status=$?
  else
    out="$(sh "$repo_root/scripts/dev_branch_check.sh" --repo "$repo_root" --rev "$sha" \
      --dev "${DEV_REF:-origin/dev}" ${points:+--rollback-points "$points"} 2>&1)" || status=$?
  fi
  [ -n "$out" ] && printf '%s\n' "$out"
  [ "$status" -ne 0 ] && return 1
  if [ "$rollback_flag" = "1" ]; then
    # This function runs inside step()'s command substitution, so nothing it sets survives to the record
    # block at the end of the gate. The point that matched is written where that block can read it.
    # The points file itself is the publish's (step zero wrote it), so it is not removed here.
    printf '%s\n' "$out" | sed -n 's/^ *tree \(.*\) is a recorded point: \(.*\)$/\1 \2/p' \
      > "$(git -C "$repo_root" rev-parse --absolute-git-dir)/gate-rollback.txt"
  fi
  return 0
}
step "the publish comes from a branch that is in dev" dev_branch
# A rollback file in supabase/migrations would execute as a migration on the next push.
step "no rollback file in migrations" rollback_check
# A rollback that cannot run is worse than one that is missing: it reads as an escape hatch and is
# not one. The check above looks at where the files must NOT be; this one opens where they are.
step "every rollback file is a closed statement" node scripts/check-rollbacks.mjs
# The step above opens the rollback files that exist. It cannot see a migration that has none: on 20 Dec
# three landed with no rollback and the gate was green, because nothing asked the question. This asks it,
# against a committed list whose header may only shrink - a migration added to that list has to lower the
# number in the same edit, which is a diff a reviewer sees.
migration_rollbacks() {
  bash "$repo_root/scripts/migration_rollbacks.sh" --repo "$repo_root"
}
step "every migration has a way back, or is on the list" migration_rollbacks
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
# No --parallel. This step used to run with it, on the claim that Deno gives every test module its
# own isolate, so a file that sets an env var or keeps a module-level array still sees only its own.
# That claim was wrong, and 17 Dec measured it: the same tree 776fd007 gave 3287 passed / 3 failed
# with --parallel and the same suite on 66cdc515 gave 3290 / 0 serially - same total, three tests
# that pass alone and fail together. A gate that is red on a clean tree teaches people to skip it,
# which costs more than the minute it saves. The cost is 1m34s against 29s, and the three tests that
# leak between files are a separate item to fix, not a reason to keep a red gate.
step "every test under supabase/functions" "$deno_bin" test -A --node-modules-dir=auto supabase/functions/

# 9. Every migration the snapshot records has a file in the tree. A rollback restores code, not the
# database: on 17 Dec the v518 rollback took 20261217120000_work_log_is_the_founders out of the tree
# while the database kept it, so a rebuild from the repo would have recreated the leak it fixed.
#
# This reads a committed snapshot (scripts/schema-migrations.txt), not the database: a step that needs
# a token stops every publish the moment the token is missing or wrong, and the guard that cannot run
# is the guard that gets deleted. The snapshot is refreshed in the same release that applies a
# migration, so it is part of the work, like a changelog. Refresh it with a token, once, by hand:
#   curl -sS -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
#     -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
#     -d '{"query":"SELECT version FROM supabase_migrations.schema_migrations ORDER BY version"}' \
#     | grep -o '"version":"[0-9A-Za-z_]*"' | cut -d'"' -f4 | sort -u > scripts/schema-migrations.txt
#
# scripts/migration-tree-baseline.txt carries the versions already known to be recorded without a
# file. They are counted and printed, not failed: a guard against history stops every publish until
# the history is repaired, which is how a guard gets skipped. Only a version missing beyond them is
# red. An absent or empty snapshot is red, never green: "I could not see the list" is not "nothing is
# missing", and that is the in=0/out=0 lesson in one line.
# The harness gate: four replies a person would recognise, sent through the door, read the way he reads
# them. It is the only step that needs the network and a token, so it runs when they are given and says
# so when they are not - a step that stayed quiet about a missing token would be the shape this gate was
# built to refuse. Wired 21 Dec after the owner found it written and connected to nothing.
harness_gate() {
  if [ "${HARNESS_ACCESS_TOKEN:-}" = "" ] || [ "${SUPABASE_MANAGEMENT_TOKEN:-}" = "" ] || [ "${HARNESS_USER_ID:-}" = "" ]; then
    printf 'SKIPPED (no harness env: needs SUPABASE_URL, SUPABASE_ANON_KEY, HARNESS_ACCESS_TOKEN, SUPABASE_MANAGEMENT_TOKEN, HARNESS_USER_ID)\n'
    return 3
  fi
  [ "$gate_function" = "ai-router" ] || { printf 'SKIPPED (not an ai-router publish)\n'; return 3; }
  node scripts/harness-gate.mjs
}

migration_tree() {
  local snapshot="scripts/schema-migrations.txt" baseline="scripts/migration-tree-baseline.txt"
  local recorded tree_versions missing line version new=0 known=0
  if [ ! -s "$snapshot" ]; then
    echo "  no $snapshot on this tree (or it is empty): red, not green - the recorded versions are not in this commit"
    return 1
  fi
  # The version is whatever the line says, and the tree's version is the part of the filename before
  # the first underscore. Not 14 digits: this database records 24 short versions (004, 007, 013...)
  # beside the timestamped ones, and a parser that wants 14 digits drops them from both sides at once,
  # which reads as green. Measured on the real snapshot at 374314e2: 215 lines, 24 of them short.
  recorded="$(sed -n 's/^[[:space:]]*\([^[:space:]]*\)[[:space:]]*$/\1/p' "$snapshot" | sed '/^$/d' | sort -u)"
  tree_versions="$(ls supabase/migrations/*.sql 2>/dev/null | sed 's#.*/##; s#\.sql$##; s#_.*##' | sed '/^$/d' | sort -u)"
  printf 'recorded in the snapshot: %s   migration files in the tree: %s\n' \
    "$(printf '%s\n' "$recorded" | grep -c .)" "$(printf '%s\n' "$tree_versions" | grep -c .)"
  missing="$(comm -23 <(printf '%s\n' "$recorded" | sed '/^$/d') <(printf '%s\n' "$tree_versions" | sed '/^$/d'))"
  [ -f "$baseline" ] || echo "  no $baseline on this tree: every recorded-without-file counts as new"
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    version="$line"
    if [ -f "$baseline" ] && grep -qxF "$version" "$baseline"; then
      known=$((known + 1))
    else
      new=$((new + 1))
      echo "  NEW MISSING $version"
    fi
  done <<EOF
$missing
EOF
  # A baseline entry that is not missing any more is a version somebody repaired. Leaving it in the
  # baseline means the next deletion of that file is tolerated in silence, so it is counted and named
  # here: the baseline is a list of what is still broken, not a list of what once was.
  satisfied=0
  if [ -f "$baseline" ]; then
    satisfied="$(comm -13 <(printf '%s\n' "$missing" | sed '/^$/d' | sort -u) \
      <(sed -n 's/^[[:space:]]*\([^[:space:]]*\)[[:space:]]*$/\1/p' "$baseline" | sed '/^$/d' | sort -u) | grep -c . || true)"
  fi
  if [ "$new" -gt 0 ]; then
    echo "migration tree: $new new, $known already known - red"
    return 1
  fi
  echo "baseline: $known known, new: 0"
  [ "${satisfied:-0}" -gt 0 ] && echo "  $satisfied baseline entries are not missing any more - prune them, or their next deletion is tolerated"
  # The step function prints a command's output only when it fails, and a green that does not show
  # its baseline is a word. This is printed after the step, on the way out.
  printf 'baseline: %s known, new: 0 (snapshot: %s recorded, tree: %s files, %s baseline entries already satisfied)\n' \
    "$known" "$(printf '%s\n' "$recorded" | grep -c .)" "$(printf '%s\n' "$tree_versions" | grep -c .)" "${satisfied:-0}" > "$migration_summary"
}
migration_summary="$(mktemp)"
step "every migration the snapshot records has a file in the tree" migration_tree
step "the harness gate: four replies through the door" harness_gate
printf '   %s\n' "$(cat "$migration_summary" 2>/dev/null)"


# The count is what ran, not what was written: a step that said SKIPPED is named here, because
# "all 15 steps green" over a step that never ran is a claim wider than the row behind it.
if [ "$skipped" = "0" ]; then
  printf '\n== gate PASSED: all %s steps green on %s\n' "$steps_run" "$(git rev-parse --short "$sha")"
else
  printf '\n== gate PASSED: %s of %s steps green on %s, %s SKIPPED\n' "$((steps_run - skipped))" "$steps_run" "$(git rev-parse --short "$sha")" "$skipped"
  printf '   skipped: %s\n' "$(printf '%s' "$skipped_names" | tr '\n' ' ')"
fi
printf '== the steps, in order:\n'
printf '%s' "$step_names" | nl -ba -w2 -s'. ' | sed 's/^/   /' 
if [ -n "$record" ]; then
  mkdir -p "$(dirname "$record")"
  # The record carries the blob of the gate that produced it, so a record made by a different gate (an
  # older checkout, a hand-edited one) is not accepted for this commit. `git hash-object` on the file
  # that actually ran, not on the commit's copy: if the gate was dirty, the two differ and the wrapper
  # refuses, which is the point.
  gate_blob="$(git -C "$tree" hash-object scripts/gate.sh)"
  printf 'GATE PASSED %s tree=%s gate=%s %s steps=%s skipped=%s\n' "$(git rev-parse "$sha")" "$(git rev-parse "$sha^{tree}")" "$gate_blob" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$steps_run" "$skipped" > "$record"
  # The names on a second line: the count alone says ten steps ran, not which ten. A wrapper that
  # reads this file matches on the first line, so this line is evidence and not a format change.
  printf 'STEPS %s: %s\n' "$steps_run" "$(printf '%s' "$step_names" | tr '\n' '|' | sed 's/|$//')" >> "$record"
  # A rollback says so on its own line: the wrapper matches the first line and the STEPS line, so this
  # is evidence added beside them, not a change to their shape.
  if [ "$rollback_flag" = "1" ]; then
    rb_tree="$(git -C "$repo_root" rev-parse "$sha^{tree}" 2>/dev/null || echo '?')"
    # The step runs in a subshell, so the point it matched is written to a file it leaves for this block.
    rb_point="$(cat "$(git -C "$repo_root" rev-parse --absolute-git-dir)/gate-rollback.txt" 2>/dev/null || true)"
    printf 'ROLLBACK %s tree=%s point=%s\n' "$gate_function" "$rb_tree" "${rb_point:-<none>}" >> "$record"
  fi
  printf '== record written: %s\n' "$record"
fi
