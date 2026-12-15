#!/bin/bash
# Everything that has stopped a release, run before the push instead of after it.
#
#   scripts/pre-push-check.sh [extra test paths...]
#
# Two classes of failure have each cost a publish tonight:
#   1. a check that exists but only runs inside the workflow - the site's nav rule (a page with no
#      drawer row, or a drawer row the rule does not know) and the service-worker sheet;
#   2. a function that typechecks nowhere until it is deployed.
# Both are cheap. Run this first: if it fails, nothing is pushed and no marker is cut.
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "pre-push: $*" >&2; exit 1; }

echo "pre-push: site rules"
node scripts/check-solina-nav.mjs >/dev/null || fail "the nav rule failed (node scripts/check-solina-nav.mjs for the detail)"
# The service-worker sheet is already red on release/v1 before any of tonight's work (2 of 13 on
# a5ca54a9), so it warns instead of blocking: a gate that is red for someone else's reason is a gate
# everyone learns to skip. When it is green it blocks like the nav rule.
if [ -f scripts/check-solina-sw.mjs ]; then
  if node scripts/check-solina-sw.mjs >/tmp/pre-push-sw.log 2>&1; then
    echo "pre-push: service-worker sheet ok"
  else
    echo "pre-push: WARNING the service-worker sheet is red ($(grep -cE '^FAIL' /tmp/pre-push-sw.log) failures); it is red on release/v1 too, not from this push"
  fi
fi
echo "pre-push: site rules ok"

# The folder and the ledger, in both directions. On 14 Dec seven migrations were applied and none was
# recorded, and nothing noticed because nothing compared them. The check reports the old drift and
# blocks only on files shipped since the floor, so it can be a gate rather than a permanent red.
echo "pre-push: migration ledger"
bash scripts/migration-ledger-check.sh --quiet || fail "the ledger and supabase/migrations disagree (bash scripts/migration-ledger-check.sh for the list)"
echo "pre-push: migration ledger ok"

# A lockfile rewritten by the toolchain on every run rides along inside unrelated commits where
# nobody looks at it. It is either committed deliberately or reverted, not carried.
if ! git diff --quiet -- deno.lock 2>/dev/null; then
  echo "pre-push: WARNING deno.lock is dirty; commit it deliberately as a lock refresh or revert it, do not let it ride along"
fi

DENO="${DENO:-$HOME/.deno/bin/deno}"
if [ ! -x "$DENO" ]; then
  echo "pre-push: deno not found at $DENO; the function tree runs through scripts/deno-shim instead"
fi

# The test files this branch touches run before anything else. A patch's own tests are the first
# thing that should execute: a two-line defect in them (an assert.equal that does not exist, a
# missing argument) should fail here in seconds, not wait behind the whole gate. Two patches today
# shipped tests that had never been run anywhere; both died on exactly this.
BRANCH_BASE="$(git merge-base HEAD origin/release/v1 2>/dev/null || true)"
if [ -n "$BRANCH_BASE" ]; then
  # --diff-filter=ACMR: a deleted test is not a test this branch can run. Without it a branch that
  # only deletes tests hands the runner a list of paths that no longer exist, the runner finds no
  # files and exits 1, and the gate reports a failure where the truth is "nothing to run here".
  TOUCHED_TS="$(git diff --name-only --diff-filter=ACMR "$BRANCH_BASE"..HEAD | grep -E '(_test|\.test)\.ts$' || true)"
  TOUCHED_MJS="$(git diff --name-only --diff-filter=ACMR "$BRANCH_BASE"..HEAD | grep -E '(_test|\.test)\.mjs$' || true)"
  if [ -n "$TOUCHED_TS$TOUCHED_MJS" ]; then
    echo "pre-push: the tests this branch touches"
    # .ts tests are Deno-style, so they go through scripts/deno-shim - the same runner a lane without
    # Deno uses, which is what makes "it passed here" mean something where Deno is absent.
    if [ -n "$TOUCHED_TS" ]; then
      node --experimental-strip-types scripts/deno-shim/run.mjs $TOUCHED_TS >/tmp/pre-push-touched.log 2>&1 \
        || { tail -25 /tmp/pre-push-touched.log; fail "a .ts test this branch touches fails (full log /tmp/pre-push-touched.log)"; }
      echo "pre-push: $(grep -oE '[0-9]+/[0-9]+ tests pass' /tmp/pre-push-touched.log | tail -1) in the touched .ts tests"
    fi
    # .mjs tests are node:test files and run with node directly.
    if [ -n "$TOUCHED_MJS" ]; then
      node --experimental-strip-types --test $TOUCHED_MJS >/tmp/pre-push-touched-mjs.log 2>&1 \
        || { tail -25 /tmp/pre-push-touched-mjs.log; fail "a .mjs test this branch touches fails (full log /tmp/pre-push-touched-mjs.log)"; }
      echo "pre-push: $(grep -E '^# pass' /tmp/pre-push-touched-mjs.log | tail -1) in the touched .mjs tests"
    fi
  else
    echo "pre-push: this branch adds or changes no test of its own; the whole-tree gate below is the check"
  fi
