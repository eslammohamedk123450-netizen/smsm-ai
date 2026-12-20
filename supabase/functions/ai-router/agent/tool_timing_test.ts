import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { toolTiming, ToolStartQueue } from "./tool_timing.ts";

Deno.test("a tool's start and end never invert, whichever clock answered", () => {
  const start = Date.parse("2026-12-20T17:01:10.000Z");
  const end = toolTiming(start, start + 12_700);
  assertEquals(end.started_at, "2026-12-20T17:01:10.000Z");
  assertEquals(end.completed_at, "2026-12-20T17:01:22.700Z");
  // The measured defect: the end clock read earlier than the start clock.
  const skewed = toolTiming(start, start - 400);
  assertEquals(skewed.started_at, "2026-12-20T17:01:10.000Z");
  assertEquals(skewed.completed_at, "2026-12-20T17:01:10.000Z");
  assertEquals(Date.parse(skewed.completed_at) >= Date.parse(skewed.started_at), true);
  // No start recorded: the row says the call took nothing rather than inventing a start.
  const unknown = toolTiming(null, start);
  assertEquals(unknown.started_at, "2026-12-20T17:01:10.000Z");
  assertEquals(unknown.completed_at, "2026-12-20T17:01:10.000Z");
});

Deno.test("two identical calls at once keep their own starts", () => {
  const queue = new ToolStartQueue();
  queue.begin("web.search", 1_000);
  queue.begin("web.search", 3_000);
  assertEquals(queue.current("web.search"), 1_000);
  queue.end("web.search");
  assertEquals(queue.current("web.search"), 3_000, "the second call lost its start when the first ended");
  queue.end("web.search");
  assertEquals(queue.current("web.search"), null);
});
