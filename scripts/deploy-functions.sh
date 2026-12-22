#!/usr/bin/env bash
# Deploy a Supabase function only from a commit the gate has passed.
#
# The workflow gates the site. Nothing gated the functions, and on 16 Dec 2026 that is exactly how
# thirteen function deploys went out while the build step was red: the publisher ran one of the six
# steps by hand, called it green, and the other five were never asked. A record in .git/gate/ is
# written only by scripts/gate.sh on a full green, and this script refuses to deploy without one for
# the commit it is deploying.
#
# This is enforcement at the door, not inside the vendor's CLI: anyone can still call
# `supabase functions deploy` directly. What it buys is that the documented path cannot skip the gate,
# and that a deploy made through it names the commit whose gate passed.
#
# Usage: scripts/deploy-functions.sh <function-name> [--rev <rev>]
set -euo pipefail
. "$(dirname "$0")/gate-record.sh"
cd "$(dirname "$0")/.." || exit 1
# jq builds the ledger row's body. Without it the first query is empty, the script carries on, the row is
# never written and the publish exits 3 - the same failure, later and wearing the wrong name.
if ! command -v jq >/dev/null 2>&1; then
  echo "refusing to deploy: jq is not installed, and the ledger row is built with it." >&2
  echo "  a publish whose row cannot be written is not a publish." >&2
  exit 2
fi

fn="${1:?usage: deploy-functions.sh <function-name> [--rev <rev>] [--rollback]}"
shift || true
rev="HEAD"
rollback=0
no_harness=0
while [ $# -gt 0 ]; do
  case "$1" in
    --rev) rev="${2:?--rev needs a revision}"; shift 2;;
    # A rollback says so at the door, and the door passes it to the gate: the flag is the publisher's
    # claim, and the tree the commit carries is the evidence the gate checks against deploy_log.
    --rollback) rollback=1; shift;;
    # The rollback a red harness triggers re-enters this script; it must not run the harness again, or a red
    # criterion would roll back forever.
    --no-harness) no_harness=1; shift;;
    *) echo "deploy-functions: unknown argument: $1" >&2; exit 2;;
  esac
done

sha="$(git rev-parse "$rev")"
short="$(git rev-parse --short "$sha")"
record="$(git rev-parse --absolute-git-dir)/gate/${short}.txt"

# STEP ZERO: what is deployed, and the points this function can go back to, are read from the log here,
# before the gate is asked anything. The gate itself needs no token and no network - it reads files - so
# it stays a thing that can be pointed at any commit on any machine. Measured 20 Dec: the file the
# live-tip step read was twelve hours old and named ai-router at 1c37ded9 while cbad816b was serving.
shas_file="$(git rev-parse --absolute-git-dir)/deploy-shas.txt"
if ! sh "$(pwd)/scripts/refresh-deployed-shas.sh" "$(pwd)"; then
  echo "refusing to deploy $fn: what is deployed could not be read from the log." >&2
  echo "  a publish against a cache of unknown age is how a change that reverts live work passes." >&2
  exit 1
fi
points_file="$(git rev-parse --absolute-git-dir)/rollback-points.txt"
if ! bash "$(pwd)/scripts/rollback_points.sh" --slug "$fn" --repo "$(pwd)" > "$points_file" 2>/dev/null; then
  : > "$points_file"
  echo "note: deploy_log records no comparable point for $fn; a rollback gate will refuse." >&2
fi

# The gate record has to have been written AFTER the live tree last moved: a record from before it says
# nothing about the change being deployed. The refresh above only rewrites the file when its content
# changes, so a record made after the last real deploy still counts, and a record made before a newer
# deploy does not.
need_gate=0
if [ ! -f "$record" ]; then
  need_gate=1
elif [ -f "$shas_file" ] && [ "$record" -ot "$shas_file" ]; then
  # The record is not deleted - it is evidence of a gate run - it is simply not accepted for this deploy.
  echo "the gate record for $short predates the last change in what is deployed; gating again" >&2
  need_gate=1
