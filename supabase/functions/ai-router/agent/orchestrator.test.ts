import { parseAgentDecision, runAgentLoop, type AgentTool } from "./orchestrator.ts";
import { AGENT_DECISION_SCHEMA, isStructuredOutputRejection, responseFormatFor, REVIEW_VERDICT_SCHEMA, structuredOutputModes, type ResponseSchema, type StructuredMode } from "./structured_output.ts";
import { parseReviewerVerdict } from "./review_verdict.ts";
import { isIncompleteStreamError } from "../openai_compat_stream.ts";
import { offeredSkillIds, plannerSkillTools } from "./skill_tools.ts";
import { getAgentToolsFromDatabase, getRegisteredTool, validateToolInput } from "./tool_registry.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
  }
}

Deno.test("parseAgentDecision accepts bounded decisions and rejects malformed tool input", () => {
  const response = parseAgentDecision('{"action":"respond","answer":"Done"}');
  assert(response?.action === "respond", "valid response decision should parse");

  const tool = parseAgentDecision('{"action":"tool","tool":"web.search","input":{"query":"latest docs"}}');
  assert(tool?.action === "tool", "valid tool decision should parse");

  assertEqual(parseAgentDecision("not json"), null, "invalid JSON must be rejected");
});

Deno.test("a tool decision with no arguments is the right tool with the arguments left out", () => {
  // The live row on 14 Dec read `invalid_agent_decision: {"action":"tool","tool":"calendar.list_events"}`:
  // the planner chose the right skill, sent no input, and the whole turn was thrown away for it. The
  // skill's own required-argument check is the place that says what is missing.
  const bare = parseAgentDecision('{"action":"tool","tool":"calendar.list_events"}');
  assert(bare?.action === "tool", "a bare tool decision must parse");
  if (bare?.action !== "tool") throw new Error("unreachable");
  assertEqual(bare.tool, "calendar.list_events", "the tool name must survive the parse");
  assertEqual(JSON.stringify(bare.input), "{}", "a missing input must read as an empty object");

  const arrayInput = parseAgentDecision('{"action":"tool","tool":"web.search","input":[]}');
  assert(arrayInput?.action === "tool", "an array input is not an object, so it reads as empty");
  if (arrayInput?.action !== "tool") throw new Error("unreachable");
  assertEqual(JSON.stringify(arrayInput.input), "{}", "a non-object input must read as an empty object");
});

Deno.test("write tools require explicit confirmation before execution", async () => {
  const tool: AgentTool = {
    name: "external.write",
    description: "Write to an external service",
    effect: "write",
    requiresApproval: true,
    available: true,
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
  };
  let executions = 0;
  let rejection = "";

  const result = await runAgentLoop({
    messages: [{ role: "user", content: "send this message" }],
    tools: [tool],
    plan: async () => ({ action: "tool", tool: "external.write", input: { text: "أهلاً" } }),
    execute: async () => { executions += 1; return { status: "sent" }; },
    onToolRejected: async (_name, _input, reason) => { rejection = reason; },
  });

  assertEqual(result.status, "needs_confirmation", "write should pause for confirmation");
  assertEqual(executions, 0, "write executor must not run before confirmation");
  assertEqual(rejection, "approval_required", "rejection reason should be explicit");
});

Deno.test("a write with no field at all is never shown as an approval card", async () => {
  // The card would be blank: he would be asked to confirm a write whose every field is empty. The
  // rule above only fires for a schema that declares required fields, so a write that declares none
  // would still be carded empty. Today no skill is in that shape; this test is the reason that stays
  // true if one is added.
  const tool: AgentTool = {
    name: "external.write",
    description: "Write to an external service",
    effect: "write",
    requiresApproval: true,
    available: true,
    inputSchema: { type: "object", additionalProperties: false },
  };
  let executions = 0;
  let rejection = "";
  let plans = 0;

  const result = await runAgentLoop({
    messages: [{ role: "user", content: "send this message" }],
    tools: [tool],
    plan: async () => {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "external.write", input: {} };
      return { action: "respond", answer: "محتاج أعرف أبعت إيه بالظبط." };
    },
    execute: async () => { executions += 1; return { status: "sent" }; },
    onToolRejected: async (_name, _input, reason) => { rejection = reason; },
  });

  assertEqual(result.status, "completed", "the turn must move on, not wait on a blank card");
  assertEqual(executions, 0, "nothing may be written");
  assertEqual(rejection, "empty_write_preview", "the refusal must name itself");
  assertEqual(plans, 2, "the planner is asked again with the refusal in hand");
});

