#!/usr/bin/env bash
# Every migration the database records must exist as a file in the tree.
#
# Why this exists: a rollback restores code, not the database. On 17 Dec the v518 rollback took
# 20261217120000_work_log_is_the_founders out of the tree while the database kept the function, so for two
# hours the live database carried a change no file described, and the next `db push` would have recreated
# the leak it fixed. The tree is what a rebuild reads; if a recorded version has no file, the rebuild is
# not the database that is running.
#
# Fails (exit 1) when a recorded version has no file. Prints both lists so the diff is named, never counted.
# Read-only: one SELECT against supabase_migrations.schema_migrations.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIG_DIR="$ROOT/supabase/migrations"
PROJECT_REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"

# The token comes from the environment only. No vault path: in CI there is no vault, and a fallback that
# reads a developer's local file makes the check pass on one machine and fail on every other.
TOKEN="${SUPABASE_ACCESS_TOKEN:-}"
if [ -z "$TOKEN" ]; then
  echo "check-migration-tree: no SUPABASE_ACCESS_TOKEN in the environment, cannot read schema_migrations" >&2
  exit 2
fi

RECORDED="$(curl -sS -X POST "https://api.supabase.com/v1/projects/$PROJECT_REF/database/query" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"SELECT version FROM supabase_migrations.schema_migrations ORDER BY version"}' \
  | grep -o '"version":"[0-9A-Za-z_]*"' | cut -d'"' -f4 | sort -u)"

if [ -z "$RECORDED" ]; then
  echo "check-migration-tree: schema_migrations returned nothing - refusing to report green on an unread query" >&2
  exit 2
fi

TREE="$(find "$MIG_DIR" -maxdepth 1 -name '*.sql' -printf '%f\n' \
  | grep -oE '^[0-9]{14}' | sort -u)"

MISSING="$(comm -23 <(printf '%s\n' "$RECORDED") <(printf '%s\n' "$TREE"))"
ORPHAN="$(comm -13 <(printf '%s\n' "$RECORDED") <(printf '%s\n' "$TREE"))"

echo "recorded: $(printf '%s\n' "$RECORDED" | wc -l)   tree files: $(printf '%s\n' "$TREE" | wc -l)"
echo "recorded with no file in the tree: $(printf '%s\n' "$MISSING" | grep -c . )"
printf '%s\n' "$MISSING" | sed '/^$/d' | sed 's/^/  MISSING /'
echo "tree file with no recorded row: $(printf '%s\n' "$ORPHAN" | grep -c .)"
printf '%s\n' "$ORPHAN" | sed '/^$/d' | sed 's/^/  UNRECORDED /'

if [ -n "$(printf '%s\n' "$MISSING" | sed '/^$/d')" ]; then
  echo "RED: a rebuild from this tree would not be the database that is running" >&2
  exit 1
fi
echo "GREEN: every recorded migration has a file"
