#!/bin/bash
# Deploy one edge function from a named commit, and record what was deployed.
#
#   scripts/deploy-function.sh <sha> <slug> [verify|nojwt] [lane] [note]
#
# The source is the tree of <sha>, path supabase/functions/<slug>. Nothing else is ever the source:
# a branch someone calls "the live head" is not, and neither is the committed pre-bundled artifact.
#
# Every successful deploy writes one row to public.deploy_log: the slug, the sha it was built from,
# the version the platform assigned, the lane and the time. That row is the only durable answer to
# "what is live and from where" - the shell that ran the deploy does not survive the hour.
set -euo pipefail
#
# Pushing to release/v1 while a workflow run is in flight: wait only when that run could publish.
# A run on a non-marker push cannot publish anything - it dies at the "Release marker" step - so
# pushing through it costs nothing. A run on a marker push can publish, and a push made under it can
# cancel it mid-flight. Read the in-flight run's head commit: if every file it touches is under
# .publish/ it is a marker, and you wait. Otherwise push.

SHA="${1:?sha required}"
SLUG="${2:?slug required}"
JWT="${3:-verify}"
LANE="${4:-deploy-lane}"
NOTE="${5:-}"
REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
FUNCTIONS_TOKEN_FILE="${SUPABASE_ACCESS_TOKEN_FILE:-/home/sandbox/.vault/supabase-edge-functions-token-d56d11/password}"
MANAGEMENT_TOKEN_FILE="${SUPABASE_MANAGEMENT_TOKEN_FILE:-/home/sandbox/.vault/supabase-personal-access-token-5c4bfa/password}"
CLI="${SUPABASE_CLI:-$HOME/.npm/_npx/b96a6bd565c470ce/node_modules/.bin/supabase}"

export SUPABASE_ACCESS_TOKEN="$(cat "$FUNCTIONS_TOKEN_FILE")"

MGMT="$(cat "$MANAGEMENT_TOKEN_FILE")"

# The version deploy_log last recorded for this slug. A deploy lands one above it; anything more
# means a version was consumed outside this script, and the gap is printed rather than discovered
# the next day. A failure to read is not a reason to refuse to deploy.
recorded_version="$(python3 - "$MGMT" "$REF" "$SLUG" <<'PYVERSION'
import json, sys, urllib.request
token, ref, slug = sys.argv[1], sys.argv[2], sys.argv[3]
sql = "select coalesce(max(version), 0) as v from public.deploy_log where slug = '%s'" % slug.replace("'", "''")
req = urllib.request.Request(
    "https://api.supabase.com/v1/projects/%s/database/query" % ref,
    data=json.dumps({"query": sql}).encode(),
    headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
    method="POST",
)
try:
    rows = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
    print(int(rows[0]["v"]) if rows else 0)
except Exception:
    print(0)
PYVERSION
)"

# The served artifact's identity, as the platform reports it: the version in the entrypoint path and
# the platform's own hash of the bundle. A deploy moves both; a metadata bump moves neither.
artifact_state() {
  curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
    "https://api.supabase.com/v1/projects/$REF/functions/$SLUG" | python3 -c "
import json, sys
f = json.load(sys.stdin)
path = f.get('entrypoint_path') or ''
tail = path.split('_')[-1].split('/')[0] if path else ''
print(tail, (f.get('ezbr_sha256') or '')[:16])
"
}
pre_state="$(artifact_state)"
read -r pre_artifact pre_hash <<<"$pre_state"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

git archive "$SHA" supabase/functions | tar -x -C "$WORK"
find "$WORK/supabase/functions" -name '*.test.ts' -o -name '*_test.ts' | xargs -r rm -f
rm -rf "$WORK/supabase/functions/node_modules"

if [ "$JWT" = "nojwt" ]; then
  printf 'project_id = "%s"\n\n[functions.%s]\nverify_jwt = false\n' "$REF" "$SLUG" > "$WORK/supabase/config.toml"
else
  printf 'project_id = "%s"\n' "$REF" > "$WORK/supabase/config.toml"
fi

deploy_flags=(--project-ref "$REF" --use-api --yes)
[ "$JWT" = "nojwt" ] && deploy_flags+=(--no-verify-jwt)

