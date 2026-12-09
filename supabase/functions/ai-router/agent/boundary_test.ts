// supabase/functions/ai-router/agent/boundary_test.ts
//
// The decision he stressed most, held in code: when the agent acts, when it prepares and stops, and
// when the work is his. Each case below is one the old prompt-only rule got wrong in some way.

import { boundaryFor, boundaryReason, crossUserVerdict } from "./boundary.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a step that reaches another person is never act, whatever the family declares", () => {
  const boundary = boundaryFor({ audience: "other", hasPath: true, declared: "act" });
  check(boundary === "prepare_then_ask", `a cross-user step came out as ${boundary}`);
  check(boundaryReason({ audience: "other", hasPath: true }, boundary).includes("لحد تاني"), "the reason does not say it reaches someone else");
});

Deno.test("an unknown audience is read as another person", () => {
  check(boundaryFor({ audience: "unknown", hasPath: true }) === "prepare_then_ask", "an unknown audience was allowed to act");
});

Deno.test("spending, credentials and settings are his, even when a path exists", () => {
  check(boundaryFor({ audience: "self", hasPath: true, accountLevel: true }) === "hand_back", "an account-level action was not handed back");
});

Deno.test("a step with no live path is handed back, not attempted", () => {
  check(boundaryFor({ audience: "self", hasPath: false }) === "hand_back", "a step with no path was not handed back");
});

Deno.test("reading his own data acts; writing into it stops for his yes", () => {
  check(boundaryFor({ audience: "self", hasPath: true }) === "act", "a plain read did not act");
  check(boundaryFor({ audience: "self", hasPath: true, declared: "ask" }) === "prepare_then_ask", "a declared write did not stop");
  check(boundaryFor({ audience: "self", hasPath: true, destructive: true }) === "prepare_then_ask", "a destructive step did not stop");
});

Deno.test("a family that hands a step back still hands it back", () => {
  check(boundaryFor({ audience: "self", hasPath: true, declared: "hand_back" }) === "hand_back", "the family's hand-back was overridden");
});

Deno.test("preparing reaches nobody, and a send needs the artifact and a permission that names it", () => {
  check(crossUserVerdict({ mode: "prepare", artifactReady: false, permissionNamesArtifact: false }).outcome === "prepare", "preparing was refused");

  const sameTurn = crossUserVerdict({ mode: "send", artifactReady: false, permissionNamesArtifact: true });
  check(sameTurn.outcome === "refused", "a send was allowed before anything was prepared");

  const wrongArtifact = crossUserVerdict({ mode: "send", artifactReady: true, permissionNamesArtifact: false });
  check(wrongArtifact.outcome === "refused", "a permission for something else was accepted as a yes to this");

  const ok = crossUserVerdict({ mode: "send", artifactReady: true, permissionNamesArtifact: true });
  check(ok.outcome === "send", "a prepared artifact with a matching permission was refused");
});
