import { parseAgentDecision, runAgentLoop, type AgentDecision, type AgentTool } from "./orchestrator.ts";

Deno.test("parses only bounded provider-neutral JSON decisions", () => {
  const parsed = parseAgentDecision('{"action":"tool","tool":"connected_app.read","input":{"toolkit":"gmail"}}');
  if (parsed?.action !== "tool" || parsed.tool !== "connected_app.read") throw new Error("Expected a validated tool decision");
  if (parseAgentDecision("I will read your Gmail now") !== null) throw new Error("Plain prose must not become an executable tool decision");
  if (parseAgentDecision('{"action":"tool","tool":"../../send","input":{}}') !== null) throw new Error("Invalid tool names must be rejected");
});

Deno.test("checks a decision against the surface its own step was offered, not the loop's opening list", async () => {
  // The bug this covers, measured 2026-12-10: the gate was decided on one model and the step was
  // served by another, so a planner named a real tool from its own knowledge and the loop refused
  // it as unknown_tool because the offered map had been built for the wrong model.
  const narrow = [{ name: "media.image_generate", description: "Draw", effect: "write" as const }];
  const widened = [...narrow, { name: "vault.list", description: "List the vault", effect: "read" as const }];
  let surface: AgentTool[] = narrow;
  let plans = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ايه اللي في الخزنة بتاعتي؟" }],
    tools: narrow,
    toolsFor: () => surface,
    async plan(): Promise<AgentDecision> {
      plans += 1;
      if (plans === 1) {
        // The re-gate happens between the loop's list being read and the decision arriving.
        surface = widened;
        return { action: "tool", tool: "vault.list", input: {} };
      }
      return { action: "respond", answer: "الخزنة فيها مفتاحين." };
    },
    async execute(tool) { return { tool, entries: 2 }; },
  });
  if (result.status !== "completed") throw new Error(`A widened surface must let the tool run, got ${result.status}`);
  if (plans !== 2) throw new Error("The loop did not return the tool result to the planner");

  // And the other direction: a narrowed surface must refuse a tool the opening list carried.
  const refused = await runAgentLoop({
    messages: [{ role: "user", content: "اعمل لي صورة" }],
    tools: widened,
    toolsFor: () => narrow,
    async plan(): Promise<AgentDecision> { return { action: "tool", tool: "vault.list", input: {} }; },
    async execute() { return null; },
  });
  if (refused.status !== "failed" || refused.reason !== "unknown_tool") throw new Error("A tool outside the step's own surface must fail closed");
});

Deno.test("a tool that refuses without throwing is a failed step, not a completed one", async () => {
  // Measured 22 Dec, request 2c80abe5: document.word answered {ok:false, refused:"skill_failed"} and
  // tool_execution_logs filed it as error, while agent_steps filed the same call as completed. The
  // reviewer reads the steps, so a step that says a tool ran when it refused makes every criterion
  // built on it blind. The status comes from the tool's own verdict now.
  const steps: { status?: string; error?: string }[] = [];
  let plans = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "اعمللي ملف plan-2027" }],
    tools: [{ name: "writing.official_request", description: "Write a letter", effect: "read" }],
    async plan(): Promise<AgentDecision> {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "writing.official_request", input: { text: "خطة" } };
      return { action: "respond", answer: "مش قدرت أجهز الطلب ده كويس." };
    },
    async execute() { return { ok: false, refused: "skill_failed", files: 0 }; },
    onStep(step) { steps.push({ status: step.status, error: (step as { error?: string }).error }); },
  });
  const toolStep = steps.find((step) => step.status === "failed");
  if (!toolStep) throw new Error(`the refusing tool was not recorded as failed: ${JSON.stringify(steps)}`);
  if (toolStep.error !== "skill_failed") throw new Error(`the step lost the tool's own reason: ${String(toolStep.error)}`);
  if (plans !== 2) throw new Error("the refusal still has to reach the planner as a result, so the turn can answer");

  // The other direction: a payload without an ok field is still a completion, or every ordinary read
  // would be filed as a failure. The call has to actually run for that to be measured - a plan that
  // answers straight away produces no step, and the assertion below would pass on nothing.
  const okSteps: { status?: string; error?: string }[] = [];
  let okPlans = 0;
  await runAgentLoop({
    messages: [{ role: "user", content: "شوف مواعيدي" }],
    tools: [{ name: "calendar.list_events", description: "List events", effect: "read" }],
    async plan(): Promise<AgentDecision> {
      okPlans += 1;
      if (okPlans === 1) return { action: "tool", tool: "calendar.list_events", input: {} };
      return { action: "respond", answer: "تمام." };
    },
    // No ok field: the shape every ordinary read returns.
    async execute() { return { events: [] }; },
    onStep(step) { okSteps.push({ status: step.status, error: (step as { error?: string }).error }); },
  });
  const readStep = okSteps.find((step) => step.status === "completed" || step.status === "failed");
  if (!readStep) throw new Error(`the read produced no step, so nothing was measured: ${JSON.stringify(okSteps)}`);
  if (readStep.status !== "completed") {
    throw new Error(`a read with no ok field was filed as ${String(readStep.status)} (${String(readStep.error)})`);
  }
  if (readStep.error) throw new Error(`a completion carried an error: ${readStep.error}`);
});