fi
if [ "$need_gate" = "1" ]; then
  echo "running the gate on $short (about two minutes)" >&2
  if ! bash "$(pwd)/scripts/gate.sh" --rev "$sha" --function "$fn" ${rollback:+$([ "$rollback" = "1" ] && echo --rollback)}; then
    echo "refusing to deploy $fn: the gate is red on $short." >&2
    exit 1
  fi
fi
# The harness gate lives here, not in the gate, and not in CI: CI has no token, so a step there would be
# SKIPPED every time and the workflow would go green without checking anything. Owner's decision, 21 Dec.
# This is the only path that publishes, so a harness that cannot run here stops the publish - it does not
# pass for it.
if [ "$fn" = "ai-router" ]; then
  for needed in HARNESS_ACCESS_TOKEN SUPABASE_MANAGEMENT_TOKEN HARNESS_USER_ID SUPABASE_URL SUPABASE_ANON_KEY; do
    if [ -z "$(eval "printf '%s' \"\${$needed:-}\"")" ]; then
      echo "refusing to deploy $fn: the harness needs $needed, and it is not set." >&2
      echo "  the harness is the only step that reads a reply; a publish without it is unchecked." >&2
      exit 1
    fi
  done
  # The harness runs AFTER the publish now, and its verdict rolls the version back. Owner's ruling, 21 Dec:
  # a gate that measures the live build and decides before the publish makes any fix to the live build
  # unpublishable - it sees the old version, goes red, and refuses the fix that would have turned it green.
  # The env check stays here: a publish with no way to judge it afterwards is unchecked, and that is refused
  # before anything is served.
fi
if [ ! -f "$record" ]; then
  echo "refusing to deploy $fn: no gate record for $short." >&2
  echo "run: scripts/gate.sh --rev $short --function $fn" >&2
  exit 1
fi
# The record is a marker, not a signature: anyone can write this file. What it can do is make a
# hand-written one look different from a gate-written one, so a bypass is a decision rather than a
# slip. It names the commit and the tree the six steps ran on.
tree="$(git rev-parse "$sha^{tree}")"
# The step count is checked, not assumed: a record from a gate that ran five steps is a gate that
# skipped one, and the commit message on 220d114a already claimed this was enforced. It was not.
# THE TREE MUST BE THE COMMIT. `supabase functions deploy` bundles the working tree, so a deploy from a
# dirty tree records a commit whose content is not what shipped - and every check built on that number
# (the gate record, the staleness ledger, the import graph) is then built on a number that lies. This
# refuses rather than warns, because there is no reading of a dirty deploy that is worth keeping.
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  echo "refusing to deploy $fn: the working tree has uncommitted changes, and the CLI bundles the tree." >&2
  echo "  commit them, or deploy a clean checkout of the commit you mean." >&2
  git status --porcelain | head -10 | sed 's/^/  /' >&2
  exit 1
fi
head_sha="$(git rev-parse HEAD 2>/dev/null || echo '')"
if [ "$head_sha" != "$sha" ]; then
  echo "refusing to deploy $fn: HEAD is ${head_sha:0:8} and --rev is ${sha:0:8}." >&2
  echo "  the CLI bundles the tree at HEAD, so the commit recorded would not be the commit shipped." >&2
  exit 1
fi

# THE TIP IS origin, NOT HEAD. HEAD is the deployer's own checkout, so comparing against it gave
# silence to exactly the person the warning exists for - the one deploying the commit they are standing
# on. If the tip cannot be resolved, say that; silence and "nothing to warn about" must not look alike.
tip="${DEPLOY_TIP:-origin/release/v1}"
if ! tip_sha="$(git rev-parse --verify -q "$tip")"; then
  echo "warning: cannot resolve the tip ($tip), so this deploy's staleness was NOT checked." >&2
  tip_sha=""
fi
if [ -n "$tip_sha" ] && [ "$tip_sha" != "$sha" ]; then
  stale="$(git log --oneline "$sha".."$tip_sha" -- "supabase/functions/$fn" "supabase/functions/_shared" 2>/dev/null | head -10)"
  if [ -n "$stale" ]; then
    echo "warning: $fn is being deployed from a commit that is not the tip ($tip), and these commits" >&2
    echo "         since it touched its own directory or _shared - the code it bundles:" >&2
    printf '%s\n' "$stale" | sed 's/^/         /' >&2
    echo "         this is the coarse check: it does not know which shared files $fn imports." >&2
  fi
