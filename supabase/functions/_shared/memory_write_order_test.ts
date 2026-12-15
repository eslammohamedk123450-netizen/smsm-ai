// supabase/functions/_shared/memory_write_order_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { writeMemoryThenPersist } from "./memory_write_order.ts";

Deno.test("the memory is written before the reply is stored", async () => {
  const order: string[] = [];
  await writeMemoryThenPersist(
    () => {
      order.push("memory");
      return Promise.resolve();
    },
    () => {
      order.push("reply");
      return Promise.resolve();
    },
  );
  assertEquals(order, ["memory", "reply"]);
});

Deno.test("a memory write that fails still stores the reply, and says the memory was not written", async () => {
  const order: string[] = [];
  const result = await writeMemoryThenPersist(
    () => {
      order.push("memory");
      return Promise.reject(new Error("judgement lane down"));
    },
    () => {
      order.push("reply");
      return Promise.resolve();
    },
  );
  assertEquals(result.memoryWritten, false);
  assertEquals(order, ["memory", "reply"]);
});

Deno.test("a reply that fails to store does not undo the memory that was written", async () => {
  let wrote = false;
  const result = await writeMemoryThenPersist(
    () => {
      wrote = true;
      return Promise.resolve();
    },
    () => Promise.reject(new Error("insert failed")),
  );
  assertEquals(wrote, true);
  assertEquals(result.memoryWritten, true);
});
