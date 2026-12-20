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
  // Three now, and each one is named: the planner, its repair, and the reviewer, which returns a
  // verdict object and was switched to JSON mode after this test was written. A fourth would mean a
  // prose call was quietly asked for JSON, so the count still has to be exact.
  const jsonModeCandidates = source.split("jsonMode: true").length - 1;
  // Four now, and the fourth is named: the check that a repair actually covers the objection the
  // reviewer made returns a verdict object, parsed by the same reader the reviewer's is. Measured
  // 20 Dec, `5bcb7ea9`: a repair served an answer that still asked for the thing the reviewer refused.
  assert(jsonModeCandidates === 4, `expected the planner, its repair, the reviewer and the repair check to set jsonMode, found ${jsonModeCandidates}`);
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
