#!/usr/bin/env bash
# The ledger row, written by the deploy itself.
#
# Owner's finding, 21 Dec: 28 publishes and 24 rows. Four went out with no row, all of them because the
# row was written by hand after the deploy while something else was being diagnosed. The ledger is the
# only rollback point there is, so the row is written by the path that publishes - the same way the gate
# record is. A row that cannot be written is said out loud; it does not pass for a row.
#
# usage: deploy-row.sh <slug> <sha> <lane> <note> [corrects_version]
set -uo pipefail

slug=${1:-}
sha=${2:-}
lane=${3:-$slug}
note=${4:-}
corrects=${5:-}
project=${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}
# Two permissions again: reading what the function serves needs the functions token, writing the row
# needs the database one. A single token answers 403 on the other half.
fntoken=${SUPABASE_ACCESS_TOKEN:-}
token=${SUPABASE_DB_TOKEN:-${SUPABASE_MANAGEMENT_TOKEN:-}}
api=${SUPABASE_URL:-https://razvryvazmqvvqkzetuo.supabase.co}

if [ -z "$slug" ] || [ -z "$sha" ]; then
  echo "deploy-row: slug and sha are required" >&2
  exit 2
fi
if [ -z "$token" ]; then
  echo "deploy-row: no database token (SUPABASE_DB_TOKEN), so no row was written" >&2
  exit 2
fi

# What is actually serving, read from the function itself: the version and the bytes. A row that says a
# version nobody measured is the row this script exists to stop writing.
served=$(curl -s "https://api.supabase.com/v1/projects/$project/functions/$slug" -H "Authorization: Bearer ${fntoken:-$token}")
version=$(printf '%s' "$served" | sed -n 's/.*"version":\([0-9]*\).*/\1/p')
ezbr=$(printf '%s' "$served" | sed -n 's/.*"ezbr_sha256":"\([a-f0-9]*\)".*/\1/p')
if [ -z "$version" ] || [ -z "$ezbr" ]; then
  echo "deploy-row: could not read the served version or bytes for $slug; no row written" >&2
  exit 1
fi

read -r next prev < <(curl -s "https://api.supabase.com/v1/projects/$project/database/query" -H "Authorization: Bearer $token" \
  -H "Content-Type: application/json" \
  -d "{\"query\":\"select coalesce(max(id),0) as id, coalesce(max(version),0) as v from deploy_log where slug='$slug'\"}" \
  | sed -n 's/.*"id":\([0-9]*\).*"v":\([0-9]*\).*/\1 \2/p' | tr -d '[]{}"')
next=$(( ${next:-0} + 1 ))
# A deploy that changed nothing does not make a new version, and a row for it would be a row about
# nothing. Measured 21 Dec: a scripts-only commit deployed, the CLI said Deployed, and the function
# still served the same version and the same bytes.
latest=$(curl -s "https://api.supabase.com/v1/projects/$project/database/query" -H "Authorization: Bearer $token" \
  -H "Content-Type: application/json" \
  -d "{\"query\":\"select version, ezbr_sha256 from deploy_log where slug='$slug' order by id desc limit 1\"}" \
  | sed -n 's/.*"version":\([0-9]*\).*"ezbr_sha256":"\([a-f0-9]*\)".*/\1 \2/p')
if [ "${latest:-}" = "$version $ezbr" ]; then
  echo "deploy-row: no new version ($slug is still v$version, same bytes); no row written"
  exit 0
fi
esc() { printf '%s' "$1" | sed "s/'/''/g"; }
# The rollback point is the row before this one: the version that was serving until now.
corrects_sql="null"
[ -z "$corrects" ] && [ -n "${prev:-}" ] && [ "${prev:-0}" -gt 0 ] && corrects="$prev"
[ -n "$corrects" ] && corrects_sql="$corrects"
sql="insert into deploy_log (id, slug, sha, version, lane, note, deployed_at, corrects_version, ezbr_sha256) values ($next, '$(esc "$slug")', '$(esc "$sha")', $version, '$(esc "$lane")', '$(esc "$note")', now(), $corrects_sql, '$ezbr') returning id"
body=$(python3 -c 'import json,sys; print(json.dumps({"query": sys.argv[1]}))' "$sql" 2>/dev/null || printf '{"query":%s}' "$(printf '%s' "$sql" | python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()))')")
result=$(curl -s "https://api.supabase.com/v1/projects/$project/database/query" -H "Authorization: Bearer $token" -H "Content-Type: application/json" -d "$body")
case "$result" in
  *"\"id\""*) echo "deploy-row: row written for $slug v$version ($sha), bytes $ezbr"; exit 0 ;;
  *) echo "deploy-row: the row was NOT written: $result" >&2; exit 1 ;;
esac
