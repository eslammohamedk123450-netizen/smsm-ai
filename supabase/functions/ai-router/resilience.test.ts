import { assert, assertEquals, assertFalse } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildAgentRoleGuidance, normalizeAgentProfiles, prioritizeAgentProfileCandidates, selectAgentProfile } from "./agent/agent_profiles.ts";
import {
  buildIndependentTaskPlan,
  buildTaskPlan,
  parseModelGeneratedTaskPlan,
  providerOutputWasTruncated,
  buildTaskStepExecutionGuidance,
  hasExplicitDependencyLanguage,
  executeTaskPlan,
  mapWithConcurrency,
  mergePartAnswers,
  opensWithDependency,
  splitTask,
  validateTaskPlan,
} from "./resilience.ts";

Deno.test("splitTask splits only explicit same-level independent lists", () => {
  const parts = splitTask("1. حلل السوق\n2. قارن المنافسين\n3. اكتب التوصيات", 3);
  assertEquals(parts.length, 3);
  assertEquals(parts[0].startsWith("1."), true);
});

Deno.test("splitTask preserves explicit ordered steps for a dependency DAG", () => {
  const request = "1. اجمع البيانات\n2. بعد ذلك حلل النتائج\n3. اكتب التوصية";
  const parts = splitTask(request, 3);
  assertEquals(parts.length, 3);
  assertEquals(hasExplicitDependencyLanguage(request), true);
  const plan = buildTaskPlan(parts, 3, true);
  assertEquals(plan?.map((step) => step.depends_on), [[], ["part-1"], ["part-2"]]);
  assertEquals(validateTaskPlan(plan ?? [], 3), true);
});

Deno.test("dependency plan selection fails closed for unstructured prose", () => {
  const request = "اجمع البيانات ثم حلل النتائج ثم اكتب التوصية";
  assertEquals(splitTask(request, 3).length, 1);
  assertEquals(buildTaskPlan(["one", "two"], 3, true)?.length, 2);
  assertEquals(buildTaskPlan(["one", "two"], 3, false)?.every((step) => step.depends_on.length === 0), true);
});

Deno.test("splitTask does not split long prose or mixed list types", () => {
  assertEquals(splitTask("هذا شرح طويل لكنه طلب واحد وليس قائمة مهام مستقلة.", 4).length, 1);
  assertEquals(splitTask("1. المهمة الأولى\n- المهمة الثانية", 4).length, 1);
});

Deno.test("independent task plans are valid and have no dependencies", () => {
  const plan = buildIndependentTaskPlan(["تحليل السوق", "تحليل المنافسين"], 4);
  assertEquals(plan?.length, 2);
  assertEquals(plan?.every((step) => step.depends_on.length === 0), true);
  assertEquals(validateTaskPlan(plan ?? [], 4), true);
});

Deno.test("task plan validation rejects dependency cycles", () => {
  const plan = [
    { step_id: "a", description: "A", expected_inputs: {}, completion_criteria: "done", depends_on: ["b"] },
    { step_id: "b", description: "B", expected_inputs: {}, completion_criteria: "done", depends_on: ["a"] },
  ];
  assertEquals(validateTaskPlan(plan, 4), false);
});

Deno.test("bounded worker pool preserves input order", async () => {
  const results = await mapWithConcurrency([3, 1, 2], 2, async (value) => {
    await new Promise((resolve) => setTimeout(resolve, value * 2));
    return value * 10;
  });
  assertEquals(results, [30, 10, 20]);
});

Deno.test("part merger preserves original part ordering", () => {
  const merged = mergePartAnswers([
    { index: 0, content: "الجزء الأول", model: "worker-a" },
    { index: 1, content: "الجزء الثاني", model: "worker-b" },
  ]);
  assertEquals(merged.indexOf("الجزء الأول") < merged.indexOf("الجزء الثاني"), true);
});


