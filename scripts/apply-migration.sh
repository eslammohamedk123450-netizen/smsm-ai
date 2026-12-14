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
if [ "${2:-}" = "--verify" ]; then VERIFY="${3:-}"; fi
[ -f "$FILE" ] || { echo "apply-migration: no such file: $FILE" >&2; exit 2; }

if refuses_to_split "$FILE"; then
  echo "apply-migration: $FILE contains a dollar-quoted body; it goes in as one statement, never split"
fi

python3 - "$FILE" "$TOKEN_FILE" "$REF" "${VERIFY}" <<'PY'
import hashlib, json, sys, urllib.error, urllib.request
path, token_file, ref, verify = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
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
if verify:
    print("apply-migration: verify ->", json.dumps(run(verify), ensure_ascii=False)[:600])
PY
