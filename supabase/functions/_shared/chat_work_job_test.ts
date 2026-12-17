import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chatWorkRequestId } from "./chat_work.ts";
import { retryUndeliveredAnswers, runChatWorkJob, speakUnspokenFailures, type ChatWorkJobRow } from "./chat_work_job.ts";
import { workFailureText } from "./chat_work.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type Row = Record<string, unknown>;

/** A store with the two rules the real tables enforce: one message per request id, one job per id. */
function makeStore(tables: Record<string, Row[]> = {}) {
  const store: Record<string, Row[]> = { suly_messages: [], agent_task_jobs: [], telegram_links: [], telegram_chats: [], ...tables };
  let ids = 0;
  const client = {
    from(table: string) {
      const rows = (store[table] ??= []);
      const filters: Array<[string, unknown]> = [];
      const match = () => rows.filter((row) => filters.every(([key, value]) =>
        Array.isArray(value) ? value.includes(row[key]) : row[key] === value));
      const api: any = {
        select: () => api,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return api; },
        in: (key: string, value: unknown[]) => { filters.push([key, value]); return api; },
        order: () => api,
        limit: () => api,
        maybeSingle: async () => ({ data: match()[0] ?? null, error: null }),
        single: async () => ({ data: match()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: match(), error: null }),
        insert: (row: Row) => {
          const stored = { ...row, id: row.id ?? `row-${(ids += 1)}` };
          rows.push(stored);
          return { select: () => ({ single: async () => ({ data: stored, error: null }) }) };
        },
        upsert: (row: Row, options?: { onConflict?: string }) => {
          const key = options?.onConflict ?? "id";
          if (rows.some((existing) => existing[key] !== undefined && existing[key] === row[key])) {
            // ignoreDuplicates: the unique index refuses the second copy and says nothing.
            return { select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) };
          }
          const stored = { ...row, id: `row-${(ids += 1)}` };
          rows.push(stored);
          return { select: () => ({ maybeSingle: async () => ({ data: { id: stored.id }, error: null }) }) };
        },
        update: (patch: Row) => ({
          eq: (key: string, value: unknown) => {
            for (const row of rows) if (row[key] === value) Object.assign(row, patch);
            return { error: null };
          },
        }),
      };
      return api;
    },
  };
  return { client, store };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function job(overrides: Partial<ChatWorkJobRow> = {}): ChatWorkJobRow {
  return {
    id: "job-1",
    user_id: "user-1",
    job_type: "chat_work",
    payload: { conversation_id: "conv-1", objective: "ملخص آخر 5 إيميلات", channel: "telegram" },
    attempt_count: 1,
    ...overrides,
  };
}

/** The queue row the job runs as: the finisher and the sweep both write to it. */
function seedJob() {
  return {
    id: "job-1",
    user_id: "user-1",
    job_type: "chat_work",
    status: "running",
    attempt_count: 1,
    created_at: "2026-12-15T15:00:00Z",
    completed_at: null,
    result: null,
    payload: { conversation_id: "conv-1", objective: "ملخص آخر 5 إيميلات", channel: "telegram" },
  };
}

function depsFor(store: ReturnType<typeof makeStore>, options: { routerAnswer?: string; routerStatus?: number } = {}) {
  const calls: Array<{ url: string; body: Row; headers: Record<string, string> }> = [];
  const finished: Array<Row> = [];
  const deps = {
    client: store.client,
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    botToken: "bot-token",
    sessionForUser: async () => ({ accessToken: "user-jwt" }),
    finish: async (input: Row) => {
      finished.push(input);
      // The real finisher writes the terminal status and the result onto the job row.
      const row = store.store.agent_task_jobs.find((candidate) => candidate.id === "job-1");
      if (row) {
        row.status = input.status;
        if (input.result) row.result = input.result;
        if (input.status === "completed") row.completed_at = new Date().toISOString();
      }
      return true;
    },
    fetchImpl: (async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (String(url).includes("ai-router")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        calls.push({ url: String(url), body, headers });
        if (options.routerStatus && options.routerStatus >= 400) return jsonResponse({ error: "nope" }, options.routerStatus);
        return jsonResponse({ response: { choices: [{ message: { content: options.routerAnswer ?? "لقيت 5 إيميلات، أهمهم من البنك." } }] } });
      }
      return jsonResponse({ ok: true, result: { message_id: 42 } });
    }) as unknown as typeof fetch,
    log: () => {},
  };
  return { deps, calls, finished };
}