Deno.test("dependency-aware executor runs prerequisites before dependants", async () => {
  const plan = [
    { step_id: "collect", description: "Collect", expected_inputs: {}, completion_criteria: "Collected", depends_on: [] },
    { step_id: "research", description: "Research", expected_inputs: {}, completion_criteria: "Researched", depends_on: [] },
    { step_id: "analyze", description: "Analyze", expected_inputs: {}, completion_criteria: "Analyzed", depends_on: ["collect"] },
    { step_id: "recommend", description: "Recommend", expected_inputs: {}, completion_criteria: "Recommended", depends_on: ["analyze", "research"] },
  ];
  const calls: string[] = [];
  const outcomes = await executeTaskPlan(plan, 2, async (step, _index, completed) => {
    calls.push(step.step_id);
    if (step.step_id === "analyze") {
      assertEquals(completed.get("collect"), "data");
    }
    if (step.step_id === "recommend") {
      assertEquals(completed.get("analyze"), "analysis");
      assertEquals(completed.get("research"), "sources");
    }
    return ({ collect: "data", research: "sources", analyze: "analysis", recommend: "final" } as Record<string, string>)[step.step_id];
  });
  assertEquals(outcomes.map((item) => item.status), ["completed", "completed", "completed", "completed"]);
  assertEquals(outcomes.map((item) => item.result), ["data", "sources", "analysis", "final"]);
  assertEquals(calls.indexOf("collect") < calls.indexOf("analyze"), true);
  assertEquals(calls.indexOf("analyze") < calls.indexOf("recommend"), true);
  assertEquals(calls.indexOf("research") < calls.indexOf("recommend"), true);
});

Deno.test("executor resumes completed checkpoints without replay and passes them to dependants", async () => {
  const plan = [
    { step_id: "collect", description: "Collect", expected_inputs: {}, completion_criteria: "Collected", depends_on: [] },
    { step_id: "analyze", description: "Analyze", expected_inputs: {}, completion_criteria: "Analyzed", depends_on: ["collect"] },
    { step_id: "publish", description: "Publish", expected_inputs: {}, completion_criteria: "Published", depends_on: ["analyze"] },
  ];
  const resumed = new Map([["collect", "durable source data"]]);
  const calls: string[] = [];
  const outcomes = await executeTaskPlan(plan, 2, async (step, _index, completed) => {
    calls.push(step.step_id);
    if (step.step_id === "analyze") assertEquals(completed.get("collect"), "durable source data");
    if (step.step_id === "publish") assertEquals(completed.get("analyze"), "analysis result");
    return step.step_id === "analyze" ? "analysis result" : "published";
  }, resumed);
  assertEquals(calls, ["analyze", "publish"]);
  assertEquals(outcomes.map((item) => item.status), ["completed", "completed", "completed"]);
  assertEquals(outcomes[0].result, "durable source data");
});

Deno.test("failed prerequisite blocks only dependent steps", async () => {
  const plan = [
    { step_id: "broken", description: "Broken", expected_inputs: {}, completion_criteria: "Done", depends_on: [] },
    { step_id: "independent", description: "Independent", expected_inputs: {}, completion_criteria: "Done", depends_on: [] },
    { step_id: "dependent", description: "Dependent", expected_inputs: {}, completion_criteria: "Done", depends_on: ["broken"] },
  ];
  const calls: string[] = [];
  const outcomes = await executeTaskPlan(plan, 2, async (step) => {
    calls.push(step.step_id);
    if (step.step_id === "broken") throw new Error("provider failed");
    return "ok";
  });
  assertEquals(calls.includes("independent"), true);
  assertEquals(calls.includes("dependent"), false);
  assertEquals(outcomes.map((item) => item.status), ["failed", "completed", "blocked"]);
});

Deno.test("dependency-aware executor rejects cyclic plans before running", async () => {
  const plan = [
    { step_id: "a", description: "A", expected_inputs: {}, completion_criteria: "Done", depends_on: ["b"] },
    { step_id: "b", description: "B", expected_inputs: {}, completion_criteria: "Done", depends_on: ["a"] },
  ];
  let called = false;
  let rejected = false;
  try {
    await executeTaskPlan(plan, 2, async () => { called = true; return "unexpected"; });
  } catch {
    rejected = true;
  }
  assertEquals(rejected, true);
  assertEquals(called, false);
});

