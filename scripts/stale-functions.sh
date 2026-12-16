#!/usr/bin/env bash
# Which deployed functions are serving code older than the shared code they import.
#
# Tonight's incident was NOT a stale deploy: site-chat v52 was built from the tip at the moment it was
# deployed, and the citation fix landed three minutes later. Nothing was deploying site-chat then, so no
# deploy-time check on the deploying function could have caught it. This is the check that runs on the
# other side: for every function whose deployed rev is written down, print the commits since that rev
# that touched its own directory or _shared.
#
# The `_shared` half is coarse - it does not know which shared files a function actually imports, so it
# over-warns. The import-graph version is the next step, not this one. Exit 1 when anything is stale, so
# it can be run after a change and read as a fact rather than an opinion.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
tip="${DEPLOY_TIP:-origin/release/v1}"
tip_sha="$(git rev-parse --verify -q "$tip" 2>/dev/null)"
if [ -z "$tip_sha" ]; then
  echo "cannot resolve the tip ($tip): staleness NOT checked" >&2
  exit 2
fi
dir="$(git rev-parse --absolute-git-dir)/deploy"
if [ ! -d "$dir" ]; then
  echo "no deploy records in $dir: nothing to check (records start at the first deploy after this script)" >&2
  exit 0
fi
stale=0
for record in "$dir"/*.txt; do
  [ -e "$record" ] || continue
  fn="$(basename "$record" .txt)"
  rev="$(cut -d' ' -f1 "$record")"
  if ! git cat-file -e "$rev^{commit}" 2>/dev/null; then
    echo "$fn: deployed rev $rev is not in this clone - cannot check it" >&2
    continue
  fi
  behind="$(git log --oneline "$rev".."$tip_sha" -- "supabase/functions/$fn" "supabase/functions/_shared" 2>/dev/null)"
  if [ -n "$behind" ]; then
    stale=$((stale + 1))
    echo "STALE $fn (deployed from ${rev:0:8}):"
    printf '%s\n' "$behind" | head -5 | sed 's/^/    /'
  fi
done
[ "$stale" -eq 0 ] && echo "every recorded function is current against $tip"
exit $([ "$stale" -eq 0 ] && echo 0 || echo 1)
