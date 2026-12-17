import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CHAT_WORK_JOB_TYPE,
  CHAT_WORK_PRIORITY,
  chatWorkEnabled,
  chatWorkIdempotencyKey,
  chatWorkRequestId,
  createWorkBlockFilter,
  handOffWork,
  inFlightBlock,
  readWorkBlock,
  workBlockInstruction,
  wakeChatWorker,
  type ChatWorkOrder,
} from "./chat_work.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const ORDER: ChatWorkOrder = { objective: "اقرأ آخر 5 إيميلات من جيميل وملخصهم", expectedSeconds: 60 };

function replyWithBlock(order: ChatWorkOrder = ORDER, say = "هبص على إيميلاتك وأرجعلك بالملخص."): string {
  return `${say}\n\n\`\`\`work\n${JSON.stringify({ objective: order.objective, expected_seconds: order.expectedSeconds })}\n\`\`\``;
}

Deno.test("a reply that hands off work: he reads the words, the server reads the order", () => {
  const read = readWorkBlock(replyWithBlock());
  check(read !== null, "the block was not found");
  check(read!.text === "هبص على إيميلاتك وأرجعلك بالملخص.", `the words kept the block: ${JSON.stringify(read!.text)}`);
  check(read!.order?.objective === ORDER.objective, "the objective did not survive");
  check(read!.order?.expectedSeconds === 60, "the estimate did not survive");
});

Deno.test("a plain turn that carries no work pays nothing: no block, no order", () => {
  // Main's first addition. A greeting must not create a job row, and the reply must not mention a
  // handoff it never made.
  check(readWorkBlock("أهلاً يا Admin، إزيك؟") === null, "a greeting produced an order");
  check(readWorkBlock("معرفش، بس أقدر أدورلك لو عايز.") === null, "a plain answer produced an order");
  const instruction = workBlockInstruction();
  for (const notWork of ["بيسلم عليك", "بيسأل سؤال", "بيشكرك", "بيكمل كلام"]) {
    check(instruction.includes(notWork), `the instruction does not exclude: ${notWork}`);
  }
});

Deno.test("the block never reaches the screen, even split across every chunk boundary", () => {
  const full = replyWithBlock();
  const whole = createWorkBlockFilter();
  const once = whole.push(full) + whole.flush();
  check(once.trimEnd() === "هبص على إيميلاتك وأرجعلك بالملخص.", `whole-chunk strip wrong: ${JSON.stringify(once)}`);
  for (let split = 0; split <= full.length; split += 1) {
    const filter = createWorkBlockFilter();
    const out = filter.push(full.slice(0, split)) + filter.push(full.slice(split)) + filter.flush();
    check(out.trimEnd() === once.trimEnd(), `split at ${split} leaked: ${JSON.stringify(out)}`);
    check(!out.includes("objective"), `split at ${split} leaked the payload`);
  }
});

Deno.test("an ordinary code block in the answer stays in the answer", () => {
  const answer = "ده كود صغير:\n```python\nprint(1)\n```\nتمام؟";
  const filter = createWorkBlockFilter();
  const out = filter.push(answer) + filter.flush();
  check(out === answer, `the code block was eaten: ${JSON.stringify(out)}`);
  check(readWorkBlock(answer) === null, "a python block was read as an order");
});

Deno.test("a block we cannot read is still removed, and no job is opened for it", () => {
  const broken = "هعملك اللي طلبته.\n```work\n{objective: not json}\n```";
  const read = readWorkBlock(broken);
  check(read !== null, "the block was not recognised at all");
  check(read!.order === null, "a broken block became an order");
  check(read!.text === "هعملك اللي طلبته.", `raw JSON would have been served: ${JSON.stringify(read!.text)}`);
});

Deno.test("a truncated block never leaves a fence on the screen", () => {
  const truncated = "هبص وأرجعلك.\n```work\n{\"objective\": \"اقرأ الإيميلات";
  const filter = createWorkBlockFilter();
  const out = filter.push(truncated) + filter.flush();
  check(out.trimEnd() === "هبص وأرجعلك.", `a truncated block leaked: ${JSON.stringify(out)}`);
});

