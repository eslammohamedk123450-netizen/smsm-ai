import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  assertNoCommittingTool,
  directLoopEnabledForUser,
  directLoopEnabledForUserFromStore,
  resetLoopFlagCache,
  loadLoopFlag,
  readToolBlock,
  resumeLineFor,
  runDirectLoop,
  similarArgs,
  UNKNOWN_TOOL_SENTENCE,
  type LoopMessage,
  type LoopStepRow,
  type LoopTool,
} from "./direct_loop.ts";
import { factComesFromTool } from "./direct_loop_tools.ts";

function tool(name: string, kind: "read" | "write-own" = "read", args: string[] = []): LoopTool {
  return {
    name,
    line: "test",
    kind,
    args,
    run: async () => ({ ok: true, data: { value: name } }),
  };
}

function scripted(replies: string[]) {
  const seen: LoopMessage[][] = [];
  let index = 0;
  return {
    seen,
    callModel: (messages: LoopMessage[]) => {
      seen.push(messages.map((message) => ({ ...message })));
      const text = replies[index++] ?? "الجواب";
      return Promise.resolve({ ok: true, text });
    },
  };
}

Deno.test("the block is read, and the reply he reads has none of it", () => {
  const parsed = readToolBlock('خلاص، هدور.\n```tool\n{"tool":"web.search","args":{"query":"x"}}\n```');
  assertEquals(parsed.text, "خلاص، هدور.");
  assertEquals(parsed.call, { tool: "web.search", args: { query: "x" } });
  assertEquals(readToolBlock("رد عادي").call, null);
});

Deno.test("one reply per turn: the answer is the text with no block, and only that", async () => {
  const script = scripted(['```tool\n{"tool":"web.search","args":{}}\n```', "ده الجواب النهائي."]);
  const steps: LoopStepRow[] = [];
  const result = await runDirectLoop(
    {
      requestId: "r1",
      callModel: script.callModel,
      tools: [tool("web.search")],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
    },
    { systemPrompt: "persona", messages: [{ role: "user", content: "دور" }], objective: "دور", context: { userId: "u1", conversationId: "c1", surface: null } },
  );
  assertEquals(result.stopped, "answered");
  assertEquals(result.text, "ده الجواب النهائي.");
  assertEquals(steps.length, 1);
  assertEquals(steps[0].tool, "web.search");
  assertEquals(steps[0].status, "ok");
  assert(steps[0].turn_ms >= 0, "the step carries the turn's wall clock");
});

Deno.test("a budget stop is honest and resumable: it stops, says so, and writes where to continue", async () => {
  const always = scripted(Array.from({ length: 10 }, () => '```tool\n{"tool":"web.search","args":{}}\n```'));
  const resumes: Array<{ objective: string; done: string }> = [];
  const steps: LoopStepRow[] = [];
  const result = await runDirectLoop(
    {
      requestId: "r2",
      callModel: always.callModel,
      tools: [tool("web.search")],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
      maxSteps: 2,
    },
    {
      systemPrompt: "persona",
      messages: [{ role: "user", content: "دور كتير" }],
      objective: "دور كتير",
      context: { userId: "u1", conversationId: "c1", surface: null },
      onResume: (resume) => {
        resumes.push(resume);
        return Promise.resolve();
      },
    },
  );
  assertEquals(result.stopped, "budget");
  assertEquals(steps.length, 2);
  assertEquals(resumes.length, 1, "a budget stop writes one resume point");
  assertEquals(resumes[0].objective, "دور كتير");
  assert(resumes[0].done.includes("web.search"), resumes[0].done);
  // The closing call is told what happened, and the reply is a sentence rather than a step.
  const lastCall = always.seen.at(-1) ?? [];
  assert(lastCall.some((message) => message.content.includes("الوقت المخصص")), "the closing call is told the budget ran out");
  assertEquals(readToolBlock(result.text).call, null);
});

Deno.test("a resume line names the work and says to continue, not to start over", () => {
  const line = resumeLineFor({ objective: "لخص الكتاب", done: "document.read (تم)" });
  assert(line.includes("لخص الكتاب"));
  assert(line.includes("كمّل من هنا"));
});