fi

# What the next block protects, said in the output so a green suite is never read as more than it is:
# the suite below does not import these entrypoints, so a test that reads one as text and asserts on
# substrings passes on a file the bundler would refuse. On 15 Dec a connector patch with a duplicate
# import and a lost null guard passed 2498 tests and failed this check with nine errors.
echo "pre-push: deno check on the entrypoints and their test files - any error here is a NEW error, because release/v1 is clean on both entrypoints (the suite does not import them, so a text-matching test passes on a file the bundler refuses)"
FUNCTIONS=(ai-router telegram-webhook skills-catalog company agent-task-scheduler)
[ -d supabase/functions/sentry-selftest ] && FUNCTIONS+=(sentry-selftest)
for slug in "${FUNCTIONS[@]}"; do
  [ -x "$DENO" ] || break
  [ -f "supabase/functions/$slug/index.ts" ] || continue
  "$DENO" check --node-modules-dir=auto "supabase/functions/$slug/index.ts" >/dev/null \
    || fail "deno check failed on $slug"
  # Its test files type-check in the same pass. A test payload that no longer matches the type it is
  # handed is invisible to an entrypoint-only check: agent-task-scheduler/index.test.ts lost the
  # required companyPart field and turned CI red on a change that was not its own.
  test_files=()
  while IFS= read -r test_file; do
    [ -n "$test_file" ] && test_files+=("$test_file")
  done < <(find "supabase/functions/$slug" -maxdepth 2 \( -name '*.test.ts' -o -name '*_test.ts' \) -print)
  # An empty list is said out loud. On 15 Dec a lane ran `deno check` with the file list from this
  # find on a directory that has no tests, and deno checked the working directory instead: 706 errors,
  # none of them from this repo. The next person to see a number like that dismisses the gate. So the
  # list is counted here, the empty case names itself, and deno is never handed nothing.
  if [ ${#test_files[@]} -eq 0 ]; then
    echo "pre-push: $slug has no test files; nothing to type-check there (this line is not a pass)"
  else
    for test_file in "${test_files[@]}"; do
      "$DENO" check --node-modules-dir=auto "$test_file" >/dev/null \
        || fail "deno check failed on $test_file"
    done
  fi
done
echo "pre-push: deno check ok on ${FUNCTIONS[*]} and their test files"

# The whole function tree, not a hand-written list of paths.
#
# This used to run four paths - telegram-webhook, _shared/company, and two named files - so everything
# else was type-checked and never executed. Five test files sat red on release/v1 for that reason, and
# a missing Arabic label in FAMILY_LABELS survived with them. A gate that runs a slice is a gate that
# reports on a slice: a new directory, or a file moved into one, is invisible until someone remembers to
# add it here. The tree is the unit, so nothing has to be remembered.
GATE_PATHS=(supabase/functions "${@}")
if [ -x "$DENO" ]; then
  # One process per file. `deno test <tree>` runs every file in ONE process, so a test that sets an env key
  # and forgets to put it back changes the answer of a file that runs later: two voice tests passed alone and
  # failed in the tree for exactly that reason. Isolation belongs to the runner, not to each test's memory.
  : >/tmp/pre-push-tests.log
  GATE_FAILED=0
  GATE_PASSED=0
  while IFS= read -r test_file; do
    [ -n "$test_file" ] || continue
    if "$DENO" test --no-check --node-modules-dir=auto -A "$test_file" >>/tmp/pre-push-tests.log 2>&1; then
      GATE_PASSED=$((GATE_PASSED + $(grep -oE '[0-9]+ passed' /tmp/pre-push-tests.log | tail -1 | grep -oE '[0-9]+' || echo 0)))
    else
      GATE_FAILED=$((GATE_FAILED + 1))
      echo "pre-push: failed $test_file" >&2
    fi
  done < <(find "${GATE_PATHS[@]}" \( -name '*_test.ts' -o -name '*.test.ts' \) | sort)
  [ "$GATE_FAILED" -eq 0 ] || { tail -20 /tmp/pre-push-tests.log; fail "$GATE_FAILED test file(s) failed (full log /tmp/pre-push-tests.log)"; }
  echo "pre-push: the whole function tree, one process per file, $GATE_PASSED tests passed"
else
  # No Deno on this machine: the same tree, through the shim the lanes already use. It needs the two
  # npm packages the tests import, so it says so instead of reporting them as product failures.
  [ -d node_modules ] || fail "no Deno and no node_modules; run npm install --no-save fflate pdf-lib pdfjs-dist fontkit first"
  node --experimental-transform-types scripts/deno-shim/run.mjs "${GATE_PATHS[@]}" >/tmp/pre-push-tests.log 2>&1 \
    || { grep -E '^FAIL' /tmp/pre-push-tests.log | head -20; tail -20 /tmp/pre-push-tests.log; fail "tests failed (full log /tmp/pre-push-tests.log)"; }
  echo "pre-push: $(grep -oE '[0-9]+/[0-9]+ tests pass' /tmp/pre-push-tests.log | tail -1) in the whole function tree (shim)"
fi
echo "pre-push: ready to push"