Deno.test("loops from a tool result back to the planner before responding", async () => {
  const seen: string[] = [];
  const observedResults: unknown[] = [];
  let plans = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Find my latest email" }],
    tools: [{ name: "connected_app.read", description: "Read a connected app", effect: "read" }],
    async plan(messages): Promise<AgentDecision> {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "connected_app.read", input: { toolkit: "gmail" } };
      if (!messages.some((message) => message.content.includes("subject"))) throw new Error("Tool observation was not returned to the planner");
      return { action: "respond", answer: "The latest email is about the meeting." };
    },
    async execute(tool, input) {
      seen.push(`${tool}:${String(input.toolkit)}`);
      return { subject: "Meeting" };
    },
    onToolResult(_tool, _input, result) { observedResults.push(result); },
  });
  if (result.status !== "completed" || plans !== 2 || seen.length !== 1 || observedResults.length !== 1) throw new Error("Expected a two-step plan with one tool execution and one captured result");
  if ((observedResults[0] as { subject?: string }).subject !== "Meeting") throw new Error("The captured result did not match the tool output");
});

Deno.test("reports the tool lifecycle for start, completion, rejection and failure", async () => {
  const lifecycle: string[] = [];
  const inputs: unknown[] = [];
  let plans = 0;
  const completed = await runAgentLoop({
    messages: [{ role: "user", content: "Search" }],
    tools: [{ name: "web.search", description: "Search", effect: "read" }],
    async plan(): Promise<AgentDecision> {
      plans += 1;
      return plans === 1
        ? { action: "tool", tool: "web.search", input: { query: "prices" } }
        : { action: "respond", answer: "done" };
    },
    async execute() { return { results: [] }; },
    onToolStart(tool, input) { lifecycle.push(`start:${tool}`); inputs.push(input); },
    onToolResult(tool) { lifecycle.push(`result:${tool}`); },
    onToolError(tool) { lifecycle.push(`error:${tool}`); },
    onToolRejected(tool, _input, reason) { lifecycle.push(`rejected:${tool}:${reason}`); },
  });
  if (completed.status !== "completed") throw new Error("A successful tool step should complete");
  if (lifecycle.join(",") !== "start:web.search,result:web.search") throw new Error(`Unexpected lifecycle: ${lifecycle.join(",")}`);
  if ((inputs[0] as { query?: string }).query !== "prices") throw new Error("Tool input was not forwarded to the lifecycle callback");

  const rejected: string[] = [];
  const unregistered = await runAgentLoop({
    messages: [{ role: "user", content: "Do something unsafe" }],
    tools: [{ name: "web.search", description: "Search", effect: "read" }],
    async plan(): Promise<AgentDecision> { return { action: "tool", tool: "filesystem.delete", input: {} }; },
    async execute() { return null; },
    onToolRejected(tool, _input, reason) { rejected.push(`${tool}:${reason}`); },
  });
  if (unregistered.status !== "failed" || unregistered.reason !== "unknown_tool") throw new Error("An unregistered tool must fail closed");
  if (rejected[0] !== "filesystem.delete:tool_not_registered") throw new Error("The rejection was not reported for logging");
});

Deno.test("never executes a write tool before explicit confirmation", async () => {
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Send this email" }],
    tools: [{ name: "gmail.send", description: "Send email", effect: "write" }],
    async plan(): Promise<AgentDecision> { return { action: "tool", tool: "gmail.send", input: { to: "a@example.com" } }; },
    async execute() { executions += 1; return { sent: true }; },
  });
  if (result.status !== "needs_confirmation" || executions !== 0) throw new Error("An unconfirmed write was executed");
});