Deno.test("an unknown tool is said once; asking twice ends the turn with that sentence", async () => {
  const twice = scripted([
    '```tool\n{"tool":"mail.send","args":{}}\n```',
    '```tool\n{"tool":"mail.send","args":{}}\n```',
  ]);
  const steps: LoopStepRow[] = [];
  const result = await runDirectLoop(
    {
      requestId: "r3",
      callModel: twice.callModel,
      tools: [tool("web.search")],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
    },
    { systemPrompt: "persona", messages: [{ role: "user", content: "ابعت" }], objective: "ابعت", context: { userId: "u1", conversationId: "c1", surface: null } },
  );
  assertEquals(result.stopped, "unknown_tool");
  assertEquals(result.text, UNKNOWN_TOOL_SENTENCE);
  assertEquals(steps.filter((step) => step.status === "unknown_tool").length, 2);
});

Deno.test("a tool that throws is data she reads, never the end of the turn", async () => {
  const thrower: LoopTool = {
    name: "web.search",
    line: "test",
    kind: "read",
    args: [],
    run: () => Promise.reject(new Error("boom")),
  };
  const script = scripted(['```tool\n{"tool":"web.search","args":{}}\n```', "معلش، البحث ماردّش."]);
  const steps: LoopStepRow[] = [];
  const result = await runDirectLoop(
    {
      requestId: "r4",
      callModel: script.callModel,
      tools: [thrower],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
    },
    { systemPrompt: "persona", messages: [{ role: "user", content: "دور" }], objective: "دور", context: { userId: "u1", conversationId: "c1", surface: null } },
  );
  assertEquals(result.stopped, "answered");
  assertEquals(result.text, "معلش، البحث ماردّش.");
  assertEquals(steps[0].status, "failed");
  assertEquals(steps[0].error_code, "threw");
});

Deno.test("the surface cannot commit him: a sending tool is refused by name", () => {
  let threw = false;
  try {
    assertNoCommittingTool([tool("mail.send")]);
  } catch {
    threw = true;
  }
  assert(threw, "a tool named like a send must be refused");

  threw = false;
  try {
    assertNoCommittingTool([{ ...tool("pay.card"), kind: "commit" as never }]);
  } catch {
    threw = true;
  }
  assert(threw, "a kind outside the two the loop allows must be refused");
  assertNoCommittingTool([tool("document.read"), tool("memory.save", "write-own")]);
});

Deno.test("a fact copied from a tool result is not saved as something he said", () => {
  const page = "قال الدكتور إن المشروع اتنقل لمرحلة تانية، والموعد بقى الشهر الجاي بإذن الله";
  assert(factComesFromTool("المشروع اتنقل لمرحلة تانية والموعد بقى الشهر الجاي", [page]));
  assert(!factComesFromTool("بيحب يقرا عن التاريخ", [page]));
  assert(!factComesFromTool("قصير", [page]), "a short fact cannot be a copy of a paragraph");
  // Measured live on 15 Dec: this fact is about him and shares only the topic phrase with the
  // results, and the run-based rule refused it. A conclusion about him is not a copy.
  const results = "آخر أخبار الذكاء الاصطناعي في مصر اليوم: إعلان عن مركز تميّز في القاهرة، وتفاصيل عن شركة كرنك.";
  assert(!factComesFromTool("هو متابع أخبار الذكاء الاصطناعي في مصر.", [results]));
});

Deno.test("the flag can be narrowed to named accounts, so a proof never runs in his own chat", () => {
  const envWith = (values: Record<string, string>) => (key: string) => values[key];
  const on = envWith({ S0LY_DIRECT_LOOP: "on" });
  const onForOne = envWith({ S0LY_DIRECT_LOOP: "on", S0LY_DIRECT_LOOP_USERS: "acct-1, acct-2" });
  // Off is off, whoever asks.
  assertEquals(directLoopEnabledForUser("acct-1", envWith({})), false);
  // On with no list keeps the old meaning: the flag alone decides.
  assertEquals(directLoopEnabledForUser("acct-1", on), true);
  // On with a list is only those accounts.
  assertEquals(directLoopEnabledForUser("acct-1", onForOne), true);
  assertEquals(directLoopEnabledForUser(" acct-2 ", onForOne), true);
  assertEquals(directLoopEnabledForUser("someone-else", onForOne), false);
  assertEquals(directLoopEnabledForUser(null, onForOne), false);
});


