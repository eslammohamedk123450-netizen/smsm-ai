// Tests for automatic placement. They pin the decisions that decide where a new key's
// models end up and what the person is told about it.
import { describePlacement, planInstructedPlacement, planPlacement, type ModelMeasurement } from "./placement.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function measurement(identifier: string, overrides: Partial<ModelMeasurement> = {}): ModelMeasurement {
  return { identifier, status: 200, latencyMs: 500, score: 4, ...overrides };
}

Deno.test("a fast model that passed the probe answers him and carries bulk work", () => {
  const plan = planPlacement([measurement("fast-1", { latencyMs: 120 })], "auto");
  assert(plan.placements.length === 1, "one passing model is placed");
  const placed = plan.placements[0];
  assert(placed.roles.includes("chat"), "a fast model may answer the person");
  assert(placed.roles.includes("worker"), "a fast model carries bulk work too");
  assert(placed.priority === 50, "fast models sort first inside every lane");
  assert(placed.capabilities.chat === true, "chat is asserted because the probe proved it");
  assert(Object.keys(placed.capabilities).length === 1, "no capability is asserted that was not measured");
});

Deno.test("a slow model that passed the probe never sits where a person waits", () => {
  const plan = planPlacement([measurement("slow-1", { latencyMs: 11000 })], "auto");
  const placed = plan.placements[0];
  assert(!placed.roles.includes("chat"), "an eleven-second model does not answer the person");
  assert(!placed.roles.includes("planner"), "it does not plan the agent loop either");
  assert(placed.roles.includes("worker"), "it still does bulk work");
  assert(placed.priority === 70, "slow models sort last");
});

Deno.test("a model that failed the probe is never placed, whatever its latency", () => {
  const plan = planPlacement([
    measurement("down-1", { status: 429 }),
    measurement("dumb-1", { score: 0 }),
    measurement("half-1", { score: 3 }),
  ], "auto");
  assert(plan.placements.length === 0, "nothing failed gets placed");
  assert(plan.skipped.length === 3, "each failure is recorded with its reason");
  assert(plan.skipped[0].reason.includes("429"), "the status is named");
  assert(plan.skipped[1].reason.includes("0/4"), "the score is named");
});

Deno.test("manual mode stands aside and proposes instead of placing", () => {
  const plan = planPlacement([measurement("fast-1")], "manual");
  assert(plan.proposedOnly === true, "manual mode never places on its own");
  assert(plan.placements.length === 1, "it still says what it would have done");
  const text = describePlacement("Groq", "groq-3", plan, 1);
  assert(text.includes("Manual placement is on"), "the person is told nothing was placed");
  assert(text.includes("waiting for you"), "and that the decision is theirs");
});

Deno.test("the confirmation names what went where, and what was left out", () => {
  const plan = planPlacement([
    measurement("fast-1", { latencyMs: 200 }),
    measurement("slow-1", { latencyMs: 9000 }),
    measurement("broken-1", { status: 500 }),
  ], "auto");
  const text = describePlacement("Groq", "groq-3", plan, 3);
  assert(text.includes("is live"), "the person hears the key works");
  assert(text.includes("Answers him: fast-1"), "the answering model is named");
  assert(text.includes("Bulk work: slow-1"), "the bulk model is named separately");
  assert(text.includes("Left out: broken-1"), "the left-out model is named with its reason");
});

Deno.test("a key where nothing passed says so instead of implying it works", () => {
  const plan = planPlacement([measurement("down-1", { status: 402 })], "auto");
  const text = describePlacement("TokenHarbor", "tokenharbor-2", plan, 1);
  assert(text.includes("placed nowhere"), "the person is told plainly");
  assert(text.includes("Nothing will route to it"), "no false impression of capacity");
});

Deno.test("the sentence says what a model displaced, in the same sentence", () => {
  const plan = planPlacement([measurement("fast-1", { latencyMs: 120 })], "auto");
  const text = describePlacement("Groq", "groq-3", plan, 1, [{ role: "chat", identifier: "gemini-3.5-flash-lite" }]);
  assert(text.includes("Took chat from gemini-3.5-flash-lite"), "the displaced model is named");
  assert(!text.includes("\n"), "it stays one paragraph, not a second one");
});

Deno.test("a placement that displaced nothing says nothing about displacement", () => {
  const plan = planPlacement([measurement("fast-1", { latencyMs: 120 })], "auto");
  const text = describePlacement("Groq", "groq-3", plan, 1, []);
  assert(!text.includes("Took"), "no invented displacement");
});

Deno.test("each placed model carries the measured numbers a sentence needs", () => {
  const plan = planPlacement([measurement("fast-1", { latencyMs: 140, score: 4 })], "auto");
  const placed = plan.placements[0];
  assert(placed.latencyMs === 140, "latency travels with the placement");
  assert(placed.score === 4, "score travels with the placement");
});

Deno.test("an instructed placement names one model and nothing else", () => {
  const plan = planInstructedPlacement("nova");
  assert(plan.placements.length === 1, "one model only");
  assert(plan.placements[0].identifier === "nova", "the named model");
  assert(plan.skipped.length === 0, "no sibling was measured, so none can be skipped into the pool");
  assert(plan.placements[0].reason.includes("instruction"), "the record says why it is there");
});

Deno.test("a lane that spends his money is never placed by the automatic run", () => {
  const plan = planPlacement(
    [measurement("suly-nova-1.0", { latencyMs: 300, score: 4, billable: true })],
    "auto",
  );
  assert(plan.placements.length === 0, "a perfect score does not buy it a place in the pool");
  assert(plan.skipped.length === 1, "it is recorded as skipped, not silently dropped");
  assert(plan.skipped[0].reason.includes("by name"), "the reason says it answers only when asked for by name");
});
