#!/usr/bin/env python3
"""Generate سجل سولينا from the deploy ledger.

    scripts/solina-log.py                      # read public.deploy_log, write the log
    scripts/solina-log.py --from-json dump.json

`deploy_log` is the ledger: one row per deploy (slug, version, sha, lane, note,
deployed_at, corrects_version). This script turns it into the log the owner reads:
grouped by slug, ordered by version, every row carrying its version, sha, date and
note. It is generated because a hand-written log is stale the moment it is written -
the build moves faster than the writing.

Two kinds of content, kept apart on purpose:

- The ledger part: numbers, generated, never hand-edited.
- The hand-written part: `docs/solina-log-rules.md` - what works and what proves it,
  what is still missing, the rules the work produced, our own mistakes, and the two
  warnings the ledger cannot produce (the ai-router loop note, and the note that this
  log is generated). It lives in a file, not in this code, so anyone can edit it
  without touching the script.

The log is a snapshot: it says which deploy the rows reach and when they were read.
It does not chase the live head - the next run picks that up.
"""
import argparse
import datetime
import json
import os
import re
import sys
import urllib.request

REF = os.environ.get("SUPABASE_PROJECT_REF", "razvryvazmqvvqkzetuo")
MGMT_FILE = os.environ.get(
    "SUPABASE_MANAGEMENT_TOKEN_FILE",
    "/home/sandbox/.vault/supabase-personal-access-token-5c4bfa/password",
)

DUMP_SQL = """
select coalesce(json_agg(row_to_json(t) order by t.slug, t.version, t.id), '[]'::json)::text as dump
from (
  select id, slug, version, sha, lane, note,
         to_char(deployed_at at time zone 'Africa/Cairo','YYYY-MM-DD HH24:MI') as deployed_at,
         corrects_version
  from public.deploy_log
) t
"""

RECENT = 5


def fetch_rows():
    token = open(MGMT_FILE, "r", encoding="utf-8").read().strip()
    body = json.dumps({"query": DUMP_SQL}).encode()
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{REF}/database/query",
        data=body,
        headers={"Authorization": "Bearer " + token, "content-type": "application/json"},
        method="POST",
    )
    payload = json.loads(urllib.request.urlopen(req, timeout=60).read().decode())
    return json.loads(payload[0]["dump"])


def parse_rules(path):
    """Read docs/solina-log-rules.md into callouts and sections.

    ## Title | type: callout|rows|list | label: ... | tone: warning
    ### Name        (rows only)
    detail: ...
    value: ...
    - item          (list only)
    """
    callouts, sections = [], []
    if not path or not os.path.exists(path):
        return callouts, sections
    current = None
    item = None
    for raw in open(path, encoding="utf-8").read().splitlines():
        line = raw.rstrip()
        if line.startswith("## "):
            head, *rest = [p.strip() for p in line[3:].split("|")]
            meta = {}
            for part in rest:
                if ":" in part:
                    k, v = part.split(":", 1)
                    meta[k.strip()] = v.strip()
            kind = meta.get("type", "rows")
            if kind == "callout":
                current = {"title": head, "text": "", "tone": meta.get("tone", "")}
                callouts.append(current)
            else:
                current = {"title": head, "label": meta.get("label", ""), "type": kind, "items": []}
                sections.append(current)
            item = None
        elif current is None:
            continue
        elif current.get("text") is not None and "items" not in current:
            if line.strip():
                current["text"] = (current["text"] + " " + line.strip()).strip()
        elif line.startswith("### "):
            item = {"name": line[4:].strip(), "detail": "", "value": ""}
            current["items"].append(item)
        elif line.startswith("- ") and current.get("type") == "list":
            current["items"].append({"text": line[2:].strip()})
        elif item is not None and line.lower().startswith("detail:"):
            item["detail"] = line.split(":", 1)[1].strip()
        elif item is not None and line.lower().startswith("value:"):
            item["value"] = line.split(":", 1)[1].strip()
        elif item is not None and line.strip():
            item["detail"] = (item["detail"] + " " + line.strip()).strip()
    return callouts, sections


def build(rows, callouts, sections):
    groups = {}
    for r in rows:
        groups.setdefault(r["slug"], []).append(r)
    out = []
    for slug, items in groups.items():
        items.sort(key=lambda r: (r["version"] is None, r["version"] or 0, r["id"]))
        versions = [r["version"] for r in items if r["version"] is not None]
        shaped = [
            {
                "version": r["version"],
                "sha": (r["sha"] or "").strip(),
                "at": r["deployed_at"],
                "lane": r["lane"] or "",
                "note": (r["note"] or "").strip(),
                "corrects": r["corrects_version"],
            }
            for r in items
        ]
        out.append({
            "slug": slug,
            "count": len(shaped),
            "from": min(versions) if versions else None,
            "to": max(versions) if versions else None,
            "last": max(r["deployed_at"] for r in items),
            "recent": shaped[-RECENT:],
            "earlier": max(0, len(shaped) - RECENT),
            "rows": shaped,
        })
    out.sort(key=lambda g: (-g["count"], g["slug"]))
    versions = [r["version"] for r in rows if r["version"] is not None]
    # When this file was built, as distinct from the newest row in the ledger. The log is written after
    # a publish, so it is always one step behind what is live; a page that says "read at" while showing
    # the newest row's time is claiming a reading it never recorded.
    snapshot_at = datetime.datetime.now(datetime.timezone.utc).astimezone(
        datetime.timezone(datetime.timedelta(hours=2))
    ).strftime("%Y-%m-%d %H:%M EET")
    return {
        "snapshotAt": snapshot_at,
        "generatedAt": max(r["deployed_at"] for r in rows),
        "totals": {
            "rows": len(rows),
            "slugs": len(out),
            "from": min(versions) if versions else None,
            "to": max(versions) if versions else None,
            "firstAt": min(r["deployed_at"] for r in rows),
            "lastAt": max(r["deployed_at"] for r in rows),
        },
        "callouts": callouts,
        "sections": sections,
        "groups": out,
    }