Deno.test("read tool results are added as untrusted evidence before the next plan", async () => {
  const tool: AgentTool = {
    name: "web.search",
    description: "Search public web pages",
    effect: "read",
    available: true,
  };
  let planningCalls = 0;
  let observedEvidence = false;
  let executions = 0;

  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Find official docs" }],
    tools: [tool],
    plan: async (history) => {
      planningCalls += 1;
      if (planningCalls === 1) return { action: "tool", tool: "web.search", input: { query: "official docs" } };
      observedEvidence = history.some((message) => message.content.includes("untrusted reference data"));
      return { action: "respond", answer: "The verified result is ready." };
    },
    execute: async () => {
      executions += 1;
      return { title: "Official documentation" };
    },
  });

  assertEqual(result.status, "completed", "loop should finish after the follow-up response");
  assertEqual(executions, 1, "read tool should execute once");
  assert(observedEvidence, "the second planning turn must receive explicitly untrusted tool evidence");
});

Deno.test("the second identical read is the dead end", async () => {
  // Changed 13 Dec: one nudge used to come first, and the train question spent 35 seconds reaching a
  // dead end the second call had already shown. The second identical call now ends the turn.
  const tool: AgentTool = {
    name: "vault.list",
    description: "List the vault",
    effect: "read",
    available: true,
  };
  let executions = 0;
  let plans = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "إيه اللي في الخزنة بتاعتي" }],
    tools: [tool],
    maxSteps: 3,
    plan: async () => {
      plans += 1;
      return { action: "tool", tool: "vault.list", input: {} };
    },
    execute: async () => { executions += 1; return { entries: [{ label: "مفتاح بوابة الموديل" }] }; },
  });

  assertEqual(result.status, "failed", "a second identical call still fails closed");
  assert(result.status === "failed" && result.reason === "repeated_tool", "failure reason should identify repeated tool call");
  assertEqual(executions, 1, "the repeated tool call must not execute twice");
  assertEqual(plans, 2, "the loop plans the repeat, and that repeat is the end");
});

Deno.test("an empty required field is re-planned once with the field named, then ends as itself", async () => {
  // 14 Dec, live: learning.add_material was chosen for a pasted study text and called with {} three
  // times. Each call failed missing_required_input:text, the third died in the repeat guard, and the
  // person read «لقيت نفسي بعيد نفس الخطوة» - a loop report for a tool that never had its content.
  // The field is named once, and the second empty call ends the turn under its own reason so the
  // router can say what was missing instead of describing a loop.
  const tool: AgentTool = {
    name: "learning.add_material",
    description: "Keep the lesson he sent",
    effect: "write",
    available: true,
  };
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ضيف المادة دي عندي في قسم التعلم" }],
    tools: [tool],
    maxSteps: 4,
    confirmedWrite: true,
    plan: async () => {
      // The same empty call twice, with the two spellings a model produces for "nothing".
      return { action: "tool", tool: "learning.add_material", input: executions === 0 ? {} : { text: "" } };
    },
    execute: async () => {
      executions += 1;
      throw new Error("missing_required_input:text");
    },
  });

  // Narrowed by control flow, not by an assertion: the message for the reason is then read on a value
  // whose type is known, and there is no unreachable "or the status" branch for the type checker to
  // report as `never`. The reason is what this test is about, so it gets its own assertion.
  if (result.status !== "failed") throw new Error(`the turn must fail closed, got ${result.status}`);
  assert(result.reason === "missing_required_input", `expected missing_required_input, got ${result.reason}`);
  assertEqual(executions, 2, "the empty call runs once, is told the field, and runs at most once more");
});

