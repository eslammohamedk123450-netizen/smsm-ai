// supabase/functions/telegram-webhook/turn_row_guard_test.ts
//
// The row that says a turn started is the only thing between a dead turn and a silence.
//
// On 16 Dec his 02:05 turn died with no door row, and nothing recorded that the row had failed
// either: beginTurnRow returned null in silence and the close path's recordAttempt never produced a
// row. So the failure path failed in silence too, and the turn was absent from every table.
//
// This drives the real function, not a copy: one retry, and a structured log line on every failure.

import { beginTurnRow } from "./minimal_chat.ts";
import type { FetchLike } from "./telegram_api.ts";
import { assertEquals } from "./test_support.ts";

const INPUT = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  message: "فكريني بعد دقيقتين أشرب مياه",
  history: [],
} as unknown as Parameters<typeof beginTurnRow>[1];

function rest(fetchImpl: FetchLike) {
  return { base: "https://project.supabase.co", service: "service-role-key", fetchImpl };
}

function withCapturedErrors<T>(run: (lines: string[]) => Promise<T>): Promise<T> {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  return run(lines).finally(() => { console.error = original; });
}

Deno.test("a door row that fails twice is retried once and then said out loud", async () => {
  let posts = 0;
  const fetchImpl: FetchLike = () => {
    posts += 1;
    return Promise.resolve(new Response("nope", { status: 500 }));
  };
  await withCapturedErrors(async (lines) => {
    const id = await beginTurnRow(rest(fetchImpl), INPUT);
    assertEquals(id, null, "a failed insert must not look like a row");
    assertEquals(posts, 2, `the insert was attempted ${posts} times, not twice`);
    assertEquals(lines.filter((line) => line.includes("turn_row_not_written")).length, 2, "each failed attempt must be logged");
  });
});

Deno.test("a door row that fails once and then lands is a row, not a failure", async () => {
  let posts = 0;
  const fetchImpl: FetchLike = () => {
    posts += 1;
    if (posts === 1) return Promise.resolve(new Response("nope", { status: 503 }));
    return Promise.resolve(new Response(JSON.stringify([{ id: 4242 }]), { status: 201 }));
  };
  await withCapturedErrors(async (lines) => {
    const id = await beginTurnRow(rest(fetchImpl), INPUT);
    assertEquals(id, 4242, "the retry's row was thrown away");
    assertEquals(lines.filter((line) => line.includes("turn_row_not_written")).length, 1, "the first failure is still worth a line");
  });
});

Deno.test("a throw is retried too, and logged", async () => {
  let posts = 0;
  const fetchImpl: FetchLike = () => {
    posts += 1;
    return Promise.reject(new Error("connection reset"));
  };
  await withCapturedErrors(async (lines) => {
    assertEquals(await beginTurnRow(rest(fetchImpl), INPUT), null);
    assertEquals(posts, 2, "a thrown insert was not retried");
    assertEquals(lines.some((line) => line.includes("connection reset")), true, "the throw was not logged");
  });
});
