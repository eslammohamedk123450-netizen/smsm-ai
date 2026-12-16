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
cd "$(dirname "$0")/.." || exit 1

fn="${1:?usage: deploy-functions.sh <function-name> [--rev <rev>]}"
shift || true
rev="HEAD"
if [ "${1:-}" = "--rev" ]; then rev="${2:?--rev needs a revision}"; fi

sha="$(git rev-parse "$rev")"
short="$(git rev-parse --short "$sha")"
record="$(git rev-parse --absolute-git-dir)/gate/${short}.txt"

if [ ! -f "$record" ]; then
  echo "refusing to deploy $fn: no gate record for $short." >&2
  echo "run: scripts/gate.sh --rev $short" >&2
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

# ON ORIGIN, OR NOT AT ALL. On 16 Dec the attribution commit 61fa7673 was deployed at 08:41 and
# reported as live while it existed only in the deployer's worktree: the push had never been run, so
# for seven minutes production ran code nobody could check out, and every claim resting on that sha
# was unverifiable. Neither guard above could catch it - the gate runs on a local commit, and HEAD
# equalled the rev the whole time. This refuses rather than warns: "not on origin" is the state in
# which nothing else in the ledger can be trusted, and a warning in a scroll of output would not have
# stopped it.
#
# It answers the real question - is this commit in ANY remote branch - not the cheap one: matching the
# sha against the tips would refuse a good commit that sits behind a tip, which is what every merge
# produces. So the heads are fetched into the remote-tracking refs and `git branch -r --contains` is
# asked. A caller with no read access to origin is refused too, with its own message: "could not
# check" and "checked and fine" must never look alike.
if ! GIT_TERMINAL_PROMPT=0 git fetch --quiet origin '+refs/heads/*:refs/remotes/origin/*' 2>/dev/null; then
  echo "refusing to deploy $fn: cannot read origin, so ${short} was not checked against it." >&2
  echo "  a deploy whose commit is in no remote branch cannot be checked out by anyone else." >&2
  echo "  give this command read access to origin (git credentials in the environment) and retry." >&2
  exit 1
fi
if [ -z "$(git branch -r --contains "$sha" 2>/dev/null | head -1)" ]; then
  echo "refusing to deploy $fn: ${short} is not on origin - no remote branch contains it." >&2
  echo "  push it first: git push origin ${sha}:refs/heads/<branch>" >&2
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

expected_steps="${GATE_STEPS:-6}"
if ! grep -qx "GATE PASSED $sha tree=$tree .* steps=$expected_steps" "$record"; then
  echo "refusing to deploy $fn: $record is not a green gate for $sha ($tree)." >&2
  echo "  it says: $(cat "$record" 2>/dev/null || echo '<unreadable>')" >&2
  echo "  a record this wrapper accepts looks like: GATE PASSED $sha tree=$tree <iso time> steps=$expected_steps" >&2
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
if $cli functions deploy "$fn" --project-ref "$project" --yes --use-api; then
  mkdir -p "$(git rev-parse --absolute-git-dir)/deploy"
  printf '%s %s\n' "$sha" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$(git rev-parse --absolute-git-dir)/deploy/$fn.txt"
  exit 0
fi
exit 1
