#!/usr/bin/env bash
# The ledger row, written by the deploy itself.
#
# Owner's finding, 21 Dec: 28 publishes and 24 rows. Four went out with no row, all of them because the
# row was written by hand after the deploy while something else was being diagnosed. The ledger is the
# only rollback point there is, so the row is written by the path that publishes - the same way the gate
# record is. A row that cannot be written is said out loud; it does not pass for a row.
#
# Two tokens, two permissions: reading what a function serves needs edge_functions_write, writing the row
# needs database access. Measured 21 Dec - each token answers 403 on the other half.
#
# usage: deploy-row.sh [--dry-run] <slug> <sha> <lane> <note>
#
# --dry-run builds the row and prints it without writing. Added 21 Dec after two test runs wrote two rows
# for one publish on the live table: a script that is tested against the ledger it guards is a script that
# edits the ledger while it is being checked.
set -uo pipefail

dry=0
if [ "${1:-}" = "--dry-run" ]; then dry=1; shift; fi
slug=${1:-}
sha=${2:-}
lane=${3:-$slug}
note=${4:-}
project=${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}
fntoken=${SUPABASE_ACCESS_TOKEN:-}
token=${SUPABASE_DB_TOKEN:-${SUPABASE_MANAGEMENT_TOKEN:-}}

if [ -z "$slug" ] || [ -z "$sha" ]; then
  echo "deploy-row: slug and sha are required" >&2
  exit 2
fi
if [ -z "$token" ]; then
  echo "deploy-row: no database token (SUPABASE_DB_TOKEN), so no row was written" >&2
  exit 2
fi

query() {
  curl -s "https://api.supabase.com/v1/projects/$project/database/query" \
    -H "Authorization: Bearer $token" -H "Content-Type: application/json" \
    -d "$(printf '%s' "$1" | jq -Rs '{query: .}')"
}

# What is actually serving, read from the function itself: the version and the bytes. A row that says a
# version nobody measured is the row this script exists to stop writing.
served=$(curl -s "https://api.supabase.com/v1/projects/$project/functions/$slug" -H "Authorization: Bearer ${fntoken:-$token}")
version=$(printf '%s' "$served" | sed -n 's/.*"version":\([0-9]*\).*/\1/p')
ezbr=$(printf '%s' "$served" | sed -n 's/.*"ezbr_sha256":"\([a-f0-9]*\)".*/\1/p')
if [ -z "$version" ] || [ -z "$ezbr" ]; then
  echo "deploy-row: could not read the served version or bytes for $slug; no row written" >&2
  exit 1
fi

# A deploy that changed nothing makes no new version, and a row for it would be a row about nothing.
# Measured 21 Dec: a scripts-only commit deployed, the CLI said Deployed, and the function still served
# the same version and the same bytes.
latest=$(query "select version, ezbr_sha256 from deploy_log where slug='$slug' order by id desc limit 1" \
  | jq -r '.[0] | "\(.version) \(.ezbr_sha256)"' 2>/dev/null)
if [ "${latest:-}" = "$version $ezbr" ]; then
  echo "deploy-row: no new version ($slug is still v$version, same bytes); no row written"
  exit 0
fi

# The rollback point is the version that was serving until now.
corrects=$(query "select coalesce(max(version),0) as v from deploy_log where slug='$slug'" | jq -r '.[0].v // 0' 2>/dev/null)
case "$corrects" in ''|*[!0-9]*) corrects=0;; esac
corrects_sql=null
[ "$corrects" -gt 0 ] && corrects_sql=$corrects

esc() { printf '%s' "$1" | sed "s/'/''/g"; }
# The dry run stops here, before anything that touches the table: the comment above says it prints and
# does not write, and a setval under it was a write.
if [ "$dry" = "1" ]; then
  echo "deploy-row --dry-run: would write slug=$slug sha=$sha version=$version corrects=$corrects_sql bytes=$ezbr note=$note"
  exit 0
fi

# The id comes from the sequence, never from max(id)+1: two publishes in the same second computed the
# same next id and one of them lost its row. The sequence is set to max(id) first, because rows written by
# hand carried explicit ids and left it behind.
query "select setval('deploy_log_id_seq', greatest((select coalesce(max(id),0) from deploy_log), 1)) as v" > /dev/null
# The row is `measured` because the writer measured: this line is only reached after the served function
# itself was read above, and the script exits without writing when that read fails. The column's default
# stays `backfilled` for rows written before this capability existed (883-888) and for any row written by
# hand - owner's ruling, 21 Dec: the writer that measures is the one that knows, and nobody labels a row
# with their own hand.
provenance='measured'
result=$(query "insert into deploy_log (slug, sha, version, lane, note, deployed_at, corrects_version, ezbr_sha256, provenance) values ('$(esc "$slug")', '$(esc "$sha")', $version, '$(esc "$lane")', '$(esc "$note")', now(), $corrects_sql, '$ezbr', '$provenance') returning id")
case "$result" in
  *'"id"'*) echo "deploy-row: row written for $slug v$version ($sha), bytes $ezbr"; exit 0 ;;
  *) echo "deploy-row: the row was NOT written: $result" >&2; exit 1 ;;
esac
