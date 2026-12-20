import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { readBrainTaskPayload } from "../_shared/brain_task_payload.ts";
import { chatConversationFor, conversationForTask, handJobToWorker, jobRoute, wakeWorkerForUser } from "./index.ts";

const owner = "123e4567-e89b-42d3-a456-426614174000";
const other = "123e4567-e89b-42d3-a456-426614174001";
const taskId = "123e4567-e89b-42d3-a456-426614174002";
const jobId = "123e4567-e89b-42d3-a456-426614174003";

Deno.test("scheduled Brain payload accepts matching owner and UUID task", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "  build a feature  " },
  }), { userId: owner, taskId, jobId, objective: "build a feature", companyPart: false });
});

Deno.test("scheduled Brain payload rejects cross-user identity", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: other, task_id: taskId, objective: "do work" },
  }), null);
});

Deno.test("scheduled Brain payload rejects missing task IDs and empty objectives", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: "not-a-uuid", objective: " " },
  }), null);
});

Deno.test("a company part carries companyPart, which is what the router reads", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "write the marketing part", company_part: true },
  }), { userId: owner, taskId, jobId, objective: "write the marketing part", companyPart: true });
});

Deno.test("a document summary job belongs to the worker, not to the fallback tick", () => {
  // On 15 Dec at 20:33 the tick claimed this job, found no handler for it and failed it, so the
  // summary he asked for was never produced - the chat_work job beside it answered instead, on the
  // generic agent route, with «الرجاء إرسال رابط ملف». The route is the guard against that.
  assertEquals(jobRoute("document_summary"), "worker");
  // The write a turn could not wait for: the worker asks the model and writes the row.
  assertEquals(jobRoute("memory_judgement"), "worker");
  assertEquals(jobRoute("chat_work"), "chat_work");
  assertEquals(jobRoute("brain_task"), "brain_task");
  assertEquals(jobRoute("user_task"), "user_task");
  // The route is gone because the job is gone: the owner's instruction on 14 Dec was «امنعيهم
  // يفتحوا الجيميل غير بالطلب», and the mail check job read a table that does not exist, so it
  // never ran. A route that returns a no-op is a route someone turns back on; an unsupported
  // job type is refused by the tick before any handler is looked for.
  assertEquals(jobRoute("mail_check"), "unsupported");
  assertEquals(jobRoute("something_else"), "unsupported");
});

Deno.test("the fallback tick wakes the worker with the user's own token", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify({ accepted: true }), { status: 202 }));
  }) as unknown as typeof fetch;
  const woken = await wakeWorkerForUser(
    { supabaseUrl: "https://project.example", accessToken: "user-jwt" },
    fetchImpl,
  );
  assertEquals(woken, true);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url, "https://project.example/functions/v1/agent-task-worker");
  assertEquals(calls[0].init.method, "POST");
  assertEquals((calls[0].init.headers as Record<string, string>).Authorization, "Bearer user-jwt");
});

Deno.test("no user token means no wake and no request", async () => {
  let called = false;
  const fetchImpl = (() => {
    called = true;
    return Promise.resolve(new Response("{}", { status: 202 }));
  }) as unknown as typeof fetch;
  assertEquals(await wakeWorkerForUser({ supabaseUrl: "https://project.example", accessToken: null }, fetchImpl), false);
  assertEquals(called, false);
});

Deno.test("a hand-off releases the claim even when the worker cannot be woken", async () => {
  const rpc: { name: string; args: Record<string, unknown> }[] = [];
  const ctx = {
    supabaseUrl: "https://project.example",
    serviceRoleKey: "service-key",
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        rpc.push({ name, args });
        return Promise.resolve({ data: true, error: null });
      },
    },
    workerId: "scheduled-batch-1",
    sessions: { forUser: () => Promise.resolve(null) },
    botToken: null,
  } as unknown as Parameters<typeof handJobToWorker>[1];
  // The wake takes its fetch explicitly now; this test only cares about the row order, so the stub
  // never answers.
  const woken = await handJobToWorker({ id: jobId, user_id: owner }, ctx, (() => Promise.resolve(new Response("no", { status: 503 }))) as unknown as typeof fetch);
  assertEquals(woken, false);
  // Both go, in this order, whether or not the wake lands: the row is queued again first and the
  // claim row released second, so the job is never left running with nothing behind it.
  assertEquals(rpc.map((call) => call.name), ["suly_requeue_agent_task_job", "suly_release_agent_job_claim"]);
  assertEquals(rpc[0].args.p_job_id, jobId);
  assertEquals(rpc[0].args.p_claimed_by, "scheduled-batch-1");
  assertEquals(rpc[1].args.p_claimed_by, "scheduled-batch-1");
});

