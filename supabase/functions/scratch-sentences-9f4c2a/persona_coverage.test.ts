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

Deno.test("coverage: only a call that asks the provider for a JSON object opts out", async () => {
  // The rule was always "keep the laws away from a call whose output is machine-parsed", and the
  // planner used to be one of those calls: it answered in our own JSON decision format. It does not
  // any more - its output is a tool call or prose, and it asks for no response_format - so the rule
  // no longer reaches it, and the answer it writes should sound like her. What is left on the list
  // is exactly the calls that still ask for a JSON object: the dag planner, the decision-format
  // repair, and the reviewer.
  const text = await source(ROUTER);
  const optOuts = text.split("personaEnabled: false").length - 1;
  assert(optOuts === 3, `expected 3 opt-outs (dag planner, decision repair, reviewer), found ${optOuts}`);
  const allowlist = ["dag-planner", "responseSchema: AGENT_DECISION_SCHEMA", "reviewMessages"];
  let cursor = 0;
  while (true) {
    const at = text.indexOf("personaEnabled: false", cursor);
    if (at < 0) break;
    const context = text.slice(Math.max(0, at - 500), at + 500);
    assert(allowlist.some((marker) => context.includes(marker)), "an opt-out appeared on a call that does not ask for a JSON object");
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

Deno.test("coverage: the image and document stack is not loaded on the chat path", async () => {
  // pdf.js pulls a canvas native binding and polyfills DOMMatrix/Path2D/ImageData the moment it is
  // parsed. Imported at the top of this file it was paid on every cold start, for messages that
  // never open a document: 151ms of boot, on a turn measured at 2.79s before the router even ran.
  const text = await source(ROUTER);
  const eager = text
    .split("\n")
    .filter((line) => /^import .*media_content\.ts/.test(line));
  assert(
    eager.length === 0,
    `media_content must not be imported at the top of the router: ${eager.join(" | ")}`,
  );
  assert(
    text.includes('await import("../_shared/media_content.ts")'),
    "it must still be loaded, lazily, on the turn that carries an attachment",
  );
});