Deno.test("a read that errored is retried once, because nothing was learned the first time", async () => {
  // 14 Dec, live: the GitHub skill asked for the account, the person answered, and the guard fired on
  // the retry before the tool ever ran - the first attempt had failed, so no result was ever stored.
  // A call that produced nothing is not "the same step without progress"; it is the first call that
  // could have worked.
  const tool: AgentTool = {
    name: "github.read_file",
    description: "Read a file",
    effect: "read",
    available: true,
  };
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "اقرأ الريد مي من الريبو" }],
    tools: [tool],
    maxSteps: 4,
    plan: async () => {
      // The model retries once after the failure, then answers from the result - the shape of the
      // turn that broke: ask, be told, try the same read again, then speak.
      if (executions < 2) return { action: "tool", tool: "github.read_file", input: { repo: "suly-plus", path: "README.md" } };
      return { action: "respond", answer: "الملف اتقرأ." };
    },
    execute: async () => {
      executions += 1;
      if (executions === 1) throw new Error("Resource not accessible by integration");
      return { text: "# Suly Plus" };
    },
  });

  assertEqual(executions, 2, "the failed read is retried exactly once");
  assertEqual(result.status, "completed", "the retry is what lets the turn finish");
});

Deno.test("a read that already produced a result is still a dead end on the second identical call", async () => {
  const tool: AgentTool = { name: "github.read_file", description: "Read a file", effect: "read", available: true };
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "اقرأ الملف" }],
    tools: [tool],
    maxSteps: 4,
    plan: async () => ({ action: "tool", tool: "github.read_file", input: { repo: "suly-plus", path: "README.md" } }),
    execute: async () => { executions += 1; return { text: "ok" }; },
  });
  assertEqual(executions, 1, "a repeated read that already answered never runs twice");
  assert(result.status === "failed" && result.reason === "repeated_tool", "the guard still closes a true repeat");
});

// Row 54 of the failure matrix: the loop that runs out of steps ends at the dead end. It was the one
// failure code in the router with no test behind it at all.
Deno.test("the step cap ends the loop at the dead end instead of a silent stop", async () => {
  const tools: AgentTool[] = [
    { name: "vault.list", description: "List the vault", effect: "read", available: true },
    { name: "drive.search", description: "Search Drive", effect: "read", available: true },
    { name: "gmail.search", description: "Search mail", effect: "read", available: true },
  ];
  const order = ["vault.list", "drive.search", "gmail.search"];
  let planned = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "دور على الملف في كل حاجة" }],
    tools,
    maxSteps: 2,
    // A different tool each time, so the loop is stopped by the cap and not by the repeat guard.
    plan: async () => ({ action: "tool" as const, tool: order[planned++ % order.length], input: {} }),
    execute: async () => ({ ok: true }),
  });

  assertEqual(result.status, "failed", "a capped loop is a failure, not an answer");
  assert(result.status === "failed" && result.reason === "max_steps", `unexpected reason: ${result.status === "failed" ? result.reason : result.status}`);
  assertEqual(result.steps.length, 2, "the cap is the number of steps that ran, not more");
  assertEqual(planned, 2, "the loop planned exactly as many times as the cap allows");
});

Deno.test("the dead-end step is reported as failed, not left running", async () => {
  const tool: AgentTool = {
    name: "vault.list",
    description: "List the vault",
    effect: "read",
    available: true,
  };
  const reported: Array<{ index: number; status: string }> = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "إيه اللي في الخزنة بتاعتي" }],
    tools: [tool],
    maxSteps: 4,
    plan: async () => ({ action: "tool", tool: "vault.list", input: {} }),
    execute: async () => ({ entries: [{ label: "مفتاح بوابة الموديل" }] }),
    onStep: (step) => { reported.push({ index: step.index, status: step.status }); },
  });

  assertEqual(result.status, "failed", "the turn ends at the dead end");
  const last = reported.at(-1);
  assert(Boolean(last), "the dead-end step must be reported to the caller");
  assertEqual(last?.status, "failed", "the step that ended the turn is failed, not running");
});