Deno.test("a hand-off gives the claimed row back the moment the worker is awake", async () => {
  // The batch claim this tick takes is not the worker's. On 15 Dec at 20:49 two rows sat running
  // under the scheduler with nothing behind them, and the summary retry queued behind them at
  // available_at 18:50:18 never ran because a running job blocks its own lane.
  const rpc: { name: string; args: Record<string, unknown> }[] = [];
  const ctx = {
    supabaseUrl: "https://project.example",
    serviceRoleKey: "service-key",
    admin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        rpc.push({ name, args });
        return Promise.resolve({ data: true, error: null });
      },
    },
    workerId: "scheduled-batch-2",
    sessions: { forUser: () => Promise.resolve({ accessToken: "user-jwt" }) },
    botToken: null,
  } as unknown as Parameters<typeof handJobToWorker>[1];
  const fetchImpl = (() =>
    Promise.resolve(new Response(JSON.stringify({ accepted: true }), { status: 202 }))) as unknown as typeof fetch;
  const woken = await handJobToWorker({ id: jobId, user_id: owner }, ctx, fetchImpl);
  assertEquals(woken, true);
  const requeue = rpc.find((call) => call.name === "suly_requeue_agent_task_job");
  assertEquals(Boolean(requeue), true, "the hand-off did not give the row back");
  assertEquals(requeue!.args.p_job_id, jobId);
  assertEquals(requeue!.args.p_claimed_by, "scheduled-batch-2");
  assertEquals(Boolean(rpc.find((call) => call.name === "suly_release_agent_job_claim")), true);
});

Deno.test("the row is queued before the worker is woken, or the wake is wasted", async () => {
  // A worker woken against a row that is still running cannot claim it: the wake does nothing and the
  // row sits running for the rest of its lease, blocking its lane. The order is the fix.
  const order: string[] = [];
  const ctx = {
    supabaseUrl: "https://project.example",
    serviceRoleKey: "service-key",
    admin: {
      rpc: (name: string) => {
        order.push(name);
        return Promise.resolve({ data: true, error: null });
      },
    },
    workerId: "scheduled-batch-3",
    sessions: { forUser: () => Promise.resolve({ accessToken: "user-jwt" }) },
    botToken: null,
  } as unknown as Parameters<typeof handJobToWorker>[1];
  const fetchImpl = (() => {
    order.push("wake");
    return Promise.resolve(new Response(JSON.stringify({ accepted: true }), { status: 202 }));
  }) as unknown as typeof fetch;
  await handJobToWorker({ id: jobId, user_id: owner }, ctx, fetchImpl);
  const requeueAt = order.indexOf("suly_requeue_agent_task_job");
  const wakeAt = order.indexOf("wake");
  assertEquals(requeueAt >= 0, true, "the hand-off never gave the row back");
  assertEquals(wakeAt >= 0, true, "the hand-off never woke the worker");
  assertEquals(requeueAt < wakeAt, true, `the worker is woken before the row is queued: ${order.join(" -> ")}`);
});

// ---------------------------------------------------------------------------
// Where a task's answer lands
// ---------------------------------------------------------------------------

function ctxWith(tables: Record<string, Array<Record<string, unknown>>>, inserted?: Array<Record<string, unknown>>) {
  return {
    supabaseUrl: "https://example.test",
    serviceRoleKey: "k",
    admin: {
      from(table: string) {
        const rows = [...(tables[table] ?? [])];
        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: () => builder,
          not: (column: string) => {
            const kept = rows.filter((row) => row[column] !== null && row[column] !== undefined);
            rows.length = 0;
            rows.push(...kept);
            return builder;
          },
          order: (column: string, options?: { ascending?: boolean }) => {
            rows.sort((a, b) => {
              const av = String(a[column] ?? "");
              const bv = String(b[column] ?? "");
              return options?.ascending === false ? bv.localeCompare(av) : av.localeCompare(bv);
            });
            return builder;
          },
          limit: () => Promise.resolve({ data: rows }),
          maybeSingle: () => Promise.resolve({ data: rows[0] ?? null }),
          insert: (values: Record<string, unknown>) => {
            inserted?.push({ table, ...values });
            return {
              select: () => ({ single: () => Promise.resolve({ data: { id: "created-conv" } }) }),
            };
          },
        };
        return builder;
      },
      rpc: (fn: string) => {
        inserted?.push({ table: "rpc", fn });
        return Promise.resolve({ data: null, error: null });
      },
    },
    workerId: "w",
    sessions: {} as never,
    botToken: null,
  } as never;
}

