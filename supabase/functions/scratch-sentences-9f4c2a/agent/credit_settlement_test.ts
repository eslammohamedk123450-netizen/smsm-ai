import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { settleCreditHold, type CreditSettlementRpcResult } from "./credit_settlement.ts";

const ok = (charged: number, actual = charged): CreditSettlementRpcResult => ({
  data: { success: true, charged, actual_cost: actual },
  error: null,
});

const failed = (message = "connection reset"): CreditSettlementRpcResult => ({
  data: null,
  error: { message },
});

const refused = (reason: string): CreditSettlementRpcResult => ({ data: { success: false, error: reason }, error: null });

function recorder() {
  const calls: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  return {
    calls,
    events,
    rpc: (args: Record<string, unknown>) => {
      calls.push(args);
      return Promise.resolve(ok(Number(args.p_actual_cost)));
    },
    log: (event: Record<string, unknown>) => { events.push(event); },
    sleep: () => Promise.resolve(),
  };
}

Deno.test("a settlement that works settles at the turn's real cost and is not retried", async () => {
  const r = recorder();
  const settlement = await settleCreditHold({
    rpc: r.rpc, userId: "u1", taskId: "t1", actualCost: 12, inputTokens: 100, outputTokens: 40,
    modelId: 7, source: "chat", log: r.log, sleep: r.sleep,
  });

  assertEquals(settlement.settled, true);
  assertEquals(settlement.reconciled, false);
  assertEquals(settlement.charged, 12);
  assertEquals(settlement.actual, 12);
  assertEquals(settlement.payload, { success: true, charged: 12, actual_cost: 12 });
  assertEquals(r.calls.length, 1);
  assertEquals(r.calls[0].p_actual_cost, 12);
  assertEquals(r.calls[0].p_source, "chat");
  assertEquals(r.events.length, 0);
});

Deno.test("a transient write failure is retried and still settles", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  let attempt = 0;
  const settlement = await settleCreditHold({
    rpc: (args) => {
      calls.push(args);
      attempt += 1;
      return Promise.resolve(attempt === 1 ? failed() : ok(9));
    },
    userId: "u1", taskId: "t1", actualCost: 9, inputTokens: 10, outputTokens: 5,
    modelId: null, source: "chat", log: (event) => { events.push(event); }, sleep: () => Promise.resolve(),
  });

  assertEquals(settlement.settled, true);
  assertEquals(settlement.charged, 9);
  assertEquals(calls.length, 2);
  assertEquals(events.map((event) => event.event), ["credit_hold_settle_failed"]);
});

Deno.test("a hold that cannot take its cost is released at zero instead of being left open", async () => {
  // Row 42: the turn completed, so the hold must stop holding credits even when the real cost
  // cannot be recorded. Left open, the person's balance stays wrong for up to half an hour.
  const calls: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const settlement = await settleCreditHold({
    rpc: (args) => {
      calls.push(args);
      return Promise.resolve(args.p_actual_cost === 0 ? ok(0) : failed("deadlock detected"));
    },
    userId: "u1", taskId: "t1", actualCost: 20, inputTokens: 400, outputTokens: 200,
    modelId: 3, source: "chat", log: (event) => { events.push(event); }, sleep: () => Promise.resolve(),
  });

  assertEquals(settlement.settled, false);
  assertEquals(settlement.reconciled, true);
  assertEquals(settlement.charged, 0);
  assertEquals(calls.length, 4, "expected three attempts at the cost and one release");
  assertEquals(calls.slice(0, 3).map((call) => call.p_actual_cost), [20, 20, 20]);
  assertEquals(calls[3].p_actual_cost, 0);
  assertEquals(calls[3].p_source, "chat_released");
  assertEquals(events.map((event) => event.event), [
    "credit_hold_settle_failed",
    "credit_hold_settle_failed",
    "credit_hold_settle_failed",
    "credit_hold_released_unsettled",
  ]);
  assertEquals(events[3].requested_cost, 20);
});

Deno.test("a hold that cannot even be released is reported as still open", async () => {
  const events: Array<Record<string, unknown>> = [];
  const settlement = await settleCreditHold({
    rpc: () => Promise.resolve(failed("database is unreachable")),
    userId: "u1", taskId: "t1", actualCost: 5, inputTokens: 0, outputTokens: 0,
    modelId: null, source: "agent", log: (event) => { events.push(event); }, sleep: () => Promise.resolve(),
  });

  assertEquals(settlement, { settled: false, reconciled: false, missing: false, charged: null, actual: null });
  assertEquals(events[events.length - 1].event, "credit_hold_still_open");
});

Deno.test("a turn that never took a hold is not retried and changes nothing", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const settlement = await settleCreditHold({
    rpc: (args) => {
      calls.push(args);
      return Promise.resolve(refused("hold_not_found"));
    },
    userId: "u1", taskId: "t1", actualCost: 4, inputTokens: 0, outputTokens: 0,
    modelId: null, source: "chat", sleep: () => Promise.resolve(),
  });

  assertEquals(settlement, { settled: false, reconciled: true, missing: true, charged: null, actual: null });
  assertEquals(calls.length, 1, "a missing hold must not be retried");
});

Deno.test("a settlement call that throws is a failed attempt, not a failed turn", async () => {
  let attempt = 0;
  const settlement = await settleCreditHold({
    rpc: () => {
      attempt += 1;
      if (attempt === 1) throw new Error("fetch failed");
      return Promise.resolve(ok(3));
    },
    userId: "u1", taskId: "t1", actualCost: 3, inputTokens: 1, outputTokens: 1,
    modelId: null, source: "chat", sleep: () => Promise.resolve(),
  });

  assertEquals(settlement.settled, true);
  assertEquals(settlement.charged, 3);
  assertEquals(attempt, 2);
});
