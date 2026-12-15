// A turn can never fail because the pool emptied itself.
//
// On 15 Dec the planner pool went empty: four of five models were auto_restricted after a run of
// failures and the fifth was disabled, so every turn ended at no_eligible_model with attempts=0
// before anything was tried. The chat path already kept restricted models as ordered fallbacks; the
// agent path did not. These assertions keep the recovery on every auto-routed role, not just chat.
import { assert } from "jsr:@std/assert";

const index = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

function block(startMarker: string, endMarker: string): string {
  const at = index.indexOf(startMarker);
  if (at < 0) throw new Error(`${startMarker} is gone`);
  const end = index.indexOf(endMarker, at);
  if (end < 0) throw new Error(`${endMarker} is gone`);
  return index.slice(at, end);
}

Deno.test("restricted models stay eligible for every auto-routed role, not only chat", () => {
  const at = index.indexOf("const restrictedRecoveryMode");
  assert(at > 0, "the recovery mode is gone");
  const line = index.slice(at, index.indexOf(";", at));
  assert(line.includes('routingMode === "auto"'), "recovery no longer covers auto routing");
  assert(!line.includes('executionMode === "chat"'), "recovery is chat-only again, so the agent pool can still empty");

  const fallback = block("const restrictedFallbackModels", "const assignedRestrictedFallbackModels");
  assert(fallback.includes("allowRestricted: true"), "the restricted fallback no longer admits a restricted model");
  assert(fallback.includes("requiredModelRole"), "the restricted fallback is not built for the role this turn needs");
  assert(!fallback.includes('"chat"'), "the restricted fallback is hardcoded to the chat role again");
});

Deno.test("the restricted fallback is appended after the healthy candidates for every mode", () => {
  const branch = block("if (assignedRestrictedFallbackModels.length > 0) {", "} else {");
  assert(branch.includes("orderModelsByRoute"), "the recovery list is not ordered by the route");
  assert(!branch.includes("basicChatRecoveryMode"), "the append is gated on chat mode again");
  const append = block("candidatesFrom = [", "];");
  assert(append.includes("healthyOrdered"), "the recovery list is not appended after the healthy candidates");
  assert(append.includes("recoveryOrdered"), "the recovery list is not in the candidates at all");
});

Deno.test("the early no_eligible_model refusal counts the recovery list", () => {
  const at = index.indexOf("const anyCapabilityEligible");
  assert(at > 0, "the eligibility check is gone");
  const region = index.slice(at, index.indexOf(";", at));
  assert(region.includes("assignedRestrictedFallbackModels.length > 0"), "the refusal can still fire while a restricted model could answer");
});
