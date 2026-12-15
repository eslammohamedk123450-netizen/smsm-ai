// supabase/functions/_shared/direct_loop_work_tool_test.ts
//
// The work door as a loop tool. Measured on his own Telegram thread on 15 Dec: the reply promised
// «هيجيلك في رسالة تانية» three times and the job row was written after the reply, so the promise
// could be made about work that did not exist yet. The tool is the fix: the row is written inside
// the turn, the tool answers, and only then is a sentence about it possible.
import { assertEquals } from "jsr:@std/assert@1";
import { workOpenTool } from "./direct_loop_tools.ts";
import { assertNoCommittingTool } from "./direct_loop.ts";

Deno.test("work.open opens the work and says so, so a sentence about it can follow", async () => {
  const opened: { objective: string; expectedSeconds?: number }[] = [];
  const tool = workOpenTool((order) => {
    opened.push(order);
    return Promise.resolve({ enqueued: true, jobId: "job-1" });
  });
  const result = await tool.run({ objective: "لخص كتاب إدارة الأعمال", expected_seconds: 90 }, {
    userId: "u1",
    conversationId: "c1",
    surface: "telegram",
    toolTexts: [],
  });
  assertEquals(result.ok, true);
  assertEquals(opened, [{ objective: "لخص كتاب إدارة الأعمال", expectedSeconds: 90 }]);
});

Deno.test("a door that could not open the work is a failed step, not a throw and not a promise", async () => {
  const tool = workOpenTool(() => Promise.resolve({ enqueued: false, reason: "enqueue_failed" }));
  const result = await tool.run({ objective: "لخص الكتاب" }, {
    userId: "u1",
    conversationId: "c1",
    surface: "telegram",
    toolTexts: [],
  });
  assertEquals(result.ok, false);
  assertEquals(result.code, "enqueue_failed");
});

Deno.test("an empty objective never reaches the queue", async () => {
  let called = 0;
  const tool = workOpenTool(() => {
    called += 1;
    return Promise.resolve({ enqueued: true });
  });
  const result = await tool.run({ objective: "   " }, {
    userId: "u1",
    conversationId: "c1",
    surface: "telegram",
    toolTexts: [],
  });
  assertEquals(result.ok, false);
  assertEquals(result.code, "empty_objective");
  assertEquals(called, 0);
});

Deno.test("the work tool is allowed on this surface: it writes to his own account and sends nothing", () => {
  const tool = workOpenTool(() => Promise.resolve({ enqueued: true }));
  assertNoCommittingTool([tool]);
  assertEquals(tool.kind, "write-own");
});