function linkedTables() {
  return {
    telegram_links: [{ user_id: "user-1", telegram_user_id: "tg-1" }],
    telegram_chats: [{ telegram_user_id: "tg-1", telegram_chat_id: "chat-1" }],
    // The queue row itself: the delivery claim and the sweep both read it.
    agent_task_jobs: [{
      id: "job-1",
      user_id: "user-1",
      job_type: "chat_work",
      status: "running",
      attempt_count: 1,
      created_at: "2026-12-15T15:00:00Z",
      payload: { conversation_id: "conv-1", objective: "ملخص آخر 5 إيميلات", channel: "telegram" },
    }],
  };
}

Deno.test("the work runs on the agent path and its answer lands as one message in the conversation", async () => {
  const store = makeStore(linkedTables());
  const { deps, calls, finished } = depsFor(store);
  const run = await runChatWorkJob(deps, job());
  check(run.status === "completed", `not completed: ${JSON.stringify(run)}`);
  check(calls.length === 1, "the router was not called once");
  check(calls[0].headers["x-suly-chat-work-key"] === "service-role-key", "the internal proof was missing");
  check(calls[0].body.request_id === await chatWorkRequestId("job-1"), "the request id is not the job");
  const messages = store.store.suly_messages;
  check(messages.length === 1, `expected one message, found ${messages.length}`);
  check(messages[0].conversation_id === "conv-1", "the answer went to another conversation");
  check(messages[0].role === "assistant", "the answer is not an assistant message");
  check(messages[0].request_id === await chatWorkRequestId("job-1"), "the message does not carry the job's id");
  check(messages[0].job_id === "job-1", "the answer does not say which job wrote it");
  check(finished[0]?.status === "completed", "the job was not finished as completed");
});

Deno.test("a job reclaimed after the answer was posted writes one message and sends one push", async () => {
  // Main's requirement: post, die before finish, reclaim. The message row and the push are both
  // claimed by the job, so the second run adds nothing.
  const store = makeStore(linkedTables());
  const first = depsFor(store);
  await runChatWorkJob(first.deps, job());
  const pushesAfterFirst = first.calls.length;
  const second = depsFor(store);
  const run = await runChatWorkJob(second.deps, job());
  check(run.status === "completed", "the reclaimed job did not complete");
  check(store.store.suly_messages.length === 1, `two messages were written: ${store.store.suly_messages.length}`);
  check(run.reason === "already_pushed", `the push was repeated: ${run.reason}`);
  check(pushesAfterFirst === 1, "the first run did not push once");
});

Deno.test("a job that ends failed still says something, in her voice and with no machinery in it", async () => {
  const store = makeStore(linkedTables());
  const { deps, finished } = depsFor(store, { routerStatus: 502 });
  const run = await runChatWorkJob(deps, job());
  check(run.status === "failed", "a failed run reported success");
  check(store.store.suly_messages.length === 1, "the person was told nothing");
  const text = String(store.store.suly_messages[0].content);
  check(text === workFailureText(), `wrong sentence: ${text}`);
  check(!/router|502|job|error/i.test(text), `the sentence carries machinery: ${text}`);
  check(finished[0]?.status === "failed", "the job was not finished as failed");
});

Deno.test("a job the queue killed is spoken once by the sweep, and never twice", async () => {
  const store = makeStore({
    ...linkedTables(),
    agent_task_jobs: [{
      id: "job-9",
      user_id: "user-1",
      job_type: "chat_work",
      status: "failed",
      attempt_count: 3,
      created_at: "2026-12-15T15:00:00Z",
      payload: { conversation_id: "conv-1", objective: "اقرأ الإيميلات" },
    }],
  });
  const { deps } = depsFor(store);
  const first = await speakUnspokenFailures(deps);
  check(first === 1, `the failure was not spoken: ${first}`);
  check(store.store.suly_messages.length === 1, "no message was written for the dead job");
  const second = await speakUnspokenFailures(deps);
  check(second === 0, "the same failure was spoken twice");
  check(store.store.suly_messages.length === 1, "a second message was written");
});

