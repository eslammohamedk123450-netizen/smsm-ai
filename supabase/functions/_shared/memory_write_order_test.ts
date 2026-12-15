// supabase/functions/_shared/memory_write_order_test.ts
import { assertEquals, assert } from "jsr:@std/assert@1";
import { MEMORY_FAILED_SENTENCE, writeMemoryThenPersist } from "./memory_write_order.ts";

Deno.test("the memory is written before the reply is stored", async () => {
  const order: string[] = [];
  await writeMemoryThenPersist(
    () => { order.push("memory"); return Promise.resolve(); },
    () => { order.push("reply"); return Promise.resolve(); },
    "الرد",
  );
  assertEquals(order, ["memory", "reply"]);
});

Deno.test("a memory write that fails still stores the reply, and the reply says the fact was not kept", async () => {
  const order: string[] = [];
  let stored = "";
  const result = await writeMemoryThenPersist(
    () => { order.push("memory"); return Promise.reject(new Error("judgement lane down")); },
    (delivered) => { order.push("reply"); stored = delivered; return Promise.resolve(); },
    "الرد",
  );
  assertEquals(result.memoryWritten, false);
  assertEquals(order, ["memory", "reply"]);
  // What he reads is what was stored: the failure sentence is part of the message, not an aside.
  assert(result.text.endsWith(MEMORY_FAILED_SENTENCE), result.text);
  assertEquals(stored, result.text);
});

Deno.test("a write that landed adds nothing to the reply", async () => {
  const result = await writeMemoryThenPersist(
    () => Promise.resolve(),
    () => Promise.resolve(),
    "الرد",
  );
  assertEquals(result.memoryWritten, true);
  assertEquals(result.text, "الرد");
});

Deno.test("a reply that fails to store does not undo the memory that was written", async () => {
  let wrote = false;
  const result = await writeMemoryThenPersist(
    () => { wrote = true; return Promise.resolve(); },
    () => Promise.reject(new Error("insert failed")),
    "الرد",
  );
  assertEquals(wrote, true);
  assertEquals(result.memoryWritten, true);
});
