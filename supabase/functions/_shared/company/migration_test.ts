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

const MIGRATIONS = [
  {
    name: "the company tables",
    sql: new URL("../../../migrations/20261213040000_virtual_company.sql", import.meta.url),
    rollback: new URL("../../../rollbacks/20261213040000_virtual_company_rollback.sql", import.meta.url),
    owns: ["companies", "company_tasks"],
    typeFile: new URL("./types.ts", import.meta.url),
    typeName: "CompanyTaskStatus",
    constraint: "company_tasks_status_check",
  },
  {
    name: "the day book",
    sql: new URL("../../../migrations/20261213070000_virtual_company_daybook.sql", import.meta.url),
    rollback: new URL("../../../rollbacks/20261213070000_virtual_company_daybook_rollback.sql", import.meta.url),
    owns: ["company_orders", "company_assignments"],
    typeFile: new URL("./daybook.ts", import.meta.url),
    typeName: "OrderStatus",
    constraint: "company_orders_status_check",
  },
];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const loaded = await Promise.all(MIGRATIONS.map(async (migration) => ({
  ...migration,
  sql: await Deno.readTextFile(migration.sql),
  rollbackSql: await Deno.readTextFile(migration.rollback),
  typeSource: await Deno.readTextFile(migration.typeFile),
})));

function statements(source: string): string[] {
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"));
}

