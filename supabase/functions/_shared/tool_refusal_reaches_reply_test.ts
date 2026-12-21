import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Owner's finding, 21 Dec: calendar.list_events refused with a sentence meant for the person - connect
// Google Calendar from the link - and the reply served «اللي كان هيتقال هنا مش مضمون». The tool ran and
// its answer was thrown away. The sentence is not summarised and not rephrased; it is the answer.

Deno.test("a tool's sentence to the person is served, and a draft is not thrown away to say it", async () => {
  // This used to assert `content = operationalReply`: the tool's sentence replaced the reply outright.
  // That is right when the answer cannot exist without the account, and wrong when the reply already
  // carried a draft - «جهزلي رد على الإيميل ده» got a connection notice instead of the draft. The
  // assertion flips rather than disappears, because the thing it pins is still the thing that matters:
  // what gets served is decided by the gate, not dropped.
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assertEquals(source.includes('"tool_refusal_served"'), true, "the reply can still drop what a tool said");
  const at = source.indexOf('"tool_refusal_served"');
  const block = source.slice(Math.max(0, at - 1200), at + 1400);
  assertEquals(block.includes("serveRefusalBesideDraft(content, operationalReply)"), true, "the gate does not decide what is served");
  assertEquals(block.includes("content = served;"), true, "the gate's answer is not what gets served");
  assertEquals(block.includes("content = operationalReply;"), false, "the refusal replaces the reply again");
});

Deno.test("a guard that withholds prefers the tool's own sentence", async () => {
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assertEquals(source.includes("const withheld = operationalReply ?? withheldText(content, latestUserMessage)"), true,
    "the withheld sentence can still replace what a tool said");
});
