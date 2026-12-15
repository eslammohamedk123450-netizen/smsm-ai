/**
 * The account's conversation is resolved by one shared function, and this file is the guard that the
 * Telegram door reads that function rather than its own copy of the rule.
 *
 * Two things must hold, and they are the two ways this could silently break the bot: the function's
 * answer is used when it answers, and the query below it still finds the same row when the function
 * is not in the environment yet.
 */
import { SupabaseStore } from "./store.ts";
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

Deno.test("the shared function answers, and its answer is what the bot uses", async () => {
  const calls: { url: string; body: string }[] = [];
  const fetchImpl: FetchLike = (input, init) => {
    calls.push({ url: String(input), body: String(init?.body ?? "") });
    return Promise.resolve(new Response(JSON.stringify("conversation-from-function"), { status: 200 }));
  };

  const id = await storeWith(fetchImpl).findAccountConversation(USER_ID);

  assertEquals(id, "conversation-from-function");
  assertEquals(calls.length, 1, "one call: the function, not the query");
  assertEquals(calls[0].url.endsWith("/rpc/suly_account_conversation"), true);
  assertEquals(JSON.parse(calls[0].body).p_user_id, USER_ID);
});

Deno.test("the function says the account has no conversation, and that answer stands", async () => {
  const fetchImpl: FetchLike = () =>
    Promise.resolve(new Response(JSON.stringify(null), { status: 200 }));

  assertEquals(await storeWith(fetchImpl).findAccountConversation(USER_ID), null);
});

Deno.test("the function is not there yet, so the same row is found by the query", async () => {
  const calls: string[] = [];
  const fetchImpl: FetchLike = (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/rpc/suly_account_conversation")) {
      return Promise.resolve(new Response("{}", { status: 404 }));
    }
    return Promise.resolve(new Response(JSON.stringify([
      { id: "row-answer", title: null, is_test: false, created_at: "2026-12-01T00:00:00Z" },
    ]), { status: 200 }));
  };

  const id = await storeWith(fetchImpl).findAccountConversation(USER_ID);

  assertEquals(id, "row-answer");
  assertEquals(calls.length, 2, "the function, then the query");
  assertEquals(calls[1].includes(`user_id=eq.${USER_ID}`), true);
  assertEquals(calls[1].includes("is_test=not.is.true"), true, "the filter is in the query, not the loop");
  assertEquals(calls[1].includes("title.not.ilike.*harness*"), true);
});

Deno.test("any store failure falls through to the query, not out of the turn", async () => {
  for (const status of [404, 500, 401, 503]) {
    const calls: string[] = [];
    const fetchImpl: FetchLike = (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/rpc/suly_account_conversation")) {
        return Promise.resolve(new Response("boom", { status }));
      }
      return Promise.resolve(new Response(JSON.stringify([{ id: "row-answer", title: "x" }]), { status: 200 }));
    };

    assertEquals(await storeWith(fetchImpl).findAccountConversation(USER_ID), "row-answer", `status ${status}`);
    assertEquals(calls.length, 2);
  }
});

Deno.test("a failure that is not a store error still propagates", async () => {
  const fetchImpl: FetchLike = () => Promise.reject(new TypeError("network down"));
  let threw = false;
  try {
    await storeWith(fetchImpl).findAccountConversation(USER_ID);
  } catch (error) {
    threw = error instanceof TypeError;
  }
  assertEquals(threw, true);
});
