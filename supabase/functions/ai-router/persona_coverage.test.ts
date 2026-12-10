// Structural guards for the persona layer.
//
// The layer is only worth anything if it cannot be bypassed. These tests read the
// router's own source and fail when a second path to a provider appears, when the
// layer is applied somewhere other than the single dispatch point, or when a call
// whose output is machine-parsed opts out without being on the allowlist. They
// are the reason a model added later cannot quietly skip the layer.

const ROUTER = new URL("./index.ts", import.meta.url);
const RACING = new URL("./racing_engine.ts", import.meta.url);
const SKILL_LLM = new URL("./skills/lib/llm.ts", import.meta.url);
const PERSONA = new URL("../_shared/egyptian_persona.ts", import.meta.url);

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function source(url: URL): Promise<string> {
  return await Deno.readTextFile(url);
}

Deno.test("coverage: the router reaches a provider through exactly one fetch", async () => {
  const text = await source(ROUTER);
  const dispatches = text.split("await fetch(candidate.endpoint").length - 1;
  assert(dispatches === 1, `expected one provider dispatch, found ${dispatches}`);
});

Deno.test("coverage: the persona layer is applied before that dispatch sends messages", async () => {
  const text = await source(ROUTER);
  const applied = text.indexOf("applyEgyptianPersona(candidate.requestMessages)");
  const sent = text.indexOf("messages: outgoingMessages");
  assert(applied > 0, "the dispatch must apply the layer to the candidate's messages");
  assert(sent > applied, "the layer must be applied before the messages are sent");
  assert(!text.includes("messages: candidate.requestMessages"), "no dispatch may send the raw messages");
});

Deno.test("coverage: only machine-parsed calls opt out, and every opt-out is on the allowlist", async () => {
  const text = await source(ROUTER);
  const optOuts = text.split("personaEnabled: false").length - 1;
  assert(optOuts === 4, `expected 4 opt-outs (dag planner, agent planner, plan repair, reviewer), found ${optOuts}`);
  const allowlist = ["dag-planner", "agent-loop-planner", "reviewMessages"];
  let cursor = 0;
  while (true) {
    const at = text.indexOf("personaEnabled: false", cursor);
    if (at < 0) break;
    const context = text.slice(Math.max(0, at - 500), at + 500);
    assert(allowlist.some((marker) => context.includes(marker)), "an opt-out appeared outside the machine-parsed allowlist");
    cursor = at + 1;
  }
});

Deno.test("coverage: the two secondary dispatch paths also apply the layer", async () => {
  const racing = await source(RACING);
  assert(racing.includes("provider.chatStream(applyEgyptianPersona(messages))"), "the racing engine must apply the layer");
  const skillLlm = await source(SKILL_LLM);
  assert(skillLlm.includes("options.json ? options.messages : applyEgyptianPersona(options.messages)"), "skill text calls must apply the layer and json calls must not");
});

Deno.test("coverage: provider adapters stay unaware of the layer, so a new adapter inherits it", async () => {
  const persona = await source(PERSONA);
  assert(persona.includes("export function applyEgyptianPersona"), "the layer must be a single exported function");
  const adapters = [...Deno.readDirSync(new URL("./providers/", import.meta.url))]
    .filter((entry) => entry.isFile && entry.name.endsWith(".ts"));
  assert(adapters.length >= 10, `expected the full adapter set, found ${adapters.length}`);
  for (const adapter of adapters) {
    const text = await Deno.readTextFile(new URL(`./providers/${adapter.name}`, import.meta.url));
    assert(!text.includes("egyptian_persona"), `${adapter.name} must not carry its own persona copy`);
  }
});

Deno.test("script guard: the chat path's regeneration is counted, charged and recorded", async () => {
  const text = await source(ROUTER);
  const retry = text.indexOf("let scriptLeak = detectEgyptianDrift(rawContent).foreignScripts");
  assert(retry > -1, "the chat path must ask for the script repair");
  const block = text.slice(retry, text.indexOf("const content = (await finalizeFileReply(answerText"));
  assert(block.length > 0, "the regeneration block must end before the answer is stored");
  assert(block.includes("modelInvocationCount += 1"), "the second call must be counted in model_calls");
  assert(block.includes("EGYPTIAN_SCRIPT_REPAIR_INSTRUCTION"), "the repair instruction must be sent");
  assert(block.includes("egyptian_script_leak"), "the leak must reach the row we read later");
  assert(text.includes("winner.inputTokens += retryReady.inputTokens"), "the second call's input tokens must be charged");
  assert(text.includes("winner.outputTokens += retryReady.outputTokens"), "the second call's output tokens must be charged");
  assert(text.includes('recordAttempt(retryReady, "success"'), "the second call must be recorded as an attempt");
});

Deno.test("script guard: both chat branches report the guard, the streamed one as unrepaired", async () => {
  const text = await source(ROUTER);
  assert(text.includes("persona_script_guard: { scripts: scriptLeak, repaired: scriptRepaired }"), "the non-streaming row is missing the guard");
  assert(text.includes("persona_script_guard: { scripts: streamedScripts, repaired: false }"), "the streamed row is missing the guard");
});
