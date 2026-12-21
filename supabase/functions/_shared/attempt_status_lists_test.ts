// supabase/functions/_shared/attempt_status_lists_test.ts
//
// The column and the function that writes it disagreed before this: both tables' check constraints
// allowed `declined`, and `record_ai_model_attempt` raised «Invalid attempt status» for it - so a
// decline row was a call that always threw, under a `.catch(() => {})`.
//
// The same shape would have eaten `queued`: widening the column alone leaves the row rejected by the
// function, silently. This test holds the three lists to one another so they cannot drift again.

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const sql = await Deno.readTextFile(new URL("../../migrations/20261222013000_memory_write_queued_is_a_state.sql", import.meta.url));

function statuses(pattern: RegExp): string[] {
  const match = sql.match(pattern);
  check(match, `no status list matched ${pattern}`);
  return [...match![1].matchAll(/'([a-z_]+)'/g)].map((entry) => entry[1]).sort();
}

Deno.test("the column and the function accept the same statuses, and queued is one of them", () => {
  const column = statuses(/check \(attempt_status in \(([^)]*)\)\)/);
  const functionList = statuses(/if p_status not in \(([^)]*)\) then/);
  check(column.includes("queued"), `the column must accept queued: ${JSON.stringify(column)}`);
  check(functionList.includes("queued"), `the function must accept queued: ${JSON.stringify(functionList)}`);
  check(
    JSON.stringify(column) === JSON.stringify(functionList),
    `the column and the function disagree: ${JSON.stringify(column)} vs ${JSON.stringify(functionList)}`,
  );
  // The disagreement that was already here: `declined` in the column, absent from the function.
  check(functionList.includes("declined"), "the function must accept declined, or every decline row throws");
});

Deno.test("both attempt tables carry the same list", () => {
  const lists = [...sql.matchAll(/check \(attempt_status in \(([^)]*)\)\)/g)].map((match) =>
    [...match[1].matchAll(/'([a-z_]+)'/g)].map((entry) => entry[1]).sort().join(",")
  );
  check(lists.length === 2, `expected the two tables' constraints, found ${lists.length}`);
  check(lists[0] === lists[1], `the two tables disagree: ${JSON.stringify(lists)}`);
});

// The way back is part of the change, and it is read at the worst moment. Two things can go wrong in
// it that no one would notice until then: the door restored as something almost like the old one, and
// the steps in an order that aborts halfway. Both are checked here, against the migration that
// defined the function before this one.
const rollback = await Deno.readTextFile(
  new URL("../../rollbacks/20261222013000_memory_write_queued_is_a_state_rollback.sql", import.meta.url),
);
const before = await Deno.readTextFile(
  new URL("../../migrations/20261216203000_our_timeouts_are_not_the_models_failure.sql", import.meta.url),
);

function door(text: string): string {
  const start = text.indexOf("create or replace function public.record_ai_model_attempt(");
  check(start >= 0, "no record_ai_model_attempt in the file");
  const end = text.indexOf("$function$;", start) + "$function$;".length;
  return text.slice(start, end);
}

Deno.test("the rollback puts the door back verbatim, and nothing in it accepts queued", () => {
  check(door(rollback) === door(before), "the rollback's record_ai_model_attempt is not the pre-migration body");
  const lists = [...rollback.matchAll(/check \(attempt_status in \(([^)]*)\)\)/g)].map((match) =>
    [...match[1].matchAll(/'([a-z_]+)'/g)].map((entry) => entry[1]).sort()
  );
  check(lists.length === 2, `expected both restored constraints, found ${lists.length}`);
  for (const list of lists) check(!list.includes("queued"), `a restored list still accepts queued: ${JSON.stringify(list)}`);
  check(!door(rollback).includes("'queued'"), "the restored function still names queued");
});

Deno.test("the rollback refuses on rows, then restores the door, then the lists - and stops the worker first", () => {
  check(rollback.includes("begin;") && rollback.trimEnd().endsWith("commit;"), "the rollback is not one transaction");
  const rows = rollback.indexOf("do $rows$");
  const doorAt = rollback.indexOf("create or replace function public.record_ai_model_attempt(");
  const listsAt = rollback.indexOf("alter table public.ai_model_attempt_logs");
  const proof = rollback.indexOf("do $proof$");
  check(rows > 0, "no row guard: a queued row would abort the constraint and the rollback would half-apply");
  check(rows < doorAt, "the door is restored before the rows are checked");
  check(doorAt < listsAt, "the constraints come before the door");
  check(listsAt < proof, "the proof does not run last");
  // The row guard refuses, it does not rewrite: converting a queued row to error is a decision about
  // someone's memory and it is not taken by a rollback.
  const guard = rollback.slice(rows, doorAt);
  check(guard.includes("raise exception") && !/update\s+public\./i.test(guard), "the guard changes rows instead of refusing");
  // SQL cannot stop a deployed function, so the file has to say which one and in which order.
  check(rollback.includes("STEP 0") && rollback.includes("agent-task-worker"), "the rollback does not say the worker must stop first");
});
