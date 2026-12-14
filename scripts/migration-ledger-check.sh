#!/bin/bash
# Does the folder match the ledger, in both directions?
#
#   scripts/migration-ledger-check.sh [--quiet]
#
# On 14 Dec this lane applied seven migrations and recorded none of them: applying and recording were
# two separate acts and the runner only ever did the first. The ledger held 187 rows and not one of
# the day's. Nothing noticed, because nothing compared the two. This is that comparison.
#
# It prints both counts and both lists, so a gap cannot hide behind a green run: a file with no row
# means a replay would skip a migration that is live; a row with no file means the ledger names
# something the repo cannot reproduce.
#
# A gap that is known and deliberate is declared in supabase/migrations/.ledger-known-gaps, one
# version per line with a reason after a #. Anything else exits non-zero.
set -euo pipefail
cd "$(dirname "$0")/.."

TOKEN_FILE="${SUPABASE_MANAGEMENT_TOKEN_FILE:-/home/sandbox/.vault/supabase-personal-access-token-5c4bfa/password}"
REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
QUIET=0
[ "${1:-}" = "--quiet" ] && QUIET=1

if [ ! -r "$TOKEN_FILE" ]; then
  echo "ledger-check: skipped, no management token at $TOKEN_FILE"
  exit 0
fi

python3 - "$TOKEN_FILE" "$REF" "$QUIET" <<'PY'
import glob, json, os, sys, urllib.error, urllib.request

token_file, ref, quiet = sys.argv[1], sys.argv[2], sys.argv[3] == "1"
token = open(token_file).read().strip()

def query(sql):
    req = urllib.request.Request(
        "https://api.supabase.com/v1/projects/%s/database/query" % ref,
        data=json.dumps({"query": sql}).encode(),
        headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
        method="POST",
    )
    try:
        return json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
    except urllib.error.HTTPError as e:
        print("ledger-check: could not read the ledger: " + e.read().decode()[:200], file=sys.stderr)
        sys.exit(2)

files = {}
for path in sorted(glob.glob("supabase/migrations/*.sql")):
    base = os.path.basename(path)
    version = base.split("_", 1)[0]
    if len(version) == 14 and version.isdigit():
        files[version] = base

rows = {r["version"]: (r.get("name") or "") for r in query(
    "select version, name from supabase_migrations.schema_migrations")}

known = set()
gap_file = "supabase/migrations/.ledger-known-gaps"
if os.path.exists(gap_file):
    for line in open(gap_file):
        line = line.split("#", 1)[0].strip()
        if line:
            known.add(line.split()[0])

missing = sorted(v for v in files if v not in rows)
orphan = sorted(v for v in rows if v not in files)
# Only recent files block. The first run of this check found 85 files with no row and about a hundred
# rows with no file, dating back to the beginning of the project: the ledger has never matched the
# folder. Making that blocking would leave the gate permanently red and teach every lane to skip it,
# which is how the last gate died. The floor is the first version this lane recorded, so anything
# shipped from today on must be recorded, and the older drift is a separate, already-open question.
FLOOR = os.environ.get("LEDGER_FLOOR", "20261214000000")
recent_missing = [v for v in missing if v >= FLOOR]
undeclared = [v for v in recent_missing if v not in known]

if not quiet:
    print("ledger-check: %d migration files, %d ledger rows" % (len(files), len(rows)))
    for v in missing:
        print("  file with no row: %s (%s)%s" % (v, files[v], " - declared known gap" if v in known else ""))
    for v in orphan:
        print("  row with no file: %s (%s)" % (v, rows[v]))

if undeclared:
    print("ledger-check: %d file(s) applied or shipped with no ledger row and no declaration: %s"
          % (len(undeclared), ", ".join(undeclared)), file=sys.stderr)
    sys.exit(1)
if not quiet:
    older = len(missing) - len(recent_missing)
    print("ledger-check: %d recent file(s) recorded, %d older file(s) with no row (drift before %s, reported not blocked), %d row(s) with no file"
          % (len([v for v in files if v >= FLOOR]) - len(recent_missing), older, FLOOR, len(orphan)))
    print("ledger-check: ok%s" % (", %d declared gap(s)" % len(known) if known else ""))
PY
