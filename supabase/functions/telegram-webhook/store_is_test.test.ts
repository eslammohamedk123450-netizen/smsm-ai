/**
 * The direct door knows what kind of thread it is answering in.
 *
 * `suly_conversations.is_test` was read by the router path and not by this one: the store returned
 * the conversation's id and nothing else, so a decision taken per turn on the direct path could not
 * see the flag the router path sees. These tests hold the read itself: the right row, a real true,
 * and a failure that answers false instead of throwing into the turn.
 */
import { SupabaseStore } from "./store.ts";
import type { FetchLike } from "./telegram_api.ts";
import { assertEquals } from "./test_support.ts";

const CONVERSATION = "3f0a1e2c-1111-4222-8333-444455556666";

function storeWith(fetchImpl: FetchLike): SupabaseStore {
  return new SupabaseStore({
    url: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    fetchImpl,
  });
}

Deno.test("the flag is read from the conversation's own row", async () => {
  const calls: string[] = [];
  const fetchImpl: FetchLike = (input) => {
    calls.push(String(input));
    return Promise.resolve(new Response(JSON.stringify([{ is_test: true }]), { status: 200 }));
  };

  assertEquals(await storeWith(fetchImpl).conversationIsTest(CONVERSATION), true);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].includes(`/suly_conversations?id=eq.${CONVERSATION}`), true);
  assertEquals(calls[0].includes("select=is_test"), true, "the flag is what is asked for, not the row");
});

Deno.test("a conversation that is not flagged is not a test conversation", async () => {
  for (const body of [[{ is_test: false }], [{ is_test: null }], [], [{ }]]) {
    const fetchImpl: FetchLike = () =>
      Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    assertEquals(await storeWith(fetchImpl).conversationIsTest(CONVERSATION), false);
  }
});

Deno.test("a read that fails answers false, never an exception", async () => {
  for (const status of [401, 404, 500, 503]) {
    const fetchImpl: FetchLike = () => Promise.resolve(new Response("nope", { status }));
    assertEquals(await storeWith(fetchImpl).conversationIsTest(CONVERSATION), false);
  }
  const throwing: FetchLike = () => Promise.reject(new Error("network down"));
  assertEquals(await storeWith(throwing).conversationIsTest(CONVERSATION), false);
});

Deno.test("the turn carries the flag to the agent", async () => {
  // The store read is only half of it: the value has to reach the turn. Both calls are checked,
  // because the retry on a dead conversation is the one that would silently lose it.
  const source = await Deno.readTextFile(new URL("./handler.ts", import.meta.url));
  const reads = source.match(/store\.conversationIsTest\(/g) ?? [];
  assertEquals(reads.length, 1, "one read per turn, next to the conversation");
  const passes = source.match(/^\s+conversationIsTest,$/gm) ?? [];
  assertEquals(passes.length, 2, "both askAgentStream calls carry it");
});