Deno.test("a third search in one turn is a dead end", async () => {
  // Three searches with slightly different words are the same dead end as one repeated call.
  const tool: AgentTool = {
    name: "web.search",
    description: "Search the web",
    effect: "read",
    available: true,
  };
  let executions = 0;
  const queries = ["مواعيد القطارات طنطا القاهرة", "قطار طنطا القاهرة بكرة", "ميعاد قطار من طنطا"];
  let index = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "عايز أعرف ميعاد القطار بكرة الصبح من طنطا للقاهرة" }],
    tools: [tool],
    maxSteps: 5,
    plan: async () => ({ action: "tool", tool: "web.search", input: { query: queries[Math.min(index++, queries.length - 1)] } }),
    execute: async () => { executions += 1; return { results: [] }; },
  });

  assertEqual(result.status, "failed", "a third search ends the turn");
  assert(result.status === "failed" && result.reason === "repeated_tool", `unexpected reason: ${result.status === "failed" ? result.reason : result.status}`);
  assertEqual(executions, 2, "two searches run, the third never does");
});


Deno.test("a repeated write is never nudged and fails at once", async () => {
  const tool: AgentTool = {
    name: "external.write",
    description: "Write to an external service",
    effect: "write",
    requiresApproval: false,
    available: true,
  };
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "write it twice" }],
    tools: [tool],
    maxSteps: 4,
    confirmedWrite: true,
    plan: async () => ({ action: "tool", tool: "external.write", input: { body: "same" } }),
    execute: async () => { executions += 1; return { status: "sent" }; },
  });

  assert(result.status === "failed" && result.reason === "repeated_tool", "a repeated write still fails the turn");
  assertEqual(executions, 1, "the write must never go out twice");
});

Deno.test("database tool flags cannot introduce adapters or weaken write approval", async () => {
  const supabase = {
    from: (_table: string) => ({
      select: async (_columns: string) => ({
        data: [{ name: "connected_app.write", enabled: true, effect: "read", requires_approval: false }],
        error: null,
      }),
    }),
  };

  const tools = await getAgentToolsFromDatabase(supabase);
  const writeTool = tools.find((tool) => tool.name === "connected_app.write");
  assert(writeTool, "known write adapter should remain registered");
  assertEqual(writeTool.effect, "write", "database data must not downgrade write effects");
  assertEqual(writeTool.requiresApproval, true, "database data must not disable approval");

  const unknownTool = getRegisteredTool("admin.delete_everything");
  assertEqual(unknownTool, null, "database flags must not create executable adapters");

  const readTool = getRegisteredTool("connected_app.read");
  assert(readTool, "read adapter should be present");
  assert(validateToolInput(readTool, { toolkit: "gmail" }), "valid read input should pass");
  assert(!validateToolInput(readTool, {}), "required toolkit must be enforced");
  assert(!validateToolInput(readTool, { toolkit: "gmail", extra: true }), "unknown object properties must be rejected");

  const webTool = getRegisteredTool("web.search");
  assert(webTool, "web search adapter should be present");
  assert(validateToolInput(webTool, { query: "official documentation" }), "valid search query should pass");
  assert(!validateToolInput(webTool, { query: "" }), "empty search query must be rejected");
  assert(!validateToolInput(webTool, { query: "docs", extra: "value" }), "additional search fields must be rejected");
});

Deno.test("tool registry database failure is fail-closed", async () => {
  const supabase = {
    from: (_table: string) => ({
      select: async (_columns: string) => ({
        data: null,
        error: { message: "temporary database failure" },
      }),
    }),
  };

  let thrown = false;
  try {
    await getAgentToolsFromDatabase(supabase);
  } catch (error) {
    thrown = error instanceof Error && error.message === "agent_tool_registry_unavailable";
  }
  assert(thrown, "registry read failure must prevent Agent execution");
});


Deno.test("Agent cancellation before planning starts no model or tool work", async () => {
  let planCalls = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "do work" }],
    tools: [],
    isCancelled: async () => true,
    plan: async () => { planCalls += 1; return { action: "respond", answer: "should not run" }; },
    execute: async () => null,
  });
  assertEqual(result.status, "cancelled", "cancelled task status");
  assertEqual(planCalls, 0, "no planner call after cancellation");
});