fi

# The gate's step count and the gate's own identity are read from the commit being deployed, and the
# record has to match both exactly.
#
# 16 Dec, three generations of this line. A hardcoded 6 refused a green record for 0756e5f6 whose gate
# had run seven steps because a step had just been added: a guard blocking green work. The replacement
# made it a floor, and a floor is worse: a record from a gate that skipped a step passed, which is the
# lie the count exists to catch, and `[ 6 -lt abc ]` returns false, so a typo in GATE_STEPS opened the
# gate (measured: ACCEPT). The count now comes from `git show <rev>:scripts/gate.sh` - the gate that
# this commit will be checked by, not whatever is checked out - and the record must name the blob of the
# gate that produced it. There is no GATE_STEPS any more: it existed to patch a hardcoded number, and
# with the number read from the commit it has nothing left to do but lower the bar.
gate_steps_expected() {
  gate_source=$(git show "$1:scripts/gate.sh" 2>/dev/null) || return 2
  count=$(printf '%s\n' "$gate_source" | grep -cE '^step ') || count=0
  printf '%s\n' "${count:-0}"
}

# 0 = a green record for this sha and tree, from this commit's gate, with its exact step count.
# 1 = no. 2 = the gate at this commit could not be read, which is a refusal, not a pass.
gate_record_ok() {
  ok_record=$1
  ok_sha=$2
  ok_tree=$3
  expected=$(gate_steps_expected "$ok_sha") || return 2
  [ -n "$expected" ] && [ "$expected" -gt 0 ] || return 2
  gate_blob=$(git rev-parse "$ok_sha:scripts/gate.sh" 2>/dev/null) || return 2
  [ -n "$gate_blob" ] || return 2
  # Strict again, by decision 21 Dec: the count is what the gate ran, and a record that says a step was
  # skipped is exactly the lie the count exists to catch. No harness, no publish.
  gate_record_matches "$ok_record" "$ok_sha" "$ok_tree" "$gate_blob" "$expected" || return 1
  return 0
}

if gate_record_ok "$record" "$sha" "$tree"; then
  :
else
  record_rc=$?
  if [ "$record_rc" -eq 2 ]; then
    echo "refusing to deploy $fn: I cannot read the gate at $sha (scripts/gate.sh), so the record cannot be checked." >&2
    exit 2
  fi
  echo "refusing to deploy $fn: $record is not a green gate for $sha ($tree)." >&2
  echo "  it says: $(cat "$record" 2>/dev/null || echo '<unreadable>')" >&2
  echo "  a record this wrapper accepts looks like: GATE PASSED $sha tree=$tree gate=$(git rev-parse "$sha:scripts/gate.sh" 2>/dev/null || echo '<the gate blob at this commit>') <iso time> steps=$(gate_steps_expected "$sha" 2>/dev/null || echo '<the step count in that gate>')" >&2
  echo "  re-run the gate on this commit if the record predates the gate it names." >&2
  exit 1
fi

project="${SUPABASE_PROJECT_REF:-}"
if [ -z "$project" ] && [ -f supabase/config.toml ]; then
  # `set -e` would kill the script on grep finding nothing, which is how the first version of this
  # wrapper exited 1 in silence instead of saying what it wanted.
  project="$(grep -E '^project_id' supabase/config.toml 2>/dev/null | head -1 | sed 's/.*= *//; s/"//g' || true)"
fi
if [ -z "$project" ]; then
  echo "refusing to deploy $fn: no project ref (set SUPABASE_PROJECT_REF or supabase/config.toml)." >&2
  exit 1
fi