Deno.test("a reminder answers in the chat he talks in", async () => {
  const ctx = ctxWith({
    telegram_links: [{ telegram_user_id: 555 }],
    telegram_chats: [{ conversation_id: "chat-1", updated_at: "2026-12-15T18:02:00Z" }],
  });
  assertEquals(await chatConversationFor(ctx, "u-1"), "chat-1");
});

Deno.test("with his chat and a group, the newest one with a conversation wins", async () => {
  // telegram_chats has a row per chat the bot has seen him in: his own and any group. The row that
  // comes back must not be whatever the planner likes - a reminder about water in a family group is
  // not a detail.
  const ctx = ctxWith({
    telegram_links: [{ telegram_user_id: 555 }],
    telegram_chats: [
      { conversation_id: "group-old", updated_at: "2026-12-10T09:00:00Z" },
      { conversation_id: null, updated_at: "2026-12-16T12:00:00Z" },
      { conversation_id: "chat-new", updated_at: "2026-12-15T18:02:00Z" },
    ],
  });
  assertEquals(await chatConversationFor(ctx, "u-1"), "chat-new");
});

Deno.test("an account with no chat has no conversation to fall back to", async () => {
  assertEquals(await chatConversationFor(ctxWith({}), "u-1"), null);
  assertEquals(
    await chatConversationFor(ctxWith({ telegram_links: [{ telegram_user_id: 555 }] }), "u-1"),
    null,
  );
  assertEquals(
    await chatConversationFor(ctxWith({
      telegram_links: [{ telegram_user_id: 555 }],
      telegram_chats: [{ conversation_id: null, updated_at: "2026-12-16T12:00:00Z" }],
    }), "u-1"),
    null,
  );
});

Deno.test("a reminder borrows his chat; every other task keeps a thread of its own", async () => {
  // The stamp is permanent. A recurring task that borrowed his chat would write its reports into it
  // for good, so the chat is only for reminders.
  const chatTables = {
    telegram_links: [{ telegram_user_id: 555 }],
    telegram_chats: [{ conversation_id: "chat-1", updated_at: "2026-12-15T18:02:00Z" }],
  };
  const reminderWrites: Array<Record<string, unknown>> = [];
  const reminder = await conversationForTask(ctxWith(chatTables, reminderWrites), "u-1", "t-1", "اشرب مياه", null, "reminder");
  assertEquals(reminder, "chat-1");
  assertEquals(reminderWrites.some((w) => w.table === "suly_conversations"), false, "no thread is made for a reminder");

  const taskWrites: Array<Record<string, unknown>> = [];
  const task = await conversationForTask(ctxWith(chatTables, taskWrites), "u-1", "t-2", "تقرير يومي", null, "daily");
  assertEquals(task, "created-conv", "a daily report gets a thread of its own even though a chat exists");
  assertEquals(taskWrites.some((w) => w.table === "suly_conversations"), true);
});

Deno.test("a task with a conversation already on its row keeps it, whatever kind it is", async () => {
  const writes: Array<Record<string, unknown>> = [];
  const kept = await conversationForTask(ctxWith({}, writes), "u-1", "t-3", "x", "existing-conv", "reminder");
  assertEquals(kept, "existing-conv");
  assertEquals(writes.length, 0);
});

// Added with the conversion on 17 Dec: the wake took the global fetch as a default parameter, so a
// caller that never said how to reach the worker still reached the network. It refuses now.
Deno.test("a scheduler wake with no injected fetch refuses instead of reading the live network", async () => {
  let threw = false;
  try {
    await wakeWorkerForUser(
      { supabaseUrl: "https://project.example", accessToken: "jwt" },
      undefined as unknown as typeof fetch,
    );
  } catch (error) {
    threw = true;
    assert(String(error).includes("needs an injected fetchImpl"), String(error));
  }
  assert(threw, "the wake ran without a fetch instead of refusing");
});
