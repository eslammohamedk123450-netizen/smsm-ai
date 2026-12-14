#!/usr/bin/env python3
"""Write the deploy into the project's work memory.

    scripts/work-log-record.py <sha> <slug> <version> <lane>

`deploy_log` answers "what is live". This answers the question the owner actually
asks - "what broke, how was it fixed, and what rule came out of it" - and it is
written by the work itself: every deploy calls this, so a fix cannot land without
leaving its cause and its rule behind. Nobody has to remember to write it down.

The row comes from the commit: `fix(telegram): ...` names the area, the first
paragraph of the body is the cause, and a `Rule:` trailer is the rule it produced.

Two trailers keep the log in his language instead of ours:

    عنوان: كود ربط الحساب مش بيتقري
    Rule: الكود قصير يتكتب من الموبايل

`عنوان:` (or `Title:`) replaces the English commit subject as the row's title. A
commit subject is written for the repository; the log is read by the owner, and an
English subject in an Arabic log is our machinery showing in his interface. The
subject is still the fallback, so a commit without the trailer is recorded, just
less readable.
A commit with no body still gets a row (title and sha), because "this shipped and
nobody said why" is itself worth seeing.
"""
import json
import os
import subprocess
import sys
import urllib.request

REF = os.environ.get("SUPABASE_PROJECT_REF", "razvryvazmqvvqkzetuo")
MGMT_FILE = os.environ.get(
    "SUPABASE_MANAGEMENT_TOKEN_FILE",
    "/home/sandbox/.vault/supabase-personal-access-token-5c4bfa/password",
)


def sql_quote(value):
    if value is None:
        return "null"
    return "'" + str(value).replace("'", "''") + "'"


def main():
    if len(sys.argv) < 5:
        print("usage: work-log-record.py <sha> <slug> <version> <lane>", file=sys.stderr)
        return 2
    sha, slug, version, lane = sys.argv[1:5]

    # How many attempts the deploy took. A deploy that needed retries is still a deploy, but it is
    # not a clean one, and the log has to be able to say which versions were fragile.
    try:
        attempts = int(os.environ.get("DEPLOY_ATTEMPTS", "1") or "1")
    except ValueError:
        attempts = 1
    tags = [lane] if lane else []
    if attempts > 1:
        tags.append(f"deploy-needed-{attempts}-attempts")

    message = subprocess.run(
        ["git", "show", "-s", "--format=%B", sha],
        capture_output=True, text=True, check=False,
    ).stdout.strip()
    if not message:
        print("work-log: no commit message, nothing recorded")
        return 0

    lines = message.splitlines()
    subject = lines[0].strip()
    body = "\n".join(lines[1:]).strip()

    def trailer(names):
        for line in body.splitlines():
            low = line.strip().lower()
            for name in names:
                if low.startswith(name):
                    return line.split(":", 1)[1].strip()
        return None

    head = subject.split(":", 1)
    area = None
    title = subject
    if len(head) == 2 and head[0].strip():
        prefix, rest = head[0].strip(), head[1].strip()
        if "(" in prefix and prefix.endswith(")"):
            area = prefix[prefix.index("(") + 1: -1].strip()
        elif len(prefix) <= 24 and " " not in prefix:
            area = prefix
        if rest:
            title = rest

    # The owner reads this log; a commit subject is written for the repository.
    title = trailer(["عنوان:", "title:"]) or title
    rule = None
    cause = None
    rule = trailer(["rule:", "قاعدة:"])
    for paragraph in [p.strip() for p in body.split("\n\n")]:
        if len(paragraph) > 12 and not paragraph.lower().startswith("rule:"):
            cause = " ".join(paragraph.split())
            break

    statement = (
        "select public.suly_work_record("
        f"p_title => {sql_quote(title[:300])}, "
        f"p_area => {sql_quote(area)}, "
        f"p_cause => {sql_quote(cause[:800] if cause else None)}, "
        f"p_rule => {sql_quote(rule[:800] if rule else None)}, "
        f"p_state => 'fixed', "
        f"p_commit_ref => {sql_quote(sha[:40])}, "
        f"p_deploy_slug => {sql_quote(slug)}, "
        f"p_deploy_version => {int(version or 0)}, "
        f"p_tags => array[{(', '.join(sql_quote(t) for t in tags))}]"
        ")"
    )

    token = open(MGMT_FILE, "r", encoding="utf-8").read().strip()
    request = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{REF}/database/query",
        data=json.dumps({"query": statement}).encode("utf-8"),
        headers={"Authorization": f"Bearer {token}", "content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            response.read()
        print(f"work-log: recorded {slug} v{version} from {sha[:8]}" + (
            f" (needed {attempts} attempts)" if attempts > 1 else ""
        ))
        return 0
    except Exception as error:  # a missing work row never undoes a deploy that landed
        print(f"WARNING: the deploy landed but the work row did not: {error}", file=sys.stderr)
        return 0


if __name__ == "__main__":
    sys.exit(main())
