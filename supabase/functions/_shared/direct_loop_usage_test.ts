// supabase/functions/_shared/direct_loop_usage_test.ts
//
// The loop's cost is every call it makes. Measured at 23:18 on the first after-pass: three direct_path
// rows came back with a duration and null tokens, because the engine dropped the provider's usage, so
// a loop turn could not be compared with a plain one at all.
import { assertEquals } from "jsr:@std/assert@1";
import { runDirectLoop, type LoopCall, type LoopTool } from "./direct_loop.ts";

const tool: LoopTool = {
  name: "web.search",
  line: "بتدور في النت",
  kind: "read",
  args: ["query"],
  run: () => Promise.resolve({ ok: true, data: { hits: 1 }, sentence: "نتيجة" }),
};

function engine(calls: LoopCall[]) {
  let index = 0;
  return runDirectLoop({
    requestId: "req-1",
    callModel: () => Promise.resolve(calls[Math.min(index++, calls.length - 1)]),
    tools: [tool],
    recordStep: () => Promise.resolve(),
  }, {
    systemPrompt: "persona",
    context: { userId: "u1", conversationId: "c1", surface: "telegram" },
    messages: [{ role: "user", content: "السعر بكام النهارده؟" }],
    objective: "السعر بكام النهارده؟",
  });
}

Deno.test("a loop turn reports the tokens of every call it made, not just the last", async () => {
  const result = await engine([
    { ok: true, text: '```tool\n{"tool":"web.search","args":{"query":"سعر"}}\n```', promptTokens: 600, completionTokens: 20 },
    { ok: true, text: "السعر ٤٥ جنيه.", promptTokens: 800, completionTokens: 15 },
  ]);
  assertEquals(result.ok, true);
  assertEquals(result.promptTokens, 1400);
  assertEquals(result.completionTokens, 35);
});

Deno.test("a turn whose provider said nothing about usage reports nothing, not zero", async () => {
  // Changed on purpose, 15 Dec, when the cost columns were added: a zero is a number somebody would
  // believe later, and "this turn was free" is a claim no missing field supports. The row must read
  // "not recorded", which is what null means.
  const result = await engine([{ ok: true, text: "تمام." }]);
  assertEquals(result.promptTokens, undefined);
  assertEquals(result.completionTokens, undefined);
});

Deno.test("a step row carries the cost of the call that asked for it, and never the turn's total", async () => {
  // The turn total lives on the reply's row. A step that carried it would be added up with the other
  // steps and the reply's own call would be counted twice.
  const steps: { prompt_tokens?: number; completion_tokens?: number }[] = [];
  const calls: LoopCall[] = [
    { ok: true, text: '```tool\n{"tool":"web.search","args":{"query":"سعر"}}\n```', promptTokens: 600, completionTokens: 20 },
    { ok: true, text: "السعر ٤٥ جنيه.", promptTokens: 800, completionTokens: 15 },
  ];
  let index = 0;
  const result = await runDirectLoop({
    requestId: "req-2",
    callModel: () => Promise.resolve(calls[Math.min(index++, calls.length - 1)]),
    tools: [tool],
    recordStep: (row) => {
      steps.push(row);
      return Promise.resolve();
    },
  }, {
    systemPrompt: "persona",
    context: { userId: "u1", conversationId: "c1", surface: "telegram" },
    messages: [{ role: "user", content: "السعر بكام النهارده؟" }],
    objective: "السعر بكام النهارده؟",
  });
  assertEquals(result.promptTokens, 1400);
  assertEquals(steps.length, 1);
  assertEquals(steps[0].prompt_tokens, 600, "the step carries the call that asked for it");
  assertEquals(steps[0].completion_tokens, 20);
});
