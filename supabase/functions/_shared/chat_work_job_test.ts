import { chatWorkRequestId } from "./chat_work.ts";
import { runChatWorkJob, speakUnspokenFailures, type ChatWorkJobRow } from "./chat_work_job.ts";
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

function depsFor(store: ReturnType<typeof makeStore>, options: { routerAnswer?: string; routerStatus?: number } = {}) {
  const calls: Array<{ url: string; body: Row; headers: Record<string, string> }> = [];
  const finished: Array<Row> = [];
  const deps = {
    client: store.client,
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    botToken: "bot-token",
    sessionForUser: async () => ({ accessToken: "user-jwt" }),
    finish: async (input: Row) => { finished.push(input); return true; },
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