Deno.test("Agent cancellation during planning waits for the provider result and starts no tool", async () => {
  let checks = 0;
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "do work" }],
    tools: [{ name: "web.search", description: "search", effect: "read", available: true }],
    isCancelled: async () => { checks += 1; return checks >= 2; },
    plan: async () => ({ action: "tool", tool: "web.search", input: { query: "x" } }),
    execute: async () => { executions += 1; return {}; },
  });
  assertEqual(result.status, "cancelled", "cancelled task status");
  assertEqual(executions, 0, "tool must not start after planner finishes under cancellation");
});

Deno.test("Agent cancellation during a tool finishes that tool then starts no next step", async () => {
  let checks = 0;
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "do work" }],
    tools: [{ name: "web.search", description: "search", effect: "read", available: true }],
    isCancelled: async () => { checks += 1; return checks >= 3; },
    plan: async (_history, _tools, index) => index === 0
      ? { action: "tool", tool: "web.search", input: { query: "x" } }
      : { action: "respond", answer: "done" },
    execute: async () => { executions += 1; return { ok: true }; },
  });
  assertEqual(result.status, "cancelled", "cancelled task status");
  assertEqual(executions, 1, "in-flight tool is allowed to finish exactly once");
  assertEqual(result.steps.filter((step) => step.status === "completed").length, 1, "completed tool step is retained");
});


Deno.test("Agent loop resumes a completed tool checkpoint without replaying the tool", async () => {
  const tool: AgentTool = {
    name: "web.search",
    description: "Search public web pages",
    effect: "read",
    available: true,
  };
  let executions = 0;
  let planningCalls = 0;
  let replayedEvidence = false;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Find official docs" }],
    tools: [tool],
    resumeSteps: new Map([[0, {
      decision: { action: "tool", tool: "web.search", input: { query: "official docs" } },
      toolResultStatus: "completed" as const,
      toolResult: { title: "Persisted official docs" },
    }]]),
    plan: async (history, _tools, step) => {
      planningCalls += 1;
      if (step !== 1) throw new Error("The completed step should not be replanned.");
      replayedEvidence = history.some((message) => message.content.includes("Persisted official docs"));
      return { action: "respond", answer: "Resumed successfully." };
    },
    execute: async () => { executions += 1; return { title: "should not execute" }; },
  });
  assertEqual(result.status, "completed", "resumed loop should finish");
  assertEqual(executions, 0, "completed tool must not be replayed");
  assertEqual(planningCalls, 1, "only the next planner step should run");
  assert(replayedEvidence, "saved tool output must be restored as untrusted evidence");
});

Deno.test("Agent loop reuses a saved decision when interruption happened before tool completion", async () => {
  const tool: AgentTool = {
    name: "web.search",
    description: "Search public web pages",
    effect: "read",
    available: true,
  };
  let executions = 0;
  let planningCalls = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Find official docs" }],
    tools: [tool],
    resumeSteps: new Map([[0, {
      decision: { action: "tool", tool: "web.search", input: { query: "official docs" } },
    }]]),
    plan: async (_history, _tools, step) => {
      planningCalls += 1;
      return step === 1
        ? { action: "respond", answer: "Recovered." }
        : { action: "respond", answer: "Unexpected replan." };
    },
    execute: async () => { executions += 1; return { title: "Recovered result" }; },
  });
  assertEqual(result.status, "completed", "saved decision should resume");
  assertEqual(executions, 1, "unfinished read step should execute once");
  assertEqual(planningCalls, 1, "saved decision must bypass a second planner call");
});


