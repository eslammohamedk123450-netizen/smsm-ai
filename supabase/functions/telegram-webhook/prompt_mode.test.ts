/**
 * The prompt path is read from the account's own row, and every way that read can go wrong has to
 * end in the path every account is on today.
 *
 * This is the guard for a prompt experiment: a missing column, a missing row, a value nobody meant,
 * or a failed request must never reach the person as a failed turn.
 */
import { MemoryStore, SupabaseStore } from "./store.ts";
import type { FetchLike } from "./telegram_api.ts";
import { assertEquals } from "./test_support.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function storeWith(fetchImpl: FetchLike): SupabaseStore {
  return new SupabaseStore({
    url: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    fetchImpl,
  });
}

function answering(body: unknown, status = 200): FetchLike {
  return () => Promise.resolve(new Response(JSON.stringify(body), { status }));
}

Deno.test("the row says pruned, so the turn runs the second path", async () => {
  const mode = await storeWith(answering([{ prompt_mode: "pruned" }])).promptMode(USER_ID);
  assertEquals(mode, "pruned");
});

Deno.test("the row is there and says nothing, so the turn runs the current path", async () => {
  assertEquals(await storeWith(answering([{ prompt_mode: null }])).promptMode(USER_ID), null);
});

Deno.test("a value that is not the one word reads as the current path", async () => {
  for (const value of ["full", "PRUNED ", "", "pruned!", "true"]) {
    const mode = await storeWith(answering([{ prompt_mode: value }])).promptMode(USER_ID);
    if (value === "PRUNED ") {
      // Case and surrounding space are the same word; anything else is not.
      assertEquals(mode, "pruned");
      continue;
    }
    assertEquals(mode, null, `"${value}" is not a switch`);
  }
});

Deno.test("no row at all is the current path", async () => {
  assertEquals(await storeWith(answering([])).promptMode(USER_ID), null);
});

Deno.test("a column that does not exist yet is the current path, not a failed turn", async () => {
  // PostgREST answers 400 for a select on a column the migration has not added.
  const mode = await storeWith(
    answering({ message: "column suly_profiles.prompt_mode does not exist" }, 400),
  ).promptMode(USER_ID);
  assertEquals(mode, null);
});

Deno.test("a request that throws is the current path, not a failed turn", async () => {
  const mode = await storeWith(() => Promise.reject(new Error("network down")))
    .promptMode(USER_ID);
  assertEquals(mode, null);
});

Deno.test("the fake store starts on the current path and only says pruned when told", async () => {
  const store = new MemoryStore(() => 0);
  assertEquals(await store.promptMode(USER_ID), null);
  store.setPromptMode(USER_ID, "pruned");
  assertEquals(await store.promptMode(USER_ID), "pruned");
  assertEquals(await store.promptMode("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"), null);
  store.setPromptMode(USER_ID, null);
  assertEquals(await store.promptMode(USER_ID), null);
});