Deno.test("a failed delivery says why on the row, not only in a log", async () => {
  // The row used to say `delivered: false` and nothing else, so three of them on 16 Dec could not be
  // explained without reading the function's logs.
  const store = makeStore({ agent_task_jobs: [seedJob()], suly_messages: [] });
  const { deps } = depsFor(store);
  const run = await runChatWorkJob(deps, job());
  check(run.status === "completed", "the work did not complete");
  const row = store.store.agent_task_jobs[0];
  const result = row.result as Record<string, unknown>;
  check(result.delivered === false, "the row does not record the failed delivery");
  check(result.delivery_reason === "not_linked", `the row does not record the reason: ${JSON.stringify(result)}`);
  check(result.delivery_attempts === 1, "the row does not record the attempt");
  check(result.delivery_closed === false, "a retryable failure was closed");
});

Deno.test("an answer that never reached him is pushed by the sweep once the account can receive it", async () => {
  const store = makeStore({ agent_task_jobs: [seedJob()], suly_messages: [] });
  const first = depsFor(store);
  await runChatWorkJob(first.deps, job());
  check((store.store.agent_task_jobs[0].result as Record<string, unknown>).delivered === false, "the first push did not fail");

  // He links the bot afterwards: the same answer is pushed, and nothing new is written.
  store.store.telegram_links.push({ user_id: "user-1", telegram_user_id: "tg-1" });
  store.store.telegram_chats.push({ telegram_user_id: "tg-1", telegram_chat_id: "chat-1" });
  const second = depsFor(store);
  const swept = await retryUndeliveredAnswers(second.deps);
  check(swept.delivered === 1, `the answer was not pushed: ${JSON.stringify(swept)}`);
  check(store.store.suly_messages.length === 1, "a second message was written by the retry");
  const result = store.store.agent_task_jobs[0].result as Record<string, unknown>;
  check(result.delivered === true, "the row still says undelivered");
  check(result.delivery_attempts === 2, `attempts not counted: ${result.delivery_attempts}`);

  const third = depsFor(store);
  const again = await retryUndeliveredAnswers(third.deps);
  check(again.retried === 0, "a delivered answer was retried again");
});

Deno.test("a refusal that can never succeed is closed with its reason, not retried forever", async () => {
  const store = makeStore({ ...linkedTables(), suly_messages: [] });
  const blocked = {
    ...depsFor(store).deps,
    fetchImpl: (async (url: string) =>
      String(url).includes("sendMessage")
        ? new Response(JSON.stringify({ ok: false, description: "Forbidden: bot was blocked by the user" }), { status: 403 })
        : jsonResponse({ response: { choices: [{ message: { content: "الملخص جاهز." } }] } })) as unknown as typeof fetch,
  };
  await runChatWorkJob(blocked, job());
  const result = store.store.agent_task_jobs[0].result as Record<string, unknown>;
  check(result.delivery_reason === "rejected", `wrong reason: ${JSON.stringify(result)}`);
  check(result.delivery_detail === "telegram_403", `the channel's own words are not on the row: ${result.delivery_detail}`);
  check(result.delivery_closed === true, "a permanent refusal stays open for retries");

  const swept = await retryUndeliveredAnswers(depsFor(store).deps);
  check(swept.retried === 0 && swept.closed === 0, "a closed refusal was picked up again");
});

// Added with the conversion on 17 Dec: the job fell through to the global fetch for the router post.
Deno.test("a chat work job with no injected fetch refuses instead of reading the live network", async () => {
  let threw = false;
  try {
    await runChatWorkJob(
      {
        client: { from: () => ({ select: () => ({ eq: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) } as never,
        supabaseUrl: "https://project.supabase.co",
        serviceRoleKey: "service",
        botToken: null,
        sessionForUser: () => Promise.resolve({ accessToken: "jwt" }),
        finish: () => Promise.resolve(true),
        fetchImpl: undefined as never,
        log: () => {},
      },
      { id: "j", user_id: "u", job_type: "chat_work", payload: { message: "x" }, attempt_count: 0 } as never,
    );
  } catch (error) {
    threw = true;
    check(String(error).includes("needs an injected fetchImpl"), String(error));
  }
  check(threw, "the job ran without a fetch instead of refusing");
});
