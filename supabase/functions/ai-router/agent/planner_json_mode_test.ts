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

Deno.test("the planner and its repair ask for a JSON object, and nothing else does", () => {
  const jsonModeCandidates = source.split("jsonMode: true").length - 1;
  assert(jsonModeCandidates === 2, `expected the planner and its repair to set jsonMode, found ${jsonModeCandidates}`);
  const body = source.split('response_format: { type: "json_object" }').length - 1;
  assert(body === 1, `expected one response_format request, found ${body}`);
});

Deno.test("a provider that refuses JSON mode does not lose the turn", () => {
  // One dispatch point, and the JSON-mode request is a second attempt through it.
  assert(source.includes("for (const jsonMode of candidate.jsonMode === true ? [true, false] : [false])"), "the JSON-mode retry loop is gone");
  assert(source.includes("response.status !== 400"), "the retry no longer keys on a provider refusing the field");
  assert(/response_format\|json_object\|json mode/.test(source), "the retry no longer reads the provider's reason");
  const dispatches = source.split("await fetch(candidate.endpoint").length - 1;
  assert(dispatches === 1, `expected one provider dispatch, found ${dispatches}`);
});

Deno.test("the direct answer is prose, so it never asks for JSON mode", () => {
  const at = source.indexOf('usageStepKey: "agent-loop-direct-answer"');
  assert(at > 0, "the direct answer candidate is gone");
  const block = source.slice(at, at + 400);
  assert(!block.includes("jsonMode"), "the direct answer was switched to JSON mode and would answer in JSON");
  assert(block.includes("personaEnabled: true"), "the direct answer must keep the Egyptian persona layer");
});
