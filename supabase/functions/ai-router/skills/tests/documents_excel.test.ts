// Excel: the three things the upstream xlsx skill insists on that a grid of strings cannot do -
// a real formula instead of a typed result, a column width, and a frozen header row.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

Deno.test("document.excel: a cell that starts with = is a formula, not text", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.excel",
    {
      sheets: [{
        name: "المصروفات",
        rows: [["البند", "المبلغ"], ["إيجار", 1200], ["كهرباء", 300], ["الإجمالي", "=SUM(B2:B3)"]],
      }],
    },
    ctx,
  );
  assert(result.ok, result.text);
  assert(result.files && result.files.length === 1, "no file was produced");
});

Deno.test("document.excel: the formula, the width and the frozen header reach the sheet XML", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.excel",
    {
      sheets: [{
        name: "المصروفات",
        widths: [24, 12],
        freeze_header: true,
        rows: [["البند", "المبلغ"], ["إيجار", 1200], ["كهرباء", 300], ["الإجمالي", "=SUM(B2:B3)"]],
      }],
    },
    ctx,
  );
  assert(result.ok, result.text);
  const xml = latin1(capture.uploads.at(-1)!.bytes);
  assert(xml.includes("<f>SUM(B2:B3)</f>"), "the formula is not a formula");
  assert(!xml.includes("&gt;SUM(B2:B3)") && !xml.includes("=SUM(B2:B3)"), "the formula leaked as text");
  assert(xml.includes('width="24"'), "the column width did not reach the sheet");
  assert(xml.includes("<pane"), "the header row is not frozen");
});
