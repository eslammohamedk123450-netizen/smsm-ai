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
if ! grep -qx "GATE PASSED $sha .*" "$record"; then
  echo "refusing to deploy $fn: $record is not a green gate for $sha." >&2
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

echo "gate: $(cat "$record")"
echo "deploying $fn from $short to $project"
# The bare name `supabase` resolves to this repository's supabase/ directory when the shell looks in
# the working directory first, which is how the first run of this wrapper died with "Is a directory"
# instead of deploying. The documented path uses npx unless a binary is named explicitly; the record
# check above is untouched, so this is a repair of the invocation, not a loosening of the door.
if [ -n "${SUPABASE_BIN:-}" ]; then
  exec "$SUPABASE_BIN" functions deploy "$fn" --project-ref "$project"
fi
exec npx -y supabase@latest functions deploy "$fn" --project-ref "$project" --no-verify-jwt --yes --use-api
