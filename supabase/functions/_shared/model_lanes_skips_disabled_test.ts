// A lane is a list the owner keeps by hand; `ai_models.enabled` is the switch he turns off. They
// disagree the moment he turns a model off, and on 22 Dec every one of the seven lanes named at least
// one disabled model - `vision` was a single disabled model on its own. The lane read served it.
//
// What is asserted here is the read, not the data: a disabled row is not a candidate, the lane's own
// order survives, and a lane with nothing enabled says it is empty instead of serving what is off.
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { laneModels, laneModelsWithKey } from "./model_lanes.ts";

const URL_BASE = "https://project.supabase.co";
const KEY = "service-role";

function reply(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { "content-type": "application/json" } });
}

Deno.test("the keyed lane read drops a disabled first model and keeps the lane's order", async () => {
  const rows = [
    { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", enabled: false, api_key: "k", configured: true },
    { id: 20, provider_id: 8, model_identifier: "deepseek-v4-flash", name: "DeepSeek", enabled: true, api_key: "k2", configured: true },
    { id: 3, provider_id: 2, model_identifier: "gemini-3.5-flash-lite", name: "Gemini", enabled: false, api_key: "k3", configured: true },
  ];
  const lane = await laneModelsWithKey({
    supabaseUrl: URL_BASE,
    serviceRoleKey: KEY,
    lane: "chat",
    fetchImpl: (() => Promise.resolve(reply(rows))) as never,
  });
  assertEquals(lane.map((model) => model.model), ["deepseek-v4-flash"]);
});

Deno.test("a lane where every model is disabled comes back empty, so the caller says so", async () => {
  const rows = [{ id: 23, provider_id: 2, model_identifier: "vision-only", name: "Vision", enabled: false, api_key: "k", configured: true }];
  const lane = await laneModelsWithKey({
    supabaseUrl: URL_BASE,
    serviceRootKey: KEY,
    lane: "vision",
    fetchImpl: (() => Promise.resolve(reply(rows))) as never,
  } as never);
  assertEquals(lane, []);
});

Deno.test("the plain lane read asks the table for enabled rows only", async () => {
  const urls: string[] = [];
  const fetchImpl = (url: string) => {
    urls.push(String(url));
    if (String(url).includes("/rpc/suly_lane_models")) return Promise.resolve(reply([32, 20]));
    return Promise.resolve(reply([{ id: 20, provider_id: 8, model_identifier: "deepseek-v4-flash", name: "DeepSeek", enabled: true }]));
  };
  const lane = await laneModels({ supabaseUrl: URL_BASE, serviceRoleKey: KEY, lane: "chat", fetchImpl: fetchImpl as never });
  assertEquals(lane.map((model) => model.model), ["deepseek-v4-flash"]);
  const modelRead = urls.find((url) => url.includes("/ai_models?"));
  assertEquals(Boolean(modelRead && modelRead.includes("enabled=eq.true")), true, `the model read did not ask for enabled rows: ${modelRead}`);
});

Deno.test("a lane whose enabled models are all gone is an empty lane, not an error about the table", async () => {
  const fetchImpl = (url: string) => {
    if (String(url).includes("/rpc/suly_lane_models")) return Promise.resolve(reply([23]));
    return Promise.resolve(reply([]));
  };
  const lane = await laneModels({ supabaseUrl: URL_BASE, serviceRoleKey: KEY, lane: "vision", fetchImpl: fetchImpl as never });
  assertEquals(lane, []);
  await assertRejects(() =>
    laneModelsWithKey({
      supabaseUrl: URL_BASE,
      serviceRoleKey: KEY,
      lane: "vision",
      fetchImpl: (() => Promise.resolve(reply([]))) as never,
    })
  );
});
