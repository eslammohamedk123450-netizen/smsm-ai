// supabase/functions/ai-router/agent/task_state_test.ts
//
// The done/open distinction, held to state rather than to words. No model, no store, no network.
// Each case was run before its rule existed and failed for the reason its title names.

import {
  completionClaims,
  dueReminders,
  reminderFor,
  stateBlock,
  stateCorrection,
  stateFrom,
  stateOfTask,
  STATE_LIMITS,
  type StateItem,
} from "./task_state.ts";
import type { Organised, Task } from "./organising.ts";
import type { PlannedStep } from "./planning.ts";
import type { LedgerEntry } from "./staged_loop.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const AT = "2026-12-09T21:39:00+02:00";

const task = (id: string, outcome: string, owner: "agent" | "user" = "agent"): Task => ({ id, outcome, needs: [], owner });
const organised = (tasks: Task[]): Organised => ({ tasks, order: tasks.map((t) => t.id), ready: tasks.filter((t) => t.owner === "agent").map((t) => t.id) });
const step = (taskId: string, skill: string): PlannedStep => ({ task: taskId, skill, input: {}, why: "خطوة" });
const entry = (action: string, status: "observed" | "failed", words = "تم"): LedgerEntry => ({
  step: 0,
  action,
  status,
  evidence: ["content"],
  words,
  files: [],
  refs: [],
  ms: 5,
});

Deno.test("a task whose step was observed is done, with the action that proves it", () => {
  const item = stateOfTask(task("t1", "ملخص الاجتماع"), [step("t1", "writing.proofread")], [entry("writing.proofread", "observed")]);
  check(item.state === "done", item.state);
  check(item.evidence === "writing.proofread", String(item.evidence));
});

Deno.test("a task planned but never run is open, whatever the model said about it", () => {
  const item = stateOfTask(task("t1", "ملخص الاجتماع"), [step("t1", "writing.proofread")], []);
  check(item.state === "open", item.state);
  check(item.evidence === undefined, "an open task carried evidence");
});

Deno.test("a task whose step failed is failed, in the tool's own words", () => {
  const item = stateOfTask(task("t1", "ملخص الاجتماع"), [step("t1", "writing.proofread")], [entry("writing.proofread", "failed", "الخدمة رفضت الطلب")]);
  check(item.state === "failed", item.state);
  check(item.evidence === "الخدمة رفضت الطلب", String(item.evidence));
});

Deno.test("a task with no planned step is open, not done and not dropped", () => {
  const item = stateOfTask(task("t1", "إرسال الملخص"), [], []);
  check(item.state === "open", item.state);
});

Deno.test("what was open in an earlier turn is still open when this turn did not touch it", () => {
  const prior: StateItem[] = [{ id: "t9", outcome: "مراجعة العقد", state: "open", at: "2026-12-08T10:00:00+02:00" }];
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "ملخص الاجتماع")]),
    plan: [step("t1", "writing.proofread")],
    ledger: [entry("writing.proofread", "observed")],
    prior,
  });
  const carried = state.items.find((item) => item.id === "t9");
  check(carried?.state === "open", JSON.stringify(carried));
  check(state.items.find((item) => item.id === "t1")?.state === "done", "this turn's work was not marked done");
});

Deno.test("a turn that stopped for approval is waiting on him, not open", () => {
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "إرسال الملخص")]),
    plan: [step("t1", "gmail.send")],
    ledger: [],
    approvalWaiting: { skill: "gmail.send" },
  });
  const item = state.items[0];
  check(item.state === "waiting_on_user", item.state);
  check(String(item.waitingFor).includes("gmail.send"), String(item.waitingFor));
});

Deno.test("his own part of the work waits on him, and is never the agent's to finish", () => {
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "تحديد الموعد", "user")]),
    plan: [],
    ledger: [],
  });
  check(state.items[0].state === "waiting_on_user", state.items[0].state);
});