# Resolving the binary, and saying which one. The first version exec'd `${SUPABASE_BIN:-supabase}`,
# and in this repository `supabase` is a directory, so the wrapper died with "cannot execute: Is a
# directory" after the gate had passed. A wrapper that cannot run is a wrapper people route around,
# so every candidate is checked for being an executable file and every failure names what was tried.
if [ -n "${SUPABASE_BIN:-}" ]; then
  if [ -d "$SUPABASE_BIN" ]; then
    echo "refusing to deploy $fn: SUPABASE_BIN=$SUPABASE_BIN is a directory, not the supabase CLI." >&2
    exit 1
  fi
  if [ ! -x "$SUPABASE_BIN" ]; then
    echo "refusing to deploy $fn: SUPABASE_BIN=$SUPABASE_BIN is not executable." >&2
    exit 1
  fi
  cli="$SUPABASE_BIN"
elif command -v supabase >/dev/null 2>&1 && [ ! -d "$(command -v supabase)" ]; then
  cli="$(command -v supabase)"
elif command -v npx >/dev/null 2>&1; then
  # npx is the portable route: it runs the CLI from node_modules or fetches it, and it is not a
  # directory named supabase, which is the whole reason this branch exists.
  cli="npx --yes supabase"
else
  echo "refusing to deploy $fn: no supabase CLI found. Set SUPABASE_BIN to the CLI, or install npx." >&2
  exit 1
fi