function fakeQueue(failInsert = false) {
  const inserted: Array<Record<string, unknown>> = [];
  const client = {
    from(table: string) {
      check(table === "agent_task_jobs", `wrong table: ${table}`);
      return {
        insert(row: Record<string, unknown>) {
          if (failInsert) {
            return { select: () => ({ single: async () => ({ data: null, error: { message: "down", code: "08006" } }) }) };
          }
          inserted.push(row);
          return {
            select: () => ({
              single: async () => ({
                data: {
                  ...row,
                  id: "job-1",
                  status: "queued",
                  attempt_count: 0,
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                  result: null,
                  error_code: null,
                  error_message: null,
                  started_at: null,
                  completed_at: null,
                  locked_by: null,
                  lease_until: null,
                  available_at: row.available_at ?? new Date().toISOString(),
                  task_id: null,
                },
                error: null,
              }),
            }),
          };
        },
      };
    },
  };
  return { client, inserted };
}

Deno.test("a handoff opens exactly one job, at the chat lane, keyed on the message", async () => {
  const { client, inserted } = fakeQueue();
  let woke = "";
  const outcome = await handOffWork(
    { client, wake: async (jobId) => { woke = jobId; return true; }, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "telegram", order: ORDER },
  );
  check(outcome.enqueued === true && outcome.jobId === "job-1", `no job: ${JSON.stringify(outcome)}`);
  check(woke === "job-1", "the worker was not woken");
  check(inserted.length === 1, "more than one job row");
  const row = inserted[0];
  check(row.job_type === CHAT_WORK_JOB_TYPE, "wrong job type");
  check(row.priority === CHAT_WORK_PRIORITY, "wrong priority");
  check(row.idempotency_key === chatWorkIdempotencyKey("msg-1"), "the key is not the message");
  const payload = row.payload as Record<string, unknown>;
  check(payload.conversation_id === "conv-1", "the conversation is not on the job");
  check(payload.objective === ORDER.objective, "the objective is not on the job");
  check(payload.expected_seconds === 60, "the estimate is not on the job");
});

Deno.test("a queue that is down leaves him his reply and no ghost job", async () => {
  // Main's second addition. He keeps the words he already read; nothing claims to be running.
  const { client, inserted } = fakeQueue(true);
  const outcome = await handOffWork(
    { client, wake: async () => true, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "telegram", order: ORDER },
  );
  check(outcome.enqueued === false, "a failed enqueue reported success");
  check(outcome.reason === "enqueue_failed", `wrong reason: ${outcome.reason}`);
  check(inserted.length === 0, "a row was written by a failed enqueue");
});

Deno.test("a job that could not be woken is still a job the tick will claim", async () => {
  const { client } = fakeQueue();
  const outcome = await handOffWork(
    { client, wake: async () => false, log: () => {} },
    { userId: "user-1", conversationId: "conv-1", userMessageId: "msg-1", channel: "app", order: ORDER },
  );
  check(outcome.enqueued === true, "the job was thrown away because the wake failed");
  check(outcome.reason === "wake_failed", "the failed wake was not recorded");
});

Deno.test("the answer's request id is the job, so a retry cannot post twice", async () => {
  const first = await chatWorkRequestId("job-1");
  const again = await chatWorkRequestId("job-1");
  const other = await chatWorkRequestId("job-2");
  check(first === again, "the same job produced two ids");
  check(first !== other, "two jobs share one id");
  check(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(first), `not a v5 uuid: ${first}`);
});

Deno.test("she knows what is running here, and nothing about what is running elsewhere", () => {
  const now = new Date("2026-12-15T16:00:00Z");
  const rows = [
    { id: "a", status: "running", conversation_id: "conv-1", objective: "ملخص الإيميلات", started_at: "2026-12-15T15:57:00Z", created_at: "2026-12-15T15:57:00Z", attempt_count: 1 },
    { id: "b", status: "running", conversation_id: "conv-2", objective: "سر في محادثة تانية", started_at: "2026-12-15T15:59:00Z", created_at: "2026-12-15T15:59:00Z", attempt_count: 1 },
  ];
  const block = inFlightBlock(rows, "conv-1", now);
  check(block.includes("ملخص الإيميلات"), "the work in this conversation is not known");
  check(block.includes("من 3 دقيقة"), `the time it started is missing: ${block}`);
  check(!block.includes("سر في محادثة تانية"), "another conversation's work leaked into this one");
  check(block.includes("محادثة تانية"), "she does not know that work is running elsewhere");
  check(inFlightBlock([], "conv-1", now) === "", "an idle account got an in-flight block");
});

