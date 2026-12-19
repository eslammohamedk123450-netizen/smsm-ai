#!/usr/bin/env python3
"""Generate سجل سولينا from the deploy ledger.

    scripts/solina-log.py                      # read public.deploy_log, write the log
    scripts/solina-log.py --from-json dump.json

`deploy_log` is the ledger: one row per deploy (slug, version, sha, lane, note,
deployed_at, corrects_version). This script turns it into the log the owner reads:
grouped by slug, ordered by version, every row carrying its version, sha, date and
note. It is generated because a hand-written log is stale the moment it is written -
the build moves faster than the writing.

Two things are written by hand and must stay written by hand: the note about the
ai-router loop, and the warning that the log is generated. The ledger records
deploys, not routes, so no query can produce the first one; and the second one is
about this script itself. Both live in the constants below, which is where the hand
editing belongs - editing the generated page gets erased by the next run.
"""
import argparse
import datetime
import json
import os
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

# ---- hand-written. Not derivable from the ledger. Edit here, never in the page. ----
GENERATED_WARNING = (
    "السجل ده بيتولّد من الدفتر بأمر واحد. أي تعديل بإيد جوه الصفحة هيتمسح في التوليد "
    "اللي بعده - اللي عايز يتكتب بإيد مكانه هنا في المقدمة، جوه السكربت نفسه."
)
LOOP_NOTE = (
    "أي سطر هنا بيقول إن اللفة عدّت على ai-router بقى غلط لما suly_direct_loop مفعّل. "
    "الدفتر بيسجّل نشرات مش مسارات، فالسطور دي بتقول إيه اللي اتنشر - مش إيه اللي بيعدّي "
    "فين. المسار بيتقرا من الكود، مش من الجدول."
)
PREAMBLE = [
    {"title": "السجل مولّد", "text": GENERATED_WARNING, "tone": "warning"},
    {"title": "اللفة مش على ai-router", "text": LOOP_NOTE, "tone": "warning"},
]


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


def build(rows):
    groups = {}
    for r in rows:
        groups.setdefault(r["slug"], []).append(r)
    out = []
    for slug, items in groups.items():
        items.sort(key=lambda r: (r["version"] is None, r["version"] or 0, r["id"]))
        versions = [r["version"] for r in items if r["version"] is not None]
        out.append({
            "slug": slug,
            "count": len(items),
            "from": min(versions) if versions else None,
            "to": max(versions) if versions else None,
            "last": max(r["deployed_at"] for r in items),
            "rows": [
                {
                    "version": r["version"],
                    "sha": (r["sha"] or "").strip(),
                    "at": r["deployed_at"],
                    "lane": r["lane"] or "",
                    "note": (r["note"] or "").strip(),
                    "corrects": r["corrects_version"],
                }
                for r in items
            ],
        })
    out.sort(key=lambda g: (-g["count"], g["slug"]))
    versions = [r["version"] for r in rows if r["version"] is not None]
    # When this file was built, as distinct from the newest row in the ledger. The log is written after
    # a publish, so it is always one step behind what is live; a page that does not say when it was
    # taken reads as a live page, and a snapshot claiming to be live is worse than a late one.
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
        "preamble": PREAMBLE,
        "groups": out,
    }


def render_md(doc):
    t = doc["totals"]
    lines = ["# سجل سولينا", ""]
    lines.append(f"**snapshot — اتولّد {doc['snapshotAt']}.** "
                 f"آخر صف في الدفتر وقت التوليد: {t['lastAt']}. "
                 f"{t['rows']} صف، {t['slugs']} مدخل، من v{t['from']} لـ v{t['to']}.")
    lines.append("")
    lines.append("السجل بيتولّد بعد النشرة، فهو دايماً ورا الحي بخطوة: الحي ممكن يكون أحدث من آخر صف هنا.")
    lines.append("")
    for p in doc["preamble"]:
        lines.append(f"> **{p['title']}** — {p['text']}")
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
        "export type SlugGroup = { slug: string; count: number; from: number | null; to: number | null; last: string; rows: DeployRow[] };\n"
        "export type Preamble = { title: string; text: string; tone: string };\n"
        "export type LogDoc = { generatedAt: string; totals: { rows: number; slugs: number; from: number | null; to: number | null; firstAt: string; lastAt: string }; preamble: Preamble[]; groups: SlugGroup[] };\n"
        f"export const log: LogDoc = {payload};\n"
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-json", help="read a deploy_log dump instead of querying")
    ap.add_argument("--out-dir", default="docs")
    ap.add_argument("--ts-out", help="also write a TS module for the published page")
    args = ap.parse_args()

    rows = json.load(open(args.from_json, encoding="utf-8")) if args.from_json else fetch_rows()
    if not rows:
        print("solina-log: ledger is empty, refusing to write an empty log", file=sys.stderr)
        return 1
    doc = build(rows)
    os.makedirs(args.out_dir, exist_ok=True)
    md_path = os.path.join(args.out_dir, "solina-log.md")
    with open(md_path, "w", encoding="utf-8") as f:
        f.write(render_md(doc))
    if args.ts_out:
        with open(args.ts_out, "w", encoding="utf-8") as f:
            f.write(render_ts(doc))
    t = doc["totals"]
    print(f"solina-log: snapshot {doc['snapshotAt']}, {t['rows']} rows, {t['slugs']} slugs, v{t['from']} -> v{t['to']}, "
          f"{t['firstAt']} -> {t['lastAt']} -> {md_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
