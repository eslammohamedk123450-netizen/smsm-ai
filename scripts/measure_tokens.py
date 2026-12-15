"""Token counts for the reference-library measurement.

The deno script measures characters and writes the text itself; this counts tokens on that text, so
the number in the report is a tokenizer's answer rather than an estimate. o200k_base is used because
it is the tokenizer available offline here; it stands in for the provider's own, and it is applied to
both sides of every comparison, so the ratio holds even where the absolute count does not.
"""
import json
import sys

import tiktoken

enc = tiktoken.get_encoding("o200k_base")


def tok(text):
    return len(enc.encode(text or ""))


def main(path="/tmp/measure.json"):
    data = json.load(open(path, encoding="utf-8"))
    print(f"library: {data['library_entries']} entries, {data['library_chars']} characters, none of them carried")
    print()
    print(f"{'case':9} {'prompt_today':>13} {'prompt_now':>11} {'carried_today':>14} {'carried_now':>12} {'turn_today':>11} {'turn_now':>9} {'saved':>7}")
    for case in data["cases"]:
        print(
            f"{case['case']:9} "
            f"{case['prompt_today_chars']:>6}/{tok(case['prompt_today']):<6} "
            f"{case['prompt_now_chars']:>5}/{tok(case['prompt_now']):<5} "
            f"{len(case['carried_today']):>6}/{tok(case['carried_today']):<7} "
            f"{len(case['carried_now']):>6}/{tok(case['carried_now']):<5} "
            f"{case['turn_today_chars']:>5}/{tok(case['turn_today']):<5} "
            f"{case['turn_now_chars']:>4}/{tok(case['turn_now']):<4} "
            f"{tok(case['turn_today']) - tok(case['turn_now']):>7}"
        )
    print()
    print("(each cell is characters/tokens; the last column is tokens saved on the whole turn)")
    for case in data["cases"]:
        if case.get("part_label"):
            print(f"  {case['case']}: {case.get('document_chars')} chars in {case.get('document_parts')} parts, "
                  f"answered from «{case['part_label']}»")


if __name__ == "__main__":
    main(*sys.argv[1:])
