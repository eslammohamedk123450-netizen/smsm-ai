#!/bin/bash
# Reconcile the deploy log with what the platform is actually serving.
#
#   scripts/deploy-log-reconcile.sh [--write]
#
# A deploy made outside scripts/deploy-function.sh leaves no row, and then nobody can say what that
# version contained. Two of those in one day: telegram-webhook v64 and device-relay v13. This reads
# every function's real artifact version and hash from the platform, compares it with the highest
# version deploy_log recorded, and - with --write - writes a row that says a deploy happened that the
# log did not see. It never invents a sha: the row's lane is "observed" and its note carries the
# artifact version and the sha256 of the served body.
set -euo pipefail

REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
FUNCTIONS_TOKEN_FILE="${SUPABASE_ACCESS_TOKEN_FILE:-/home/sandbox/.vault/supabase-edge-functions-token-d56d11/password}"
MANAGEMENT_TOKEN_FILE="${SUPABASE_MANAGEMENT_TOKEN_FILE:-/home/sandbox/.vault/supabase-personal-access-token-5c4bfa/password}"
WRITE=no
[ "${1:-}" = "--write" ] && WRITE=yes

python3 - "$REF" "$FUNCTIONS_TOKEN_FILE" "$MANAGEMENT_TOKEN_FILE" "$WRITE" <<'PY'
import json, sys, urllib.request, hashlib
ref, ftok_path, mtok_path, write = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "yes"
ftok = open(ftok_path).read().strip()
mtok = open(mtok_path).read().strip()

def api(url, token, data=None):
    req = urllib.request.Request(url, data=data,
        headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
        method="POST" if data else "GET")
    return json.loads(urllib.request.urlopen(req, timeout=30).read().decode())

def db(sql):
    return api(f"https://api.supabase.com/v1/projects/{ref}/database/query", mtok,
               json.dumps({"query": sql}).encode())

logged = {r["slug"]: r["v"] for r in db("select slug, max(version) v from public.deploy_log group by 1")}
functions = api(f"https://api.supabase.com/v1/projects/{ref}/functions", ftok)
gaps = 0
untracked = []
for f in functions:
    slug = f["slug"]
    entry = f.get("entrypoint_path") or ""
    artifact = entry.split("_")[-1].split("/")[0] if entry else ""
    if not artifact.isdigit():
        continue
    artifact_version = int(artifact)
    if slug not in logged:
        # A slug the log never covered is not an unrecorded deploy, it is a function outside this
        # lane's scope. Say so once, do not invent a history for it.
        untracked.append(f"{slug} (artifact _{artifact_version})")
        continue
    seen = logged[slug]
    if artifact_version <= seen:
        continue
    body = urllib.request.urlopen(urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{ref}/functions/{slug}/body",
        headers={"Authorization": "Bearer " + ftok}), timeout=60).read()
    digest = hashlib.sha256(body).hexdigest()
    gaps += 1
    note = ("deploy not made through scripts/deploy-function.sh: the platform serves artifact "
            f"_{artifact_version} ({len(body)} bytes, sha256 {digest[:16]}), and deploy_log's highest "
            f"row for this slug is v{seen}")
    print(f"GAP {slug}: artifact _{artifact_version} vs logged v{seen} - {len(body)} bytes sha256 {digest[:16]}")
    if write:
        sql = ("insert into public.deploy_log (slug, version, sha, lane, note) values ("
               f"'{slug}', {artifact_version}, '', 'observed', '{note.replace(chr(39), chr(39)*2)}')")
        db(sql)
        print(f"    recorded as v{artifact_version}, lane observed")
if untracked:
    print("never covered by deploy_log (" + str(len(untracked)) + "): " + ", ".join(sorted(untracked)))
print(f"{gaps} gap(s)" + ("" if write else " (dry run; pass --write to record them)"))
PY
