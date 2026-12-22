// Which models a scheduled probe may spend a key on.
//
// Measured 22 Dec: runScheduledChecks read every row in ai_models and filtered only on
// chat-capability, so a model the owner had switched off was probed on every round and its failures
// went into key health. `enabled` is his switch, and a probe is work done on his account.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { probeableModels } from "./index.ts";

const rows = [
  { id: 32, name: "GPT-6 Luna", provider_id: 9, model_identifier: "gpt-6-luna", enabled: true, routing_group: "fast", response_timeout_ms: null, capabilities_json: { chat: true } },
  { id: 3, name: "Gemini 3.5 Flash Lite", provider_id: 2, model_identifier: "gemini-3.5-flash-lite", enabled: false, routing_group: "fast", response_timeout_ms: null, capabilities_json: { chat: true } },
  { id: 23, name: "Vision", provider_id: 2, model_identifier: "vision-only", enabled: true, routing_group: "vision", response_timeout_ms: null, capabilities_json: { chat: false } },
  { id: 20, name: "DeepSeek V4 Flash", provider_id: 8, model_identifier: "deepseek-v4-flash:free", enabled: true, routing_group: "fast", response_timeout_ms: null, capabilities_json: null },
];

Deno.test("a model the owner switched off is not probed", () => {
  const ids = probeableModels(rows).map((model) => model.id);
  assertEquals(ids, [32, 20]);
});

Deno.test("a model that cannot chat is not probed, and a row with no capabilities is a chat row", () => {
  const ids = probeableModels(rows).map((model) => model.id);
  assertEquals(ids.includes(23), false, "a non-chat model was probed");
  assertEquals(ids.includes(20), true, "a row with no capability block was dropped");
});

Deno.test("every enabled chat model is still probed, so the fix does not empty the round", () => {
  assertEquals(probeableModels(rows).length, 2);
  assertEquals(probeableModels([]).length, 0);
});