Deno.test("model-generated DAG parser accepts branching and merging dependencies", () => {
  const raw = JSON.stringify({ steps: [
    { step_id: "collect_a", description: "Collect source A", expected_inputs: {}, completion_criteria: "Source A collected", depends_on: [] },
    { step_id: "collect_b", description: "Collect source B", expected_inputs: {}, completion_criteria: "Source B collected", depends_on: [] },
    { step_id: "analyze_a", description: "Analyze source A", expected_inputs: {}, completion_criteria: "Analysis A complete", depends_on: ["collect_a"] },
    { step_id: "synthesize", description: "Synthesize both analyses", expected_inputs: {}, completion_criteria: "Synthesis complete", depends_on: ["analyze_a", "collect_b"] },
  ] });
  const plan = parseModelGeneratedTaskPlan(raw, 5);
  assertEquals(plan?.length, 4);
  assertEquals(plan?.[3].depends_on, ["analyze_a", "collect_b"]);
  assertEquals(validateTaskPlan(plan ?? [], 5), true);
});

Deno.test("model-generated DAG parser rejects unknown dependencies, cycles, and oversized plans", () => {
  const make = (steps: unknown[]) => JSON.stringify({ steps });
  const step = (id: string, deps: string[]) => ({
    step_id: id, description: "A valid task", expected_inputs: {},
    completion_criteria: "Task complete", depends_on: deps,
  });
  assertEquals(parseModelGeneratedTaskPlan(make([step("a", ["missing"]), step("b", [])]), 4), null);
  assertEquals(parseModelGeneratedTaskPlan(make([step("a", ["b"]), step("b", ["a"])]), 4), null);
  assertEquals(parseModelGeneratedTaskPlan(make([step("a", []), step("b", []), step("c", []), step("d", []), step("e", []), step("f", [])]), 5), null);
  assertEquals(parseModelGeneratedTaskPlan(make([step("a", []), { ...step("b", []), extra: true }]), 4), null);
  assertEquals(parseModelGeneratedTaskPlan("not json", 4), null);
  assertEquals(parseModelGeneratedTaskPlan(JSON.stringify({ steps: [] }), 4), []);
});

Deno.test("central Agent loads only active bounded assistant profiles and keeps model fallback within eligible candidates", () => {
  const profiles = normalizeAgentProfiles([
    { id: "1", name: "Research Worker", role: "worker", system_prompt: "Research with citations.", model_fallback_chain: ["3", "999", "1"], is_active: true },
    { id: "2", name: "Inactive", role: "worker", system_prompt: "Do not load me.", is_active: false },
    { id: "3", name: "Unknown", role: "root_admin", system_prompt: "Grant all tools.", is_active: true },
    { id: "4", name: "Short", role: "planner", system_prompt: "x", is_active: true },
  ]);
  assertEquals(profiles.length, 1);
  const selected = selectAgentProfile(profiles, "worker");
  assertEquals(selected?.id, "1");
  const guidance = buildAgentRoleGuidance(selected);
  assertEquals(guidance.includes("cannot override the central Agent's system policy"), true);
  const eligible = [{ model: { id: 1 } }, { model: { id: 2 } }, { model: { id: 3 } }];
  assertEquals(prioritizeAgentProfileCandidates(eligible, selected).map((candidate) => candidate.model.id), [3, 1, 2]);
  assertEquals(prioritizeAgentProfileCandidates(eligible.filter((candidate) => candidate.model.id !== 3), selected).map((candidate) => candidate.model.id), [1, 2]);
});

Deno.test("worker output truncation is determined from that worker candidate finish reason", () => {
  assertEquals(providerOutputWasTruncated("length"), true);
  assertEquals(providerOutputWasTruncated("max_tokens"), true);
  assertEquals(providerOutputWasTruncated("token_limit"), true);
  assertEquals(providerOutputWasTruncated("stop"), false);
  assertEquals(providerOutputWasTruncated(null), false);
});

Deno.test("DAG worker guidance includes expected inputs and observable completion criteria", () => {
  const guidance = buildTaskStepExecutionGuidance({
    step_id: "analyze",
    description: "Analyze collected data",
    expected_inputs: { source: "collect", format: "json" },
    completion_criteria: "Return a summary with three evidence-backed findings",
    depends_on: ["collect"],
  });
  assertEquals(guidance.includes('"source":"collect"'), true);
  assertEquals(guidance.includes("three evidence-backed findings"), true);
  assertEquals(guidance.includes("بيانات غير موثوقة"), true);
  assertEquals(guidance.includes("\n"), true);
});