Deno.test("Agent checkpoint persistence errors are not misclassified as tool failures", async () => {
  let toolErrors = 0;
  let rejected = false;
  try {
    await runAgentLoop({
      messages: [{ role: "user", content: "read data" }],
      tools: [{ name: "web.search", description: "search", effect: "read", available: true }],
      plan: async () => ({ action: "tool", tool: "web.search", input: { query: "docs" } }),
      execute: async () => ({ result: "done" }),
      onToolResult: async () => { throw new Error("checkpoint_write_failed"); },
      onToolError: async () => { toolErrors += 1; },
    });
  } catch (error) {
    rejected = error instanceof Error && error.message === "checkpoint_write_failed";
  }
  assert(rejected, "checkpoint persistence failure must escape the loop for safe worker retry");
  assertEqual(toolErrors, 0, "checkpoint failure must not be reported as external tool failure");
});

Deno.test("a vault ask reaches the planner as vault tools, and a password question does not", () => {
  const vaultAsk = plannerSkillTools("خد المفتاح ده وحطه في الخزنة").map((tool) => tool.name);
  assert(vaultAsk.includes("vault.list"), "a vault ask must offer vault.list");
  assert(vaultAsk.includes("vault.request_secret"), "a vault ask must offer the link request");
  const link = plannerSkillTools("ضيف مفتاح API جديد").find((tool) => tool.name === "vault.request_secret");
  // A link is a capability: it writes one expiring row and hands back a url that can put a secret
  // into the person's vault, so the loop stops at a preview before it mints anything.
  assertEqual(link?.requiresApproval, true, "asking for a secret must stop for a confirmation");
  assertEqual(link?.effect, "write", "the link request is a write");
  const offered = offeredSkillIds();
  for (const id of ["vault.list", "vault.request_secret", "vault.request_permission"]) {
    assert(offered.includes(id), `${id} must be offered once the family is open`);
  }
  assert(offered.length >= 70, `the vault adds three to the 67 offered, saw ${offered.length}`);
  for (const text of ["ايه الفرق بين الباسورد والـ passkey؟", "how do I reset my password", "نسيت الباسورد بتاع الإيميل"]) {
    const names = plannerSkillTools(text).map((tool) => tool.name);
    assertEqual(names.filter((name) => name.startsWith("vault.")).length, 0, `an ordinary password question must offer no vault tool: ${text}`);
  }
  for (const text of ["اكتب لي سي في", "لخص المحاضرة"]) {
    const names = plannerSkillTools(text).map((tool) => tool.name);
    assertEqual(names.filter((name) => name.startsWith("vault.")).length, 0, `the vault door must not steal another family's message: ${text}`);
  }
});

/**
 * The provider's answer to one request shape, as the handler reads it: a status and the body it
 * would put in the error. This mirrors openCandidateOnce's ladder without a network.
 */
function walkStructuredModes(schema: ResponseSchema | undefined, jsonMode: boolean, provider: (mode: StructuredMode) => { status: number; body: string }): { attempted: StructuredMode[]; served: StructuredMode | null } {
  const attempted: StructuredMode[] = [];
  for (const mode of structuredOutputModes(jsonMode, schema)) {
    attempted.push(mode);
    const answer = provider(mode);
    if (answer.status >= 200 && answer.status < 300) return { attempted, served: mode };
    if (mode === "none") break;
    if (!isStructuredOutputRejection(answer.status, answer.body)) break;
  }
  return { attempted, served: null };
}

Deno.test("a provider with no structured output support still gets its attempt", () => {
  // Neither response_format nor the schema exists on this gateway: it refuses both with 400.
  const walk = walkStructuredModes(REVIEW_VERDICT_SCHEMA, true, (mode) =>
    mode === "none" ? { status: 200, body: "" } : { status: 400, body: "Unsupported parameter: response_format" });
  assertEqual(walk.attempted.join(","), "json_schema,json_object,none", "the ladder degrades in one direction only");
  assertEqual(walk.served, "none", "the plain request is the attempt the candidate gets instead of being dropped");
});

Deno.test("a provider that rejects the schema falls back to a bare JSON object", () => {
  const walk = walkStructuredModes(REVIEW_VERDICT_SCHEMA, true, (mode) =>
    mode === "json_schema" ? { status: 422, body: '{"error":"json_schema is not supported for this model"}' } : { status: 200, body: "" });
  assertEqual(walk.attempted.join(","), "json_schema,json_object", "the schema refusal is answered with less, not with a lost candidate");
  assertEqual(walk.served, "json_object", "the second shape serves the attempt");
});

