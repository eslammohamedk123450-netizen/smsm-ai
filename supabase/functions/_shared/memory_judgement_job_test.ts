import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runMemoryJudgementJob } from "./memory_judgement_job.ts";

// The durable half of the memory write: the turn writes the question down, the worker asks the model
// and writes the row. On 15 Dec the same plain fact stored on two turns and vanished on the third
// because the write was a promise nobody held; this is the path that cannot lose it to a response.

const MEMORIES = JSON.stringify({
  memories: [{
    content: "هو ساكن في طنطا",
    kind: "fact",
    importance: 5,
    about: "him",
    subject: "هو",
    attribute: "المدينة",
    span: "أنا ساكن في طنطا", attribution: "أنا ساكن في طنطا",
  }],
});

// The model the lane table hands back. Nothing in the code under test may name it: the assertion
// below is that this exact row is what the job asked for, so a provider id written back into
// memory_judgement_job.ts would fail here instead of quietly pinning the judgement to one key.
const LANE_MODEL = { id: 4711, provider_id: 8, model_identifier: "lane-model-for-tests", name: "lane row" };

function deps(options: { keyOk?: boolean; laneOk?: boolean } = {}) {
  const writes: string[] = [];
  const finished: Record<string, unknown>[] = [];
  const asked: { lane?: string; providerId?: number; model?: string } = {};
  const client = {
    rpc: (name: string, params: Record<string, unknown>) => {
      writes.push(`${name}:${String(params.p_content ?? "")}`);
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  const fetchImpl = ((url: string, init?: RequestInit) => {
    if (url.includes("rpc/suly_lane_models")) {
      asked.lane = String(JSON.parse(String(init?.body ?? "{}")).p_lane ?? "");
      return Promise.resolve(
        options.laneOk === false
          ? new Response("no lane", { status: 500 })
          : new Response(JSON.stringify([LANE_MODEL.id]), { status: 200 }),
      );
    }
    if (url.includes("/rest/v1/ai_models")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{
            id: LANE_MODEL.id,
            model_identifier: LANE_MODEL.model_identifier,
            provider_id: LANE_MODEL.provider_id,
            name: LANE_MODEL.name,
          }]),
          { status: 200 },
        ),
      );
    }
    if (url.includes("suly_service_get_active_provider_key")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      asked.providerId = Number(body.p_provider_id);
      asked.model = String(body.p_model_identifier ?? "");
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
    asked,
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
  // The client records every rpc it gets, and the writer reads the account before it writes now that
  // the row has a key. The write is what this test counts.
  assertEquals(d.writes.filter((write) => write.startsWith("suly_memory_write:")).length, 1, d.writes.join(","));
  assertEquals(d.writes.filter((write) => write.startsWith("suly_memory_write:"))[0].includes("طنطا"), true, d.writes.join(","));
  // The judgement is a background lane, and the job asks the table for it: the lane name, the row
  // the table returned, and the model and provider taken from that row rather than from this code.
  assertEquals(d.asked.lane, "judgement");
  assertEquals(d.asked.providerId, LANE_MODEL.provider_id);
  assertEquals(d.asked.model, LANE_MODEL.model_identifier);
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

Deno.test("a judgement whose lane cannot be read finishes failed instead of picking a model", async () => {
  const d = deps({ laneOk: false });
  const run = await runMemoryJudgementJob(d as never, {
    id: "job-4",
    user_id: "u1",
    payload: { message: "أنا ساكن في طنطا", answer: "تمام" },
  });
  assertEquals(run.status, "failed");
  assertEquals(run.reason, "provider_unavailable");
  assertEquals(d.asked.model, undefined, "no model is asked for when the lane is unreadable");
  assertEquals(d.writes.length, 0);
});

Deno.test("a job with no message is finished rather than run", async () => {
  const d = deps();
  const run = await runMemoryJudgementJob(d as never, { id: "job-3", user_id: "u1", payload: {} });
  assertEquals(run.status, "failed");
  assertEquals(run.reason, "empty_message");
});

// Added with the conversion on 17 Dec: the job used to fall through to the global fetch, so a worker
// that forgot to inject read the live provider. It refuses now, and this is what keeps the fallback
// from coming back.
Deno.test("the judgement refuses to run without an injected fetch", async () => {
  const d = deps();
  const withoutFetch = { ...d, fetchImpl: undefined as unknown as typeof fetch };
  let threw = false;
  try {
    await runMemoryJudgementJob(withoutFetch as never, {
      id: "job-1",
      user_id: "user-1",
      payload: { message: "ازيك", answer: "الحمد لله" },
    } as never);
  } catch (error) {
    threw = true;
    assert(String(error).includes("needs an injected fetchImpl"), String(error));
  }
  assert(threw, "the job ran without a fetch instead of refusing");
});