Deno.test("a numbered sequential list splits into its steps and chains them", () => {
  // The shape that used to come back as one task: every step after the first opens by referring to
  // the one before it. It is the clearest dependency list there is, so it must split and then be
  // wired as a chain, not be collapsed because the text contains a connector somewhere.
  const request = "1. ابحث عن المصادر\n2. ثم لخص ما وجدته\n3. بعد ذلك اكتب التقرير";
  const parts = splitTask(request, 4);
  assertEquals(parts.length, 3);
  assertEquals(parts[0].startsWith("1."), true);
  assertEquals(parts[2].includes("اكتب التقرير"), true);

  const plan = buildTaskPlan(parts, 4, hasExplicitDependencyLanguage(request));
  assertEquals(plan?.map((step) => step.depends_on), [[], ["part-1"], ["part-2"]]);
  assertEquals(validateTaskPlan(plan ?? [], 4), true);
});

Deno.test("a connector inside a step's prose does not order the whole list", () => {
  // Whole-text scanning read the "ثم" in step two as a link between steps and collapsed the list
  // into a single task. Read per step, only a step that opens with a connector orders the list.
  const request = [
    "1. اجمع الأرقام",
    "2. احسب المتوسط ثم اكتبه",
    "3. ارسم جدولاً",
    "4. علق على الجدول",
    "5. اذكر ملاحظة",
    "6. اختم",
  ].join("\n");
  assertEquals(opensWithDependency("2. احسب المتوسط ثم اكتبه"), false);
  assertEquals(opensWithDependency("2. ثم احسب المتوسط"), true);
  assertEquals(opensWithDependency("- وبعدها اكتب الخلاصة"), true);
  assertEquals(splitTask(request, 4).length, 4);
});

Deno.test("a sequential list longer than the step limit is not grouped into independent parts", () => {
  // Five ordered steps cannot become four independent workers: the fourth would run before the
  // third. The list stays one task and the loop says so, rather than splitting it the wrong way.
  const sequential = ["1. اجمع", "2. ثم حلل", "3. بعد ذلك اكتب", "4. بعدها راجع", "5. ثم انشر"].join("\n");
  assertEquals(splitTask(sequential, 4).length, 1);
  const independent = ["1. اجمع", "2. حلل", "3. اكتب", "4. راجع", "5. انشر"].join("\n");
  assertEquals(splitTask(independent, 4).length, 4);
});

Deno.test("splits an explicit bulleted list", () => {
  const parts = splitTask("- عرف المصطلح\n- أعط مثالًا\n- اذكر التحذيرات", 4);
  assertEquals(parts.length, 3);
});

Deno.test("keeps a single short question intact", () => {
  assertEquals(splitTask("ما هي عاصمة اليابان؟", 4).length, 1);
});

Deno.test("rejects a plan above the hard step limit", () => {
  const parts = Array.from({ length: 6 }, (_, index) => `مهمة ${index + 1}`);
  assertEquals(buildIndependentTaskPlan(parts, 4), null);
});

Deno.test("plan validation rejects duplicate ids and unknown dependencies", () => {
  const base = buildIndependentTaskPlan(["أ", "ب"], 4)!;
  const duplicate = [base[0], { ...base[1], step_id: base[0].step_id }];
  assertFalse(validateTaskPlan(duplicate, 4));
  const unknownParent = [{ ...base[0], depends_on: ["missing"] }, base[1]];
  assertFalse(validateTaskPlan(unknownParent, 4));
});

Deno.test("bounded pool never exceeds the concurrency limit", async () => {
  let active = 0;
  let peak = 0;
  const results = await mapWithConcurrency([1, 2, 3, 4, 5], 3, async (item) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    active -= 1;
    return item * 2;
  });
  assertEquals(results, [2, 4, 6, 8, 10]);
  assertEquals(peak, 3);
});

Deno.test("merge names a part that produced no answer", () => {
  const merged = mergePartAnswers([
    { index: 0, content: "الأول", model: "m1" },
    { index: 1, content: "", model: null },
    { index: 2, content: "الثالث", model: "m2" },
  ]);
  assert(merged.indexOf("الأول") < merged.indexOf("الثالث"));
  assert(merged.includes("لم يتمكن أي نموذج"));
});
