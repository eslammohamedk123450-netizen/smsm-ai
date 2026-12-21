import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { firstKeyedModel } from "./model_lanes.ts";

const lane = [
  { id: 32, model: "gpt-6-luna", apiKey: null },
  { id: 20, model: "deepseek-v4-flash", apiKey: "k" },
  { id: 3, model: "gemini-3.5-flash-lite", apiKey: "k2" },
];

Deno.test("an unkeyed first model is skipped, not the end of the path", () => {
  assertEquals(firstKeyedModel(lane)?.model, "deepseek-v4-flash");
});

Deno.test("a lane where every model is unkeyed picks nothing, so the decline can name the lane", () => {
  assertEquals(firstKeyedModel([{ apiKey: null }, { apiKey: "" }]), null);
  assertEquals(firstKeyedModel([]), null);
  assertEquals(firstKeyedModel(null), null);
});

Deno.test("the first model with a key is the one taken, in the lane's own order", () => {
  assertEquals(firstKeyedModel([{ apiKey: "a" }, { apiKey: "b" }])?.apiKey, "a");
});

Deno.test("the direct path uses this selector, not the first row", async () => {
  const source = await Deno.readTextFile(new URL("../telegram-webhook/minimal_chat.ts", import.meta.url));
  assertEquals(source.includes("const first = firstKeyedModel(chatLane);"), true, "the fast path is back to reading the first row");
  assertEquals(source.includes("const first = chatLane[0];"), false, "the first row is the selection again");
});
