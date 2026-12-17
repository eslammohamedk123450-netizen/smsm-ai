/**
 * The wiring the commit messages claim, asserted where it lives.
 *
 * Two of these claims were made without a test on 17 Dec and the reviewer proved them empty by
 * planting the failure: removing `conversationId` from the storeDocument call, and making the price
 * gate ignore the turn's own file, both stayed green. The route is one large handler with no exported
 * seam, so the assertion is made on the source it reads: the call the handler makes, and the source
 * the gate takes its rows from. Planting either failure turns these red.
 */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ROUTER = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

/** The text of the storeDocument( ... ) call the handler makes, arguments and all. */
function storeDocumentCall(): string {
  const at = ROUTER.indexOf("const stored = await storeDocument(supabase, {");
  if (at < 0) throw new Error("the chat path no longer stores the document it received");
  const end = ROUTER.indexOf("});", at);
  if (end < 0) throw new Error("the storeDocument call has no end");
  return ROUTER.slice(at, end);
}

Deno.test("the chat path stores a document with the conversation it arrived in", () => {
  const call = storeDocumentCall();
  // A document written with no conversation cannot be found by a later turn in that conversation.
  // Measured 17 Dec: the invoice file was stored with conversation_id NULL.
  assertEquals(/conversationId\s*,/u.test(call), true, `the storeDocument call does not pass the conversation: ${call}`);
});

Deno.test("the price gate reads the file the turn carried before any stored document", () => {
  const gateAt = ROUTER.indexOf("let documentTexts: string[] = [];");
  if (gateAt < 0) throw new Error("the price gate's document source is gone");
  const gate = ROUTER.slice(gateAt, gateAt + 1400);
  const pendingAt = gate.indexOf("pendingDocument");
  const storedAt = gate.indexOf("newestDocumentForConversation");
  assertEquals(pendingAt >= 0, true, `the gate ignores the turn's own file: ${gate.slice(0, 300)}`);
  assertEquals(storedAt >= 0, true, "the gate no longer reads a document kept in this conversation");
  assertEquals(pendingAt < storedAt, true, "the gate prefers a stored document over the file the turn carried");
});
