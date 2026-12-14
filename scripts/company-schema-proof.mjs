// Executes the company migrations against a real Postgres engine in a throwaway
// database, so the schema can be proved without touching the project.
//
// PGlite is Postgres compiled to WebAssembly and run in this process: there is
// no server, no connection string, no hosted project and no user data. Every
// table it creates lives in memory and disappears when the process exits. It is
// NOT the project's database and must never be pointed at one.
//
// What it proves, because these are the things reading the SQL cannot:
//   - the migrations apply, apply again (they are idempotent), roll back in
//     reverse, and apply again on the cleaned database;
//   - a person holds two companies at once, and a duplicate name is refused;
//   - company_id is a uuid on every child table, with a cascade behind it, so
//     deleting one company takes its rows and leaves the other company's alone;
//   - a company's day is claimed once;
//   - a schedule cannot be stopped without a reason.
//
//   npm install            # once, for @electric-sql/pglite
//   node scripts/company-schema-proof.mjs
//
// Exits non-zero if any check fails. It changes nothing outside this process.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS = [
  "supabase/migrations/20261213040000_virtual_company.sql",
  "supabase/migrations/20261213070000_virtual_company_daybook.sql",
  "supabase/migrations/20261213090000_virtual_company_reports.sql",
  "supabase/migrations/20261213100000_virtual_company_schedules.sql",
  "supabase/migrations/20261214130000_virtual_company_order_thread.sql",
  "supabase/migrations/20261214140000_virtual_company_price_question_thread.sql",
];
const ROLLBACKS = [
  "supabase/rollbacks/20261214140000_virtual_company_price_question_thread_rollback.sql",
  "supabase/rollbacks/20261214130000_virtual_company_order_thread_rollback.sql",
  "supabase/rollbacks/20261213100000_virtual_company_schedules_rollback.sql",
  "supabase/rollbacks/20261213090000_virtual_company_reports_rollback.sql",
  "supabase/rollbacks/20261213070000_virtual_company_daybook_rollback.sql",
  "supabase/rollbacks/20261213040000_virtual_company_rollback.sql",
];

const db = new PGlite();
const problems = [];
function check(ok, label) {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) problems.push(label);
}

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
`);

for (const path of MIGRATIONS) {
  const sql = readFileSync(`${ROOT}/${path}`, "utf8");
  try {
    await db.exec(sql);
    check(true, `applied ${path.split("/").pop()}`);
  } catch (error) {
    check(false, `applied ${path.split("/").pop()}: ${error.message}`);
  }
}

// A second run has to be a no-op: the migrations land on a live project that
// other lanes are also migrating, and a rerun must not fail.
for (const path of MIGRATIONS) {
  const sql = readFileSync(`${ROOT}/${path}`, "utf8");
  try {
    await db.exec(sql);
    check(true, `re-applied ${path.split("/").pop()}`);
  } catch (error) {
    check(false, `re-applied ${path.split("/").pop()}: ${error.message}`);
  }
}

const one = async (sql, params = []) => (await db.query(sql, params)).rows;

// --- the shape the schema was fixed to hold -------------------------------
const columns = await one(`
  select table_name, column_name, data_type, is_nullable
  from information_schema.columns
  where table_schema = 'public'
    and table_name in ('companies','company_tasks','company_orders','company_assignments','company_reports','company_schedules')
  order by table_name, ordinal_position
`);
const col = (table, name) => columns.find((row) => row.table_name === table && row.column_name === name);
check(col("companies", "id")?.data_type === "uuid", "companies.id is a uuid");
check(col("companies", "user_id")?.data_type === "uuid", "companies.user_id is a uuid owner column");
check(col("companies", "name")?.is_nullable === "NO", "companies.name is required for the switcher");
check(col("companies", "roster")?.data_type === "jsonb", "companies.roster holds the company");
for (const table of ["company_tasks", "company_orders", "company_assignments", "company_reports", "company_schedules"]) {
  check(col(table, "company_id")?.data_type === "uuid", `${table}.company_id is a uuid`);
}

const pkey = await one(`
  select a.attname as column_name
  from pg_constraint c
  join unnest(c.conkey) as k(attnum) on true
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
  where c.conrelid = 'public.companies'::regclass and c.contype = 'p'
`);
check(pkey.length === 1 && pkey[0].column_name === "id", "companies is keyed by its own id, not by user_id");

const fks = await one(`
  select conrelid::regclass::text as child, confrelid::regclass::text as parent, confdeltype
  from pg_constraint
  where contype = 'f' and confrelid = 'public.companies'::regclass
  order by child