Deno.test("a row that is not running is not work that is running", () => {
  // Measured on v53, 16 Dec: a queued row with nothing running made the block say «شغل شغال دلوقتي في
  // المحادثة دي: search for the latest artificial intelligence news in Egypt بدأت 07:30», and she said
  // it to him while no step row was ever written. The existence of a row is not the fact; the status is.
  const now = new Date("2026-12-15T16:00:00Z");
  const queued = [{ id: "a", status: "queued", conversation_id: "conv-1", objective: "ملخص الإيميلات", started_at: null, created_at: "2026-12-15T15:57:00Z", attempt_count: 1 }];
  check(inFlightBlock(queued, "conv-1", now) === "", "a queued row was reported as work that is running");
  const unknown = [{ id: "a", status: "", conversation_id: "conv-1", objective: "ملخص الإيميلات", started_at: null, created_at: "2026-12-15T15:57:00Z", attempt_count: 1 }];
  check(inFlightBlock(unknown, "conv-1", now) === "", "a row that cannot say it is running was reported as running");
  const failed = [{ id: "a", status: "failed", conversation_id: "conv-1", objective: "ملخص الإيميلات", started_at: "2026-12-15T15:57:00Z", created_at: "2026-12-15T15:57:00Z", attempt_count: 1 }];
  check(inFlightBlock(failed, "conv-1", now) === "", "a finished row was reported as running");
});

Deno.test("the handoff reaches only the accounts named in the list, and nobody by default", () => {
  const none = { env: () => undefined };
  check(chatWorkEnabled("user-1", none) === false, "the default is on for everyone");

  const named = { env: (key: string) => (key === "S0LY_CHAT_WORK_USERS" ? "user-1, user-2" : undefined) };
  check(chatWorkEnabled("user-1", named) === true, "a named account did not get it");
  check(chatWorkEnabled("USER-2", named) === true, "the list is case-sensitive");
  check(chatWorkEnabled("user-3", named) === false, "an account outside the list got it");
  check(chatWorkEnabled(null, named) === false, "a turn with no account got it");

  const all = { env: (key: string) => (key === "S0LY_CHAT_WORK_USERS" ? "*" : undefined) };
  check(chatWorkEnabled("user-9", all) === true, "* does not mean everyone");

  // The hard kill wins over the list, so a named account can be stopped without editing the list.
  const killed = { env: (key: string) => (key === "S0LY_CHAT_WORK_USERS" ? "*" : key === "S0LY_CHAT_WORK" ? "off" : undefined) };
  check(chatWorkEnabled("user-1", killed) === false, "the hard kill lost to the list");
});

// A probe account is not a person, and the list holds people. A conversation flagged is_test opens the
// door on its own, so a test can measure the handoff without adding a stranger to that list.
Deno.test("a test conversation opens the handoff without being on the list", () => {
  const none = { env: () => undefined };
  check(chatWorkEnabled("user-1", { ...none, isTest: true }) === true, "a test conversation was kept out");
  check(chatWorkEnabled(null, { ...none, isTest: true }) === true, "a test conversation with no account was kept out");
  check(chatWorkEnabled("user-1", { ...none, isTest: false }) === false, "a non-test conversation got it by accident");
  check(chatWorkEnabled("user-1", none) === false, "an absent flag was read as a test");

  // The kill switch comes first: a test conversation is not a way around an operator turning it off.
  const killed = { env: (key: string) => (key === "S0LY_CHAT_WORK" ? "off" : undefined), isTest: true };
  check(chatWorkEnabled("user-1", killed) === false, "the hard kill lost to the test flag");

  // And a test conversation is not a way in for an account that was never listed while the list is
  // the only thing that is on: the flag is read from the conversation row, so it cannot be asked for.
  const named = { env: (key: string) => (key === "S0LY_CHAT_WORK_USERS" ? "user-2" : undefined) };
  check(chatWorkEnabled("user-1", { ...named, isTest: true }) === true, "a test conversation was held to the list");
  check(chatWorkEnabled("user-2", named) === true, "the listed account lost the handoff");
});

// Added with the conversion on 17 Dec: the wake used to fall through to the global fetch, so a caller
// that forgot to inject reached the live worker. It refuses now, and this keeps the fallback out.
Deno.test("a wake with no injected fetch refuses instead of reading the live network", async () => {
  let threw = false;
  try {
    await wakeChatWorker({ supabaseUrl: "https://project.supabase.co", userJwt: "jwt", fetchImpl: undefined as unknown as typeof fetch });
  } catch (error) {
    threw = true;
    assert(String(error).includes("needs an injected fetchImpl"), String(error));
  }
  assert(threw, "the wake ran without a fetch instead of refusing");
});
