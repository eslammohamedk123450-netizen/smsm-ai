// Structural guards for the persona layer.
//
// The layer is only worth anything if it cannot be bypassed. These tests read the
// router's own source and fail when a second path to a provider appears, when the
// layer is applied somewhere other than the single dispatch point, or when a call
// whose output is machine-parsed opts out without being on the allowlist. They
// are the reason a model added later cannot quietly skip the layer.

const ROUTER = new URL("./index.ts", import.meta.url);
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
  // Five, and the fifth is the repair check: it answers one yes/no question about an objection, and
  // its output is parsed, not read by a person.
  assert(optOuts === 5, `expected 5 opt-outs (dag planner, agent planner, plan repair, reviewer, repair check), found ${optOuts}`);
  const allowlist = ["dag-planner", "agent-loop-planner", "reviewMessages", "reviewer-repair-check"];
  let cursor = 0;
  while (true) {
    const at = text.indexOf("personaEnabled: false", cursor);
    if (at < 0) break;
    const context = text.slice(Math.max(0, at - 500), at + 500);
    assert(allowlist.some((marker) => context.includes(marker)), "an opt-out appeared outside the machine-parsed allowlist");
    cursor = at + 1;
  }
});

Deno.test("coverage: the skill dispatch path also applies the layer", async () => {
  // The racing engine and the provider adapters this file used to guard are gone with the
  // adapter directory; the skill path is the only secondary dispatch left.
  const skillLlm = await source(SKILL_LLM);
  assert(skillLlm.includes("options.json ? options.messages : applyEgyptianPersona(options.messages)"), "skill text calls must apply the layer and json calls must not");
});

Deno.test("coverage: the persona layer stays one exported function", async () => {
  const persona = await source(PERSONA);
  assert(persona.includes("export function applyEgyptianPersona"), "the layer must be a single exported function");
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