// The switch is a row now, not two secrets: the secrets needed a permission neither lane holds, so a
// flag nobody could flip. These are the four readings that decide a turn, and the fifth that decides
// what a turn does when the row cannot be read at all.

const PROOF = "a0568e9e-4919-447b-b69e-f129739711dc";

function flagRow(options: { enabled?: boolean; users?: string[]; fail?: boolean } = {}) {
  const fetchImpl = ((url: string) => {
    if (options.fail) return Promise.resolve(new Response("no", { status: 500 }));
    assert(url.includes("suly_direct_loop"), url);
    return Promise.resolve(
      new Response(JSON.stringify([{ enabled: options.enabled === true, users: options.users ?? [] }]), { status: 200 }),
    );
  }) as unknown as typeof fetch;
  return { supabaseUrl: "https://project.supabase.co", serviceRoleKey: "service", fetchImpl };
}

const noEnv = () => undefined;

Deno.test("the row turns the loop on for the account it names", async () => {
  resetLoopFlagCache();
  const on = await directLoopEnabledForUserFromStore(PROOF, flagRow({ enabled: true, users: [PROOF] }), noEnv);
  assertEquals(on, true);
});

Deno.test("the row keeps every other account on the old path", async () => {
  resetLoopFlagCache();
  const other = await directLoopEnabledForUserFromStore("11111111-1111-4111-8111-111111111111", flagRow({ enabled: true, users: [PROOF] }), noEnv);
  assertEquals(other, false);
});

Deno.test("a row that is off is off, whatever account asks", async () => {
  resetLoopFlagCache();
  const off = await directLoopEnabledForUserFromStore(PROOF, flagRow({ enabled: false, users: [PROOF] }), noEnv);
  assertEquals(off, false);
});

Deno.test("a row that cannot be read keeps the turn on the path that shipped before the loop", async () => {
  resetLoopFlagCache();
  const unreadable = await directLoopEnabledForUserFromStore(PROOF, flagRow({ fail: true }), noEnv);
  assertEquals(unreadable, false);
});

Deno.test("the environment still wins when it is set at all", async () => {
  resetLoopFlagCache();
  // Row off, environment on: the kill switch keeps working without a database read.
  const on = await directLoopEnabledForUserFromStore(PROOF, flagRow({ enabled: false }), (key) =>
    key === "S0LY_DIRECT_LOOP" ? "on" : undefined
  );
  assertEquals(on, true);
  // Row on, environment off: the environment decides, so a flag set by hand still stops the loop.
  resetLoopFlagCache();
  const off = await directLoopEnabledForUserFromStore(PROOF, flagRow({ enabled: true, users: [PROOF] }), (key) =>
    key === "S0LY_DIRECT_LOOP" ? "off" : undefined
  );
  assertEquals(off, false);
});


// The lane's half of the loop fix, merged by hand into the file that now also carries the flag reader.
// Both halves are asserted here so neither can be dropped without a red test: the refinement refusal
// (repeated_step, as data she reads) and the cause on a failed step row.

Deno.test("a refinement of a query that already answered is refused, and she answers with what she has", async () => {
  const replies = [
    '```tool\n{"tool":"web.search","args":{"query":"آخر أخبار الذكاء الاصطناعي في مصر اليوم"}}\n```',
    '```tool\n{"tool":"web.search","args":{"query":"آخر أخبار الذكاء الاصطناعي في مصر اليوم 2026"}}\n```',
    "ده اللي عندي.",
  ];
  const script = scripted(replies);
  const steps: LoopStepRow[] = [];
  const result = await runDirectLoop(
    {
      requestId: "r5",
      callModel: script.callModel,
      tools: [tool("web.search", "read", ["query"])],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
    },
    { systemPrompt: "persona", messages: [{ role: "user", content: "دور" }], objective: "دور", context: { userId: "u1", conversationId: "c1", surface: null } },
  );
  assertEquals(result.stopped, "answered");
  assertEquals(result.text, "ده اللي عندي.");
  assertEquals(steps.length, 2);
  assertEquals(steps[0].status, "ok");
  assertEquals(steps[1].status, "failed");
  assertEquals(steps[1].error_code, "repeated_step");
  assert(steps[1].output_excerpt.startsWith("repeated_step:"), "the row says what was refused");
});

