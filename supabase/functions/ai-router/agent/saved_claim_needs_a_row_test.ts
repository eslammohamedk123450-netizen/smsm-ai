// A reply that says it saved something says it only when a row was written.
//
// Measured 19 Dec, T2: the reply said «تمام، سجّلت ده: أختك منة، ساكنة في إسكندرية» and agent_memories
// held zero rows for that account. The claim about a write is the one claim a person cannot check
// without asking again, and finding it forgotten is how they learn the reply lied. On v584 the row was
// written and the reply denied it - the write itself is not steady between builds, which is a separate
// question; what this pins is that the sentence cannot run ahead of the row.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { claimsSaved, unsupportedActionClaims } from "./reviewer_claims.ts";

Deno.test("a save claim with no memory tool in the turn is unsupported", () => {
  const draft = "تمام، سجّلت ده: أختك منة، ساكنة في إسكندرية.";
  const claims = unsupportedActionClaims(draft, []);
  assertEquals(claims.length, 1, `the save claim was not caught: ${JSON.stringify(claims)}`);
  assert(claimsSaved(claims[0] ?? ""), "the caught sentence is not recognised as a save claim");
});

Deno.test("a save claim with a memory tool that ran is backed", () => {
  const draft = "تمام، سجّلت ده: أختك منة، ساكنة في إسكندرية.";
  const claims = unsupportedActionClaims(draft, [{ tool: "memory.save", result: "{}" } as never]);
  assertEquals(claims.length, 0, "a save that ran is still called unsupported");
});

Deno.test("an ordinary sentence about remembering is not a save claim", () => {
  // «هحفظ الكلام» is a promise, «حفظت الدرس» is a lesson learned - neither is a claim that a row was
  // written, and a guard that catches them would cost replies that say nothing wrong.
  assertEquals(claimsSaved("هحفظ الكلام ده في دماغي."), false, "a promise was read as a completed save");
  assertEquals(claimsSaved("حفظت الدرس من زمان."), false, "a lesson was read as a memory row");
});

Deno.test("the reply says it could not save, in place of the sentence it cannot support", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(ROUTER.includes("const claimedSaved = unsupported.some((sentence) => claimsSaved(sentence));"),
    "the strip no longer checks whether the claim it removed was a save");
  assert(ROUTER.includes("مش قادرة أحفظ ده دلوقتي."), "the honest line is gone, so the reply just loses the sentence");
  assert(ROUTER.includes("saved_claim=${claimedSaved ? \"yes\" : \"no\"}"), "the gate row no longer says a save claim was removed");
});
