import { capLine, capRefusal, dailyCapOf, orderCost, spendBlocked, spendRefusal, spendState, DEFAULT_DAILY_CAP_CREDITS, PART_COST } from "./spend.ts";
import { buildDailyReport } from "./report.ts";
import type { DayBook } from "./daybook.ts";

/**
 * The cap exists so a company that sends on its own still stops. These tests
 * hold the two halves: the number (a day stops at the cap, not near it) and the
 * sentence (a stopped company says why, in the same words wherever it is read).
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const day: DayBook = {
  day: "2026-12-13",
  headline: "النهاردة مفيش شغل في الشركة.",
  counts: { orders: 0, done: 0, held: 0, running: 0, waiting: 0 },
  orders: [],
  idleDesks: [{ key: "sales", name: "المبيعات" }],
};

Deno.test("a company with no cap of its own gets the default, and its own number when it has one", () => {
  assert(dailyCapOf(null) === DEFAULT_DAILY_CAP_CREDITS, "a company with no record had no cap");
  assert(dailyCapOf({}) === DEFAULT_DAILY_CAP_CREDITS, "an unset cap fell through to no cap");
  assert(dailyCapOf({ dailyCap: 12 }) === 12, "the company's own cap was ignored");
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert(dailyCapOf({ dailyCap: bad }) === DEFAULT_DAILY_CAP_CREDITS, `a cap of ${bad} was accepted`);
  }
});

Deno.test("the day stops at the cap, not near it", () => {
  assert(!spendBlocked(spendState({ dailyCap: 10 }, 9)), "9 of 10 was treated as full");
  assert(spendBlocked(spendState({ dailyCap: 10 }, 10)), "10 of 10 was still allowed");
  assert(spendBlocked(spendState({ dailyCap: 10 }, 14)), "over the cap was still allowed");
  assert(!spendBlocked(spendState({ dailyCap: 10 }, -3)), "a negative spend blocked the day");
});

Deno.test("the refusal and the report line carry the same numbers", () => {
  const state = spendState({ dailyCap: 10 }, 11);
  assert(capRefusal(state).includes("11") && capRefusal(state).includes("10"), `refusal hides the numbers: ${capRefusal(state)}`);
  assert(capLine(state).includes("11") && capLine(state).includes("10"), `report line hides the numbers: ${capLine(state)}`);
});

Deno.test("the report says the company is stopped when the cap is used, and says nothing when it is not", () => {
  const capped = buildDailyReport(day, { spend: spendState({ dailyCap: 10 }, 10) });
  assert(capped.capped, "a capped day is not marked capped");
  assert(capped.text.includes("السقف"), `a capped day does not say why it stopped:\n${capped.text}`);

  const open = buildDailyReport(day, { spend: spendState({ dailyCap: 10 }, 4) });
  assert(!open.capped, "a day under the cap is marked capped");
  assert(!open.text.includes("السقف"), `a day under the cap mentions the cap:\n${open.text}`);

  const unknown = buildDailyReport(day);
  assert(!unknown.capped && !unknown.text.includes("السقف"), "a report with no spend figure invented a cap");
});

Deno.test("an order is priced the same way the queue prices it", () => {
  assert(orderCost(1) === PART_COST, "a one-department order is not one part");
  assert(orderCost(3) === 3 * PART_COST, "a three-department order is not three parts");
  assert(orderCost(0) === 0, "an order with no department costs something");
  assert(orderCost(-2) === 0 && orderCost(Number.NaN) === 0, "a nonsense department count costs something");
});

Deno.test("the refusal comes before the order, not after the spend", () => {
  const roomy = spendState({ dailyCap: 10 }, 4);
  assert(spendRefusal(roomy, orderCost(1)) === null, "an order the day can pay for was refused");

  const tight = spendState({ dailyCap: 10 }, 9);
  assert(spendRefusal(tight, orderCost(1)) !== null, "an order that would take the day past the cap was allowed");

  const full = spendState({ dailyCap: 10 }, 10);
  assert(spendRefusal(full, orderCost(1)) !== null, "a day at the cap still accepted work");
  // At the cap nothing new starts, even something that would cost nothing: the
  // sentence he gets is that the day's orders wait for tomorrow, and an order
  // that slipped in after it would make that sentence false.
  assert(spendRefusal(full, orderCost(0)) !== null, "an order was accepted on a day that is already at the cap");

  // With room left, an order that costs nothing is never refused for its price.
  assert(spendRefusal(spendState({ dailyCap: 10 }, 2), orderCost(0)) === null, "a task that costs nothing was refused");

  const exact = spendState({ dailyCap: 10 }, 8);
  assert(spendRefusal(exact, orderCost(1)) === null, "an order that lands exactly on the cap was refused");
});

Deno.test("the default daily cap is fifty credits, and the day stops there", () => {
  // The number is the one he agreed to spend in a day, so it is asserted as a number, not compared to
  // itself: a test that reads DEFAULT_DAILY_CAP_CREDITS on both sides passes at 5000 just as happily.
  // Review, 16 Dec.
  // Read through a widened local: compared against the literal, TypeScript narrows the constant and the
  // check turns into a compile error instead of an assertion, which is a weaker proof than a failing test.
  const cap: number = DEFAULT_DAILY_CAP_CREDITS;
  assert(cap === 50, `the default daily cap moved to ${cap}: 50 credits is the number he agreed to`);
  const noCap = spendState(null, 0);
  assert(noCap.cap === 50, `a company with no cap of its own runs on ${noCap.cap}, not 50`);
  assert(!spendBlocked(spendState(null, 49)), "49 of the default 50 was treated as full");
  assert(spendBlocked(spendState(null, 50)), "50 of the default 50 was still allowed");
  const refusal = capRefusal(spendState(null, 50));
  assert(refusal.includes("50"), `the refusal at the default cap does not say 50: ${refusal}`);
  assert(refusal.includes("سقف الصرف"), `the refusal does not name the cap: ${refusal}`);
});
