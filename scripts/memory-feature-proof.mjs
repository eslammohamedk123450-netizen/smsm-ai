// Executes the memory migrations against a real Postgres engine in a throwaway database, so the
// feature tag can be proved without touching the project.
//
// PGlite is Postgres compiled to WebAssembly and run in this process: no server, no connection
// string, no hosted project and no user data. Every table lives in memory and disappears when the
// process exits. It is NOT the project's database and must never be pointed at one.
//
// What it proves, because reading the SQL cannot:
//   - the write path stores a feature and drops one that is not a slug;
//   - a read with no feature loads no tagged row, and a read in a feature loads that feature's
//     rows plus the untagged ones and nothing else;
//   - a feature's teardown deletes its rows and leaves the person rows standing.
//
//   npm install            # once, for @electric-sql/pglite
//   node scripts/memory-feature-proof.mjs
//
// Exits non-zero if any check fails. It changes nothing outside this process.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS = [
  "supabase/migrations/20261213020000_account_memory.sql",
  "supabase/migrations/20261213220000_memory_scopes.sql",
  "supabase/migrations/20261213233000_memory_person_match.sql",
  "supabase/migrations/20261214190000_memory_feature_scope.sql",
];

const db = new PGlite();
let failures = 0;

function check(name, condition, detail = "") {
  if (condition) {
    console.log(`ok   ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const sql = (file) => readFileSync(resolve(ROOT, file), "utf8");

// The pieces the project's own database supplies and a throwaway one does not: the auth schema the
// migrations reference, and the vector type the write path declares (null in every call here).
await db.exec(`
  create schema if not exists auth;
  -- The three roles the migrations revoke from and grant to. A throwaway engine has none of them.
  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
  -- Supabase's own bookkeeping table: the migrations record themselves in it, and one of them reads
  -- it. A throwaway engine has no such schema, so it is declared here as the empty ledger it is.
  create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (
    version text primary key,
    statements text[],
    name text
  );
  -- suly_user_facts is created outside the migration folder too; the memory migration copies its
  -- rows across, so the table has to exist with the columns it reads.
  create table if not exists public.suly_user_facts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    fact text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text);
  create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create domain public.vector as text;
  -- agent_memories predates the migration folder (008 alters it, nothing creates it), so the base
  -- table is declared here with the columns these migrations read and write.
  create table if not exists public.agent_memories (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    memory_key text not null,
    content text not null,
    kind text not null default 'note',
    title text,
    surface text,
    source_ref text,
    importance integer not null default 3,
    embedding public.vector,
    status text not null default 'active',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, memory_key)
  );
`);

for (const file of MIGRATIONS) {
  try {
    await db.exec(sql(file));
    console.log(`applied ${file.split("/").pop()}`);
  } catch (error) {
    console.error(`FAIL could not apply ${file}: ${error.message}`);
    failures += 1;
    // The migration opens a transaction; a failure leaves it aborted, and every later statement
    // would fail with 25P02 instead of its own reason.
    await db.exec("rollback").catch(() => undefined);
  }
}

if (failures > 0) {
  // The migration chain did not apply, so nothing below would mean anything. Say so once, plainly,
  // instead of drowning the reason in the engine's own noise.
  console.error("\nthe migrations did not apply to this engine, so no check was run");
  process.exit(1);
}

const one = async (query, params = []) => (await db.query(query, params)).rows;
const userId = "11111111-1111-4111-8111-111111111111";
await db.query("insert into auth.users (id, email) values ($1, $2)", [userId, "owner@example.test"]);

// One memory that belongs to the whole account, one in the company feature, one in invitations.
await db.query("select public.suly_memory_write($1, $2, 'fact', null, null, null, 4, 'person-key', null, 'person', null)", [
  userId,
  "بيحب القهوة الصبح من غير سكر",
]);
await db.query("select public.suly_memory_write($1, $2, 'fact', null, null, null, 4, 'company-key', null, 'person', 'company')", [
  userId,
  "الشركة اسمها نور وبتبيع منتجات غذائية",
]);
await db.query("select public.suly_memory_write($1, $2, 'fact', null, null, null, 4, 'invites-key', null, 'person', 'invites')", [
  userId,
  "بيوزع دعواته على أصحابه في الكلية",
]);

const rows = await one("select memory_key, feature from public.agent_memories where user_id = $1 order by memory_key", [userId]);
check("the write path stores the feature it was given", rows.find((row) => row.memory_key === "company-key")?.feature === "company", JSON.stringify(rows));
check("a memory with no feature stays untagged", rows.find((row) => row.memory_key === "person-key")?.feature === null);

await db.query("select public.suly_memory_write($1, $2, 'fact', null, null, null, 4, 'bad-key', null, 'person', 'Not A Slug')", [
  userId,
  "معلومة ملهاش عائلة",
]);
const bad = await one("select feature from public.agent_memories where user_id = $1 and memory_key = 'bad-key'", [userId]);
check("a feature name that is not a slug is dropped, not stored", bad[0]?.feature === null, JSON.stringify(bad));

const keys = async (feature) => {
  const result = await one("select public.suly_memory_context($1, $2, 20, $3) as ctx", [userId, "قهوة شركة دعوات", feature]);
  const ctx = result[0].ctx;
  return [...(ctx.person ?? []), ...(ctx.conversation ?? [])].map((row) => row.content);
};

const withoutFeature = await keys(null);
check(
  "a read with no feature loads no tagged row",
  withoutFeature.every((content) => !content.includes("نور") && !content.includes("دعواته")),
  JSON.stringify(withoutFeature),
);
check("a read with no feature still loads the untagged row", withoutFeature.some((content) => content.includes("القهوة")));

const inCompany = await keys("company");
check("a read in a feature loads that feature's rows", inCompany.some((content) => content.includes("نور")), JSON.stringify(inCompany));
check("a read in a feature does not load another feature's rows", inCompany.every((content) => !content.includes("دعواته")));
check("a read in a feature still loads the untagged row", inCompany.some((content) => content.includes("القهوة")));

// The shape the live proof takes: three turns on one account. Turn one is inside the company
// feature and writes a memory; turn two is in another feature and must not see it; turn three is
// back in the company feature and must.
await db.query("select public.suly_memory_write($1, $2, 'task', null, null, null, 3, 'turn-1', null, 'conversation', 'company')", [
  userId,
  "طلب منّي: اعمل شركة تسويق للملابس",
]);
const turnTwo = await keys("invites");
check(
  "turn 2, in another feature, does not see turn 1's memory",
  turnTwo.every((content) => !content.includes("اعمل شركة تسويق")),
  JSON.stringify(turnTwo),
);
const turnThree = await keys("company");
check(
  "turn 3, back in the first feature, sees turn 1's memory",
  turnThree.some((content) => content.includes("اعمل شركة تسويق")),
  JSON.stringify(turnThree),
);

// The teardown: a feature going away deletes its own rows and nothing else.
await db.query("delete from public.agent_memories where user_id = $1 and feature = $2", [userId, "company"]);
const after = await one("select memory_key, feature from public.agent_memories where user_id = $1 order by memory_key", [userId]);
check("deleting a feature deletes its rows", !after.some((row) => row.feature === "company"), JSON.stringify(after));
check("deleting a feature leaves the person rows standing", after.some((row) => row.memory_key === "person-key" && row.feature === null), JSON.stringify(after));
check("deleting a feature leaves another feature's rows standing", after.some((row) => row.feature === "invites"), JSON.stringify(after));

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nevery check passed");
