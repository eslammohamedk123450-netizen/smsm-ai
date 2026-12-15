import { attemptCostColumns, countsTowardModelHealth } from "./attempt_health.ts";

Deno.test("a planner parse failure does not count toward model health", () => {
  if (countsTowardModelHealth("error", "invalid_agent_decision")) throw new Error("parse failure must not count");
  if (countsTowardModelHealth("error", "invalid_agent_decision_after_repair")) throw new Error("repair failure must not count");
  if (countsTowardModelHealth("error", "generic_connector_refusal")) throw new Error("protocol refusal must not count");
});

Deno.test("provider and transport failures still count", () => {
  if (!countsTowardModelHealth("timeout", null)) throw new Error("timeout must count");
  if (!countsTowardModelHealth("error", "provider_http_503")) throw new Error("5xx must count");
  if (!countsTowardModelHealth("empty", null)) throw new Error("empty response must count");
  if (countsTowardModelHealth("success", null)) throw new Error("success must not count");
});

Deno.test("an unusable reviewer reply does not count toward model health", () => {
  // It was in the router's own error list but not in the slip set, so every bad verdict reached
  // recordKeyTrouble and put the reviewer's key on a two-minute unhealthy strike.
  if (countsTowardModelHealth("error", "invalid_reviewer_verdict")) throw new Error("a reviewer format mismatch must not count");
});

Deno.test("an attempt row says which route spoke and what it cost", () => {
  const cost = attemptCostColumns({ usageReported: true, inputTokens: 4533, outputTokens: 151.9 });
  if (cost.route !== "router") throw new Error(`route must name the router, got ${cost.route}`);
  if (cost.promptTokens !== 4533) throw new Error("prompt tokens must travel to the row");
  if (cost.completionTokens !== 151) throw new Error("completion tokens must travel, truncated not rounded up");
});

Deno.test("a provider that reported no usage writes null, never zero", () => {
  const unreported = attemptCostColumns({ inputTokens: 0, outputTokens: 0 });
  if (unreported.promptTokens !== null) throw new Error("zero would claim the call was free");
  if (unreported.completionTokens !== null) throw new Error("zero would claim the call was free");
  const reportedZero = attemptCostColumns({ usageReported: true, inputTokens: 0, outputTokens: 0 });
  if (reportedZero.promptTokens !== 0) throw new Error("a reported zero is a real zero and must stay one");
});

Deno.test("a nonsense count is not written as a number", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    const cost = attemptCostColumns({ usageReported: true, inputTokens: bad, outputTokens: bad });
    if (cost.promptTokens !== null || cost.completionTokens !== null) throw new Error(`${bad} must not become a cost`);
  }
});