Deno.test("caps the loop even if the planner repeats tool calls", async () => {
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Search twice" }],
    tools: [{ name: "web.search", description: "Search", effect: "read" }],
    maxSteps: 3,
    async plan(): Promise<AgentDecision> { return { action: "tool", tool: "web.search", input: { query: "same" } }; },
    async execute() { executions += 1; return { results: [] }; },
  });
  if (result.status !== "failed" || result.reason !== "repeated_tool" || executions !== 1) throw new Error("Repeated tool calls were not blocked");
});

Deno.test("permits only one write attempt even when planner changes its input", async () => {
  let plans = 0;
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Update a file" }],
    tools: [{ name: "connector.write", description: "Write", effect: "write" }],
    confirmedWrite: true,
    async plan(): Promise<AgentDecision> {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "connector.write", input: { item: "first" } };
      return { action: "tool", tool: "connector.write", input: { item: "different" } };
    },
    async execute() { executions += 1; return { successful: true }; },
  });
  if (result.status !== "failed" || result.reason !== "repeated_tool" || executions !== 1) throw new Error("A second write was not blocked");
});

Deno.test("returns a bounded failure when planning itself fails", async () => {
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "hello" }],
    tools: [],
    async plan(): Promise<AgentDecision> { throw new Error("provider unavailable"); },
    async execute() { executions += 1; return null; },
  });
  if (result.status !== "failed" || result.reason !== "invalid_decision" || executions !== 0) throw new Error("Planning failure was not safely bounded");
});

Deno.test("never stops for approval on a write whose fields do not validate", async () => {
  const rejections: string[] = [];
  const reasons: string[] = [];
  let plans = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Send it" }],
    tools: [{ name: "connected_app.write", description: "Write", effect: "write" }],
    async plan(): Promise<AgentDecision> {
      plans += 1;
      return plans === 1
        ? { action: "tool", tool: "connected_app.write", input: { toolkit: "gmail", subject: "s" } }
        : { action: "respond", answer: "أي عنوان بريد تريد الإرسال إليه؟" };
    },
    async execute() { throw new Error("an invalid write must never reach execution"); },
    validateWrite(_tool, input) {
      const recipient = (input as { to?: string }).to;
      if (!recipient) return { ok: false, reason: "بيانات الكتابة ناقصة: recipient." };
      return { ok: true, input: { toolkit: "gmail", to: recipient, subject: "s", body: "b" } };
    },
    onToolRejected(_tool, _input, reason) { rejections.push(reason); },
    onStep(step) { if (step.error) reasons.push(step.error); },
  });
  if (result.status !== "completed") throw new Error(`an invalid payload must not stop for approval, got ${result.status}`);
  if (plans !== 2) throw new Error("the model should get the refusal and answer again");
  if (!rejections.includes("invalid_write_payload")) throw new Error(`expected the rejection reason, got ${rejections.join(",")}`);
  if (!reasons.some((reason) => reason.includes("recipient"))) throw new Error("the refusal must name the missing field");
});

Deno.test("stops with the validated payload, not the raw input", async () => {
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "Send it" }],
    tools: [{ name: "connected_app.write", description: "Write", effect: "write" }],
    async plan(): Promise<AgentDecision> {
      return { action: "tool", tool: "connected_app.write", input: { toolkit: "gmail", to: " a@b.co ", subject: "s", body: "b" } };
    },
    async execute() { throw new Error("an unconfirmed write must not execute"); },
    validateWrite() { return { ok: true, input: { toolkit: "gmail", recipient_email: "a@b.co", subject: "s", body: "b" } }; },
  });
  if (result.status !== "needs_confirmation") throw new Error(`expected a stop for approval, got ${result.status}`);
  if (result.status === "needs_confirmation") {
    const preview = result.preview as { recipient_email?: string; to?: string };
    if (preview.recipient_email !== "a@b.co" || preview.to !== undefined) throw new Error("the card must show the validated payload, not the raw input");
  }
});

Deno.test("the second identical call is the dead end", async () => {
  // Measured 13 Dec: the train question made three identical searches and spent 35 seconds to reach a
  // dead end the second call had already shown. One nudge is now none.
  const source = await Deno.readTextFile(new URL("./orchestrator.ts", import.meta.url));
  const value = /const MAX_READ_REPEAT_NUDGES = (\d+);/.exec(source)?.[1];
  if (value !== "0") throw new Error(`the repeat threshold is ${value}, not 0`);
});