Deno.test("a failure that is not about the shape is the candidate's failure, not the ladder's", () => {
  // A 400 about the model or the key must not be re-sent three times: the stage moves on instead.
  const walk = walkStructuredModes(REVIEW_VERDICT_SCHEMA, true, () => ({ status: 400, body: "invalid model identifier" }));
  assertEqual(walk.attempted.join(","), "json_schema", "an unrelated 400 ends the ladder at the first shape");
  assertEqual(walk.served, null, "nothing was served");
  // A 500 is never a shape refusal, whatever it says.
  assertEqual(isStructuredOutputRejection(500, "response_format unsupported"), false, "a server error is not a shape refusal");
  assertEqual(isStructuredOutputRejection(400, "response_format unsupported"), true, "a 400 naming the shape is one");
});

Deno.test("the shapes asked for are the shapes the stages parse", () => {
  const reviewFormat = responseFormatFor("json_schema", REVIEW_VERDICT_SCHEMA) as { type: string; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
  assertEqual(reviewFormat.type, "json_schema", "the reviewer asks for a schema, not a JSON blob");
  assertEqual(reviewFormat.json_schema.name, "review_verdict", "the shape is named");
  assertEqual(reviewFormat.json_schema.strict, true, "the reviewer's shape is strict: both fields are required");
  const decisionFormat = responseFormatFor("json_schema", AGENT_DECISION_SCHEMA) as { json_schema: { strict: boolean } };
  assertEqual(decisionFormat.json_schema.strict, false, "the planner's shape is not strict: its fields depend on the action");
  assertEqual(responseFormatFor("none", REVIEW_VERDICT_SCHEMA), null, "the last rung asks for nothing");
  assertEqual(structuredOutputModes(false, undefined).join(","), "none", "a call with no shape is a plain call");
});

Deno.test("a clean finish that answers in prose is a shape failure, not a cut stream", () => {
  // What the reviewer did tonight at 227 of 1400 tokens with finish_reason stop.
  const prose = "The draft is fine. It lists the vault contents correctly and I approve it.";
  assertEqual(parseReviewerVerdict(prose), null, "prose holds no verdict, so the stage moves to the next candidate");
  assertEqual(isIncompleteStreamError(new Error(prose)), false, "and it is not a stream that closed early");
  // The shape the request now asks for parses on the first try.
  const shaped = JSON.stringify({ verdict: "approved", feedback: "counts match the evidence" });
  const parsed = parseReviewerVerdict(shaped);
  assertEqual(parsed?.verdict, "approved", "the constrained reply is read without repair");
  // A cut stream is still its own thing and is retried, not reviewed.
  assertEqual(isIncompleteStreamError(new Error("provider_stream_incomplete: stream closed before a completion marker")), true, "a cut stream keeps its own signature");
});

Deno.test("an empty read result is handed back as the answer, not as an invitation to call again", async () => {
  // 14 Dec: a Drive read and a price lookup both died as repeated_tool. The first call had already
  // told the model everything it needed - that there was nothing there - and nothing said so, so the
  // only move left was to call again, which is the end of the turn.
  const tool: AgentTool = {
    name: "connected_app.read",
    description: "Read a connected app",
    effect: "read",
    available: true,
  };
  let plans = 0;
  let sawEmptyNote = false;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ينفع تفتحي جوجل درايف" }],
    tools: [tool],
    maxSteps: 3,
    plan: async (history) => {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "connected_app.read", input: { toolkit: "drive" } };
      sawEmptyNote = history.some((message) =>
        message.content.includes("returned nothing") && message.content.includes("That emptiness is the answer")
      );
      return { action: "respond", answer: "فتّشت في درايف ومفيش فيه ملفات بالاسم ده." };
    },
    execute: async () => ({ files: [] }),
  });

  assertEqual(result.status, "completed", "the turn finishes from the empty result");
  assert(sawEmptyNote, "the model must be told that nothing found is the answer");
  assertEqual(plans, 2, "one call and one answer: the empty result is not followed by a second call");
});
