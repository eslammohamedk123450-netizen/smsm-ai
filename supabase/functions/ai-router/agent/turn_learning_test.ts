import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { learnFromStagedTurn } from "./turn_learning.ts";

/**
 * A stand-in for the Supabase client that records what was asked of it. Every chain resolves to an
 * empty success, so the test is about which stores a staged turn reaches, not about their replies.
 */
function recordingClient(options: { throwOn?: string } = {}) {
  const calls: string[] = [];
  const chain = (name: string): any => {
    if (options.throwOn && name.includes(options.throwOn)) throw new Error(`store down: ${name}`);
    calls.push(name);
    const handler: ProxyHandler<any> = {
      get: (_target, key) => {
        if (key === "then") return (resolve: (value: unknown) => void) => resolve({ data: null, error: null });
        return (...args: unknown[]) => {
          const label = `${name}.${String(key)}`;
          if (options.throwOn && label.includes(options.throwOn)) throw new Error(`store down: ${label}`);
          if (String(key) !== "insert" && String(key) !== "upsert") calls.push(label);
          return chain(label);
        };
      },
    };
    return new Proxy({}, handler);
  };
  const client = {
    from: (table: string) => chain(`from:${table}`),
    rpc: (name: string) => {
      if (options.throwOn && name.includes(options.throwOn)) throw new Error(`store down: ${name}`);
      calls.push(`rpc:${name}`);
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { client, calls };
}

const BASE = {
  userId: "user-1",
  conversationId: "conv-1",
  featureKey: "general",
  request: "لخص لي التقرير",
  answer: "التقرير اتلخص في ثلاث نقط، وأهم حاجة فيه الميزانية.",
  intent: "task",
  embedding: [0.1, 0.2, 0.3],
};

Deno.test("a staged turn still writes the cache and the account memory", async () => {
  const { client, calls } = recordingClient();
  const result = await learnFromStagedTurn({ ...BASE, supabase: client, surface: "telegram" });

  // The memory write goes to the one account store, not to a per-feature table.
  // The RPC is suly_memory_write now: the five account scopes replaced suly_account_memory_write, and
  // the write this test guards is the same one under its current name.
  assertEquals(calls.some((call) => call.includes("suly_memory_write")), true, calls.join(","));
  assertEquals(calls.some((call) => call.includes("suly_task_memory_store")), false, calls.join(","));
  assertEquals(calls.some((call) => call.includes("suly_semantic_cache_store")), true, calls.join(","));
  assertEquals(result.failed, []);
  assertEquals(result.ran.includes("account_memory"), true, JSON.stringify(result));
  assertEquals(result.ran.includes("semantic_cache"), true, JSON.stringify(result));
});

Deno.test("a chat turn feeds quick replies, and a task turn does not", async () => {
  const chat = recordingClient();
  // A short chat question with no work markers: that is what a quick reply is for.
  await learnFromStagedTurn({ ...BASE, intent: "chat", request: "ايه الفرق بين الموديلين دول", supabase: chat.client });
  assertEquals(chat.calls.some((call) => call.includes("suly_quick_reply_store")), true, chat.calls.join(","));

  const task = recordingClient();
  const result = await learnFromStagedTurn({ ...BASE, intent: "task", supabase: task.client });
  assertEquals(task.calls.some((call) => call.includes("suly_quick_reply_store")), false, task.calls.join(","));
  assertEquals(result.skipped.some((entry) => entry.step === "quick_reply"), true, JSON.stringify(result));
});

Deno.test("an explicit request to remember a skill is learned, and an ordinary turn is not", async () => {
  const asked = recordingClient();
  await learnFromStagedTurn({
    ...BASE,
    request: "احفظ دي كمهارة: راجع العقد وبعدها اكتب ملخص",
    supabase: asked.client,
  });
  assertEquals(asked.calls.some((call) => call.includes("user_learned_skills")), true, asked.calls.join(","));

  const ordinary = recordingClient();
  const result = await learnFromStagedTurn({ ...BASE, supabase: ordinary.client });
  assertEquals(ordinary.calls.some((call) => call.includes("user_learned_skills")), false, ordinary.calls.join(","));
  assertEquals(result.skipped.some((entry) => entry.step === "learned_skill"), true, JSON.stringify(result));
});

Deno.test("one store being down never takes the other three with it", async () => {
  const { client, calls } = recordingClient();
  const result = await learnFromStagedTurn({
    ...BASE,
    intent: "chat",
    request: "ايه الفرق بين الموديلين دول",
    supabase: client,
    stores: {
      // A store that throws, the way a database that is down would.
      rememberTurn: (() => { throw new Error("memory is down"); }) as never,
      storeLearnedSkillCandidate: async () => null,
      storeQuickReply: (await import("../../_shared/quick_replies_cache.ts")).storeQuickReply,
      lookupSemanticCache: (await import("../../_shared/semantic_cache.ts")).lookupSemanticCache,
      storeSemanticCache: (await import("../../_shared/semantic_cache.ts")).storeSemanticCache,
    },
  });

  assertEquals(result.failed, [{ step: "account_memory", reason: "memory is down" }]);
  // The cache write still happened, and so did the quick reply: the four are not a chain.
  assertEquals(calls.some((call) => call.includes("suly_semantic_cache_store")), true, calls.join(","));
  assertEquals(calls.some((call) => call.includes("suly_quick_reply_store")), true, calls.join(","));
});

Deno.test("an empty turn writes nothing at all", async () => {
  const { client, calls } = recordingClient();
  const result = await learnFromStagedTurn({ ...BASE, answer: "   ", supabase: client });
  assertEquals(calls, []);
  assertEquals(result.ran, []);
  assertEquals(result.skipped, [{ step: "all", reason: "empty_turn" }]);
});
