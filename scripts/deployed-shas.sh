#!/bin/bash
# Write down what is deployed per function, from public.deploy_log.
#
#   scripts/deployed-shas.sh [--print]
#
# `deploy_log` is the record a deploy writes: slug, sha, version. The newest version per slug is what
# is running now. The gate's live-tip step reads this file so it can compare a change against the bytes
# that are deployed instead of against a branch head that carries work nobody has published.
#
# Exit 0: the file was written (or printed). Exit 1: the log could not be read - a refusal, because a
# file that silently keeps yesterday's shas is worse than no file at all.
set -euo pipefail

REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
OUT="${DEPLOYED_SHAS_FILE:-$(git rev-parse --absolute-git-dir)/deploy-shas.txt}"
TOKEN="${SUPABASE_ACCESS_TOKEN:-}"
if [ -z "$TOKEN" ] && [ -n "${SUPABASE_ACCESS_TOKEN_FILE:-}" ] && [ -f "${SUPABASE_ACCESS_TOKEN_FILE}" ]; then
  TOKEN="$(cat "$SUPABASE_ACCESS_TOKEN_FILE")"
fi
if [ -z "$TOKEN" ]; then
  echo "deployed-shas: no SUPABASE_ACCESS_TOKEN, so what is deployed cannot be read" >&2
  exit 1
fi

sql="select slug, sha from (select slug, sha, row_number() over (partition by slug order by version desc) as rn from public.deploy_log) t where rn = 1 order by slug"
body="$(python3 - "$sql" <<'PY'
import json, sys
print(json.dumps({"query": sys.argv[1]}))
PY
)"
rows="$(python3 - "$REF" "$TOKEN" "$body" <<'PY'
import json, sys, urllib.request
ref, token, body = sys.argv[1], sys.argv[2], sys.argv[3]
req = urllib.request.Request(
    f"https://api.supabase.com/v1/projects/{ref}/database/query",
    data=body.encode(),
    headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
    method="POST",
)
print(urllib.request.urlopen(req, timeout=30).read().decode())
PY
)" || { echo "deployed-shas: the query failed" >&2; exit 1; }

python3 - "$rows" "$OUT" "${1:-}" <<'PY'
import json, sys, os
rows, out, mode = sys.argv[1], sys.argv[2], sys.argv[3]
data = json.loads(rows)
if not isinstance(data, list) or not data:
    sys.exit("deployed-shas: deploy_log answered nothing, so the file was not written")
lines = ["# <sha> <function> - the newest deploy_log row per slug"]
for row in data:
    slug, sha = row.get("slug"), row.get("sha")
    if not slug or not sha:
        continue
    lines.append(f"{sha} {slug}")
text = "\n".join(lines) + "\n"
if mode == "--print":
    sys.stdout.write(text)
else:
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    open(out, "w").write(text)
    sys.stderr.write(f"deployed-shas: wrote {len(lines) - 1} function(s) to {out}\n")
PY
