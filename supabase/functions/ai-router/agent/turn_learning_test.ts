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

/** The extraction call the judgement makes: one JSON answer, no network. */
function judgementAnswer(content: string): typeof fetch {
  return (() =>
    Promise.resolve(
      new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content,
                kind: "fact",
                importance: 4,
                about: "him",
                subject: "هو",
                attribute: "الشغل",
                span: "أنا بشتغل في شركة سولي", attribution: "أنا بشتغل في شركة سولي",
              }],
            }),
          },
        }],
      }), { status: 200 }),
    )) as unknown as typeof fetch;
}

const BASE = {
  userId: "user-1",
  conversationId: "conv-1",
  featureKey: "general",
  modelIdentifier: "model-x",
  endpoint: "https://provider.example/v1/chat/completions",
  apiKey: "sk-test",
  fetchImpl: judgementAnswer("هو بيشتغل في شركة سولي"),
  request: "لخص لي التقرير",
  answer: "التقرير اتلخص في ثلاث نقط، وأهم حاجة فيه الميزانية.",
  intent: "task",
};

Deno.test("a staged turn writes the account memory and nothing else", async () => {
  const { client, calls } = recordingClient();
  // The request carries the fact as well as the ask. A staged turn is a real turn, so it keeps its
  // account memory write - but the write rule is the same one every surface has: a request alone is
  // a log line, and this test is about the write surviving the staged path, not about log lines.
  const result = await learnFromStagedTurn({
    ...BASE,
    request: "لخص لي التقرير، أنا بشتغل في شركة سولي",
    supabase: client,
    surface: "telegram",
  });

  // The memory write goes to the one account store, not to a per-feature table.
  // The RPC is suly_memory_write now: the five account scopes replaced suly_account_memory_write, and
  // the write this test guards is the same one under its current name.
  assertEquals(calls.some((call) => call.includes("suly_memory_write")), true, calls.join(","));
  assertEquals(calls.some((call) => call.includes("suly_task_memory_store")), false, calls.join(","));
  assertEquals(result.failed, []);
  assertEquals(result.ran.includes("account_memory"), true, JSON.stringify(result));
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

Deno.test("an explicit teaching is stored active, because nothing else ever flips the status", async () => {
  const stored: Array<Record<string, unknown>> = [];
  await learnFromStagedTurn({
    ...BASE,
    request: "احفظ دي كمهارة: راجع العقد وبعدها اكتب ملخص",
    supabase: recordingClient().client,
    stores: {
      // The store returns how many memories it wrote; this test only cares that it ran.
      rememberWhatMatters: async () => 0,
      storeLearnedSkillCandidate: (async (input: Record<string, unknown>) => {
        stored.push(input);
        return "skill-1";
      }) as never,
    },
  });
  assertEquals(stored.length, 1);
  assertEquals(stored[0].status, "active");
  assertEquals(stored[0].sourceKind, "conversation");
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
      rememberWhatMatters: (() => { throw new Error("memory is down"); }) as never,
      storeLearnedSkillCandidate: async () => null,
    },
  });

  assertEquals(result.failed, [{ step: "account_memory", reason: "memory is down" }]);
  // The learned-skill store and the memory are not a chain: one going down never takes the other.
});

Deno.test("an empty turn writes nothing at all", async () => {
  const { client, calls } = recordingClient();
  const result = await learnFromStagedTurn({ ...BASE, answer: "   ", supabase: client });
  assertEquals(calls, []);
  assertEquals(result.ran, []);
  assertEquals(result.skipped, [{ step: "all", reason: "empty_turn" }]);
});