Deno.test("a genuinely different second query is not a refinement", () => {
  assert(similarArgs("آخر أخبار الذكاء الاصطناعي في مصر", "Capgemini Egypt AI center announcement") < 0.7);
  assert(similarArgs("آخر أخبار الذكاء الاصطناعي في مصر", "آخر أخبار الذكاء الاصطناعي في مصر 2026") >= 0.7);
});

Deno.test("a failed step carries its cause into the row instead of an empty field", async () => {
  const failing: LoopTool = {
    name: "memory.save",
    line: "test",
    kind: "write-own",
    args: [],
    run: async () => ({ ok: false, code: "not_saved", detail: "suly_memory_write returned no row", sentence: "الحفظ ماردّش" }),
  };
  const script = scripted(['```tool\n{"tool":"memory.save","args":{}}\n```', "تمام."]);
  const steps: LoopStepRow[] = [];
  await runDirectLoop(
    {
      requestId: "r6",
      callModel: script.callModel,
      tools: [failing],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
    },
    { systemPrompt: "persona", messages: [{ role: "user", content: "افتكر" }], objective: "افتكر", context: { userId: "u1", conversationId: "c1", surface: null } },
  );
  assertEquals(steps.length, 1);
  assertEquals(steps[0].status, "failed");
  assertEquals(steps[0].output_excerpt, "suly_memory_write returned no row");
});

// ---------------------------------------------------------------------------------------------
// The end-of-turn work guard on this path. Until it existed, a rule in the persona was a wish: on
// 15 Dec 23:55 she held task.create, was asked for a reminder, and answered «مفيش عندي مؤقت» with
// no row written. These are that turn, and the owner's decision about it: one nudge naming the tool
// when the tool is on the surface, the honest sentence when it is not, never two nudges.
// ---------------------------------------------------------------------------------------------
Deno.test("a reminder answered with no call gets one nudge naming the tool, and the tool then runs", async () => {
  const script = scripted([
    "أنا مش هتقدر أذكرك بعد عشر دقايق، لأني مفيش عندي مؤقت.",
    '```tool\n{"tool":"task.create","args":{"title":"اتصل بأمي","when":"10m"}}\n```',
    "تمام، عملت التذكير.",
  ]);
  const steps: LoopStepRow[] = [];
  const result = await runDirectLoop(
    {
      requestId: "r-nudge",
      callModel: script.callModel,
      tools: [tool("task.create", "write-own", ["title"])],
      recordStep: (row) => {
        steps.push(row);
        return Promise.resolve();
      },
    },
    {
      systemPrompt: "شخصية",
      context: { userId: "u1", conversationId: "c1", surface: "telegram" },
      messages: [{ role: "user", content: "فكرني بعد عشر دقايق أتصل بأمي" }],
      objective: "تذكير",
      workGuard: { userText: "فكرني بعد عشر دقايق أتصل بأمي" },
    },
  );

  assertEquals(result.text, "تمام، عملت التذكير.");
  assertEquals(result.nudges, 1, "exactly one nudge");
  assertEquals(steps.filter((step) => step.tool === "work_guard.nudge").length, 1, "the nudge is counted once");
  assertEquals(steps.filter((step) => step.tool === "task.create" && step.status === "ok").length, 1, "the tool ran");
  const secondCall = script.seen[1] ?? [];
  const nudge = secondCall.find((message) => message.role === "user" && message.content.includes("task.create"));
  assert(nudge, "the second call carries the nudge naming the tool");
});

