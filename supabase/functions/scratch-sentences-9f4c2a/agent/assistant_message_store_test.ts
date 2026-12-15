import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { persistAssistantText } from "./assistant_message_store.ts";

interface UpsertOutcome {
  id?: string;
  error?: { message: string };
}

/**
 * The two calls the store makes: the upsert keyed on the request id, and the read that recovers a
 * row an earlier attempt already wrote.
 */
function fakeClient(plan: { upserts: UpsertOutcome[]; lookup: { id: string | null; error?: { message: string } | null } }) {
  const written: Array<Record<string, unknown>> = [];
  let upsertCount = 0;
  const client = {
    from(_table: string) {
      return {
        upsert(values: Record<string, unknown>) {
          written.push(values);
          const outcome = plan.upserts[Math.min(upsertCount, plan.upserts.length - 1)];
          upsertCount += 1;
          return {
            select: () => ({
              maybeSingle: () => Promise.resolve({
                data: outcome.id ? { id: outcome.id } : null,
                error: outcome.error ?? null,
              }),
            }),
          };
        },
        select(_columns: string) {
          const chain = {
            eq: () => chain,
            maybeSingle: () => Promise.resolve({
              data: plan.lookup.id ? { id: plan.lookup.id } : null,
              error: plan.lookup.error ?? null,
            }),
          };
          return chain;
        },
      };
    },
  };
  return { client, written };
}

Deno.test("an answer that stores first time is written once and keeps its id", async () => {
  const { client, written } = fakeClient({ upserts: [{ id: "message-1" }], lookup: { id: null } });
  const events: Array<Record<string, unknown>> = [];
  const id = await persistAssistantText(client, "conversation-1", "user-1", "request-1", 4, "الرد", {
    sanitize: (text) => text,
    log: (event) => { events.push(event); },
    sleep: () => Promise.resolve(),
  });

  assertEquals(id, "message-1");
  assertEquals(written.length, 1);
  assertEquals(written[0].request_id, "request-1");
  assertEquals(written[0].role, "assistant");
  assertEquals(events.length, 0);
});

Deno.test("a failed write is retried before the answer is called unstored", async () => {
  // Row 2: the answer was made and could not be stored. A transient failure gets a second attempt
  // before the person is left with an answer that is gone on the next load.
  const { client, written } = fakeClient({
    upserts: [{ error: { message: "connection reset" } }, { id: "message-2" }],
    lookup: { id: null },
  });
  const events: Array<Record<string, unknown>> = [];
  const id = await persistAssistantText(client, "conversation-1", "user-1", "request-2", null, "الرد", {
    sanitize: (text) => text,
    log: (event) => { events.push(event); },
    sleep: () => Promise.resolve(),
  });

  assertEquals(id, "message-2");
  assertEquals(written.length, 2);
  assertEquals(events.length, 0, "a write that succeeded on the retry is not a lost answer");
});

Deno.test("an answer that cannot be stored is reported once, and nothing is claimed", async () => {
  const { client, written } = fakeClient({
    upserts: [{ error: { message: "permission denied" } }],
    lookup: { id: null },
  });
  const events: Array<Record<string, unknown>> = [];
  const id = await persistAssistantText(client, "conversation-1", "user-1", "request-3", null, "الرد", {
    sanitize: (text) => text,
    log: (event) => { events.push(event); },
    sleep: () => Promise.resolve(),
  });

  assertEquals(id, null);
  assertEquals(written.length, 2, "expected the one retry");
  assertEquals(events.length, 1);
  assertEquals(events[0].event, "answer_not_saved");
  assertEquals(events[0].request_id, "request-3");
});

Deno.test("an answer an earlier attempt already wrote is recovered instead of written twice", async () => {
  const { client, written } = fakeClient({ upserts: [{}], lookup: { id: "message-4" } });
  const id = await persistAssistantText(client, "conversation-1", "user-1", "request-4", null, "الرد", {
    sanitize: (text) => text,
    sleep: () => Promise.resolve(),
  });

  assertEquals(id, "message-4");
  assertEquals(written.length, 1);
});

Deno.test("the last gate still runs before anything is stored", async () => {
  const { client, written } = fakeClient({ upserts: [{ id: "message-5" }], lookup: { id: null } });
  await persistAssistantText(client, "conversation-1", "user-1", "request-5", null, "الرد من نموذج معروف", {
    sanitize: () => "الرد",
    sleep: () => Promise.resolve(),
  });

  assertEquals(written[0].content, "الرد");
  assertEquals(written[0].tokens_used, 1);
});

Deno.test("a turn with no conversation stores nothing and says nothing", async () => {
  const { client, written } = fakeClient({ upserts: [{ id: "unused" }], lookup: { id: null } });
  const events: Array<Record<string, unknown>> = [];
  const id = await persistAssistantText(client, null, "user-1", "request-6", null, "الرد", {
    log: (event) => { events.push(event); },
  });

  assertEquals(id, null);
  assertEquals(written.length, 0);
  assertEquals(events.length, 0);
});