`);
for (const table of ["company_tasks", "company_orders", "company_assignments", "company_reports", "company_schedules"]) {
  const fk = fks.find((row) => row.child.replace(/^public\./, "") === table);
  check(!!fk && fk.confdeltype === "c", `${table}.company_id references companies(id) on delete cascade`);
}

const indexes = await one(`select indexname from pg_indexes where schemaname = 'public'`);
const hasIndex = (name) => indexes.some((row) => row.indexname === name);
check(hasIndex("companies_owner_updated_idx"), "an index on (user_id, updated_at) for the switcher");
check(hasIndex("company_tasks_company_created_idx"), "an index on (company_id, created_at) for a company's tasks");
check(hasIndex("company_schedules_due_idx"), "an index on what is due on a tick");

// --- the property: two companies stay apart, and a company takes its rows --
const [userA, userB] = (await one(`insert into auth.users (email) values ('a@example.test'), ('b@example.test') returning id`)).map((row) => row.id);
const [companyA, companyB] = (await one(
  `insert into companies (user_id, name, field, roster) values ($1,'بيت القهوة','كافيه',$2), ($1,'استوديو نور','تصميم','{}') returning id`,
  // A real company row carries its roster, and the roster names the manager: the
  // backfill reads that name to strip it from a note that repeats it.
  [userA, JSON.stringify({ manager: { name: "ماهر" } })],
)).map((row) => row.id);
check(companyA !== companyB, "one person holds two companies at once");

let duplicateName = "";
try {
  await db.query(`insert into companies (user_id, name, field, roster) values ($1,'بيت القهوة','كافيه','{}')`, [userA]);
} catch (error) {
  duplicateName = error.message;
}
check(/companies_owner_name_unique/.test(duplicateName), "the same name twice is refused, so the switcher stays readable");

await db.query(
  `insert into company_tasks (id, user_id, company_id, objective, status, route, result)
   values ('task_a',$1,$2,'خطة تسويق','done','{}','{"budget":{"spent":2}}'), ('task_b',$1,$3,'لوجو','done','{}','{"budget":{"spent":4}}')`,
  [userA, companyA, companyB],
);
await db.query(
  `insert into company_orders (id, company_id, user_id, day, objective, manager_note, status)
   values ('task_a',$1,$3,'2026-12-13','خطة تسويق','ماهر','done'), ('task_b',$2,$3,'2026-12-13','لوجو','ماهر','done')`,
  [companyA, companyB, userA],
);
await db.query(
  `insert into company_assignments (id, order_id, company_id, user_id, day, department_key, department_name, agent_name, brief, did, status)
   values ('task_a:marketing','task_a',$1,$3,'2026-12-13','marketing','التسويق','نور','بريف','شغل','done'),
          ('task_b:design','task_b',$2,$3,'2026-12-13','design','التصميم','سلمى','بريف','شغل','done')`,
  [companyA, companyB, userA],
);
// The manager's thread on the order: stored as jsonb, read back as the same
// conversation, and still null on an order that never had one.
await db.query(
  `update company_orders set thread = $1::jsonb where id = 'task_a'`,
  [JSON.stringify({ messages: [{ role: "manager", text: "قولّي السعر", at: "2026-12-13T20:00:00Z" }], awaiting: true, cleared: false, revision: 1 })],
);
const threadRow = await db.query(`select thread->'messages'->0->>'text' as said, thread->>'awaiting' as awaiting, thread is null as empty from company_orders order by id`);
check(threadRow.rows[0].said === "قولّي السعر" && threadRow.rows[0].awaiting === "true", "the order keeps the manager's thread");
check(threadRow.rows[1].empty === true, "an order with no conversation carries a null thread, not an invented one");

// An order written before threads existed: the price question sits in the
// manager note with the manager's name repeated, and there is no thread. The
// backfill has to turn it into the same shape as every other question.
await db.query(
  `insert into company_orders (id, company_id, user_id, day, objective, manager_note, status)
   values ('task_old',$1,$2,'2026-12-13','اعمل حملة للقميص','ماهر: ماهر واقف على حملة القميص: السعر النهائي كام بالجنيه؟','held')`,
  [companyA, userA],
);
await db.exec(readFileSync(`${ROOT}/supabase/migrations/20261214140000_virtual_company_price_question_thread.sql`, "utf8"));
const backfilled = await db.query(`select thread->'messages'->0->>'text' as said, thread->>'awaiting' as awaiting, thread->>'cleared' as cleared from company_orders where id = 'task_old'`);
check(backfilled.rows[0].awaiting === "true" && backfilled.rows[0].cleared === "false", "an old price question became a thread he can answer");
check(backfilled.rows[0].said === "واقف على حملة القميص: السعر النهائي كام بالجنيه؟", `the backfilled question repeats the manager's name: ${backfilled.rows[0].said}`);
await db.exec(readFileSync(`${ROOT}/supabase/migrations/20261214140000_virtual_company_price_question_thread.sql`, "utf8"));
const twice = await db.query(`select count(*)::int as n from company_orders where id = 'task_old' and thread->>'awaiting' = 'true'`);
check(twice.rows[0].n === 1, "running the backfill twice changed the row again");

