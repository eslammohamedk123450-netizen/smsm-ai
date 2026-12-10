// Tests for the one ordered list. They pin the two things that would go wrong quietly:
// the order not being his order, and the December 16 switch needing a person.
import { activeOrder, orderedIdentifiers, type OrderRow } from "./model_order.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const SWITCH = "2026-12-16T00:00:00+02:00";

const rows: OrderRow[] = [
  { job: "*", orderPosition: 1, modelIdentifier: "deepseek-v4.1-flash:free", enabled: true, activeFrom: "2026-12-10T00:00:00+02:00", activeUntil: SWITCH },
  { job: "*", orderPosition: 2, modelIdentifier: "mimo-v2.6-flash:free", enabled: true, activeFrom: "2026-12-10T00:00:00+02:00", activeUntil: SWITCH },
  { job: "*", orderPosition: 1, modelIdentifier: "suly-nova-1.0", enabled: true, activeFrom: SWITCH, activeUntil: null },
  { job: "*", orderPosition: 2, modelIdentifier: "deepseek-v4.1-flash:free", enabled: true, activeFrom: SWITCH, activeUntil: null },
  { job: "*", orderPosition: 3, modelIdentifier: "minimax-m4", enabled: false, activeFrom: SWITCH, activeUntil: null },
  { job: "*", orderPosition: 4, modelIdentifier: "mimo-v2.6-flash:free", enabled: true, activeFrom: SWITCH, activeUntil: null },
];

Deno.test("before December 16 the free models carry general traffic", () => {
  const order = orderedIdentifiers(rows, "chat", new Date("2026-12-15T23:59:00+02:00"));
  assert(order[0] === "deepseek-v4.1-flash:free", "the free model leads before the switch");
  assert(!order.includes("suly-nova-1.0"), "the gateway is not in the order before the switch");
});

Deno.test("at December 16 midnight his order takes over with nobody doing anything", () => {
  const order = orderedIdentifiers(rows, "chat", new Date(SWITCH));
  assert(order[0] === "suly-nova-1.0", "Nova is first on the day");
  assert(order[1] === "deepseek-v4.1-flash:free", "DeepSeek Flash is second");
});

Deno.test("a slot switched off is skipped, so MiniMax does not bill anyone by itself", () => {
  const order = orderedIdentifiers(rows, "chat", new Date("2026-12-20T12:00:00+02:00"));
  assert(!order.includes("minimax-m4"), "the paid slot is not used while it is switched off");
  assert(order[2] === "mimo-v2.6-flash:free", "the free fallback is next in line, and no position is renumbered");
});

Deno.test("every service reads the same list, and a job-specific row still wins its slot", () => {
  const at = new Date("2026-12-20T12:00:00+02:00");
  const chat = orderedIdentifiers(rows, "chat", at);
  const worker = orderedIdentifiers(rows, "worker", at);
  assert(chat.join(",") === worker.join(","), "no lane keeps its own copy of the order");

  const withOverride: OrderRow[] = [
    ...rows,
    { job: "worker", orderPosition: 2, modelIdentifier: "gpt-oss-120b", enabled: true, activeFrom: SWITCH, activeUntil: null },
  ];
  const workerOverride = orderedIdentifiers(withOverride, "worker", at);
  const chatUnchanged = orderedIdentifiers(withOverride, "chat", at);
  assert(workerOverride[1] === "gpt-oss-120b", "the job-specific row takes its own slot");
  assert(chatUnchanged[1] === "deepseek-v4.1-flash:free", "and does not touch any other job");
});

Deno.test("a position holds one model, never two", () => {
  const order = activeOrder(rows, "chat", new Date("2026-12-20T12:00:00+02:00"));
  const positions = order.map((row) => row.orderPosition);
  assert(new Set(positions).size === positions.length, "one model per position");
});
