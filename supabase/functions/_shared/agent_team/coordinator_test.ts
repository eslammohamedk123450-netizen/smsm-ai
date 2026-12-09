import { checkJobBrief, divideWithCoordinator, parsePlan, slotsFromPlan } from "./coordinator.ts";
import { callModel, chatEndpoint, modelCallFor, type ModelCall } from "./model_gateway.ts";
import { jobLabelOf, memberTurns, runMemberLive } from "./live_member.ts";
import { createMemoryBoard } from "./board.ts";
import { reviewDeliverable } from "./review.ts";
import { TeamBudget } from "./budget.ts";
import { divideTeamWork, joinTeamResults, runTeamTask, TeamPlanError, validateDivision } from "./team_run.ts";
import type { MemberOutcome, Team, TeamMember } from "./types.ts";

/**
 * The coordinator divides, the members write, and the rules that keep a
 * division safe survive being written by a model instead of a person.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(promise: Promise<unknown>, includes: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    assert(error instanceof TeamPlanError, `expected a plan error, got: ${message}`);
    assert(message.includes(includes), `expected "${includes}" in "${message}"`);
    return;
  }
  throw new Error(`expected a rejection containing "${includes}"`);
}

function person(overrides: Partial<TeamMember> & { id: string; jobKey: string; role: TeamMember["role"] }): TeamMember {
  return {
    name: overrides.id,
    job: `job ${overrides.jobKey}`,
    jobLabel: overrides.jobKey,
    personality: "شخصية",
    toolScopes: ["read"],
    skills: [],
    maxCalls: 3,
    ...overrides,
  };
}

function fourPersonTeam(): Team {
  return {
    id: "team-four",
    userId: "owner",
    name: "فريق الصفحة",
    allowedToolScopes: ["read", "web_search"],
    budgetCalls: 20,
    members: [
      person({ id: "mona", name: "منى", role: "coordinator", jobKey: "plan", jobLabel: "تقسيم الشغل", personality: "منظمة" }),
      person({ id: "salma", name: "سلمى", role: "specialist", jobKey: "research", jobLabel: "الحقائق" }),
      person({ id: "karim", name: "كريم", role: "specialist", jobKey: "draft", jobLabel: "النص" }),
      person({ id: "hoda", name: "هدى", role: "reviewer", jobKey: "review", jobLabel: "المراجعة" }),
    ],
  };
}

const goodPlan = JSON.stringify([
  {
    memberId: "salma",
    job: "هات ٥ حقائق عن السوق المصري للعميل اللي بيدور على أداة شغل: نبرة جادة ومختصرة، ٥ نقاط مرقّمة، كل نقطة سطر واحد، وبأرقام حقيقية.",
  },
  {
    memberId: "karim",
    job: "اكتب نص صفحة الخدمة للعميل المصري: نبرة عامية مصرية بسيطة وجمل قصيرة، ٤ سطور بالكتير، والسعر في الآخر، ومن غير إيموجي.",
  },
]);

function scriptedCall(replies: string[]): ModelCall {
  let index = 0;
  return () => {
    const text = replies[Math.min(index, replies.length - 1)];
    index += 1;
    return Promise.resolve({ text, inputTokens: 10, outputTokens: 10 });
  };
}

Deno.test("the coordinator divides the work and never keeps a part for itself", async () => {
  const team = fourPersonTeam();
  const slots = await divideWithCoordinator({ team, task: "صفحة تعريف", call: scriptedCall([goodPlan]) });

  assert(slots.length === 2, "two workers, two parts");
  assert(slots.every((slot) => slot.memberId !== "mona"), "the coordinator took no part");
  assert(slots.every((slot) => slot.memberId !== "hoda"), "the reviewer took no part");
  assert(slots[0].brief.includes("هات ٥ حقائق عن السوق"), "the brief carries the coordinator's words");
});

Deno.test("a plan that hands the coordinator a part is refused", () => {
  const team = fourPersonTeam();
  const plan = [
    { memberId: "mona", job: "أنا هعمل الحقائق" },
    { memberId: "salma", job: "هات ٣ حقائق" },
    { memberId: "karim", job: "اكتب النص" },
  ];
  let message = "";
  try {
    slotsFromPlan(team, "صفحة", plan);
  } catch (error) {
    message = error instanceof Error ? error.message : "";
  }
  assert(message.includes("المنسّق حاطط لنفسه شغل"), `expected a refusal, got "${message}"`);
});

Deno.test("a plan that leaves a worker with no part is sent back once, then the run stops", async () => {
  const team = fourPersonTeam();
  const partial = JSON.stringify([{ memberId: "salma", job: "هات الحقائق" }]);
  let calls = 0;
  const call: ModelCall = () => {
    calls += 1;
    return Promise.resolve({ text: partial, inputTokens: 1, outputTokens: 1 });
  };
  await rejects(divideWithCoordinator({ team, task: "صفحة", call }), "التقسيم فشل");
  assert(calls === 3, `bounded retries, not endless: got ${calls} calls`);
});

Deno.test("a bad first plan is retried with the reason, and the second one is used", async () => {
  const team = fourPersonTeam();
  const call = scriptedCall(["مش عارف", goodPlan]);
  const slots = await divideWithCoordinator({ team, task: "صفحة", call });
  assert(slots.length === 2, "the retry produced a real division");
});

Deno.test("the deterministic division also skips the coordinator", () => {
  const team = fourPersonTeam();
  const slots = divideTeamWork(team, "صفحة");
  assert(slots.length === 2, "only the two workers get parts");
  assert(!slots.some((slot) => slot.memberId === "mona"), "the coordinator is not given work");
  validateDivision(team, slots);
});

Deno.test("parsePlan reads JSON out of a fenced reply and refuses rubbish", () => {
  const fenced = "```json\n" + goodPlan + "\n```";
  assert(parsePlan(fenced).length === 2, "fenced JSON is read");
  let failed = false;
  try {
    parsePlan("مفيش خطة هنا");
  } catch {
    failed = true;
  }
  assert(failed, "a reply with no JSON is refused");
});

Deno.test("a member's prompt carries its personality and its part, and no chat", () => {
  const team = fourPersonTeam();
  const member = team.members[1];
  const turns = memberTurns({
    team,
    member,
    slot: { slotKey: "research", memberId: "salma", job: "هات الحقائق", brief: "شغلك إنت: هات الحقائق" },
    task: "صفحة",
    spendOneCall: () => ({ ok: true, remaining: 3, memberRemaining: 3 }),
  });
  assert(turns[0].role === "system", "a system turn first");
  assert(turns[0].content.includes(member.personality!), "the personality reaches the member");
  assert(turns[1].content.includes("هات الحقائق"), "the brief reaches the member");
  assert(!turns.some((turn) => turn.content.includes("كريم")), "the member never sees a teammate's part");
});

Deno.test("a revision tells the member exactly what was refused", () => {
  const team = fourPersonTeam();
  const turns = memberTurns({
    team,
    member: team.members[2],
    slot: { slotKey: "draft", memberId: "karim", job: "اكتب", brief: "شغلك إنت: اكتب" },
    task: "صفحة",
    revision: { notes: ["السعر مش موجود"], previous: "نص قديم" },
    spendOneCall: () => ({ ok: true, remaining: 3, memberRemaining: 3 }),
  });
  const user = turns[1].content;
  assert(user.includes("السعر مش موجود"), "the note is there");
  assert(user.includes("نص قديم"), "the previous draft is there");
});

Deno.test("a live member spends one call and returns its part", async () => {
  const team = fourPersonTeam();
  const member = { ...team.members[2], artifactKey: "page.copy" };
  let spent = 0;
  const outcome = await runMemberLive(
    {
      team,
      member,
      slot: { slotKey: "draft", memberId: "karim", job: "اكتب", brief: "شغلك إنت: اكتب" },
      task: "صفحة",
      spendOneCall: () => {
        spent += 1;
        return { ok: true, remaining: 2, memberRemaining: 2 };
      },
    },
    () => Promise.resolve({ text: "نص جاهز", inputTokens: 5, outputTokens: 5 }),
  );
  assert(spent === 1, "one call spent");
  assert(outcome.status === "completed", "the part came back");
  assert(outcome.content === "نص جاهز", "the text is the member's");
  assert(outcome.artifactKey === "page.copy", "the artifact is named, so a second writer is caught");
  assert(outcome.jobLabel === "النص", "the person-facing label travels with the outcome");
});

Deno.test("a member with no budget left does not call the model at all", async () => {
  const team = fourPersonTeam();
  let called = 0;
  const outcome = await runMemberLive(
    {
      team,
      member: team.members[1],
      slot: { slotKey: "research", memberId: "salma", job: "هات", brief: "شغلك إنت: هات" },
      task: "صفحة",
      spendOneCall: () => ({ ok: false, reason: "budget_exhausted" } as never),
    },
    () => {
      called += 1;
      return Promise.resolve({ text: "x", inputTokens: 0, outputTokens: 0 });
    },
  );
  assert(called === 0, "no call happened");
  assert(outcome.status === "failed", "the member is reported as failed, not empty-handed as if fine");
});

Deno.test("a failing model call fails the member, not the run", async () => {
  const team = fourPersonTeam();
  const outcome = await runMemberLive(
    {
      team,
      member: team.members[1],
      slot: { slotKey: "research", memberId: "salma", job: "هات", brief: "شغلك إنت: هات" },
      task: "صفحة",
      spendOneCall: () => ({ ok: true, remaining: 2, memberRemaining: 2 }),
    },
    () => Promise.reject(new Error("الرد رجع بخطأ 500")),
  );
  assert(outcome.status === "failed", "the member failed");
  assert(outcome.error?.includes("500"), "the reason is kept");
  assert(outcome.calls === 1, "the call is still counted");
});

Deno.test("the model call uses the product's own chat path and shape", async () => {
  let seenUrl = "";
  let seenBody: Record<string, unknown> = {};
  let seenAuth = "";
  const fakeFetch = ((url: string, init: RequestInit) => {
    seenUrl = url;
    seenBody = JSON.parse(String(init.body));
    seenAuth = (init.headers as Record<string, string>)["Authorization"];
    return Promise.resolve(new Response(JSON.stringify({
      choices: [{ message: { content: "  نص من الموديل  " } }],
      usage: { prompt_tokens: 12, completion_tokens: 34 },
    }), { status: 200 }));
  }) as unknown as typeof fetch;

  const reply = await callModel(
    { model: "some-model", baseUrl: "https://example.test/v1/", apiKey: "k-123" },
    [{ role: "user", content: "اكتب" }],
    fakeFetch,
  );

  assert(seenUrl === "https://example.test/v1/chat/completions", `endpoint: ${seenUrl}`);
  assert(seenBody.model === "some-model", "the model row's identifier is sent");
  assert(seenAuth === "Bearer k-123", "the provider key is the bearer");
  assert(reply.text === "نص من الموديل", "the text is trimmed");
  assert(reply.inputTokens === 12 && reply.outputTokens === 34, "usage is read when reported");
  assert(chatEndpoint("https://x/v1//") === "https://x/v1/chat/completions", "trailing slashes are handled");
});

Deno.test("an empty reply is an error, not an empty deliverable", async () => {
  const fakeFetch = (() =>
    Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }), { status: 200 }))) as unknown as typeof fetch;
  let failed = false;
  try {
    await callModel({ model: "m", baseUrl: "https://x/v1", apiKey: "k" }, [{ role: "user", content: "hi" }], fakeFetch);
  } catch {
    failed = true;
  }
  assert(failed, "an empty model reply is refused");
});

Deno.test("modelCallFor keeps per-call overrides", async () => {
  let body: Record<string, unknown> = {};
  const fakeFetch = ((_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }));
  }) as unknown as typeof fetch;
  const call = modelCallFor({ model: "m", baseUrl: "https://x/v1", apiKey: "k", maxTokens: 100 }, fakeFetch);
  await call([{ role: "user", content: "hi" }], { maxTokens: 42 });
  assert(body.max_tokens === 42, "the per-call ceiling wins");
});

Deno.test("the footer names each person's part in Arabic, never a job key", () => {
  const team = fourPersonTeam();
  const outcomes: MemberOutcome[] = [
    { memberId: "salma", memberName: "سلمى", slotKey: "research", jobLabel: "الحقائق", status: "completed", content: "حقائق", calls: 1 },
    { memberId: "karim", memberName: "كريم", slotKey: "draft", jobLabel: "النص", status: "completed", content: "نص", calls: 1 },
  ];
  const joined = joinTeamResults({ team, task: "صفحة", outcomes, conflicts: [], budget: { total: 10, spent: 2, remaining: 8 } });
  assert(joined.answer.includes("سلمى — الحقائق"), "the person sees the Arabic part name");
  assert(!joined.answer.includes("research"), "no internal job key reaches the person");
  assert(jobLabelOf(team.members[1]) === "الحقائق", "labels fall back to the member's own words");
});

Deno.test("a deliverable missing a whole part is refused, not approved", async () => {
  const team = fourPersonTeam();
  const result = await runTeamTask({
    runId: "run-incomplete",
    team,
    task: "اعمل صفحة فيها ٣ حقائق وسعر بالجنيه",
    deps: {
      board: createMemoryBoard({ slotOwners: new Map(team.members.map((m) => [m.jobKey, m.id])) }),
      budget: new TeamBudget({ totalCalls: 10, memberCount: 2 }),
      join: joinTeamResults,
      runMember: ({ member, slot, spendOneCall }) => {
        spendOneCall();
        if (member.id === "karim") {
          return Promise.resolve({
            memberId: member.id,
            memberName: member.name,
            slotKey: slot.slotKey,
            status: "failed" as const,
            content: "",
            calls: 1,
            error: "الرد رجع بخطأ 429",
          });
        }
        return Promise.resolve({
          memberId: member.id,
          memberName: member.name,
          slotKey: slot.slotKey,
          jobLabel: member.jobLabel ?? "",
          status: "completed" as const,
          content: "١. حقيقة\n٢. حقيقة\n٣. حقيقة\nالسعر: ٥٠٠ جنيه",
          calls: 1,
        });
      },
    },
  });

  assert(result.reviews[0].verdict === "revise", "a missing part is not something to approve");
  assert(result.reviews[0].findings.some((f) => f.code === "incomplete"), "the refusal names the missing part");
  assert(result.status === "partial", "the run does not close as finished");
});

Deno.test("a busy provider gets one more try, paid from the same budget", async () => {
  const team = fourPersonTeam();
  let spent = 0;
  let calls = 0;
  const busy = Object.assign(new Error("الرد رجع بخطأ 429"), { retryable: true });
  const outcome = await runMemberLive(
    {
      team,
      member: team.members[1],
      slot: { slotKey: "research", memberId: "salma", job: "هات", brief: "شغلك إنت: هات" },
      task: "صفحة",
      spendOneCall: () => {
        spent += 1;
        return { ok: true, remaining: 3, memberRemaining: 3 };
      },
    },
    () => {
      calls += 1;
      return calls === 1 ? Promise.reject(busy) : Promise.resolve({ text: "حقائق", inputTokens: 1, outputTokens: 1 });
    },
  );

  assert(calls === 2, "exactly one retry");
  assert(spent === 2, "the retry is paid for like any other call");
  assert(outcome.status === "completed", "the second try landed");
  assert(outcome.calls === 2, "both calls are counted");
});

Deno.test("a rejected request is not retried", async () => {
  const team = fourPersonTeam();
  let calls = 0;
  const outcome = await runMemberLive(
    {
      team,
      member: team.members[1],
      slot: { slotKey: "research", memberId: "salma", job: "هات", brief: "شغلك إنت: هات" },
      task: "صفحة",
      spendOneCall: () => ({ ok: true, remaining: 3, memberRemaining: 3 }),
    },
    () => {
      calls += 1;
      return Promise.reject(Object.assign(new Error("الرد رجع بخطأ 400"), { retryable: false }));
    },
  );
  assert(calls === 1, "a bad request is not retried");
  assert(outcome.status === "failed", "and it is reported as failed");
});

Deno.test("a brief that says nothing about the reader, the tone or the shape is refused", () => {
  const thin = checkJobBrief("اكتب النص");
  assert(thin.length >= 3, `a shrug is not a brief: ${thin.join(", ")}`);

  const specific = checkJobBrief(
    "اكتب نص صفحة الخدمة للعميل المصري: نبرة عامية مصرية بسيطة وجمل قصيرة، ٤ سطور بالكتير، والسعر في الآخر.",
  );
  assert(specific.length === 0, `a real brief passes: ${specific.join(", ")}`);
});

Deno.test("the coordinator is sent back when it writes a thin brief", async () => {
  const team = fourPersonTeam();
  const thin = JSON.stringify([
    { memberId: "salma", job: "هات حقائق" },
    { memberId: "karim", job: "اكتب النص" },
  ]);
  let calls = 0;
  const call: ModelCall = () => {
    calls += 1;
    return Promise.resolve({ text: thin, inputTokens: 1, outputTokens: 1 });
  };
  await rejects(divideWithCoordinator({ team, task: "صفحة", call }), "مش محدد");
  assert(calls === 3, "retries with the reason, then it stops");
});

Deno.test("a division may not change what the person asked for", () => {
  const task = "اعمل صفحة تعريف بالعامية المصرية عن الخدمة، والسعر بالجنيه";
  const formalPart = checkJobBrief(
    "اكتب نص صفحة الخدمة للعميل المصري: نبرة فصحى مهنية وجادة، ٤ سطور، والسعر في الآخر.",
    task,
  );
  assert(formalPart.some((item) => item.includes("عامية")), `formal brief refused: ${formalPart.join(", ")}`);

  const colloquialPart = checkJobBrief(
    "اكتب نص صفحة الخدمة للعميل المصري: نبرة عامية مصرية بسيطة وجمل قصيرة، ٤ سطور، والسعر في الآخر.",
    task,
  );
  assert(colloquialPart.length === 0, `colloquial brief passes: ${colloquialPart.join(", ")}`);
});

Deno.test("a page written in formal Arabic when colloquial was asked for is refused", () => {
  const task = "اعمل لي صفحة تعريف بالعامية المصرية، والسعر بالجنيه";
  const formal = reviewDeliverable({
    task,
    joined: {
      title: task,
      body: "التضخم في السوق المصري بيتحرك برقم مزدوج، والكاش اللي قاعد من غير استثمار بيخسر من قيمته. السيولة البنكية شهدت انكماشاً حقيقياً في القوة الشرائية. السعر ٥٠٠ جنيه.",
      answer: "",
      attribution: [],
      caveat: null,
    },
  });
  assert(formal.verdict === "revise", "formal Arabic is not what was asked for");
  assert(formal.findings.some((f) => f.code === "not_colloquial"), "the finding names it");
});

Deno.test("two members writing two different prices is a contradiction, not a detail", () => {
  const task = "اعمل صفحة تعريف بالعامية المصرية، والسعر بالجنيه";
  const review = reviewDeliverable({
    task,
    joined: {
      title: task,
      body: "خدمتنا بسيطة ومريحة عشان تخلص شغلك بسرعة.\nالتكلفة ألفين جنيه مصري.\nالسعر: ٥٠٠ جنيه.",
      answer: "",
      attribution: [],
      caveat: null,
    },
  });
  assert(review.verdict === "revise", "two prices is not a page");
  assert(review.findings.some((f) => f.code === "conflicting_price"), "the finding names the conflict");
});
