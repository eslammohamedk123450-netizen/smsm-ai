// Where the turn stands: what is done, what is open, and what is waiting on him.
//
// The loop already keeps a ledger of what ran and what it proved, but only for the turn it is in.
// After the turn ends, nothing in the loop lane can answer "did I finish that?" - so the answer has
// to come from the transcript, which is exactly how an agent ends up saying "آه صحيح، أنا نسيت".
//
// This module derives the state from two things: the turn (its organised tasks, its plan, its
// ledger) and the items carried in from earlier turns through an injected port. Two rules make it
// worth trusting:
//
//   1. `done` needs evidence. A task is only done when a ledger entry for one of its steps was
//      observed. A task the model talked about but nothing ran for stays open.
//   2. A carried item keeps its state until something this turn changes it. "Open" survives turns,
//      so an unfinished thing cannot quietly disappear because the conversation moved on.
//
// Reminders ride on the same state: a reminder is an open item with a due time, so a reminder that
// fires knows which item it is about instead of carrying a sentence with no anchor.

import type { LedgerEntry } from "./staged_loop.ts";
import type { Organised, Task } from "./organising.ts";
import type { PlannedStep } from "./planning.ts";

export type ItemState = "done" | "open" | "waiting_on_user" | "failed";

export interface StateItem {
  id: string;
  /** What finishing it means, in the person's words: this is what he recognises. */
  outcome: string;
  state: ItemState;
  /** The action that proves it, for a done item. Never invented. */
  evidence?: string;
  /** Why it is waiting, when it is: an approval, a missing answer, a missing channel. */
  waitingFor?: string;
  /** When a reminder should fire about it, ISO with an offset. */
  dueAt?: string;
  /** The turn that last changed this item. */
  at?: string;
}

export interface TaskState {
  items: StateItem[];
  /** The turn these items were last touched by. */
  at: string;
}

export interface TaskStatePort {
  read(userId: string): Promise<StateItem[]>;
  write(userId: string, items: StateItem[]): Promise<void>;
}

export interface StateInput {
  at: string;
  organised?: Organised;
  plan?: PlannedStep[];
  ledger: LedgerEntry[];
  /** Items from earlier turns. Whatever is not touched this turn keeps its state. */
  prior?: StateItem[];
  /** Set when the loop stopped for his approval, so the item is waiting, not open. */
  approvalWaiting?: { skill: string; words?: string };
  /** Set when the loop asked him a question instead of acting. */
  questionWaiting?: string;
}

export const STATE_LIMITS = {
  /** Items one user's state may carry before the oldest finished ones are dropped. */
  items: 40,
} as const;

/** What a task's state is, from what actually ran. Evidence decides, never the model's words. */
export function stateOfTask(task: Task, steps: PlannedStep[], ledger: LedgerEntry[]): StateItem {
  const item: StateItem = { id: task.id, outcome: task.outcome, state: "open" };

  if (steps.length === 0) return item;

  // A ledger entry is the proof: it is written from the skill's own result, never from the plan.
  const entries = steps
    .map((step) => ledger.find((entry) => entry.action === step.skill))
    .filter((entry): entry is LedgerEntry => Boolean(entry));

  const observed = entries.find((entry) => entry.status === "observed");
  if (observed) {
    return { ...item, state: "done", evidence: observed.action };
  }
  const failed = entries.find((entry) => entry.status === "failed");
  if (failed) {
    return { ...item, state: "failed", evidence: failed.words.slice(0, 200) };
  }
  return item;
}

/** The turn's state: its own tasks, then the carried items it did not touch. */
export function stateFrom(input: StateInput): TaskState {
  const items = new Map<string, StateItem>();
  for (const prior of input.prior ?? []) items.set(prior.id, { ...prior, at: prior.at });

  const steps = input.plan ?? [];
  for (const task of input.organised?.tasks ?? []) {
    if (task.owner === "user") {
      // His own part of the work is waiting on him by definition, and it is not the agent's to do.
      items.set(task.id, { id: task.id, outcome: task.outcome, state: "waiting_on_user", waitingFor: "his own step", at: input.at });
      continue;
    }
    const next = stateOfTask(task, steps.filter((step) => step.task === task.id), input.ledger);
    items.set(task.id, { ...next, at: input.at });
  }

  if (input.approvalWaiting) {
    const existing = [...items.values()].find((item) => item.state === "open");
    if (existing) {
      items.set(existing.id, {
        ...existing,
        state: "waiting_on_user",
        waitingFor: `approval: ${input.approvalWaiting.skill}`,
        at: input.at,
      });
    }
  }
  if (input.questionWaiting) {
    const existing = [...items.values()].find((item) => item.state === "open");
    if (existing) {
      items.set(existing.id, { ...existing, state: "waiting_on_user", waitingFor: "an answer", at: input.at });
    }
  }

  return { items: cap([...items.values()]), at: input.at };
}

