// supabase/functions/_shared/memory_write_order_test.ts
import { assertEquals, assert } from "jsr:@std/assert@1";
import { MEMORY_FAILED_SENTENCE, writeMemoryThenPersist } from "./memory_write_order.ts";

Deno.test("the memory is written before the reply is stored", async () => {
  const order: string[] = [];
  await writeMemoryThenPersist(
    () => { order.push("memory"); return Promise.resolve("written" as const); },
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
  assertEquals(result.memory, "lost");
  assertEquals(order, ["memory", "reply"]);
  // What he reads is what was stored: the failure sentence is part of the message, not an aside.
  assert(result.text.endsWith(MEMORY_FAILED_SENTENCE), result.text);
  assertEquals(stored, result.text);
});

Deno.test("a write that landed adds nothing to the reply", async () => {
  const result = await writeMemoryThenPersist(
    () => Promise.resolve("written" as const),
    () => Promise.resolve(),
    "الرد",
  );
  assertEquals(result.memory, "written");
  assertEquals(result.text, "الرد");
});

Deno.test("a reply that fails to store does not undo the memory that was written", async () => {
  let wrote = false;
  const result = await writeMemoryThenPersist(
    () => { wrote = true; return Promise.resolve("written" as const); },
    () => Promise.reject(new Error("insert failed")),
    "الرد",
  );
  assertEquals(wrote, true);
  assertEquals(result.memory, "written");
});

// A reply row that does not land must be reported, not swallowed.
//
// Measured 16 Dec: the empty-answer sentence appeared once in a day of suly_messages. The turn
// happened, he read an answer, and the table said nothing - because the persist error was caught and
// dropped. A failure with no record is a failure nobody fixes.
Deno.test("a persist that throws is reported, and the sentence still goes out", async () => {
  const result = await writeMemoryThenPersist(
    async () => "written" as const,
    async () => { throw new Error("insert refused"); },
    "معلش، مش قادرة أرد دلوقتي.",
  );
  if (!result.persistFailed) throw new Error("a failed persist must be reported to the caller");
  if (result.text !== "معلش، مش قادرة أرد دلوقتي.") throw new Error("he still gets the sentence");
  if (result.memory !== "written") throw new Error("the memory write succeeded and must say so");
});

Deno.test("a persist that lands is not reported as a failure", async () => {
  let stored = "";
  const result = await writeMemoryThenPersist(async () => "written" as const, async (delivered) => { stored = delivered; }, "تمام");
  if (result.persistFailed) throw new Error("a good persist must not be flagged");
  if (stored !== "تمام") throw new Error("the delivered text must be what was persisted");
});

// Three outcomes, because two could not tell a write that never ran from a write that failed.
//
// Measured 22 Dec on v683: the Telegram door returned without a judgement model,
// `writeMemoryThenPersist` counted the clean return as a write, and the turn went out saying nothing
// about the fact it lost.
Deno.test("a write handed to the queue is a promise, not a loss", async () => {
  const result = await writeMemoryThenPersist(
    () => Promise.resolve("queued" as const),
    () => Promise.resolve(),
    "الرد",
  );
  assertEquals(result.memory, "queued");
  // He is not told the fact was not saved: it will be.
  assertEquals(result.text, "الرد");
});

Deno.test("a write that never ran is a loss, and he is told", async () => {
  const result = await writeMemoryThenPersist(
    () => Promise.resolve("lost" as const),
    () => Promise.resolve(),
    "الرد",
  );
  assertEquals(result.memory, "lost");
  assert(result.text.endsWith(MEMORY_FAILED_SENTENCE), result.text);
});
