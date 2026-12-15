import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { MINIMAL_CHAT_PERSONA, MINIMAL_CHAT_MODEL } from "../telegram-webhook/minimal_chat.ts";

/**
 * The two doors must answer with the same person. The site door owns no prompt of its own: it
 * imports the one Telegram uses, and this test fails if that ever stops being true.
 */
Deno.test("the site door has no persona of its own", async () => {
  const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(source.includes('from "../telegram-webhook/minimal_chat.ts"'));
  assert(!source.includes("MINIMAL_CHAT_PERSONA ="), "the site door must not define a persona");
  assert(!source.includes("انت سولينا"), "the site door must not carry persona text");
});

Deno.test("the persona the site sends is the persona Telegram sends", async () => {
  // One constant, imported by both doors. Its text is his, and a change belongs with him.
  assert(MINIMAL_CHAT_PERSONA.includes("أنا سولينا، مساعدتك الشخصية وصاحبتك."));
  assert(MINIMAL_CHAT_PERSONA.includes("اللي بتكلميه راجل"));
  assertEquals(MINIMAL_CHAT_MODEL, "gpt-6-luna");
});