def render_md(doc):
    t = doc["totals"]
    lines = ["# سجل سولينا", ""]
    lines.append(f"**snapshot — اتولّد {doc['snapshotAt']}، وآخر صف في الدفتر {t['lastAt']}.** "
                 f"{t['rows']} صف، {t['slugs']} دالة، من v{t['from']} لـ v{t['to']}.")
    lines.append("")
    for c in doc["callouts"]:
        lines.append(f"> **{c['title']}** — {c['text']}")
        lines.append("")
    for s in doc["sections"]:
        lines.append(f"## {s['title']}")
        lines.append("")
        for it in s["items"]:
            if "text" in it:
                lines.append(f"- {it['text']}")
            else:
                lines.append(f"### {it['name']}")
                lines.append("")
                lines.append(it["detail"])
                if it["value"]:
                    lines.append(f"*{it['value']}*")
                lines.append("")
        lines.append("")
    for g in doc["groups"]:
        span = f"v{g['from']} → v{g['to']}" if g["from"] is not None else "بدون رقم نسخة"
        lines.append(f"## {g['slug']} — {span} ({g['count']})")
        lines.append("")
        lines.append("| النسخة | الـsha | التاريخ | المسار | الملاحظة |")
        lines.append("|---|---|---|---|---|")
        for r in g["rows"]:
            v = f"v{r['version']}" if r["version"] is not None else "—"
            note = r["note"].replace("|", "\\|").replace("\n", " ")
            corr = f" (يصحّح v{r['corrects']})" if r["corrects"] is not None else ""
            lines.append(f"| {v} | {r['sha'] or '—'} | {r['at']} | {r['lane']} | {note}{corr} |")
        lines.append("")
    return "\n".join(lines)


def render_ts(doc):
    payload = json.dumps(doc, ensure_ascii=False)
    return (
        "// generated by scripts/solina-log.py - do not edit by hand\n"
        "export type DeployRow = { version: number | null; sha: string; at: string; lane: string; note: string; corrects: number | null };\n"
        "export type SlugGroup = { slug: string; count: number; from: number | null; to: number | null; last: string; recent: DeployRow[]; earlier: number; rows: DeployRow[] };\n"
        "export type Callout = { title: string; text: string; tone: string };\n"
        "export type SectionItem = { name?: string; detail?: string; value?: string; text?: string };\n"
        "export type Section = { title: string; label: string; type: string; items: SectionItem[] };\n"
        "export type LogDoc = { snapshotAt: string; generatedAt: string; totals: { rows: number; slugs: number; from: number | null; to: number | null; firstAt: string; lastAt: string }; callouts: Callout[]; sections: Section[]; groups: SlugGroup[] };\n"
        f"export const log: LogDoc = {payload};\n"
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-json", help="read a deploy_log dump instead of querying")
    ap.add_argument("--rules-file", default="docs/solina-log-rules.md",
                    help="hand-written intro: what works, the rules, our mistakes, the warnings")
    ap.add_argument("--out-dir", default="docs")
    ap.add_argument("--ts-out", help="also write a TS module for the published page")
    args = ap.parse_args()

    rows = json.load(open(args.from_json, encoding="utf-8")) if args.from_json else fetch_rows()
    if not rows:
        print("solina-log: ledger is empty, refusing to write an empty log", file=sys.stderr)
        return 1
    callouts, sections = parse_rules(args.rules_file)
    if not callouts:
        print(f"solina-log: no hand-written intro read from {args.rules_file}", file=sys.stderr)
        return 1
    doc = build(rows, callouts, sections)
    os.makedirs(args.out_dir, exist_ok=True)
    md_path = os.path.join(args.out_dir, "solina-log.md")
    with open(md_path, "w", encoding="utf-8") as f:
        f.write(render_md(doc))
    if args.ts_out:
        with open(args.ts_out, "w", encoding="utf-8") as f:
            f.write(render_ts(doc))
    t = doc["totals"]
    print(f"solina-log: {t['rows']} rows, {t['slugs']} slugs, v{t['from']} -> v{t['to']}, "
          f"{t['firstAt']} -> {t['lastAt']}; intro: {len(callouts)} notes, "
          f"{len(sections)} sections -> {md_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
