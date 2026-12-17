#!/bin/bash
# Write down what is deployed per function, from public.deploy_log.
#
#   scripts/deployed-shas.sh [--print] [--from-json FILE]
#
# `deploy_log` is the record a deploy writes: slug, sha, version. The newest version per slug is what
# is running now - with one correction measured on 17 Dec: 70 rows carry a NULL version, and Postgres
# sorts NULL first under `order by version desc`, so the naive query answered f21102a9 for ai-router,
# telegram-webhook and site-chat, three functions that are not running that commit at all. A gate
# comparing against it would have passed a change that reverts live work. The order is
# `version desc nulls last, deployed_at desc`.
#
# Only slugs that are functions in the tree count. The log also carries lanes and artefacts
# (`data:`, `db:`, `policy:`, `migration:`), one composite slug (`ai-router+telegram-webhook`), and
# `bench-tools`, which was deleted from the tree on 17 Dec and is not a function to compare against.
# Anything the tree does not have as a directory under supabase/functions is written to stderr and left
# out, so what the gate reads is a list of functions.
#
# Exit 0: the file was written (or printed). Exit 1: the log could not be read, or answered nothing - a
# refusal, because a file that silently keeps yesterday's shas is worse than no file at all.
set -euo pipefail

REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
OUT="${DEPLOYED_SHAS_FILE:-}"
MODE=""
FROM_JSON=""
for arg in "$@"; do
  case "$arg" in
    --print) MODE="--print";;
    --from-json=*) FROM_JSON="${arg#--from-json=}";;
    *) echo "deployed-shas: unknown argument $arg" >&2; exit 2;;
  esac
done

if [ -z "$OUT" ]; then
  OUT="$(git rev-parse --absolute-git-dir 2>/dev/null || pwd)/deploy-shas.txt"
fi

if [ -n "$FROM_JSON" ]; then
  rows="$(cat "$FROM_JSON")"
else
  TOKEN="${SUPABASE_ACCESS_TOKEN:-}"
  if [ -z "$TOKEN" ] && [ -n "${SUPABASE_ACCESS_TOKEN_FILE:-}" ] && [ -f "${SUPABASE_ACCESS_TOKEN_FILE}" ]; then
    TOKEN="$(cat "$SUPABASE_ACCESS_TOKEN_FILE")"
  fi
  if [ -z "$TOKEN" ]; then
    echo "deployed-shas: no SUPABASE_ACCESS_TOKEN, so what is deployed cannot be read" >&2
    exit 1
  fi
  # The token goes in the environment, never in argv: an argument is visible in `ps` to every user on
  # the box for as long as the process lives.
  # Every row, no ordering in the SQL: the winner is picked here, in code that can be tested without a
  # database. Postgres sorts a NULL version first under `order by version desc`, which is how three
  # functions came back pointing at a commit they are not running.
  rows="$(DEPLOYED_SHAS_SQL="select slug, sha, version, deployed_at from public.deploy_log order by slug" \
    DEPLOYED_SHAS_REF="$REF" DEPLOYED_SHAS_TOKEN="$TOKEN" \
    python3 - <<'PY'
import json, os, sys, urllib.request
ref = os.environ["DEPLOYED_SHAS_REF"]
sql = os.environ["DEPLOYED_SHAS_SQL"]
token = os.environ["DEPLOYED_SHAS_TOKEN"]
req = urllib.request.Request(
    f"https://api.supabase.com/v1/projects/{ref}/database/query",
    data=json.dumps({"query": sql}).encode(),
    headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
    method="POST",
)
print(urllib.request.urlopen(req, timeout=30).read().decode())
PY
)" || { echo "deployed-shas: the query failed (a token that cannot read the database answers 403)" >&2; exit 1; }
fi

# The functions this tree actually has. A slug the tree does not have is not a function to compare.
tree_root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
rows_file="$(mktemp)"
printf '%s' "$rows" > "$rows_file"
DEPLOYED_SHAS_ROWS="$rows_file" DEPLOYED_SHAS_OUT="$OUT" DEPLOYED_SHAS_TREE="$tree_root" DEPLOYED_SHAS_MODE="$MODE" \
  python3 - <<'PY'
import json, os, sys

rows = json.load(open(os.environ["DEPLOYED_SHAS_ROWS"]))
out = os.environ["DEPLOYED_SHAS_OUT"]
tree = os.environ["DEPLOYED_SHAS_TREE"]
mode = os.environ["DEPLOYED_SHAS_MODE"]

if not isinstance(rows, list) or not rows:
    sys.exit("deployed-shas: deploy_log answered nothing, so the file was not written")

def rank(row):
    """The newest deploy of a slug, by when it was deployed. The version only breaks a tie.

    17 Dec, two shapes in the same log. Seventy rows carry a NULL version, and ordering by version
    descending put them first: three functions came back on a commit they are not running. Then a
    rollback wrote its row without a version at all, and that row is the newest true thing that
    happened - so "a NULL version never wins" was the wrong rule too, and would have kept answering
    the pre-rollback commit. The timestamp is what a deploy actually records; a row with no version is
    a recording defect to report, not a deploy to ignore."""
    version = row.get("version")
    at = str(row.get("deployed_at") or "")
    return (at, 1 if isinstance(version, int) else 0, version if isinstance(version, int) else 0)

winners = {}
for row in rows:
    slug = row.get("slug")
    if not slug or not row.get("sha"):
        continue
    if slug not in winners or rank(row) > rank(winners[slug]):
        winners[slug] = row

lines = ["# <sha> <function> - the newest deploy_log row per slug, by deployed_at"]
skipped = []
kept = 0
for slug in sorted(winners):
    if not os.path.isdir(os.path.join(tree, "supabase", "functions", slug)):
        skipped.append(slug)
        continue
    lines.append(f"{winners[slug]['sha']} {slug}")
    kept += 1
    if not isinstance(winners[slug].get("version"), int):
        sys.stderr.write(
            "deployed-shas: %s's newest row has no version; the record is incomplete, and this line comes from its sha and time\n" % slug
        )

if kept == 0:
    sys.exit("deployed-shas: no slug in the log is a function in this tree, so the file was not written")
if skipped:
    sys.stderr.write("deployed-shas: not a function in this tree, left out: %s\n" % ", ".join(sorted(skipped)))

text = "\n".join(lines) + "\n"
if mode == "--print":
    sys.stdout.write(text)
else:
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    open(out, "w").write(text)
    sys.stderr.write(f"deployed-shas: wrote {kept} function(s) to {out}\n")
PY
rm -f "$rows_file"