for (const migration of loaded) {
Deno.test(`${migration.name}: only creates, and every create is guarded`, () => {
  for (const line of statements(migration.sql)) {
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

Deno.test(`${migration.name}: alters no table it did not create`, () => {
  const altered = [...migration.sql.matchAll(/alter table public\.([a-z_]+)/g)].map((match) => match[1]);
  for (const table of new Set(altered)) {
    assert(migration.owns.includes(table), `the migration alters ${table}, which it does not own`);
  }
});

Deno.test(`${migration.name}: every policy is dropped before it is created`, () => {
  const created = [...migration.sql.matchAll(/create policy ([a-z_]+)/g)].map((match) => match[1]);
  const dropped = [...migration.sql.matchAll(/drop policy if exists ([a-z_]+)/g)].map((match) => match[1]);
  assert(created.length >= 2, "no policies created");
  for (const policy of created) {
    assert(dropped.includes(policy), `policy ${policy} is created without a guarded drop, so a rerun fails`);
  }
});

Deno.test(`${migration.name}: row level security is on for every table it creates`, () => {
  for (const table of migration.owns) {
    assert(
      new RegExp(`alter table public\\.${table} enable row level security`).test(migration.sql),
      `${table} has no RLS`,
    );
  }
});

Deno.test(`${migration.name}: the order status constraint matches the type`, () => {
  const union = migration.typeSource.match(new RegExp(`export type ${migration.typeName} =([^;]+);`))?.[1] ?? "";
  const inType = [...union.matchAll(/"([a-z]+)"/g)].map((match) => match[1]).sort();
  const constraint = new RegExp(`${migration.constraint}[\\s\\S]*?check \\(status in \\(([^)]+)\\)\\)`)
    .exec(migration.sql)?.[1] ?? "";
  const inSql = [...constraint.matchAll(/'([a-z]+)'/g)].map((match) => match[1]).sort();
  assert(inType.length >= 4, `could not read ${migration.typeName} from its type file`);
  assert(
    inSql.join(",") === inType.join(","),
    `the migration allows [${inSql.join(", ")}] and the code allows [${inType.join(", ")}]`,
  );
});

Deno.test(`${migration.name}: the rollback drops only its own tables`, () => {
  const drops = [...migration.rollbackSql.matchAll(/drop table if exists public\.([a-z_]+)/g)].map((match) => match[1]);
  assert(drops.length === migration.owns.length, `the rollback drops ${drops.length} tables`);
  for (const table of drops) {
    assert(migration.owns.includes(table), `the rollback drops ${table}`);
  }
});
}

// The reports migration has no status column, so it is held to the same rules
// here rather than through the status-union loop above.
const reportsSql = await Deno.readTextFile(new URL("../../../migrations/20261213090000_virtual_company_reports.sql", import.meta.url));
const reportsRollback = await Deno.readTextFile(new URL("../../../rollbacks/20261213090000_virtual_company_reports_rollback.sql", import.meta.url));

Deno.test("the reports migration only creates, and every create is guarded", () => {
  for (const line of statements(reportsSql)) {
    const lower = line.toLowerCase();
    for (const forbidden of ["drop table", "truncate", "update ", "insert ", "delete "]) {
      assert(!lower.startsWith(forbidden), `the forward migration runs ${forbidden}: ${line}`);
    }
    if (lower.startsWith("create table")) assert(lower.includes("if not exists"), `unguarded create table: ${line}`);
    if (lower.startsWith("create index")) assert(lower.includes("if not exists"), `unguarded create index: ${line}`);
  }
  // A column add is usually written on the line after "alter table", so it is
  // checked across the whole file rather than line by line.
  const unguarded = [...reportsSql.matchAll(/add column\s+(?!if not exists)/gi)];
  assert(unguarded.length === 0, `${unguarded.length} column add(s) would fail on a second run`);
});

Deno.test("the reports migration keeps one claim per company per day", () => {
  assert(
    /constraint company_reports_company_day_unique unique \(company_id, day\)/.test(reportsSql),
    "nothing stops a second report for the same company and day",
  );
  assert(/alter table public\.company_reports enable row level security/.test(reportsSql), "company_reports has no RLS");
});

Deno.test("the reports rollback drops only what that migration created", () => {
  const drops = [...reportsRollback.matchAll(/drop table if exists public\.([a-z_]+)/g)].map((match) => match[1]);
  assert(drops.length === 1 && drops[0] === "company_reports", `the rollback drops ${drops.join(", ")}`);
  assert(/drop column if exists review_codes/.test(reportsRollback), "the rollback leaves the column behind");
});


// --- the key the schema was fixed at ---------------------------------------
// The first version keyed the company on user_id, which holds exactly one
// company per person. He asked for more than one, so these read the SQL and
// assert the shape that makes a second company possible rather than a duplicate
// key: a company with its own id, an owner column, and every child row keyed on
// that id with a cascade behind it.
const companiesSql = await Deno.readTextFile(
  new URL("../../../migrations/20261213040000_virtual_company.sql", import.meta.url),
);
const daybookSql = await Deno.readTextFile(
  new URL("../../../migrations/20261213070000_virtual_company_daybook.sql", import.meta.url),
);

Deno.test("a person's companies are keyed by their own id, not by the owner", () => {
  assert(/create table if not exists public\.companies \(\s*\n\s*id uuid primary key default gen_random_uuid\(\)/.test(companiesSql),
    "companies has no uuid id of its own, so a second company is a duplicate key");
  assert(/user_id uuid not null references auth\.users\(id\) on delete cascade/.test(companiesSql),
    "user_id is not the owner column");
  assert(!/user_id uuid primary key/.test(companiesSql), "user_id is still the primary key, so one person holds one company");
  assert(/\n\s*name text not null,/.test(companiesSql), "there is no name for the switcher");
  assert(/create index if not exists companies_owner_updated_idx\s*\n\s*on public\.companies \(user_id, updated_at desc\)/.test(companiesSql),
    "the switcher has no index on (user_id, updated_at)");
  assert(/unique \(user_id, name\)/.test(companiesSql), "one person can save two companies with the same name");
});

Deno.test("a task's company is a uuid that follows the company row", () => {
  assert(/company_id uuid not null references public\.companies\(id\) on delete cascade/.test(companiesSql),
    "company_tasks.company_id is not a uuid reference to companies(id) with a cascade");
  assert(/create index if not exists company_tasks_company_created_idx\s*\n\s*on public\.company_tasks \(company_id, created_at desc\)/.test(companiesSql),
    "a company's tasks have no index on (company_id, created_at)");
  for (const [name, sql] of [["the day book", daybookSql], ["the reports", reportsSql]] as Array<[string, string]>) {
    assert(/company_id uuid not null references public\.companies\(id\) on delete cascade/.test(sql),
      `${name} keys on a company id that is not a uuid reference with a cascade`);
    assert(!/company_id text/.test(sql), `${name} still holds a company id as text`);
  }
  assert(/constraint company_reports_company_day_unique unique \(company_id, day\)/.test(reportsSql),
    "the day's claim is not keyed on the company row");
});

// --- the company's clock ---------------------------------------------------
const schedulesSql = await Deno.readTextFile(
  new URL("../../../migrations/20261213100000_virtual_company_schedules.sql", import.meta.url),
);
const schedulesRollback = await Deno.readTextFile(
  new URL("../../../rollbacks/20261213100000_virtual_company_schedules_rollback.sql", import.meta.url),
);

Deno.test("the schedules migration only creates, and every create is guarded", () => {
  for (const line of statements(schedulesSql)) {
    const lower = line.toLowerCase();
    for (const forbidden of ["drop table", "truncate", "update ", "insert ", "delete "]) {
      assert(!lower.startsWith(forbidden), `the forward migration runs ${forbidden}: ${line}`);
    }
    if (lower.startsWith("create table")) assert(lower.includes("if not exists"), `unguarded create table: ${line}`);
    if (lower.startsWith("create index") || lower.startsWith("create unique index")) {
      assert(lower.includes("if not exists"), `unguarded create index: ${line}`);
    }
  }
  assert(/alter table public\.company_schedules enable row level security/.test(schedulesSql), "company_schedules has no RLS");
  assert(/drop policy if exists company_schedules_owner_select on public\.company_schedules/.test(schedulesSql),
    "the policy is created without a guarded drop, so a rerun fails");
});

Deno.test("a stopped schedule cannot be stopped silently", () => {
  assert(
    /check \(status <> 'stopped' or \(stopped_reason is not null and char_length\(btrim\(stopped_reason\)\) > 0\)\)/.test(schedulesSql),
    "the table lets a schedule be stopped with no reason",
  );
});

Deno.test("the schedule status constraint matches the type", async () => {
  const source = await Deno.readTextFile(new URL("./schedules.ts", import.meta.url));
  const union = source.match(/export type ScheduleStatus =([^;]+);/)?.[1] ?? "";
  const inType = [...union.matchAll(/"([a-z]+)"/g)].map((match) => match[1]).sort();
  const constraint = /company_schedules_status_check check \(status in \(([^)]+)\)\)/.exec(schedulesSql)?.[1] ?? "";
  const inSql = [...constraint.matchAll(/'([a-z]+)'/g)].map((match) => match[1]).sort();
  assert(inType.length === 2, "could not read ScheduleStatus from its type file");
  assert(inSql.join(",") === inType.join(","), `the migration allows [${inSql.join(", ")}] and the code allows [${inType.join(", ")}]`);
});

Deno.test("one schedule per company per time per objective, and the rollback owns only its table", () => {
  assert(/create unique index if not exists company_schedules_company_slot_uidx/.test(schedulesSql),
    "saving the same schedule twice would create two that fire together");
  const drops = [...schedulesRollback.matchAll(/drop table if exists public\.([a-z_]+)/g)].map((match) => match[1]);
  assert(drops.length === 1 && drops[0] === "company_schedules", `the rollback drops ${drops.join(", ")}`);
});

Deno.test("no rollback file sits in the migrations folder, where a runner would apply it", async () => {
  const dir = new URL("../../../migrations/", import.meta.url);
  for await (const entry of Deno.readDir(dir)) {
    assert(!entry.name.includes("rollback"), `${entry.name} is a rollback sitting where migrations are applied`);
  }
});
