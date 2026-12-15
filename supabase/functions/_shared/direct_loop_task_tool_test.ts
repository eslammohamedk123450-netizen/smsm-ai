// The reminder tool on the direct loop: a task row, with the time the row holds.
//
// The failure this file is written against was measured on the live build on 15 Dec: «فكريني بعد
// عشر دقايق أشرب مياه» was answered with advice to use a reminders app, and no user_tasks row
// existed afterwards. The pass condition is the row, so every test here asserts what was written.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { directLoopTools } from "./direct_loop_tools.ts";
import { assertNoCommittingTool, type LoopTool, type LoopToolContext } from "./direct_loop.ts";

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

function surface(handler: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown }) {
  const calls: RpcCall[] = [];
  const client = {
    rpc: (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args });
      return Promise.resolve(handler(name, args));
    },
    from: () => {
      throw new Error("the reminder tool touches no table directly");
    },
  };
  const tools = directLoopTools({
    supabaseUrl: "https://project.test",
    serviceRoleKey: "service-key",
    fetchImpl: (async () => new Response("{}", { status: 200 })) as never,
    client,
  });
  return { tools, calls };
}

const ctx: LoopToolContext = {
  userId: "11111111-1111-4111-8111-111111111111",
  conversationId: "22222222-2222-4222-8222-222222222222",
  surface: "site",
  toolTexts: [],
};

function reminder(tools: LoopTool[]): LoopTool {
  const tool = tools.find((entry) => entry.name === "task.create");
  assert(tool, "the surface has no task.create");
  return tool;
}

Deno.test("a reminder ten minutes out writes one task row ten minutes out", async () => {
  const { tools, calls } = surface(() => ({
    data: [{ id: "33333333-3333-4333-8333-333333333333", next_run_at: new Date(Date.now() + 600_000).toISOString() }],
    error: null,
  }));
  const before = Date.now();
  const result = await reminder(tools).run({ title: "أشرب مياه", after_minutes: 10 }, ctx);
  const after = Date.now();
  assertEquals(result.ok, true);

  const call = calls.find((entry) => entry.name === "suly_task_create_for");
  assert(call, "the tool did not call suly_task_create_for");
  assertEquals(call!.args.p_user_id, ctx.userId);
  assertEquals(call!.args.p_cadence, "once");
  assertEquals(call!.args.p_title, "أشرب مياه");
  assertEquals(call!.args.p_source, "chat");
  const runAt = new Date(String(call!.args.p_run_at)).getTime();
  assert(runAt >= before + 9 * 60_000 && runAt <= after + 11 * 60_000, `run_at was ${call!.args.p_run_at}`);

  const data = result.data as { at_local?: string; task_id?: string; in_minutes?: number };
  assertEquals(data.task_id, "33333333-3333-4333-8333-333333333333");
  assertEquals(data.in_minutes, 10);
  // The confirmation he reads is the time the row holds, not a number she worked out herself.
  assert(typeof data.at_local === "string" && data.at_local.length > 0, "no local time came back");
});

Deno.test("a reminder with no time, or with an impossible one, is a failed step and writes nothing", async () => {
  for (const args of [{ title: "أشرب مياه" }, { title: "أشرب مياه", after_minutes: 0 }, { title: "أشرب مياه", after_minutes: 60 * 24 * 90 }]) {
    const { tools, calls } = surface(() => ({ data: [{ id: "x" }], error: null }));
    const result = await reminder(tools).run(args as Record<string, unknown>, ctx);
    assertEquals(result.ok, false);
    assertEquals(calls.length, 0, "a refused reminder still reached the database");
  }
});

Deno.test("a reminder with no words is refused", async () => {
  const { tools, calls } = surface(() => ({ data: [{ id: "x" }], error: null }));
  const result = await reminder(tools).run({ after_minutes: 10 }, ctx);
  assertEquals(result.ok, false);
  assertEquals(calls.length, 0);
});

Deno.test("a database that refuses the row is a sentence, not a claim that it was made", async () => {
  const { tools } = surface(() => ({ data: null, error: { message: "permission denied" } }));
  const result = await reminder(tools).run({ title: "أشرب مياه", after_minutes: 10 }, ctx);
  assertEquals(result.ok, false);
  assert(String(result.sentence ?? "").length > 0);
});

Deno.test("the reminder is on the surface and the surface still passes the committing-tool rule", async () => {
  const { tools } = surface(() => ({ data: [{ id: "x" }], error: null }));
  assertEquals(tools.map((tool) => tool.name), ["task.create", "document.read", "web.search", "memory.save"]);
  assertNoCommittingTool(tools);
});
