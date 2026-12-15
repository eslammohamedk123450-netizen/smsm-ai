#!/usr/bin/env bash
# The gate, as one command.
#
# On 16 Dec 2026 the deploy lane published thirteen deploys running one of the six steps below, by
# hand, and did not know the other five existed. The step it skipped - the model policy check - was
# red on the tree the whole time. A person cannot be their own gate: the thing you skip is always the
# thing you did not know about. So the six steps the workflow runs on a tree that would ship are here,
# in the same order, with one verdict at the end and a stop at the first red.
#
# It checks the working tree it is run in. Run it before every publish, and quote its verdict.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
failures=0
step() {
  local name="$1"; shift
  printf '== %s ... ' "$name"
  local out
  if out="$("$@" 2>&1)"; then
    printf 'PASS\n'
  else
    printf 'FAIL\n'
    printf '%s\n' "$out" | tail -25
    failures=$((failures + 1))
    printf '\n== gate FAILED at: %s\n' "$name"
    exit 1
  fi
}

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

step "no rollback file in migrations" rollback_check
step "model policy (no provider id in code)" node scripts/check-model-policy.mjs
step "one bar, one sheet" node scripts/check-solina-nav.mjs
step "skill gate is fresh" deno run --allow-env --allow-net --allow-read --node-modules-dir=auto supabase/functions/ai-router/skills/skills_verify.ts
step "the gate file survives an independent read" deno test -A --node-modules-dir=auto supabase/functions/ai-router/skills/verify/gate_integrity_test.ts
step "every test under supabase/functions" deno test -A --node-modules-dir=auto supabase/functions/

printf '\n== gate PASSED: all 6 steps green on %s\n' "$(git rev-parse --short HEAD 2>/dev/null || echo 'no git')"