Deno.test("the block a report reads names each group", () => {
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "ملخص"), task("t2", "إرسال"), task("t3", "مراجعة", "user")]),
    plan: [step("t1", "writing.proofread"), step("t2", "gmail.send")],
    ledger: [entry("writing.proofread", "observed")],
  });
  const block = stateBlock(state);
  check(block.includes("Done, with evidence") && block.includes("t1"), block);
  check(block.includes("Open") && block.includes("t2"), block);
  check(block.includes("Waiting on him") && block.includes("t3"), block);
});

Deno.test("an answer that claims everything is done while something is open is caught", () => {
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "ملخص"), task("t2", "إرسال")]),
    plan: [step("t1", "writing.proofread"), step("t2", "gmail.send")],
    ledger: [entry("writing.proofread", "observed")],
  });
  const claims = completionClaims("خلصت كل حاجة، الإيميل اتبعت.", state);
  check(claims.length === 1 && claims[0].id === "t2", JSON.stringify(claims));

  const correction = stateCorrection(claims);
  check(correction.includes("مش كل حاجة خلصت"), correction);
  check(correction.includes("إرسال"), correction);
});

Deno.test("a per-item claim needs that item's own words next to a completion word", () => {
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "ملخص الاجتماع"), task("t2", "إرسال الإيميل")]),
    plan: [step("t1", "writing.proofread"), step("t2", "gmail.send")],
    ledger: [entry("writing.proofread", "observed")],
  });
  // He is told what finished and what did not: no false positive.
  const honest = completionClaims("تم ملخص الاجتماع. إرسال الإيميل لسه.", state);
  check(honest.length === 0, JSON.stringify(honest));
  // A claim on the open item itself is caught.
  const falseClaim = completionClaims("تم إرسال الإيميل خلاص.", state);
  check(falseClaim.length === 1 && falseClaim[0].id === "t2", JSON.stringify(falseClaim));
});

Deno.test("a finished turn with everything done has nothing to correct", () => {
  const state = stateFrom({
    at: AT,
    organised: organised([task("t1", "ملخص")]),
    plan: [step("t1", "writing.proofread")],
    ledger: [entry("writing.proofread", "observed")],
  });
  check(completionClaims("خلصت الملخص.", state).length === 0, "a finished turn was flagged");
});

Deno.test("a reminder is an open item with a due time, and knows what it is about", () => {
  const open: StateItem = { id: "t1", outcome: "أكلم المحاسب", state: "open", dueAt: "2026-12-09T20:00:00+02:00", at: AT };
  const done: StateItem = { ...open, state: "done" };
  check(reminderFor(open)?.about === "أكلم المحاسب", "the reminder lost its subject");
  check(reminderFor(done) === null, "a finished item still had a reminder");
  check(reminderFor({ ...open, dueAt: undefined }) === null, "an item with no due time became a reminder");
});

Deno.test("only due reminders come back, soonest first", () => {
  const items: StateItem[] = [
    { id: "late", outcome: "متأخر", state: "open", dueAt: "2026-12-09T18:00:00+02:00", at: AT },
    { id: "soon", outcome: "قريب", state: "open", dueAt: "2026-12-09T21:00:00+02:00", at: AT },
    { id: "later", outcome: "بعدين", state: "open", dueAt: "2026-12-10T09:00:00+02:00", at: AT },
  ];
  const due = dueReminders(items, AT);
  check(due.map((reminder) => reminder.id).join(",") === "late,soon", due.map((r) => r.id).join(","));
});

Deno.test("the state stays bounded without dropping unfinished work", () => {
  const prior: StateItem[] = Array.from({ length: STATE_LIMITS.items }, (_, index) => ({
    id: `d${index}`,
    outcome: `منتهي ${index}`,
    state: "done" as const,
    at: AT,
  }));
  prior.push({ id: "open-1", outcome: "لسه مفتوح", state: "open", at: AT });
  const state = stateFrom({ at: AT, ledger: [], prior });
  check(state.items.length <= STATE_LIMITS.items, `${state.items.length}`);
  check(state.items.some((item) => item.id === "open-1"), "the cap dropped unfinished work");
});
