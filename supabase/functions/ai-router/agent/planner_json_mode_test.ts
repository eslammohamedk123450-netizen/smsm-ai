// Structural guards for the planner's JSON mode.
//
// The prompt alone was not enough: a model that writes a sentence before the decision object lost
// the turn, and lost it again on the repair, because the repair goes to the same model. The planner
// and its repair now ask the provider for a JSON object. These tests fail if that request is
// dropped, widened to calls whose output is prose, or made unrecoverable when a provider refuses it.

const ROUTER = new URL("../index.ts", import.meta.url);

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const source = await Deno.readTextFile(ROUTER);
// The request shape and the provider's refusal are decided in one module beside the router.
const structured = await Deno.readTextFile(new URL("./structured_output.ts", import.meta.url));

Deno.test("the planner and its repair ask for a JSON object, and nothing else does", () => {
  // The set, not the count. A count says how many calls ask for a JSON object, not which ones: a prose
  // call quietly switched to JSON passes it as long as another call stops asking, and the arithmetic
  // holds while the guard is blind. Each occurrence now has to be one of the two calls that is allowed
  // to ask, named by the schema it asks with - the repair and the reviewer, which returns a verdict
  // object. The planner is not on the list on purpose: it speaks native tool calls, and asking one
  // request for both a tools array and a JSON object is how a provider that accepts one refuses the
  // other. A new call that asks for JSON is red until it is added here with its schema and a reason.
  const allowed = [
    { marker: "responseSchema: AGENT_DECISION_SCHEMA", what: "the decision-format repair" },
    { marker: "responseSchema: REVIEW_VERDICT_SCHEMA", what: "the reviewer" },
  ];
  const seen = new Set<string>();
  let cursor = 0;
  while (true) {
    const at = source.indexOf("jsonMode: true", cursor);
    if (at < 0) break;
    const context = source.slice(Math.max(0, at - 300), at + 300);
    const match = allowed.find((entry) => context.includes(entry.marker));
    if (!match) throw new Error(`a call asks for a JSON object without one of the named schemas: ...${source.slice(Math.max(0, at - 120), at + 120)}...`);
    seen.add(match.marker);
    cursor = at + 1;
  }
  for (const entry of allowed) assert(seen.has(entry.marker), `${entry.what} no longer asks for a JSON object`);
  // The planner and its repair share one step key, `agent-loop-planner-${step}`: the repair is the
  // same step asked again, which is why the count is three call sites and two step names.
  assert(source.includes("usageStepKey: `agent-loop-planner-${step}`"), "the planner's step key is gone");
  assert(source.includes('usageStepKey: "reviewer"'), "the reviewer's step key is gone");
  assert(source.includes("jsonMode: true, responseSchema: REVIEW_VERDICT_SCHEMA"), "the reviewer asks for JSON without its verdict schema");
  // The field is built by responseFormatFor() in agent/structured_output.ts now, so the literal moved
  // there with it: one place decides what a json_object request looks like.
  const body = structured.split('return { type: "json_object" }').length - 1;
  assert(body === 1, `expected one json_object request shape, found ${body}`);
  const calls = source.split("responseFormatFor(mode, candidate.responseSchema)").length - 1;
  assert(calls === 1, `expected the one dispatch to ask for the shape once, found ${calls}`);
});

Deno.test("a provider that refuses JSON mode does not lose the turn", () => {
  // One dispatch point, and the JSON-mode request is a second attempt through it.
  // The retry moved into structuredOutputModes(): the same true-then-false attempt, now aware of a
  // response schema as well. The claim is unchanged - a provider that refuses the field does not lose
  // the turn - so the assertion follows the code rather than the old literal.
  assert(source.includes("for (const mode of structuredOutputModes(candidate.jsonMode, candidate.responseSchema))"), "the JSON-mode retry loop is gone");
  // isStructuredOutputRejection() decides it now: the same "the provider refused the field" test,
  // widened past a bare 400 to read the provider's own reason.
  assert(source.includes("isStructuredOutputRejection(response.status, probe)"), "the retry no longer keys on a provider refusing the field");
  assert(/response_format\|json_schema\|json_object\|json mode/.test(structured), "the retry no longer reads the provider's reason");
  const dispatches = source.split("await fetch(candidate.endpoint").length - 1;
  assert(dispatches === 1, `expected one provider dispatch, found ${dispatches}`);
});

// WHAT THIS PROTECTS: a direct answer is prose. It is the one call in the loop whose output a person
// reads as a sentence, so it must never be switched to JSON mode and must never carry a response
// schema - a JSON-mode direct answer is how a reply reaches him as `{"answer": ...}`.
//
// It asserts the persona layer too, because that layer is what makes the call a prose call: the flag
// is now `!prunedPrompt` (the pruned path carries the character description in its own prompt), so a
// failure here means the flag was changed or the layer was dropped - not that a literal moved.
Deno.test("the direct answer is prose, so it never asks for JSON mode", () => {
  const at = source.indexOf('usageStepKey: "agent-loop-direct-answer"');
  assert(at > 0, "the direct answer candidate is gone");
  const block = source.slice(at, at + 400);
  assert(!block.includes("jsonMode"), "the direct answer was switched to JSON mode and would answer in JSON");
  // The layer is on by default and off only for the pruned prompt path, which carries the character
  // description in its own prompt. The claim this test makes - a direct answer is prose, not a
  // structured call - is unchanged either way; the literal changed because the flag did.
  assert(
    /personaEnabled: !prunedPrompt|personaEnabled: true/.test(block),
    "a direct answer must be a prose call with the persona layer (or the pruned prompt's own character block): it is the reply a person reads",
  );
});
