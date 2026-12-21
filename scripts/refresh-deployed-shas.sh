#!/bin/sh
# Read what is deployed from the log, in the repo, before the gate compares against it.
#
# Measured 20 Dec: .git/deploy-shas.txt was written on 19 Dec at 19:57 and still named ai-router at
# 1c37ded9 while cbad816b was serving, so the live-tip step compared against a truth twelve hours old and
# would have passed a change that reverts newer live work. A guard that passes the thing it exists to
# catch is worse than no guard, because it makes the person running it feel covered.
#
# This is the publish's step zero, not a gate step: the gate reads files and holds no token, so it can be
# pointed at any commit on any machine. scripts/deploy-functions.sh calls this before it asks the gate
# anything.
#
# The file is only replaced when its content changes, so its mtime is the moment what is deployed last
# moved. That is what lets the deploy door ask "was the gate run after the live tree last changed?" and
# get an answer that means something.
#
# Usage: refresh-deployed-shas.sh <repo-dir> [--from-json FILE]
# Exit 1: no token, or the log could not be read - a refusal, because a stale file is the failure.
set -eu
repo="${1:?usage: refresh-deployed-shas.sh <repo-dir> [--from-json FILE]}"
shift || true
[ -d "$repo" ] || { echo "refresh-deployed-shas: no such directory: $repo"; exit 1; }
cd "$repo"

from_json=0
for arg in "$@"; do
  case "$arg" in --from-json*) from_json=1;; esac
done

if [ "$from_json" = "0" ]; then
  # Two tokens, two permissions: the CLI needs edge_functions_write and the database needs its own.
  # Measured 21 Dec - a personal access token that reads the database answers 403 on deploy, and the
  # functions token answers 403 on the query. The deploy path takes both.
  tok="${SUPABASE_DB_TOKEN:-${SUPABASE_ACCESS_TOKEN:-}}"
  if [ -z "$tok" ] && [ -n "${SUPABASE_ACCESS_TOKEN_FILE:-}" ] && [ -f "${SUPABASE_ACCESS_TOKEN_FILE:-}" ]; then
    tok="$(cat "$SUPABASE_ACCESS_TOKEN_FILE")"
  fi
  if [ -z "$tok" ]; then
    echo "no SUPABASE_ACCESS_TOKEN and no SUPABASE_ACCESS_TOKEN_FILE, so what is deployed cannot be read"
    echo "the live-tip step would compare a cache of unknown age - refusing rather than passing blind"
    exit 1
  fi
  export SUPABASE_ACCESS_TOKEN="$tok"
fi
export SUPABASE_PROJECT_REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"

target="$(git rev-parse --absolute-git-dir)/deploy-shas.txt"
staged="$(mktemp)"
trap 'rm -f "$staged"' EXIT
if ! DEPLOYED_SHAS_FILE="$staged" bash "$repo/scripts/deployed-shas.sh" "$@" > /dev/null; then
  echo "refresh-deployed-shas: the log could not be read into a fresh file - the old one is left alone"
  exit 1
fi
if [ -f "$target" ] && cmp -s "$staged" "$target"; then
  echo "what is deployed has not changed since $target was last written ($(grep -c '^[^#]' "$target") function(s))"
  exit 0
fi
mv "$staged" "$target"
trap - EXIT
echo "wrote $target: $(grep -c '^[^#]' "$target") function(s), the live tree has moved"
