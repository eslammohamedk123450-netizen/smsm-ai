#!/bin/bash
# Apply one migration file to the project, as one statement, or not at all.
#
#   scripts/apply-migration.sh <file.sql> [--verify "select ..."]
#   scripts/apply-migration.sh --self-test
#
# On 14 Dec this lane applied a migration by splitting it on semicolons. The file had dollar-quoted
# function bodies, so the split cut them in half: the `drop function` ran, the `create function` did
# not, and two live memory functions were gone for 40 seconds. Nothing of the account owner's hit it,
# and that was luck rather than design.
#
# A rule in a message is forgotten; a refusal is not. This script has no split path at all, and
# `refuses_to_split` is the guard that keeps one from being added quietly.
set -euo pipefail

TOKEN_FILE="${SUPABASE_MANAGEMENT_TOKEN_FILE:-/home/sandbox/.vault/supabase-personal-access-token-5c4bfa/password}"
REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"

# 0 when the file must never be split on semicolons: it contains a dollar-quoted body, the one
# construct in these migrations that a naive split breaks.
refuses_to_split() {
  grep -qE '\$[A-Za-z_]*\$' "$1"
}

self_test() {
  local tmp ok=0
  tmp="$(mktemp -d)"
  printf 'create function f() returns void as $$\nbegin\n  perform 1;\nend;\n$$ language plpgsql;\n' > "$tmp/with_body.sql"
  printf 'alter table t add column c int;\n' > "$tmp/plain.sql"
  if refuses_to_split "$tmp/with_body.sql"; then echo "ok   a file with a dollar-quoted body is never split"; else echo "FAIL a dollar-quoted body would have been split"; ok=1; fi
  if ! refuses_to_split "$tmp/plain.sql"; then echo "ok   a plain file is not refused"; else echo "FAIL a plain file was refused"; ok=1; fi
  rm -rf "$tmp"
  return "$ok"
}

if [ "${1:-}" = "--self-test" ]; then
  self_test
  exit $?
fi

FILE="${1:?migration file required}"
VERIFY=""
NOTE=""
shift || true
while [ $# -gt 0 ]; do
  case "$1" in
    --verify) VERIFY="${2:-}"; shift 2 ;;
    # What was verified, in words, kept beside the file. The company lane's record carries an honest
    # note - including that its first version changed nothing and was re-run - and that is the shape
    # worth having: a record that is not tidier than what happened.
    --note) NOTE="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done
[ -f "$FILE" ] || { echo "apply-migration: no such file: $FILE" >&2; exit 2; }

if refuses_to_split "$FILE"; then
  echo "apply-migration: $FILE contains a dollar-quoted body; it goes in as one statement, never split"
fi

# The version prefix is the ledger's key. Two files sharing one prefix means one of them can never be
# recorded, and a replay then either skips a migration or fails on it. On 14 Dec two files were cut
# with 20261214160000 and neither reached the ledger, so the collision was invisible until it was
# looked for. Refuse rather than warn.
BASE="$(basename "$FILE")"
VERSION="${BASE%%_*}"
if printf '%s' "$VERSION" | grep -qE '^[0-9]{14}$'; then
  CLASHES="$(find "$(dirname "$FILE")" -maxdepth 1 -name "${VERSION}_*.sql" ! -name "$BASE" -printf '%f\n' 2>/dev/null || true)"
  if [ -n "$CLASHES" ]; then
    echo "apply-migration: $BASE shares version $VERSION with: $CLASHES" >&2
    echo "apply-migration: give this migration its own timestamp; the ledger keys on the version, so one of them could never be recorded." >&2
    exit 3
  fi
fi

python3 - "$FILE" "$TOKEN_FILE" "$REF" "${VERIFY}" "${NOTE}" <<'PY'
import hashlib, json, sys, urllib.error, urllib.request
path, token_file, ref, verify, note = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
sql = open(path, "rb").read().decode("utf-8")
token = open(token_file).read().strip()
def run(statement):
    req = urllib.request.Request(
        "https://api.supabase.com/v1/projects/%s/database/query" % ref,
        data=json.dumps({"query": statement}).encode(),
        headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
        method="POST",
    )
    try:
        return json.loads(urllib.request.urlopen(req, timeout=120).read().decode())
    except urllib.error.HTTPError as e:
        print("apply-migration: the server refused the file: " + e.read().decode()[:600], file=sys.stderr)
        sys.exit(1)
print("apply-migration: %s %d bytes sha256 %s, sent as one statement" % (path, len(sql.encode()), hashlib.sha256(sql.encode()).hexdigest()[:16]))
run(sql)
print("apply-migration: applied")
# The ledger is what a replay reads. Every migration this lane applied before today was applied and
# never recorded, so the ledger said nothing about them: 187 rows, and not one of 14 Dec's after 07:00.
# Applying is not done until the row exists.
import os, re
base = os.path.basename(path)
m = re.match(r"^(\d{14})_(.+)\.sql$", base)
if m:
    version, name = m.group(1), m.group(2)
    esc = lambda v: v.replace("'", "''")
    run("insert into supabase_migrations.schema_migrations (version, name, created_by) "
        "values ('%s', '%s', 'deploy-lane') on conflict (version) do nothing;" % (esc(version), esc(name)))
    print("apply-migration: ledger row %s %s" % (version, name))
    # The file itself, its hash and what was checked, beside the ledger row. The ledger says a version
    # ran; this says which bytes ran and what the person who ran them verified. A re-run with a
    # corrected file updates the hash rather than leaving the old one standing.
    # migration_sources.version carries no unique constraint, so an ON CONFLICT has nothing to match
    # and the server refuses it (42P10). Replace rather than upsert: the row says which bytes ran, so
    # the newest apply of a version wins.
    run("delete from public.migration_sources where version = '%s';" % esc(version))
    run("insert into public.migration_sources (version, file, sha256, ledger_name, recorded_at, note) "
        "values ('%s', '%s', '%s', '%s', now(), %s);"
        % (esc(version), esc(base), hashlib.sha256(sql.encode()).hexdigest(), esc(name),
           ("'" + esc(note) + "'") if note else "null"))
    print("apply-migration: source row %s %s" % (version, hashlib.sha256(sql.encode()).hexdigest()[:16]))
if verify:
    print("apply-migration: verify ->", json.dumps(run(verify), ensure_ascii=False)[:600])
PY
