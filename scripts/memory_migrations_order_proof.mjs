// Proves the two memory migrations in the order the deploy will run them, on one database, and then
// rolls both back in reverse order. The two proofs beside this one run each migration on its own;
// this one exists because a deploy applies them in sequence and nobody has watched that happen.
//
// PGlite is Postgres in WebAssembly, in this process, with no connection string and no project
// attached. Every table lives in memory and is gone when the process exits.
//
//   node scripts/memory_migrations_order_proof.mjs
//
// Exits non-zero if any check fails. It changes nothing outside this process.
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite/vector";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { factKey } from "../supabase/functions/_shared/account_memory.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KEY_MIGRATION = "supabase/migrations/20261215160000_memory_fact_key.sql";
const KEY_ROLLBACK = "supabase/rollbacks/20261215160000_memory_fact_key_rollback.sql";
const FILTER_MIGRATION = "supabase/migrations/20261215170000_memory_context_filter.sql";
const FILTER_ROLLBACK = "supabase/rollbacks/20261215170000_memory_context_filter_rollback.sql";

let failures = 0;
function check(name, condition, detail = "") {
  if (condition) console.log(`ok   ${name}`);
  else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const db = new PGlite({ extensions: { vector } });

await db.exec(`
  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
  create schema if not exists auth;
  create table if not exists auth.users (id uuid primary key);
  create extension if not exists vector;
`);

const initial = readFileSync(resolve(ROOT, "supabase/migrations/001_initial_schema.sql"), "utf8");
function createTableBlock(sql, name) {
  const match = sql.match(new RegExp(`CREATE TABLE ${name} \\([\\s\\S]*?\\n\\);`, "i"));
  if (!match) throw new Error(`could not read CREATE TABLE ${name} out of 001_initial_schema.sql`);
  return match[0];
}
await db.exec(createTableBlock(initial, "profiles"));
await db.exec(createTableBlock(initial, "admin_audit_logs"));
const changeAudit = readFileSync(resolve(ROOT, "supabase/migrations/043_admin_change_audit.sql"), "utf8");
for (const line of changeAudit.split("\n")) {
  if (/^alter table public\.admin_audit_logs add column/i.test(line.trim())) await db.exec(`${line.trim()}\n`);
}

await db.exec(`
  create table public.agent_memories (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    memory_key text,
    content text not null,
    kind text not null default 'note',
    title text,
    surface text,
    source_ref text,
    importance integer not null default 3,
    embedding public.vector,
    status text not null default 'active',
    scope text not null default 'person',
    feature text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint agent_memories_user_key_unique unique (user_id, memory_key),
    constraint agent_memories_key_check check (memory_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$')
  );
  create unique index agent_memories_user_key_uniq on public.agent_memories (user_id, memory_key);
  create table public.suly_work_log (
    id uuid primary key default gen_random_uuid(), project text, area text, title text, symptom text,
    cause text, fix text, rule text, state text, commit_ref text, deploy_slug text,
    deploy_version integer, hits integer, last_seen_at timestamptz, tags text[]
  );
  create table public.suly_work_state (
    project text, area text, current_state text, open_items jsonb, updated_at timestamptz
  );
  create table public.suly_company_memory (
    subject text, fact text, source text, importance integer, status text, updated_at timestamptz
  );
  create table public.suly_self_memory (
    aspect text, statement text, status text, updated_at timestamptz
  );
`);

const USER = "11111111-1111-4111-8111-111111111111";
const CONVO = "22222222-2222-4222-8222-222222222222";
const RAW_ID = "7c54dd38-288f-4844-a86c-6beed0742ed7";
const OLD_KEY = (content) => createHash("md5").update(content.trim().toLowerCase()).digest("hex");

// The store as it is tonight: two phrasings of one fact, a person fact, a request log, and the raw
// message stored as a person fact.
await db.query(
  `insert into public.agent_memories (id, user_id, memory_key, content, kind, scope, importance, source_ref, updated_at) values
     (gen_random_uuid(), $1, $4, 'بحب القهوة السادة', 'preference', 'person', 3, $2, now() - interval '2 day'),
     (gen_random_uuid(), $1, $5, 'أنا بحب القهوة السادة', 'preference', 'person', 3, $2, now()),
     (gen_random_uuid(), $1, $6, 'أنا ساكن في طنطا', 'fact', 'person', 4, $2, now() - interval '100 day'),
     (gen_random_uuid(), $1, $7, 'طلب منّي: اخر بريد من جميل', 'task', 'conversation', 3, $2, now() - interval '1 day'),
     ($3, $1, $8, 'انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده', 'fact', 'person', 4, $2, now() - interval '3 day')`,
  [
    USER, CONVO, RAW_ID,
    OLD_KEY("بحب القهوة السادة"), OLD_KEY("أنا بحب القهوة السادة"), OLD_KEY("أنا ساكن في طنطا"),
    OLD_KEY("طلب منّي: اخر بريد من جميل"), OLD_KEY("انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده"),
  ],
);

// The deploy order.
await db.exec(readFileSync(resolve(ROOT, KEY_MIGRATION), "utf8"));
await db.exec(readFileSync(resolve(ROOT, FILTER_MIGRATION), "utf8"));

const keys = await db.query(
  "select content, status, memory_key, loads_into_context from public.agent_memories order by created_at",
);
check(
  "after both migrations every active row is keyed by its signature",
  keys.rows.filter((r) => r.status === "active").every((r) => r.memory_key === factKey(r.content)),
  JSON.stringify(keys.rows.map((r) => [r.content, r.memory_key])),
);
check(
  "the two phrasings of the coffee fact are one active row",
  keys.rows.filter((r) => r.content.includes("القهوة") && r.status === "active").length === 1,
  JSON.stringify(keys.rows.filter((r) => r.content.includes("القهوة"))),
);
check(
  "the request log and the raw message are marked, the real facts are not",
  keys.rows.find((r) => r.content.startsWith("طلب منّي"))?.loads_into_context === false &&
    keys.rows.find((r) => r.content.startsWith("انا حدتلك"))?.loads_into_context === false &&
    keys.rows.find((r) => r.content === "أنا ساكن في طنطا")?.loads_into_context === true,
  JSON.stringify(keys.rows.map((r) => [r.content, r.loads_into_context])),
);

const block = JSON.parse(
  (await db.query("select public.suly_memory_context($1::uuid, null, 12, null, $2::uuid)::text as b", [USER, CONVO])).rows[0].b,
);
check(
  "the block carries neither the raw message nor the request log",
  !JSON.stringify(block).includes("انا حدتلك") && !JSON.stringify(block).includes("طلب منّي"),
  JSON.stringify(block.person) + JSON.stringify(block.conversation),
);
check(
  "the block carries the facts",
  JSON.stringify(block.person).includes("أنا ساكن في طنطا"),
  JSON.stringify(block.person),
);

let writeError = null;
try {
  await db.query(
    "select public.suly_memory_write($1, $2, 'preference', null, null, 'order-proof', 3, $3, null, 'person', null)",
    [USER, "أنا بحب القهوة السادة", factKey("أنا بحب القهوة السادة")],
  );
} catch (error) {
  writeError = String(error?.message ?? error);
}
check("the write path still upserts after both migrations", writeError === null, String(writeError));

// The rollback order: last applied, first rolled back.
await db.exec(readFileSync(resolve(ROOT, FILTER_ROLLBACK), "utf8"));
await db.exec(readFileSync(resolve(ROOT, KEY_ROLLBACK), "utf8"));

const after = await db.query("select content, status, memory_key from public.agent_memories order by created_at");
const seeded = after.rows.filter((r) => r.memory_key !== null && r.content !== "طلب منّي: اخر بريد من جميل");
check(
  "the rollbacks leave no row archived",
  after.rows.every((r) => r.status === "active"),
  JSON.stringify(after.rows.map((r) => [r.content, r.status])),
);
check(
  "the rollbacks restore the hashed keys",
  after.rows.every((r) => /^[a-f0-9]{32}$/.test(r.memory_key)),
  JSON.stringify(after.rows.map((r) => r.memory_key)),
);
const shape = await db.query(
  `select (select count(*)::int from pg_constraint where conname = 'agent_memories_user_key_unique') as constraint_back,
          (select count(*)::int from pg_indexes where indexname = 'agent_memories_user_key_uniq') as index_back,
          (select count(*)::int from pg_indexes where indexname = 'agent_memories_active_user_key_uniq') as partial_left,
          (select count(*)::int from information_schema.columns where table_name = 'agent_memories' and column_name = 'loads_into_context') as column_left,
          (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'suly_memory_fact_key') as function_left`,
);
check(
  "the schema is back to the shape it started in",
  shape.rows[0].constraint_back === 1 && shape.rows[0].index_back === 1 &&
    shape.rows[0].partial_left === 0 && shape.rows[0].column_left === 0 && shape.rows[0].function_left === 0,
  JSON.stringify(shape.rows),
);
const blockAfter = JSON.parse(
  (await db.query("select public.suly_memory_context($1::uuid, null, 12, null, $2::uuid)::text as b", [USER, CONVO])).rows[0].b,
);
check(
  "after both rollbacks the block carries the raw message again",
  JSON.stringify(blockAfter.person).includes("انا حدتلك"),
  JSON.stringify(blockAfter.person),
);

await db.close();

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
