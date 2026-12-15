// The lane table is the only place a path learns where its work goes.
//
// His policy, 15 Dec: chat is gpt-6-luna; everything behind the chat is free. The document runner
// pinned provider 9 and the product stopped summarising when that key passed its spending limit.
// These tests pin the two things that prevent it: the lane's own order is what is asked, and a
// refusal moves along that lane and nowhere else.
import { assertEquals } from "jsr:@std/assert@1";
import { laneComplete, laneModels } from "./model_lanes.ts";

const MODELS: Record<number, { id: number; provider_id: number; model_identifier: string; name: string }> = {
  13: { id: 13, provider_id: 2, model_identifier: "gemini-3.5-flash", name: "Gemini 3.5 Flash" },
  20: { id: 20, provider_id: 8, model_identifier: "deepseek-v4-flash:free", name: "DeepSeek V4 Flash" },
  32: { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" },
};

function fakeFetch(options: { lane?: number[]; rpcStatus?: number; behaviour: (model: string) => { status: number; content?: string } }) {
  const asked: string[] = [];
  const fetchImpl = (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (href.includes("rpc/suly_lane_models")) {
      if (options.rpcStatus && options.rpcStatus !== 200) {
        return Promise.resolve(new Response("lane", { status: options.rpcStatus }));
      }
      return Promise.resolve(new Response(JSON.stringify(options.lane ?? [13, 20]), { status: 200 }));
    }
    if (href.includes("/ai_models")) {
      const ids = (options.lane ?? [13, 20]).map((id) => MODELS[id]).filter(Boolean);
      return Promise.resolve(new Response(JSON.stringify(ids), { status: 200 }));
    }
    if (href.includes("suly_service_get_active_provider_key")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { p_model_identifier?: string };
      return Promise.resolve(new Response(JSON.stringify([{ api_key: `key-for-${body.p_model_identifier}` }]), { status: 200 }));
    }
    if (href.includes("/ai_providers")) {
      return Promise.resolve(new Response(JSON.stringify([{ base_url: "https://gateai.online/api/v1" }]), { status: 200 }));
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    const model = String(body.model ?? "");
    asked.push(model);
    const answer = options.behaviour(model);
    if (answer.status !== 200) return Promise.resolve(new Response("no", { status: answer.status }));
    return Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content: answer.content ?? "" } }] }), { status: 200 }),
    );
  };
  return { asked, fetchImpl: fetchImpl as unknown as typeof fetch };
}

Deno.test("the lane's own order is what is asked, in the order the row holds", async () => {
  const fake = fakeFetch({ behaviour: () => ({ status: 200, content: "ملخص" }) });
  const models = await laneModels({
    supabaseUrl: "https://example.test",
    serviceRoleKey: "service-role",
    lane: "document",
    fetchImpl: fake.fetchImpl,
  });
  assertEquals(models.map((model) => model.model), ["gemini-3.5-flash", "deepseek-v4-flash:free"]);
});

Deno.test("a refusal moves along the lane and the degradation names who refused and who spoke", async () => {
  const events: Record<string, unknown>[] = [];
  const fake = fakeFetch({ behaviour: (model) => model === "gemini-3.5-flash" ? { status: 402 } : { status: 200, content: "تم" } });
  const complete = await laneComplete({
    supabaseUrl: "https://example.test",
    serviceRoleKey: "service-role",
    lane: "document",
    fetchImpl: fake.fetchImpl,
    log: (event) => events.push(event),
  });
  assertEquals(await complete([{ role: "user", content: "اقرأ" }], { maxTokens: 20 }), "تم");
  assertEquals(fake.asked, ["gemini-3.5-flash", "deepseek-v4-flash:free"]);
  assertEquals(complete.answeredBy()?.model, "deepseek-v4-flash:free");
  const degraded = events.find((event) => event.event === "lane_degraded");
  assertEquals(degraded?.lane, "document");
  assertEquals(degraded?.refused, ["gemini-3.5-flash"]);
  assertEquals(degraded?.answered, "deepseek-v4-flash:free");
});

Deno.test("a lane that refuses everything fails with the last refusal, not with a silent nothing", async () => {
  const fake = fakeFetch({ behaviour: () => ({ status: 402 }) });
  const complete = await laneComplete({
    supabaseUrl: "https://example.test",
    serviceRoleKey: "service-role",
    lane: "document",
    fetchImpl: fake.fetchImpl,
  });
  let message = "";
  try {
    await complete([{ role: "user", content: "اقرأ" }], { maxTokens: 20 });
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assertEquals(message, "provider_http_402");
  assertEquals(fake.asked, ["gemini-3.5-flash", "deepseek-v4-flash:free"]);
  assertEquals(complete.refusals().length, 2);
});

Deno.test("an unknown lane raises instead of answering nothing", async () => {
  const fake = fakeFetch({ rpcStatus: 404, behaviour: () => ({ status: 200, content: "x" }) });
  let message = "";
  try {
    await laneModels({
      supabaseUrl: "https://example.test",
      serviceRoleKey: "service-role",
      lane: "nonsense",
      fetchImpl: fake.fetchImpl,
    });
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assertEquals(message, "lane_unavailable_nonsense");
});