for attempt in 1 2 3 4; do
  attempt_started="$(date -u +%H:%M:%S)"
  attempt_epoch="$(date +%s)"
  # `|| true` because the CLI exits non-zero on a 500, and under `set -e` a failing command
  # substitution kills the script before the retry line is ever reached.
  out="$(cd "$WORK" && "$CLI" functions deploy "$SLUG" "${deploy_flags[@]}" 2>&1 | tail -2 || true)"
  if echo "$out" | grep -qi 'Deployed Functions'; then
    echo "attempt $attempt at $attempt_started: deployed"
    break
  fi
  # A failed attempt prints its whole answer, not the first 140 characters: the message alone
  # ("Function deploy failed due to an internal error") has cost us a night of guessing, and a
  # request id or a rate-limit line is the part that would explain it. Nothing secret is in this
  # output - the access token is in the environment, never in the CLI's reply.
  echo "attempt $attempt at $attempt_started FAILED (${attempt_epoch}s): $out"
  # A concurrent deploy means another lane is mid-flight: stop rather than fight it.
  echo "$out" | grep -qi 'concurrently' && { echo "409 concurrent - stopping"; exit 1; }
  # Under `set -e` a bare `[ ... ] && exit 1` aborts the script on the first failed attempt.
  if [ "$attempt" = 4 ]; then exit 1; fi
  sleep 4
done
# A deploy that took more than one attempt is recorded as what it was. The version is the same and
# the artifact is verified the same way, but a night where four deploys needed retries has to be
# visible in the log later, not something only this lane remembers.
DEPLOY_ATTEMPTS="$attempt"
export DEPLOY_ATTEMPTS
if [ "$attempt" -gt 1 ]; then
  echo "MARK: this deploy needed $attempt attempts"
  # The row that answers "what is live" says it too, so a fragile deploy is not remembered only by
  # the lane that ran it.
  NOTE="$NOTE [needed $attempt attempts]"
fi

# What the platform says is live now: the version is the platform's, never the one we hoped for.
read -r VERSION STATUS <<<"$(curl -s -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  "https://api.supabase.com/v1/projects/$REF/functions" |
  python3 -c "
import json,sys
slug=sys.argv[1]
for f in json.load(sys.stdin):
    if f['slug']==slug: print(f['version'], f['status']); break
" "$SLUG")"
echo "$SLUG v$VERSION $STATUS from $SHA"
post_state="$(artifact_state)"
read -r post_artifact post_hash <<<"$post_state"

# A deploy that did not move the artifact is the loudest thing this script can find: the version
# number is not the deploy.
if [ -n "${post_artifact:-}" ] && [ "${post_artifact:-0}" != "${VERSION:-0}" ]; then
  echo "WARNING: the platform says $SLUG is v$VERSION but its served artifact is still _${post_artifact}." \
    "The deploy did not take." >&2
fi

# A version gap is only a gap when the bytes actually changed. A project-wide metadata bump moves the
# counter without deploying anything, and a warning that fires on that is a warning people learn to skip.
if [ "${recorded_version:-0}" -gt 0 ] && [ "${VERSION:-0}" -gt $((recorded_version + 1)) ]; then
  if [ "${post_hash:-}" != "${pre_hash:-}" ]; then
    echo "WARNING: deploy_log last recorded $SLUG at v$recorded_version, the platform says v$VERSION:" \
      "$((VERSION - recorded_version - 1)) version(s) landed with no record, and the served artifact" \
      "changed ($pre_hash -> $post_hash). This row is written anyway." >&2
  else
    echo "NOTE: $SLUG went v$recorded_version -> v$VERSION without a new artifact (hash $post_hash unchanged);" \
      "a metadata bump, not a deploy. Not reported as a gap." >&2
  fi
fi

# One row per deploy. A failure to write it is loud but does not undo a deploy that already landed.
body="$(python3 -c "
import json,sys
sql = ('insert into public.deploy_log (slug, sha, version, lane, note, ezbr_sha256) values (' +
       \"'\" + sys.argv[1] + \"', '\" + sys.argv[2] + \"', \" + sys.argv[3] + ', ' +
       \"'\" + sys.argv[4] + \"', '\" + sys.argv[5].replace(\"'\", \"''\") + \"', \" + ('null' if not sys.argv[6] else \"'\" + sys.argv[6].replace(\"'\", \"''\") + \"'\"))
print(json.dumps({'query': sql}))
" "$SLUG" "$SHA" "${VERSION:-0}" "$LANE" "$NOTE" "${post_hash:-}")"
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $MGMT" \
  -H 'content-type: application/json' -d "$body" \
  "https://api.supabase.com/v1/projects/$REF/database/query")"
if [ "$code" != "200" ] && [ "$code" != "201" ]; then
  echo "WARNING: deploy landed but the deploy_log row did not ($code). Record it by hand." >&2
fi

# The deploy_log row says what is live. This says what broke, why, and the rule it left,
# in the project's work memory - written by the deploy itself, so a fix cannot land
# without its cause and its rule being recorded. It never fails the deploy.
python3 "$(dirname "$0")/work-log-record.py" "$SHA" "$SLUG" "${VERSION:-0}" "$LANE" || true