Deno.test("with no tool on the surface, the sentence he reads is the honest one and no second call is made", async () => {
  const script = scripted(["أنا مش هتقدر أذكرك، مفيش عندي مؤقت."]);
  const result = await runDirectLoop(
    {
      requestId: "r-refuse",
      callModel: script.callModel,
      tools: [tool("web.search")],
      recordStep: () => Promise.resolve(),
    },
    {
      systemPrompt: "شخصية",
      context: { userId: "u1", conversationId: "c1", surface: "telegram" },
      messages: [{ role: "user", content: "فكرني بعد عشر دقايق أتصل بأمي" }],
      objective: "تذكير",
      workGuard: { userText: "فكرني بعد عشر دقايق أتصل بأمي" },
    },
  );
  assertEquals(script.seen.length, 1, "one call, no retry");
  assertEquals(result.workGuard, "refuse");
  assertEquals(result.text, "فهمت طلبك، وما نفّذتوش، ومش هقول إني عملته. اللي أقدر أعمله دلوقتي: أقولك إيه الخطوات اللي محتاجة تتعمل.");
  assert(!result.text.includes("تاني"), "no retry question, so this path and the floors say the same thing about retries");
});

Deno.test("a nudge that does not work is not repeated, and her claim never ships", async () => {
  const script = scripted([
    "أنا مش هتقدر أذكرك.",
    "معلش، مفيش عندي مؤقت.",
    "مفيش عندي مؤقت خالص.",
  ]);
  const result = await runDirectLoop(
    {
      requestId: "r-cap",
      callModel: script.callModel,
      tools: [tool("task.create", "write-own", ["title"])],
      recordStep: () => Promise.resolve(),
    },
    {
      systemPrompt: "شخصية",
      context: { userId: "u1", conversationId: "c1", surface: "telegram" },
      messages: [{ role: "user", content: "فكرني بعد عشر دقايق أتصل بأمي" }],
      objective: "تذكير",
      workGuard: { userText: "فكرني بعد عشر دقايق أتصل بأمي" },
    },
  );
  assertEquals(result.nudges, 1, "one nudge, never two");
  assertEquals(script.seen.length, 2, "two calls: the answer and the one retry");
  assert(!result.text.includes("مفيش عندي مؤقت"), "the incapability claim is not what he reads");
});

Deno.test("a turn with no work in it is answered exactly as before", async () => {
  const script = scripted(["أهلاً يا حبي، إنت عامل إيه؟"]);
  const result = await runDirectLoop(
    {
      requestId: "r-chat",
      callModel: script.callModel,
      tools: [tool("task.create", "write-own", ["title"])],
      recordStep: () => Promise.resolve(),
    },
    {
      systemPrompt: "شخصية",
      context: { userId: "u1", conversationId: "c1", surface: "telegram" },
      messages: [{ role: "user", content: "إزيك يا سولينا" }],
      objective: "سلام",
      workGuard: { userText: "إزيك يا سولينا" },
    },
  );
  assertEquals(result.text, "أهلاً يا حبي، إنت عامل إيه؟");
  assertEquals(script.seen.length, 1);
  assertEquals(result.nudges, 0);
  assertEquals(result.workGuard, undefined);
});

Deno.test("the flag cache is per fetch, so one stub cannot answer for the next", async () => {
  // It was one slot for the module, and that is what made three tests fail on a row in
  // `suly_direct_loop` instead of on the code. Two stubs, two answers, no reset in between.
  resetLoopFlagCache();
  const on = await directLoopEnabledForUserFromStore(PROOF, flagRow({ enabled: true, users: [PROOF] }), noEnv);
  const off = await directLoopEnabledForUserFromStore(PROOF, flagRow({ enabled: false }), noEnv);
  assertEquals(on, true, "the first read did not see its own stub");
  assertEquals(off, false, "the second read saw the first stub's answer: the cache is shared again");
});

// Added by the reviewer, 17 Dec. The fix that took the fall-through to the live network out of
// loadLoopFlag had no test holding it: putting `options.fetchImpl ?? ((url, init) => fetch(url, init))`
// back left this file green (measured: 61 passed, 0 failed). That fallback is what made the gate read
// a row out of the live database and hand three tests their verdict, so it is the one line that must
// not come back, and the throw is the only thing keeping it out.
Deno.test("the loop flag is never read over the live network: a missing fetchImpl throws", async () => {
  resetLoopFlagCache();
  const { fetchImpl: _dropped, ...withoutFetch } = flagRow({ enabled: true, users: [PROOF] });
  await assertRejects(() => loadLoopFlag(withoutFetch), Error, "needs an injected fetchImpl");
  await assertRejects(
    () => directLoopEnabledForUserFromStore(PROOF, withoutFetch, noEnv),
    Error,
    "needs an injected fetchImpl",
  );
});