/** Keep the state bounded: unfinished work first, then the most recent finished items. */
function cap(items: StateItem[]): StateItem[] {
  if (items.length <= STATE_LIMITS.items) return items;
  const open = items.filter((item) => item.state !== "done");
  const done = items.filter((item) => item.state === "done").slice(-Math.max(0, STATE_LIMITS.items - open.length));
  return [...open, ...done].slice(-STATE_LIMITS.items);
}

/** The block a report may be written from: what is done, what is open, what waits on him. */
export function stateBlock(state: TaskState): string {
  if (state.items.length === 0) return "(no task state: nothing was organised in this turn and nothing is carried in)";
  const group = (name: string, list: StateItem[]) =>
    list.length ? `${name}:\n${list.map((item) => `- ${item.id}: ${item.outcome}${item.evidence ? ` (${item.evidence})` : ""}${item.waitingFor ? ` — ${item.waitingFor}` : ""}`).join("\n")}` : "";
  return [
    group("Done, with evidence", state.items.filter((item) => item.state === "done")),
    group("Open", state.items.filter((item) => item.state === "open")),
    group("Waiting on him", state.items.filter((item) => item.state === "waiting_on_user")),
    group("Failed", state.items.filter((item) => item.state === "failed")),
  ].filter(Boolean).join("\n\n");
}

/** Completion words, the same family the loop already refuses to accept without evidence. */
const DONE_WORDS = /(?:خلص|خلصت|تم|تمّت|تمت|جهز|جهّز|جهزت|جاهز|كملت|كمّلت|انتهى|انتهيت|اتعمل|عملتها|done|finished|completed)/iu;

/**
 * Items the answer presents as finished that the state says are not. This is the guard the owner
 * asked for in both directions: it cannot claim work it did not do, and it cannot leave him to
 * notice that something is still open.
 */
export function completionClaims(answer: string, state: TaskState): StateItem[] {
  const text = String(answer ?? "");
  if (!DONE_WORDS.test(text)) return [];
  const unfinished = state.items.filter((item) => item.state !== "done");
  if (unfinished.length === 0) return [];

  // A blanket claim is the common case: "خلصت كل حاجة". A per-item claim needs the item's own
  // words near a completion word, so "تم إرسال الإيميل، والباقي لسه" is not a false positive.
  const blanket = /(?:كل\s+حاجة|كل\s+اللي|الحاجات\s+كلها|الشغل\s+كله|all\s+done|everything)/iu.test(text);
  return unfinished.filter((item) => {
    if (blanket) return true;
    const needle = item.outcome.trim().slice(0, 24);
    if (!needle) return false;
    const index = text.indexOf(needle);
    if (index < 0) return false;
    const window = text.slice(Math.max(0, index - 40), index + needle.length + 40);
    return DONE_WORDS.test(window) && !/(?:ما\s+اتعمل|لسه|لسة|باقي|مش\s+خلاص|not\s+yet)/iu.test(window);
  });
}

/** The correction a report gets when it claims more than the state supports. Built from state only. */
export function stateCorrection(items: StateItem[]): string {
  if (items.length === 0) return "";
  return [
    "معلش، مش كل حاجة خلصت. اللي لسه مفتوح:",
    ...items.map((item) => `- ${item.outcome}${item.waitingFor ? ` (${item.waitingFor})` : ""}`),
  ].join("\n");
}

/** A reminder is an open item with a due time: the reminder knows what it is about. */
export function reminderFor(item: StateItem): { at: string; about: string; id: string } | null {
  if (item.state !== "open" && item.state !== "waiting_on_user") return null;
  if (!item.dueAt) return null;
  return { at: item.dueAt, about: item.outcome, id: item.id };
}

/** The items a scheduler should wake for, soonest first. */
export function dueReminders(items: StateItem[], nowIso: string): Array<{ at: string; about: string; id: string }> {
  const now = Date.parse(nowIso);
  return items
    .map(reminderFor)
    .filter((reminder): reminder is { at: string; about: string; id: string } => Boolean(reminder))
    .filter((reminder) => {
      const at = Date.parse(reminder.at);
      return Number.isFinite(at) && Number.isFinite(now) && at <= now;
    })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