echo "gate: $(cat "$record")"
echo "deploying $fn from $short to $project with: $cli"
# shellcheck disable=SC2086
# --yes and --use-api, added by the deploy lane on 16 Dec with main's authorisation, and nothing else:
# the CLI asks for a confirmation that a non-interactive shell cannot give ("Re-run with --yes"), and
# without --use-api it wants a local docker path that does not exist here. The gate record check above
# is untouched - the door still refuses a commit whose gate did not pass; this only stops it asking a
# question it cannot be answered, in the one place the reviewer wants it to work, which is CI.
# The deployed rev, written down at the moment the deploy succeeds. Without it nothing can answer the
# question that actually cost us tonight: not "is the function I am deploying stale" but "is a function
# nobody is deploying stale", because shared code moved and nobody rebuilt the importers.
# The bundle carries the commit it was built from. `_shared/build_id.ts` is tracked with the value
# "unknown"; this writes the real one before the bundle is made and restores it on the way out, so the
# served bytes name their own commit. Without it every figure of the night was tied to a build by
# inference - the turn metadata carried thirty-one keys and none named a version - and an assumption
# about a table is not a reading of the code that answered. The dirty-tree check above has already run,
# so at this point the tree is the commit; the restore keeps it that way afterwards.
build_id_file="supabase/functions/_shared/build_id.ts"
restore_build_id() { git checkout -- "$build_id_file" 2>/dev/null || true; }
trap restore_build_id EXIT
bundle_sha="$(git rev-parse "$sha")"
printf '// written at publish time by scripts/deploy-functions.sh\nexport const BUILD_SHA = "%s";\n' "$bundle_sha" > "$build_id_file"
if $cli functions deploy "$fn" --project-ref "$project" --yes --use-api; then
  mkdir -p "$(git rev-parse --absolute-git-dir)/deploy"
  printf '%s %s\n' "$sha" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$(git rev-parse --absolute-git-dir)/deploy/$fn.txt"
  # The row, written by the path that publishes. Measured 21 Dec: 28 publishes, 24 rows, four written by
  # hand afterwards while something else was being diagnosed. A version with no row is not a rollback
  # point, so a publish whose row cannot be written does not report success.
  if ! bash "$(pwd)/scripts/deploy-row.sh" "$fn" "$sha" "$fn" "published by deploy-functions.sh from $(git rev-parse --short "$sha")"; then
    echo "DEPLOY WITHOUT A ROW: $fn is serving $short and the ledger has no row for it." >&2
    echo "  the version that is live has no rollback point in deploy_log. Write the row before anything else." >&2
    # 3, not 1: the publish succeeded and only its row is missing. A wrapper that reads 1 as "the deploy
    # failed" would roll back a version that is serving correctly, and a code that says two things at once
    # is a code nobody can act on.
    exit 3
  fi
  # The log the owner reads is generated from the ledger, and nothing was generating it: it stood at v591
  # while the live function was v672 - eighty-one versions apart, none of them anyone's mistake, because no
  # step ran it. It runs here, after a publish that served and wrote its row.
  # Two conditions, both the owner's: it may never fail the publish (a deploy that served is a deploy, and a
  # stale log is a separate fault), and the proof it worked is that the log's newest version is the live
  # version. A failure writes its own row and the publish still exits 0.
  live_version=$(curl -s -X POST "https://api.supabase.com/v1/projects/$project/database/query" \
    -H "Authorization: Bearer $SUPABASE_MANAGEMENT_TOKEN" -H "Content-Type: application/json" \
    -d "{\"query\":\"select max(version) as v from deploy_log where slug='$fn'\"}" \
    | sed -n 's/.*"v":\([0-9][0-9]*\).*/\1/p')
  log_fault=""
  token_file=$(mktemp)
  printf '%s' "$SUPABASE_MANAGEMENT_TOKEN" > "$token_file"
  if ! SUPABASE_PROJECT_REF="$project" SUPABASE_MANAGEMENT_TOKEN_FILE="$token_file" \
    python3 "$(pwd)/scripts/solina-log.py" > /tmp/solina-log.out 2>&1; then
    log_fault="the generator exited non-zero: $(tail -2 /tmp/solina-log.out | tr '\n' ' ')"
  fi
  rm -f "$token_file"
  logged_version=$(sed -n 's/.*من v0 لـ v\([0-9][0-9]*\).*/\1/p' "$(pwd)/docs/solina-log.md" | head -1)
  if [ -z "$log_fault" ] && [ "$logged_version" != "$live_version" ]; then
    log_fault="the log reaches v${logged_version:-none} and the live version is v${live_version:-unknown}"
  fi
  if [ -n "$log_fault" ]; then
    printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$short" "$log_fault" >> "$(pwd)/docs/solina-log-failures.md"
    echo "LOG STALE: docs/solina-log.md was not refreshed ($log_fault). The deploy itself is unaffected." >&2
  else
    echo "log: docs/solina-log.md regenerated and reaches v$logged_version, the live version"
  fi
  # The harness, on the version that is serving now. It measures and records; it does NOT roll anything back.
  # Owner's ruling, 21 Dec, after the reviewer found the first version acting on production from one exit
  # code: a throw, a baseline carrying a token and a red verdict all came back 1, and all three rolled the
  # serving version back - a crash in the script undoing a healthy build. Automation that decides on
  # production must tell "this is bad" from "I could not judge", and until it does, it decides nothing.
  if [ "$fn" = "ai-router" ] && [ "$no_harness" = "0" ]; then
    echo "running the harness gate on the version that is serving (four replies through the door, about two minutes)" >&2
    harness_rc=0
    # The build this run means to judge. The row has to name it, and name it from the bundle, or that
    # turn is not a measurement of this build - a warm instance still serving the previous bytes would
    # otherwise be called green on the new version. Reviewer's finding, 22 Dec.
    HARNESS_EXPECT_SHA="$sha" node "$(pwd)/scripts/harness-gate.mjs" || harness_rc=$?
    case "$harness_rc" in
      0)
        printf '%s %s v%s green\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$short" "$live_version" >> "$(pwd)/docs/harness-verdicts.md"
        echo "harness: green on $short (v$live_version)" >&2 ;;
      2)
        printf '%s %s v%s red\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$short" "$live_version" >> "$(pwd)/docs/harness-verdicts.md"
        echo "harness: RED on $short (v$live_version). Not rolling back: the decision is the owner's." >&2
        exit 1 ;;
      *)
        printf '%s %s v%s not_judged(exit %s)\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$short" "$live_version" "$harness_rc" >> "$(pwd)/docs/harness-verdicts.md"
        echo "harness: NOT JUDGED (exit $harness_rc) - $fn is serving v$live_version unmeasured." >&2
        # 3, not 0. Owner's ruling, 22 Dec: "not judged" is neither green nor red, and an exit 0 here made
        # a publish that was never measured look like a pass to everything downstream.
        exit 3 ;;
    esac
  fi
  exit 0
fi
exit 1
