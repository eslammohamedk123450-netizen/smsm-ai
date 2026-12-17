import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SITE_NO_CONVERSATION_SENTENCE, turnHasNoConversation } from "./turn_guard.ts";

const REAL = "3f0a1e2c-1111-4222-8333-444455556666";

Deno.test("a turn with no conversation is refused", () => {
  assert(turnHasNoConversation({}));
  assert(turnHasNoConversation({ conversation_id: null }));
  assert(turnHasNoConversation({ conversation_id: undefined }));
  assert(turnHasNoConversation({ conversation_id: "" }));
  assert(turnHasNoConversation({ conversation_id: 42 }));
});

Deno.test("a malformed conversation id is refused, not written down", () => {
  assert(turnHasNoConversation({ conversation_id: "conversation-1" }));
  assert(turnHasNoConversation({ conversation_id: "3f0a1e2c-1111-4222-8333" }));
});

Deno.test("a real conversation is answered as before", () => {
  assertEquals(turnHasNoConversation({ conversation_id: REAL }), false);
});

Deno.test("the refusal is a sentence the page can show", () => {
  // The page prints body.error when a turn is refused and puts his words back in the box, so the
  // refusal has to be a sentence and not a code.
  assert(SITE_NO_CONVERSATION_SENTENCE.trim().length > 10);
  assert(/[\u0600-\u06FF]/.test(SITE_NO_CONVERSATION_SENTENCE), "the sentence is his language");
});

Deno.test("the door uses the guard before it answers or proxies", async () => {
  const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(source.includes('from "./turn_guard.ts"'), "the door must import the guard");
  const guardAt = source.indexOf("turnHasNoConversation(body)");
  assert(guardAt > -1, "the door must call the guard");
  const answerAt = source.indexOf("await askMinimalChat(");
  const proxyAt = source.indexOf("/functions/v1/ai-router");
  assert(answerAt > -1 && proxyAt > -1);
  assert(guardAt < answerAt, "the guard must run before the direct answer");
  assert(guardAt < proxyAt, "the guard must run before the proxy");
  assert(!source.includes("body.conversation_id ?? null"), "a missing conversation is no longer passed on as null");
});
