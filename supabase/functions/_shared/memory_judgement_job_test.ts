import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runMemoryJudgementJob } from "./memory_judgement_job.ts";

// The durable half of the memory write: the turn writes the question down, the worker asks the model
// and writes the row. On 15 Dec the same plain fact stored on two turns and vanished on the third
// because the write was a promise nobody held; this is the path that cannot lose it to a response.

const MEMORIES = JSON.stringify({
  memories: [{ content: "هو ساكن في طنطا", kind: "fact", importance: 5, about: "him" }],
});

function deps(options: { keyOk?: boolean } = {}) {
  const writes: string[] = [];
  const finished: Record<string, unknown>[] = [];
  const client = {
    rpc: (name: string, params: Record<string, unknown>) => {
      writes.push(`${name}:${String(params.p_content ?? "")}`);
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  const fetchImpl = ((url: string, init?: RequestInit) => {
    if (url.includes("suly_service_get_active_provider_key")) {
      return Promise.resolve(
        options.keyOk === false
          ? new Response("nope", { status: 500 })
          : new Response(JSON.stringify([{ api_key: "sk-test", configured: true }]), { status: 200 }),
      );
    }
    if (url.includes("/rest/v1/ai_providers")) {
      return Promise.resolve(new Response(JSON.stringify([{ base_url: "https://provider.example/v1" }]), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: MEMORIES } }] }), { status: 200 }));
  }) as unknown as typeof fetch;
  return {
    client,
    supabaseUrl: "https://project.supabase.co",
    serviceRoleKey: "service",
    fetchImpl,
    finishJob: (input: Record<string, unknown>) => {
      finished.push(input);
      return Promise.resolve();
    },
    log: () => {},
    writes,
    finished,
  };
}

Deno.test("the queued judgement asks the model and writes the row", async () => {
  const d = deps();
  const run = await runMemoryJudgementJob(d as never, {
    id: "job-1",
    user_id: "u1",
    payload: { conversation_id: "c1", message: "أنا ساكن في طنطا", answer: "تمام", surface: "site" },
  });
  assertEquals(run.status, "completed");
  assertEquals(run.written, 1);
  assertEquals(d.finished[0].status, "completed");
  assertEquals(d.writes.length, 1);
  assertEquals(d.writes[0].startsWith("suly_memory_write:"), true, d.writes[0]);
});

Deno.test("a judgement with no provider key finishes failed, and says why", async () => {
  const d = deps({ keyOk: false });
  const run = await runMemoryJudgementJob(d as never, {
    id: "job-2",
    user_id: "u1",
    payload: { message: "أنا ساكن في طنطا", answer: "تمام" },
  });
  assertEquals(run.status, "failed");
  assertEquals(run.reason, "provider_unavailable");
  assertEquals(d.finished[0].status, "failed");
  assertEquals(d.finished[0].errorCode, "provider_unavailable");
  assertEquals(d.writes.length, 0, "nothing is written without a provider");
});

Deno.test("a job with no message is finished rather than run", async () => {
  const d = deps();
  const run = await runMemoryJudgementJob(d as never, { id: "job-3", user_id: "u1", payload: {} });
  assertEquals(run.status, "failed");
  assertEquals(run.reason, "empty_message");
});
