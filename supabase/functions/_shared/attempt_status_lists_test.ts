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
