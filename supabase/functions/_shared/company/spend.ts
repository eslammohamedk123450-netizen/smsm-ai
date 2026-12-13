/**
 * The daily spend cap: a company that runs on its own still stops.
 *
 * A schedule that sends by itself is only safe if it cannot spend without a
 * ceiling, so every send is measured against what the company has already spent
 * today and refused past the cap. The cap is in the same credit unit the task
 * budgets already use, so the number in the refusal is the number he can see on
 * the task rows.
 *
 * The sentence is the point as much as the number. A company that quietly stops
 * is worse than one that spends: he opens the day book, sees nothing happened,
 * and has no way to tell "nothing to do" from "the money ran out". So the
 * refusal and the report line are one string, written here.
 */

import type { Company } from "./types.ts";

/**
 * What a company may spend in a day before it stops, in credits.
 *
 * Deliberately modest: a cap that is too low is a sentence he can raise in one
 * word, and a cap that is too high is a night's spending he did not agree to.
 */
export const DEFAULT_DAILY_CAP_CREDITS = 50;

export type SpendState = { cap: number; spent: number };

/** The company's own cap when it has one, the default otherwise. */
export function dailyCapOf(company: Pick<Company, "dailyCap"> | null | undefined): number {
  const value = company?.dailyCap;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  return DEFAULT_DAILY_CAP_CREDITS;
}

export function spendState(company: Pick<Company, "dailyCap"> | null | undefined, spent: number): SpendState {
  const safeSpent = Number.isFinite(spent) && spent > 0 ? spent : 0;
  return { cap: dailyCapOf(company), spent: safeSpent };
}

/** True when the day's cap is used up: no new work starts until tomorrow. */
export function spendBlocked(state: SpendState): boolean {
  return state.spent >= state.cap;
}

/** Why a send was refused, in one sentence he can act on. */
export function capRefusal(state: SpendState): string {
  return `سقف الصرف النهاردة خلص: صرفت ${state.spent} من ${state.cap}. الأوامر الجديدة هتستنى لبكره، أو ارفع السقف.`;
}

/**
 * The line the report and the page carry when the day's spend reached the cap.
 *
 * It states the fact and stops there. Saying "the company is stopped" is only
 * true where a send is actually refused, and a report that claims it before the
 * refusal exists is the report lying in the one place he would trust it.
 */
export function capLine(state: SpendState): string {
  return `الصرف النهاردة وصل السقف (${state.spent} من ${state.cap}).`;
}

/**
 * What one department's part may spend, in the same credit unit as the cap.
 *
 * One number, used by the queue's budget and by the check below, so the price
 * the cap is measured against is the price the task row shows.
 */
export const PART_COST = 2;

/** What an order may spend before it starts: one part per department. */
export function orderCost(departmentCount: number): number {
  const count = Number.isFinite(departmentCount) && departmentCount > 0 ? Math.floor(departmentCount) : 0;
  return count * PART_COST;
}

/**
 * The refusal for an order that the day cannot pay for, or null when it fits.
 *
 * This is the cap doing its job rather than talking about it: the caller that
 * gets a sentence back here queues nothing and spends nothing. Two ways to be
 * over: the day is already at the cap, or this order would take it past the cap
 * before it even starts. An order that costs nothing (a task nobody owns, which
 * goes to the manager) is never refused.
 */
export function spendRefusal(state: SpendState, cost: number): string | null {
  if (spendBlocked(state)) return capRefusal(state);
  const price = Number.isFinite(cost) && cost > 0 ? cost : 0;
  if (price > 0 && state.spent + price > state.cap) return capRefusal(state);
  return null;
}
