import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Owner's finding, 21 Dec: calendar.list_events refused with a sentence meant for the person - connect
// Google Calendar from the link - and the reply served «اللي كان هيتقال هنا مش مضمون». The tool ran and
// its answer was thrown away. The sentence is not summarised and not rephrased; it is the answer.

Deno.test("a tool's sentence to the person is served, not replaced", async () => {
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assertEquals(source.includes('"tool_refusal_served"'), true, "the reply can still drop what a tool said");
  const at = source.indexOf('"tool_refusal_served"');
  const block = source.slice(Math.max(0, at - 900), at + 400);
  assertEquals(block.includes("content = operationalReply"), true, "the tool's sentence is not what gets served");
});

Deno.test("a guard that withholds prefers the tool's own sentence", async () => {
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assertEquals(source.includes("const withheld = operationalReply ?? withheldText(content, latestUserMessage)"), true,
    "the withheld sentence can still replace what a tool said");
});
