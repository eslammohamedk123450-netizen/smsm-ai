#!/bin/bash
# Which commits were ever live for a function, as trees a rollback can be compared against.
#
# The gate refuses a publish that is not in dev, because the live tree sat three days outside dev and
# nothing merged it back. A rollback is the one publish that legitimately comes from elsewhere: you are
# going back to code that already served, at the moment when speed matters most.
#
# So the allowance is narrow and checkable: the commit being published must be, by tree, a point that
# deploy_log records as having served this function. Not "an older commit", not "a branch the publisher
# trusts" - the same tree as a recorded deploy, resolved the same way step 1 resolves an absent sha
# (scripts/deploy-equivalents.txt carries the verified equivalent, and a tree= field when the recorded
# sha itself is not in any clone).
#
# A row with a NULL version is not a point anybody can name, so it is skipped.
#
# Usage: rollback_points.sh --slug <function> [--repo <path>] [--from-json FILE]
# Output: "<tree> <recorded-sha> v<version>", newest version first, one line per tree.
# Exit 1: the log could not be read, or it records nothing for this function.
set -euo pipefail

REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
SLUG=""; REPO="."; FROM_JSON=""
while [ $# -gt 0 ]; do
  case "$1" in
    --slug) SLUG="${2:?--slug needs a function name}"; shift 2;;
    --repo) REPO="${2:?--repo needs a path}"; shift 2;;
    --from-json) FROM_JSON="${2:?--from-json needs a file}"; shift 2;;
    *) echo "rollback_points: unknown argument: $1" >&2; exit 2;;
  esac
done
if [ -z "$SLUG" ]; then
  echo "usage: rollback_points.sh --slug <function> [--repo <path>] [--from-json FILE]" >&2
  exit 2
fi

if [ -n "$FROM_JSON" ]; then
  rows="$(cat "$FROM_JSON")"
else
  # The same endpoint deploy-row.sh already reads every publish, with the token that already works
  # there. Measured 21 Dec, on the rollback that mattered: this script asked SUPABASE_ACCESS_TOKEN for
  # the query, got 403, and the rollback had to be done by hand - while deploy-row.sh:27 asks
  # SUPABASE_DB_TOKEN or SUPABASE_MANAGEMENT_TOKEN for the identical request and writes a row with it
  # on every publish. The read failed on a variable name, not on a capability.
  #
  # Order: the two the writer proves, then the access token, then the file forms. The access token
  # stays in the list because it is what a person holding one token would set.
  TOKEN="${SUPABASE_DB_TOKEN:-${SUPABASE_MANAGEMENT_TOKEN:-${SUPABASE_ACCESS_TOKEN:-}}}"
  if [ -z "$TOKEN" ] && [ -n "${SUPABASE_MANAGEMENT_TOKEN_FILE:-}" ] && [ -f "${SUPABASE_MANAGEMENT_TOKEN_FILE:-}" ]; then
    TOKEN="$(cat "$SUPABASE_MANAGEMENT_TOKEN_FILE")"
  fi
  if [ -z "$TOKEN" ] && [ -n "${SUPABASE_ACCESS_TOKEN_FILE:-}" ] && [ -f "${SUPABASE_ACCESS_TOKEN_FILE:-}" ]; then
    TOKEN="$(cat "$SUPABASE_ACCESS_TOKEN_FILE")"
  fi
  if [ -z "$TOKEN" ]; then
    echo "rollback_points: no database token, so the recorded points cannot be read." >&2
    echo "  looked for SUPABASE_DB_TOKEN, SUPABASE_MANAGEMENT_TOKEN, SUPABASE_ACCESS_TOKEN, and the *_FILE forms." >&2
    exit 1
  fi
  rows="$(ROLLBACK_POINTS_REF="$REF" ROLLBACK_POINTS_TOKEN="$TOKEN" python3 - <<'PY'
import json, os, urllib.request
ref = os.environ["ROLLBACK_POINTS_REF"]
sql = "select slug, sha, version, deployed_at from public.deploy_log order by slug"
req = urllib.request.Request(
    f"https://api.supabase.com/v1/projects/{ref}/database/query",
    data=json.dumps({"query": sql}).encode(),
    headers={"Authorization": "Bearer " + os.environ["ROLLBACK_POINTS_TOKEN"], "content-type": "application/json"},
    method="POST",
)
print(urllib.request.urlopen(req, timeout=30).read().decode())
PY
)" || { echo "rollback_points: the query failed (a token that cannot read the database answers 403)" >&2; exit 1; }
fi

points="$(printf '%s' "$rows" | python3 -c '
import json, sys
slug = sys.argv[1]
try:
    rows = json.load(sys.stdin)
except Exception:
    sys.exit(1)
seen = set(); out = []
for r in rows:
    if r.get("slug") != slug: continue
    sha = (r.get("sha") or "").strip()
    v = r.get("version")
    if not sha or v is None: continue
    key = (sha, str(v))
    if key in seen: continue
    seen.add(key); out.append((int(v), sha))
out.sort(reverse=True)
for v, sha in out: print(sha, v)
' "$SLUG")" || { echo "rollback_points: the log answered something this cannot read" >&2; exit 1; }

if [ -z "$points" ]; then
  echo "rollback_points: deploy_log records no versioned deploy for $SLUG" >&2
  exit 1
fi

equivalents="$REPO/scripts/deploy-equivalents.txt"
found=0
while read -r sha version; do
  [ -n "$sha" ] || continue
  if git -C "$REPO" cat-file -e "$sha^{commit}" 2>/dev/null; then
    tree="$(git -C "$REPO" rev-parse "$sha^{tree}")"
  else
    # The recorded sha exists in no clone; the equivalence file says what tree stands for it.
    tree="$(awk -v want="$sha" '$1 == want { for (i = 3; i <= NF; i++) if ($i ~ /^tree=/) { sub(/^tree=/, "", $i); print $i; exit } }' "$equivalents" 2>/dev/null || true)"
  fi
  # A tree named in the equivalence file is written short, the way it was measured; the comparison in
  # dev_branch_check wants the full object, so expand it when this clone has the object at all.
  if [ -n "${tree:-}" ] && git -C "$REPO" cat-file -e "$tree^{tree}" 2>/dev/null; then
    tree="$(git -C "$REPO" rev-parse "$tree^{tree}")"
  fi
  if [ -z "${tree:-}" ]; then
    echo "  v$version at $sha: not in the repo, and no verified equivalent tree - not a comparable point" >&2
    continue
  fi
  printf '%s %s v%s\n' "$tree" "$sha" "$version"
  found=$((found + 1))
done <<EOF
$points
EOF

if [ "$found" -eq 0 ]; then
  echo "rollback_points: none of $SLUG's recorded shas can be compared on this tree" >&2
  exit 1
fi
exit 0