await db.query(
  `insert into company_reports (company_id, user_id, day) values ($1,$2,'2026-12-13')`,
  [companyA, userA],
);
let secondClaim = "";
try {
  await db.query(`insert into company_reports (company_id, user_id, day) values ($1,$2,'2026-12-13')`, [companyA, userA]);
} catch (error) {
  secondClaim = error.message;
}
check(/company_reports_company_day_unique/.test(secondClaim), "a company's day is claimed once");

const aTasks = await one(`select id from company_tasks where company_id = $1 order by id`, [companyA]);
check(aTasks.length === 1 && aTasks[0].id === "task_a", "a company's tasks are only its own");

let stoppedSilently = "";
try {
  await db.query(`insert into company_schedules (company_id, user_id, objective, at_time, status) values ($1,$2,'تقرير','20:00','stopped')`, [companyA, userA]);
} catch (error) {
  stoppedSilently = error.message;
}
check(/company_schedules_stop_reason_check/.test(stoppedSilently), "a stopped schedule cannot be silent about why");

let blankReason = "";
try {
  await db.query(`insert into company_schedules (company_id, user_id, objective, at_time, status, stopped_reason) values ($1,$2,'تقرير','20:00','stopped','   ')`, [companyA, userA]);
} catch (error) {
  blankReason = error.message;
}
check(/company_schedules_stop_reason_check/.test(blankReason), "a reason of spaces is not a reason");

const stopped = await one(
  `insert into company_schedules (company_id, user_id, objective, at_time, status, stopped_reason, stopped_at)
   values ($1,$2,'تقرير','20:00','stopped','وقف لأن السقف خلص', now()) returning id, stopped_reason`,
  [companyA, userA],
);
check(stopped.length === 1 && stopped[0].stopped_reason.length > 0, "a stopped schedule carries its reason");

let duplicateSchedule = "";
try {
  await db.query(`insert into company_schedules (company_id, user_id, objective, at_time) values ($1,$2,'تقرير','20:00')`, [companyA, userA]);
} catch (error) {
  duplicateSchedule = error.message;
}
check(/company_schedules_company_slot_uidx/.test(duplicateSchedule), "saving the same schedule twice is one schedule");

// Deleting a company takes everything it owned, and nothing of the other one.
await db.query(`delete from companies where id = $1`, [companyA]);
const left = await one(`
  select
    (select count(*) from company_tasks where company_id = $1) as tasks,
    (select count(*) from company_orders where company_id = $1) as orders,
    (select count(*) from company_assignments where company_id = $1) as assignments,
    (select count(*) from company_reports where company_id = $1) as reports,
    (select count(*) from company_schedules where company_id = $1) as schedules,
    (select count(*) from company_tasks where company_id = $2) as other_tasks
`, [companyA, companyB]);
const row = left[0];
check(
  ["tasks", "orders", "assignments", "reports", "schedules"].every((key) => Number(row[key]) === 0),
  `deleting a company takes its rows with it (${JSON.stringify(row)})`,
);
check(Number(row.other_tasks) === 1, "deleting one company leaves the other company's tasks alone");

// --- the rollbacks -------------------------------------------------------
for (const path of ROLLBACKS) {
  const sql = readFileSync(`${ROOT}/${path}`, "utf8");
  try {
    await db.exec(sql);
    check(true, `rolled back ${path.split("/").pop()}`);
  } catch (error) {
    check(false, `rolled back ${path.split("/").pop()}: ${error.message}`);
  }
}
const remaining = await one(`
  select table_name from information_schema.tables
  where table_schema = 'public' and table_name like 'compan%'
`);
check(remaining.length === 0, `the rollbacks leave no company table behind (${remaining.map((r) => r.table_name).join(",")})`);

// And the forward migrations run again on a database the rollbacks cleaned.
for (const path of MIGRATIONS) {
  try {
    await db.exec(readFileSync(`${ROOT}/${path}`, "utf8"));
    check(true, `re-applied after rollback: ${path.split("/").pop()}`);
  } catch (error) {
    check(false, `re-applied after rollback: ${path.split("/").pop()}: ${error.message}`);
  }
}

console.log(problems.length ? `\n${problems.length} problem(s)` : "\nall schema checks passed");
process.exit(problems.length ? 1 : 0);
