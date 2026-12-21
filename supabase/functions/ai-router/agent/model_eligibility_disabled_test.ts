// The owner's switch, at the place where roles are applied.
//
// Measured 22 Dec: every role filter in the router (planner, summarizer, reviewer) runs over one pool
// read, and that read asks for enabled rows - which is why no role filter serves a disabled model
// today. That is a property of one query, not of the filters: a new pool read without `enabled` would
// put a switched-off model back on the surface and nothing would say so.
//
// So this file holds both halves. The policy refuses a disabled model whatever role it carries, and
// the router's pool read keeps asking the table for enabled rows.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isModelEligibleForRequest, modelSupportsRole } from "./model_eligibility.ts";

const base = {
  healthy: true,
  providerEnabled: true,
  allowedTiers: ["free", "pro"],
  userTier: "pro",
  capabilities: { chat: true },
  requiredCapabilities: [] as string[],
  routingGroup: "free_race" as const,
};

Deno.test("a model the owner switched off is not eligible, whatever role it carries", () => {
  const input = { ...base, enabled: false, taskRoles: ["reviewer"], requiredRole: "reviewer" as const };
  // The role alone says yes: the model does carry the role. Only the switch refuses it.
  assertEquals(modelSupportsRole(input.taskRoles, "reviewer"), true);
  assertEquals(isModelEligibleForRequest(input as never), false);
});

Deno.test("the same model switched on is eligible, so the check is the switch and not the role", () => {
  const input = { ...base, enabled: true, taskRoles: ["reviewer"], requiredRole: "reviewer" as const };
  assertEquals(isModelEligibleForRequest(input as never), true);
});

Deno.test("the router's model pool asks the table for enabled rows", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  // The pool read itself, not any other read of the table: a file-wide "enabled" would pass on the
  // provider read two thousand lines down and prove nothing about this one.
  const pool = source.split("\n").find((line) => line.includes('sharedRowsQuery("ai_models:enabled"'));
  assertEquals(Boolean(pool), true, "the model pool read is gone or renamed; this test no longer points at it");
  assertEquals(
    String(pool).includes('.eq("enabled", true)'),
    true,
    `the model pool no longer filters on enabled, so a role filter can pass a switched-off model: ${pool}`,
  );
  assertEquals(
    source.includes("enabled: model.enabled,"),
    true,
    "the eligibility check is no longer handed the model's own switch",
  );
});
