/**
 * The migration will be applied to a live project that already holds his data,
 * on a night when several lanes are landing at once. These checks read the SQL
 * itself, so the things that make that safe are asserted rather than trusted:
 * every statement is guarded, nothing existing is altered, nothing is written
 * to a row, and the status constraint lists exactly the statuses the TypeScript
 * type allows.
 *
 * Run with read access:
 *   deno test --allow-read supabase/functions/_shared/company/
 */

const MIGRATION = new URL("../../../migrations/20261213040000_virtual_company.sql", import.meta.url);
const ROLLBACK = new URL("../../../migrations/20261213040000_virtual_company_rollback.sql", import.meta.url);
const TYPES = new URL("./types.ts", import.meta.url);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const sql = await Deno.readTextFile(MIGRATION);
const rollback = await Deno.readTextFile(ROLLBACK);
const types = await Deno.readTextFile(TYPES);

function statements(source: string): string[] {
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"));
}

Deno.test("the migration only creates, and every create is guarded", () => {
  for (const line of statements(sql)) {
    const lower = line.toLowerCase();
    assert(!lower.startsWith("drop table"), `the forward migration drops a table: ${line}`);
    assert(!lower.startsWith("truncate"), `the forward migration truncates: ${line}`);
    assert(!lower.startsWith("update "), `the forward migration updates rows: ${line}`);
    assert(!lower.startsWith("insert "), `the forward migration inserts rows: ${line}`);
    assert(!lower.startsWith("delete "), `the forward migration deletes rows: ${line}`);
    if (lower.startsWith("create table")) assert(lower.includes("if not exists"), `unguarded create table: ${line}`);
    if (lower.startsWith("create index")) assert(lower.includes("if not exists"), `unguarded create index: ${line}`);
  }
});

Deno.test("it alters no table it did not create", () => {
  const altered = [...sql.matchAll(/alter table public\.([a-z_]+)/g)].map((match) => match[1]);
  for (const table of new Set(altered)) {
    assert(table === "company_rosters" || table === "company_tasks", `the migration alters ${table}, which it does not own`);
  }
});

Deno.test("every policy is dropped before it is created, so a rerun is clean", () => {
  const created = [...sql.matchAll(/create policy ([a-z_]+)/g)].map((match) => match[1]);
  const dropped = [...sql.matchAll(/drop policy if exists ([a-z_]+)/g)].map((match) => match[1]);
  assert(created.length >= 2, "no policies created");
  for (const policy of created) {
    assert(dropped.includes(policy), `policy ${policy} is created without a guarded drop, so a rerun fails`);
  }
});

Deno.test("row level security is on for both tables", () => {
  for (const table of ["company_rosters", "company_tasks"]) {
    assert(
      new RegExp(`alter table public\\.${table} enable row level security`).test(sql),
      `${table} has no RLS`,
    );
  }
});

Deno.test("the status constraint lists exactly the statuses the type allows", () => {
  const union = types.match(/export type CompanyTaskStatus =([^;]+);/)?.[1] ?? "";
  const inType = [...union.matchAll(/"([a-z]+)"/g)].map((match) => match[1]).sort();
  const inSql = [...(sql.match(/check \(status in \(([^)]+)\)\)/)?.[1] ?? "").matchAll(/'([a-z]+)'/g)]
    .map((match) => match[1])
    .sort();
  assert(inType.length >= 4, "could not read the status union from types.ts");
  assert(
    inSql.join(",") === inType.join(","),
    `the migration allows [${inSql.join(", ")}] and the code allows [${inType.join(", ")}]`,
  );
});

Deno.test("the rollback drops only the company's own tables", () => {
  const drops = [...rollback.matchAll(/drop table if exists public\.([a-z_]+)/g)].map((match) => match[1]);
  assert(drops.length === 2, `the rollback drops ${drops.length} tables`);
  for (const table of drops) {
    assert(table === "company_rosters" || table === "company_tasks", `the rollback drops ${table}`);
  }
});
