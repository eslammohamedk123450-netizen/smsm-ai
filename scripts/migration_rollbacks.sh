#!/bin/bash
# Does every migration in the tree have a way back?
#
# Step 6 of the gate checks that every rollback file that exists is a closed statement. It counts what
# it can see, not what is missing: on 20 Dec three migrations landed with no rollback at all and the
# gate was green, because nothing asked the question. A check that reports on the files it found is the
# same shape as a test that reads source code as a string - green, and about something else.
#
# So: every migration file needs a rollback file with the same version, unless it is written down in
# scripts/migrations-without-rollback.txt with the reason it does not have one. That list is a debt, not
# an allowance: the number in its header may only shrink, and a migration added to it has to change that
# number in the same edit, which is a thing a reviewer sees. A migration that is neither rolled back nor
# listed is red.
#
# Usage: migration_rollbacks.sh [--repo <path>]
# Exit 1: a migration has no rollback and is not listed, or the list's count disagrees with its header,
#         or the tree cannot be read. An unreadable tree is a refusal, never a green.
set -u
REPO="."
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:-}"; shift 2;;
    *) echo "migration_rollbacks: unknown argument: $1" >&2; exit 2;;
  esac
done
cd "$REPO" || { echo "migration_rollbacks: RED - cannot enter $REPO"; exit 1; }
[ -d supabase/migrations ] || { echo "migration_rollbacks: RED - no supabase/migrations in $REPO"; exit 1; }

list="scripts/migrations-without-rollback.txt"

migrations="$(ls supabase/migrations/*.sql 2>/dev/null | sed 's#.*/##; s#\.sql$##; s#_.*##' | sed '/^$/d' | sort -u)"
rollbacks="$(ls supabase/rollbacks/*.sql 2>/dev/null | sed 's#.*/##; s#\.sql$##; s#_.*##' | sed '/^$/d' | sort -u)"
[ -n "$migrations" ] || { echo "migration_rollbacks: RED - no migration files found"; exit 1; }

missing="$(comm -23 <(printf '%s\n' "$migrations") <(printf '%s\n' "$rollbacks"))"
missing_count="$(printf '%s\n' "$missing" | grep -c . || true)"
printf 'migrations: %s   rollbacks: %s   without a rollback: %s\n' \
  "$(printf '%s\n' "$migrations" | grep -c .)" "$(printf '%s\n' "$rollbacks" | grep -c .)" "$missing_count"

if [ ! -f "$list" ]; then
  echo "no $list, so every migration without a rollback counts as new"
  stated=""
else
  stated="$(sed -n 's/^#[[:space:]]*baseline[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$list" | head -1)"
fi
listed="$(sed -n 's/^\([^#[:space:]][^[:space:]]*\).*/\1/p' "$list" 2>/dev/null | sort -u)"

new=0
while IFS= read -r version; do
  [ -n "$version" ] || continue
  if printf '%s\n' "$listed" | grep -qxF "$version"; then continue; fi
  new=$((new + 1))
  echo "  NEW MIGRATION WITHOUT A ROLLBACK: $version"
done <<EOF
$missing
EOF

if [ -n "$stated" ]; then
  listed_count="$(printf '%s\n' "$listed" | grep -c . || true)"
  if [ "$listed_count" -gt "$stated" ]; then
    echo "  the list holds $listed_count entries and its header says $stated: it may only shrink"
    new=$((new + 1))
  fi
  repaired="$(comm -13 <(printf '%s\n' "$missing" | sed '/^$/d' | sort -u) <(printf '%s\n' "$listed" | sed '/^$/d' | sort -u) | grep -c . || true)"
  [ "${repaired:-0}" -gt 0 ] && echo "  $repaired listed entries now have a rollback - prune them, or the next one without is tolerated"
fi

if [ "$new" -gt 0 ]; then
  echo "migration rollbacks: $new new - red"
  echo "  write supabase/rollbacks/<version>_<name>_rollback.sql, or add the version to $list and lower its header"
  exit 1
fi
echo "every migration has a rollback, or is on the list (${stated:-no header} allowed, $missing_count still without)"
exit 0
