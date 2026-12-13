import { capLine, capRefusal, dailyCapOf, spendBlocked, spendState, DEFAULT_DAILY_CAP_CREDITS } from "./spend.ts";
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
