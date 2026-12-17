/**
 * A turn that hands off work tells the person it heard them.
 *
 * Measured 17 Dec: a handed-off turn wrote nothing. The person sent a request, waited in silence, and
 * the only message that arrived was «جاهزة، ابدأي لما تحبي.» - an answer to a question, arriving after
 * the silence, with nothing saying the request had been taken. Asking a model for the line is what
 * produced that sentence, so the line is written by `handOffWork`, in the same turn, before the worker
 * is woken.
 *
 * What is pinned here:
 *   1. one acknowledgement row per job, written before the wake;
 *   2. its request id is not the answer's - the job looks for its answer under `chat-work:<job>`, and
 *      an acknowledgement under that id would look like an answer already delivered;
 *   3. no time is promised;
 *   4. three messages in a row do not become three acknowledgements;
 *   5. a queue that is down says nothing, because nothing started.
 */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { CHAT_WORK_ACK, chatWorkRequestId, handOffWork, type ChatWorkOrder } from "./chat_work.ts";

const ORDER: ChatWorkOrder = { objective: "اقرأ آخر 5 إيميلات من جيميل وملخصهم", expectedSeconds: 60 };

type Ack = { request_id: string; conversation_id: string; content: string; job_id: string; role: string };

function fakeQueue(options: { fail?: boolean } = {}) {
  const events: string[] = [];
  const acks: Ack[] = [];
  const jobs: Record<string, unknown>[] = [];
  let lastAssistant: { content: string } | null = null;

  const messages = {
    select: () => messages,
    eq: () => messages,
    gte: () => messages,
    order: () => messages,
    limit: () => messages,
    maybeSingle: async () => ({ data: lastAssistant, error: null }),
    upsert: (row: Ack) => {
      acks.push(row);
      lastAssistant = { content: row.content };
      events.push("ack");
      return { select: () => ({ maybeSingle: async () => ({ data: { id: `msg-${acks.length}` }, error: null }) }) };
    },
  };

  const client = {
    from(table: string) {
      if (table === "suly_messages") return messages;
      return {
        insert: (row: Record<string, unknown>) => {
          if (options.fail) throw new Error("queue down");
          jobs.push(row);
          events.push("enqueue");
          return {
            select: () => ({
              single: async () => ({ data: { id: `job-${jobs.length}`, ...row }, error: null }),
            }),
          };
        },
      };
    },
  };
  return { client, acks, jobs, events };
}

Deno.test("the acknowledgement is written once, before the worker is woken", async () => {
  const { client, acks, events } = fakeQueue();
  const outcome = await handOffWork(
    { client: client as never, wake: async () => { events.push("wake"); return true; }, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "site", order: ORDER },
  );
  assertEquals(outcome.enqueued, true);
  assertEquals(outcome.acknowledged, true);
  assertEquals(acks.length, 1, "the person was not told the work had started");
  assertEquals(acks[0].content, CHAT_WORK_ACK);
  assertEquals(acks[0].role, "assistant");
  assertEquals(acks[0].conversation_id, "conv-1");
  assertEquals(acks[0].job_id, "job-1");
  assertEquals(events, ["enqueue", "ack", "wake"], `the order was ${events.join(" -> ")}`);
});

Deno.test("the acknowledgement has its own request id, so the answer is still owed", async () => {
  const { client, acks } = fakeQueue();
  await handOffWork(
    { client: client as never, wake: async () => true, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "site", order: ORDER },
  );
  const answerId = await chatWorkRequestId("job-1");
  assertEquals(acks[0].request_id, await chatWorkRequestId("job-1", "ack"));
  assertEquals(acks[0].request_id === answerId, false, "the acknowledgement took the answer's id, so the job will think it already delivered");
});

Deno.test("no time is promised", () => {
  assertEquals(/[0-9٠-٩]/u.test(CHAT_WORK_ACK), false, `a number is a promise: ${CHAT_WORK_ACK}`);
  for (const word of ["دقيقة", "دقايق", "شوية", "ثانية", "ثواني", "ساعة", "لحظة"]) {
    assertEquals(CHAT_WORK_ACK.includes(word), false, `«${word}» is a time the work never agreed to`);
  }
});

Deno.test("three messages in a row do not become three acknowledgements", async () => {
  const { client, acks } = fakeQueue();
  const deps = { client: client as never, wake: async () => true, log: () => {} };
  for (const messageId of ["msg-1", "msg-2", "msg-3"]) {
    await handOffWork(deps, { userId: "user-1", conversationId: "conv-1", userMessageId: messageId, channel: "site", order: ORDER });
  }
  assertEquals(acks.length, 1, `the person was told ${acks.length} times that the work had started`);
});

Deno.test("a queue that is down says nothing about work it did not start", async () => {
  const { client, acks } = fakeQueue({ fail: true });
  const outcome = await handOffWork(
    { client: client as never, wake: async () => true, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "site", order: ORDER },
  );
  assertEquals(outcome.enqueued, false);
  assertEquals(acks.length, 0, "the person was told work had started and nothing was opened");
});

Deno.test("a turn that already served the line writes no second row", async () => {
  const { client, acks } = fakeQueue();
  const outcome = await handOffWork(
    { client: client as never, wake: async () => true, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "site", order: ORDER, acknowledge: false },
  );
  assertEquals(outcome.enqueued, true, "the job was not opened");
  assertEquals(acks.length, 0, "the acknowledgement was written twice");
});

const ROUTER = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));

Deno.test("the router's handoff turn serves the acknowledgement instead of the model's words", () => {
  // The stored reply is the acknowledgement, so the person reads one line about work that started and
  // not two preambles saying the same thing.
  const at = ROUTER.indexOf("const plainWork = basicChatOnly ? readWorkBlock(content) : null;");
  assertEquals(at > 0, true, "the handoff turn is not where it was");
  const block = ROUTER.slice(at, at + 1600);
  assertEquals(block.includes("content = CHAT_WORK_ACK;"), true, "the model's preamble is still the message on a handoff turn");
  assertEquals(block.includes("chatWorkAckAlreadySpoken("), true, "a repeated handoff would say «بشتغل عليها» again");
  assertEquals(block.includes("handoffAckServed = true;"), true, "the turn does not remember that it served the line");
  assertEquals(
    ROUTER.includes("handOffReply(plainOrder, decision)"),
    true,
    "the handoff writes a second acknowledgement row beside the one the turn already stored",
  );
  // What the router owes here is the input to the decision, not the decision: afterReply turns
  // `handoffAckServed` into `acknowledge: false`, and _shared/after_reply_test.ts runs that both ways.
  assertEquals(
    ROUTER.includes("handoffAckServed,"),
    true,
    "the turn does not tell the handoff whether it already served the line",
  );
});

Deno.test("on the stream, the model's own words are the acknowledgement", () => {
  // A stream cannot take back what it already painted. So the code stays quiet when the model wrote
  // something around the block, and speaks only when it wrote nothing. The silence itself is
  // afterReply's and is tested by running it; what the router owes is telling it whether the model
  // wrote anything.
  assertEquals(
    ROUTER.includes("(decision) => handOffReply(streamedOrder, decision)"),
    true,
    "the stream writes a second acknowledgement beside words the person already read",
  );
  assertEquals(
    ROUTER.includes("streamedWork.text.trim().length > 0,"),
    true,
    "the stream does not tell the handoff whether the model wrote around the block",
  );
});
