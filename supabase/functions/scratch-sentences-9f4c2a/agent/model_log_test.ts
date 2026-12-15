import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildModelLogRows, servingRow } from "./model_log.ts";

const gemini = { modelId: 3, modelIdentifier: "gemini-3.5-flash-lite", providerType: "gemini" };

Deno.test("a served turn writes exactly one row, and it is the serving model", () => {
  const rows = buildModelLogRows({
    route: "chat",
    attempts: [],
    winner: { ...gemini, durationMs: 1234 },
  });
  assertEquals(rows.length, 1);
  assertEquals(rows[0].attemptStatus, "success");
  assertEquals(rows[0].attemptNo, 1);
  assertEquals(rows[0].modelIdentifier, "gemini-3.5-flash-lite");
  assertEquals(rows[0].durationMs, 1234);
  assertEquals(servingRow(rows)?.modelId, 3);
});

Deno.test("a fallback writes both: the model that failed and the one that answered", () => {
  const rows = buildModelLogRows({
    route: "free_race",
    attempts: [{ ...gemini, durationMs: 800, errorCode: "quota_exhausted" }],
    winner: { modelId: 8, modelIdentifier: "suly-nova-1.0", providerType: "suly_gateway", durationMs: 2600 },
  });
  assertEquals(rows.length, 2);
  assertEquals(rows[0].attemptStatus, "error");
  assertEquals(rows[0].errorCode, "quota_exhausted");
  assertEquals(rows[0].attemptNo, 1);
  assertEquals(rows[1].attemptStatus, "success");
  assertEquals(rows[1].attemptNo, 2);
  assertEquals(rows[1].modelIdentifier, "suly-nova-1.0");
});

Deno.test("several failures keep their order and every one is recorded", () => {
  const rows = buildModelLogRows({
    route: "chat",
    attempts: [
      { ...gemini, durationMs: 10, errorCode: "key_refused" },
      { modelId: 4, modelIdentifier: "gemini-3.5-pro", providerType: "gemini", durationMs: 20, errorCode: "empty_response" },
    ],
    winner: { modelId: 8, modelIdentifier: "suly-nova-1.0", providerType: "suly_gateway", durationMs: 30 },
  });
  assertEquals(rows.map((row) => row.attemptNo), [1, 2, 3]);
  assertEquals(rows.map((row) => row.attemptStatus), ["error", "error", "success"]);
  assertEquals(rows[1].errorCode, "empty_response");
});

Deno.test("a turn that never answered has failure rows and no serving row", () => {
  const rows = buildModelLogRows({
    route: "chat",
    attempts: [{ ...gemini, durationMs: 5, errorCode: "model_no_response" }],
    winner: null,
  });
  assertEquals(rows.length, 1);
  assertEquals(servingRow(rows), null);
  assertEquals(rows[0].errorCode, "model_no_response");
});

Deno.test("a failed attempt with no stated reason still says it failed", () => {
  const rows = buildModelLogRows({
    route: "chat",
    attempts: [{ ...gemini, durationMs: 5 }],
    winner: null,
  });
  assertEquals(rows[0].errorCode, "attempt_failed");
});

Deno.test("the route is carried on every row, and a missing route is chat", () => {
  const rows = buildModelLogRows({
    route: "  ",
    attempts: [{ ...gemini, durationMs: 1, errorCode: "x" }],
    winner: { ...gemini, durationMs: 2 },
  });
  assertEquals(rows.every((row) => row.route === "chat"), true);
});
