import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { recordDocumentFailure } from "./document_failure_record.ts";

Deno.test("a failure that writes its row says so, and the row carries the reason", async () => {
  const written: Array<{ reason: string; detail: string; requestId: string }> = [];
  const outcome = await recordDocumentFailure(async (row) => { written.push(row as never); }, {
    requestId: "req-1",
    reason: "document_answer_failed",
    detail: "boom",
  });
  assertEquals(outcome, "written");
  assertEquals(written.length, 1);
  assertEquals(written[0].reason, "document_answer_failed");
  assertEquals(written[0].detail, "boom");
});

Deno.test("a writer that throws leaves a trace instead of silence", async () => {
  const lines: string[] = [];
  const outcome = await recordDocumentFailure(
    async () => { throw new Error("insert failed"); },
    { requestId: "req-2", reason: "document_resolve_failed", detail: "bad" },
    (line) => lines.push(line),
  );
  assertEquals(outcome, "logged");
  assertEquals(lines.length, 1);
  assertEquals(lines[0].includes("document_resolve_failed"), true);
  assertEquals(lines[0].includes("insert failed"), true, "the reason the write failed is dropped");
});

Deno.test("the detail is cut, so one long message cannot bloat the row", async () => {
  const written: Array<{ detail: string }> = [];
  await recordDocumentFailure(async (row) => { written.push(row as never); }, {
    requestId: "req-3",
    reason: "document_answer_failed",
    detail: "x".repeat(900),
  });
  assertEquals(written[0].detail.length, 300);
});
