#!/bin/sh
# Read what is deployed from the log, in the repo, before the gate compares against it.
#
# Measured 20 Dec: .git/deploy-shas.txt was written on 19 Dec at 19:57 and still named ai-router at
# 1c37ded9 while cbad816b was serving, so step 1 compared against a truth twelve hours old and would have
# passed a change that reverts newer live work. A guard that passes the thing it exists to catch is worse
# than no guard, because it makes the person running it feel covered.
#
# The file is written into the repo's git dir, so this runs in the repo and not in the extracted tree the
# gate's other steps stand in.
#
# Usage: refresh-deployed-shas.sh <repo-dir>
# Exit 1: no token, or the log could not be read - a refusal, because a stale file is the failure.
set -eu
repo="${1:?usage: refresh-deployed-shas.sh <repo-dir>}"
[ -d "$repo" ] || { echo "refresh-deployed-shas: no such directory: $repo"; exit 1; }
cd "$repo"
tok="${SUPABASE_ACCESS_TOKEN:-}"
if [ -z "$tok" ] && [ -n "${SUPABASE_ACCESS_TOKEN_FILE:-}" ] && [ -f "${SUPABASE_ACCESS_TOKEN_FILE:-}" ]; then
  tok="$(cat "$SUPABASE_ACCESS_TOKEN_FILE")"
fi
if [ -z "$tok" ]; then
  echo "no SUPABASE_ACCESS_TOKEN and no SUPABASE_ACCESS_TOKEN_FILE, so what is deployed cannot be read from the log"
  echo "the live-tip step would compare a cache of unknown age - refusing rather than passing blind"
  exit 1
fi
SUPABASE_ACCESS_TOKEN="$tok" SUPABASE_PROJECT_REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}" \
  bash "$repo/scripts/deployed-shas.sh"
