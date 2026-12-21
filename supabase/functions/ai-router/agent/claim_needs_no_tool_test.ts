import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Owner's finding, 21 Dec: the model called calendar.list_events, the tool refused with a sentence meant
// for the person, and the claim guard read the draft as a search claim and ran a search nobody needed.
// A turn that called a tool has its evidence; a refusal is a result, not a claim.

Deno.test("the claim retry only runs on a turn that called nothing", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const at = source.indexOf("const retryClaim =");
  assertEquals(at > 0, true, "the claim retry is gone");
  const line = source.slice(at, source.indexOf(";", at));
  assertEquals(line.includes("agentEvidence.length === 0"), true, "a turn that called a tool can still be read as a claim");
});
