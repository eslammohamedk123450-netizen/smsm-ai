// supabase/functions/telegram-webhook/store_turn_link_test.ts
//
// The message names its own request, at the moment it is stored.
//
// Written against the 16 Dec turn that left nothing behind: his 02:05 message landed in
// suly_messages and the turn died before any request row existed, so the tables held his words and
// no way to see that a turn had been started at all. The link is what makes a dead turn a query
// instead of an absence - a user message whose request_id names a request that never completed.
//
// requestIdFor() in minimal_chat uses the user message id as the request id, so the link is the
// message's own id. If that ever stops being true, this file and that function disagree and the
// query finds nothing - which is why the value is asserted here, not just the call.

import { SupabaseStore } from "./store.ts";
import type { FetchLike } from "./telegram_api.ts";
import { assertEquals } from "./test_support.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONVERSATION_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MESSAGE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

interface Call {
  url: string;
  method: string;
  body: string;
}

function storeWith(fetchImpl: FetchLike): SupabaseStore {
  return new SupabaseStore({
    url: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    fetchImpl,
  });
}

function recordingFetch(calls: Call[], patchStatus = 204): FetchLike {
  return (input, init) => {
    const url = String(input);
    const method = String(init?.method ?? "GET");
    calls.push({ url, method, body: String(init?.body ?? "") });
    if (method === "POST" && url.endsWith("/suly_messages")) {
      return Promise.resolve(new Response(JSON.stringify([{ id: MESSAGE_ID }]), { status: 201 }));
    }
    if (method === "PATCH" && url.includes("/suly_messages?id=eq.")) {
      return Promise.resolve(new Response(null, { status: patchStatus }));
    }
    return Promise.resolve(new Response("[]", { status: 200 }));
  };
}

Deno.test("storing his message links it to its own request id", async () => {
  const calls: Call[] = [];
  const id = await storeWith(recordingFetch(calls)).saveUserMessage(CONVERSATION_ID, USER_ID, "فكريني بعد دقيقتين أشرب مياه");

  assertEquals(id, MESSAGE_ID);
  const patch = calls.find((call) => call.method === "PATCH");
  if (!patch) throw new Error("the message was stored and never linked to a request");
  assertEquals(patch.url.endsWith(`/suly_messages?id=eq.${MESSAGE_ID}`), true, `the link names another row: ${patch.url}`);
  assertEquals(JSON.parse(patch.body).request_id, MESSAGE_ID, "the request id is not the message id, so the dead-turn query finds nothing");
});

Deno.test("the link is written before the turn can do anything else", async () => {
  const calls: Call[] = [];
  await storeWith(recordingFetch(calls)).saveUserMessage(CONVERSATION_ID, USER_ID, "شكراً يا سولي");

  assertEquals(calls.length, 2, `expected the store then the link, got ${calls.length} calls`);
  assertEquals(calls[0].method, "POST", "the first write is not the message");
  assertEquals(calls[1].method, "PATCH", "the link did not follow the message");
});

Deno.test("a link that fails does not cost the turn its message", async () => {
  // The message row is the thing that must survive. A 500 on the link is recorded nowhere and the
  // id still comes back, because a failed link is a missing signature, not a lost turn.
  const calls: Call[] = [];
  const id = await storeWith(recordingFetch(calls, 500)).saveUserMessage(CONVERSATION_ID, USER_ID, "إزيك");

  assertEquals(id, MESSAGE_ID);
  assertEquals(calls.filter((call) => call.method === "PATCH").length, 1, "the link was attempted exactly once");
});
