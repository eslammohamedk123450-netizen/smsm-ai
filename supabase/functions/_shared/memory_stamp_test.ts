import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { dropStampedMemory, settleStampedMemory, stampTurnMemory } from "./memory_stamp.ts";

function fakeStore(behaviour: { stamp?: unknown; settle?: unknown; drop?: unknown; error?: string }) {
  const calls: { name: string; params: Record<string, unknown> }[] = [];
  return {
    calls,
    rpc(name: string, params: Record<string, unknown>) {
      calls.push({ name, params });
      if (behaviour.error) return Promise.resolve({ data: null, error: { message: behaviour.error } });
      if (name === "suly_memory_stamp") return Promise.resolve({ data: behaviour.stamp ?? null, error: null });
      if (name === "suly_memory_settle") return Promise.resolve({ data: behaviour.settle ?? null, error: null });
      if (name === "suly_memory_stamp_drop") return Promise.resolve({ data: behaviour.drop ?? false, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
}

Deno.test("a stamp is one row written before the reply, and its id is the only thing a save claim may rest on", async () => {
  const store = fakeStore({ stamp: "row-1" });
  const stamped = await stampTurnMemory(store, {
    userId: "u1",
    message: "أنا عندي أخت اسمها منة",
    sourceRef: "turn-1",
    surface: "site",
  });
  assertEquals(stamped.saved, true);
  assertEquals(stamped.stampId, "row-1");
  assertEquals(store.calls.length, 1);
  assertEquals(store.calls[0].name, "suly_memory_stamp");
  assertEquals(store.calls[0].params.p_content, "أنا عندي أخت اسمها منة");
});

Deno.test("a stamp that did not land says so, so the turn cannot claim it did", async () => {
  const store = fakeStore({ error: "boom" });
  const stamped = await stampTurnMemory(store, { userId: "u1", message: "أنا ساكن في طنطا", sourceRef: "turn-1" });
  assertEquals(stamped.saved, false);
  assertEquals(stamped.stampId, null);
});

Deno.test("a store that throws is a failed stamp, never a failed turn", async () => {
  const store = {
    rpc() {
      throw new Error("network");
    },
  };
  const stamped = await stampTurnMemory(store, { userId: "u1", message: "أنا ساكن في طنطا", sourceRef: "turn-1" });
  assertEquals(stamped.saved, false);
});

Deno.test("nothing to stamp is not a write", async () => {
  const store = fakeStore({ stamp: "row-1" });
  const stamped = await stampTurnMemory(store, { userId: "u1", message: " ", sourceRef: "turn-1" });
  assertEquals(stamped.saved, false);
  assertEquals(store.calls.length, 0);
});

Deno.test("settling names the fact, and settling again folds into the row that is already there", async () => {
  const store = fakeStore({ settle: "row-1" });
  const id = await settleStampedMemory(store, {
    userId: "u1",
    stampId: "stamp-1",
    content: "اسم أخته منة",
    memoryKey: "fact:name-أخته-منة",
    kind: "fact",
    importance: 3,
  });
  assertEquals(id, "row-1");
  assertEquals(store.calls[0].name, "suly_memory_settle");
  assertEquals(store.calls[0].params.p_stamp_id, "stamp-1");
  assertEquals(store.calls[0].params.p_memory_key, "fact:name-أخته-منة");
});

Deno.test("a turn worth nothing drops its stamp", async () => {
  const store = fakeStore({ drop: true });
  assertEquals(await dropStampedMemory(store, { userId: "u1", stampId: "stamp-1" }), true);
  assertEquals(store.calls[0].name, "suly_memory_stamp_drop");
});
