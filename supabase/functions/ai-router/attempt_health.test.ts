import { countsTowardModelHealth } from "./attempt_health.ts";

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
  if (countsTowardModelHealth("error", "egyptian_script_leak")) throw new Error("a script leak is a defect to count, not a reason to restrict the model");
});
