// Proves the fact-key migration against a real Postgres engine in a throwaway database, so the SQL
// is executed instead of read. PGlite is Postgres compiled to WebAssembly and run in this process:
// no server, no connection string, no hosted project and no user data. Every table lives in memory
// and disappears when the process exits. It is NOT the project's database and must never be pointed
// at one.
//
// The tables it runs against are the project's own: profiles and admin_audit_logs are read out of
// supabase/migrations/001_initial_schema.sql and executed verbatim, so admin_id is uuid not null
// referencing profiles(id) and target_id is uuid, exactly as in the store. agent_memories is declared
// from the columns the repo's migrations and readers use, with the constraint name the store reports
// (agent_memories_user_id_memory_key_key). pgvector is loaded, so the write path's embedding
// parameter is the real type.
//
// What it proves, because reading the SQL cannot:
//   - the function returns the same string the TypeScript factKey returns, for the same sentences;
//   - it works under a C ctype, where [[:alnum:]] does not match Arabic letters - the reason the
//     punctuation is an explicit list instead of a character class;
//   - two phrasings of one fact collapse onto one row, and the newer one wins;
//   - the key carries no scope and no kind: the same words written as a note and as a fact are one
//     row, and a person row wins over a conversation row with the same words;
//   - the archived rows are named in public.memory_rekey_archive, and admin_audit_logs is not written
//     at all - an insert there without a real administrator raises 23502, which is why the first cut
//     never named the set;
//   - the partial unique index refuses a second active row with the same key, and allows an archived
//     row to hold it;
//   - the write path's upsert infers the partial index (no 42P10) and merges onto the active row;
//   - the rollback restores every recorded row and the previous key scheme.
//
//   node --experimental-transform-types scripts/memory_fact_key_proof.mjs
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
const MIGRATION = "supabase/migrations/20261215160000_memory_fact_key.sql";
const ROLLBACK = "supabase/rollbacks/20261215160000_memory_fact_key_rollback.sql";

let failures = 0;
function check(name, condition, detail = "") {
  if (condition) console.log(`ok   ${name}`);
  else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const db = new PGlite({ extensions: { vector } });

// The roles the migration revokes from and grants to. A throwaway engine has none of them.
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

// admin_audit_logs, verbatim from 001_initial_schema.sql:90-98, and the profiles table it references
// (001_initial_schema.sql:8-19). Only auth.users is stubbed: profiles references it and this harness
// has no auth schema of its own.
const initial = readFileSync(resolve(ROOT, "supabase/migrations/001_initial_schema.sql"), "utf8");
function createTableBlock(sql, name) {
  const match = sql.match(new RegExp(`CREATE TABLE ${name} \\([\\s\\S]*?\\n\\);`, "i"));
  if (!match) throw new Error(`could not read CREATE TABLE ${name} out of 001_initial_schema.sql`);
  return match[0];
}
await db.exec(createTableBlock(initial, "profiles"));
await db.exec(createTableBlock(initial, "admin_audit_logs"));

// 043_admin_change_audit.sql adds the columns the current table carries.
const changeAudit = readFileSync(resolve(ROOT, "supabase/migrations/043_admin_change_audit.sql"), "utf8");
for (const line of changeAudit.split("\n")) {
  if (/^alter table public\.admin_audit_logs add column/i.test(line.trim())) await db.exec(`${line.trim()}\n`);
}

// agent_memories as the store has it: the columns the migrations add and the readers use, the
// constraint name the store reports, and the vector embedding column.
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
  -- The live table carries both: the constraint above and this separate index, neither partial.
  create unique index agent_memories_user_key_uniq on public.agent_memories (user_id, memory_key);
`);

const auditColumns = await db.query(
  `select column_name, data_type, is_nullable from information_schema.columns
   where table_schema = 'public' and table_name = 'admin_audit_logs'
   order by ordinal_position`,
);
const adminId = auditColumns.rows.find((row) => row.column_name === "admin_id");
const targetId = auditColumns.rows.find((row) => row.column_name === "target_id");
check(
  "the harness runs against the real admin_audit_logs: admin_id uuid not null",
  adminId?.data_type === "uuid" && adminId?.is_nullable === "NO",
  JSON.stringify(adminId),
);
check(
  "the harness runs against the real admin_audit_logs: target_id uuid",
  targetId?.data_type === "uuid",
  JSON.stringify(targetId),
);

const USER = "11111111-1111-4111-8111-111111111111";
const WRITER = "22222222-2222-4222-8222-222222222222";
const OLD_KEY = (content) => createHash("md5").update(content.trim().toLowerCase()).digest("hex");

// The store as it was before this migration: keyed by a hash of the exact text.
await db.query(
  `insert into public.agent_memories (user_id, memory_key, content, kind, scope, updated_at) values
     ($1, $2, 'بحب القهوة السادة', 'preference', 'person', now() - interval '2 days'),
     ($1, $3, 'أنا بحب القهوة السادة', 'preference', 'person', now()),
     ($1, $4, 'أنا ساكن في طنطا', 'fact', 'person', now() - interval '100 days'),
     ($1, $5, 'ساكن في طنطا.', 'task', 'conversation', now())`,
  [
    USER,
    OLD_KEY("بحب القهوة السادة"),
    OLD_KEY("أنا بحب القهوة السادة"),
    OLD_KEY("أنا ساكن في طنطا"),
    OLD_KEY("ساكن في طنطا."),
  ],
);

const before = await db.query("select count(*)::int as n from public.agent_memories");
check("the store starts with four rows", before.rows[0].n === 4, JSON.stringify(before.rows));

// The live CHECK refuses the new key outright: no colon, no Arabic letter. Proving that here is the
// reason the migration has to replace the check rather than assume it passes.
let oldCheckRefused = false;
try {
  await db.query(
    `insert into public.agent_memories (user_id, memory_key, content, kind, scope)
     values ($1, 'fact:ساكن-طنطا', 'أنا ساكن في طنطا', 'fact', 'person')`,
    [USER],
  );
} catch (error) {
  oldCheckRefused = /agent_memories_key_check|check constraint/i.test(String(error?.message ?? ""));
}
check("the live key CHECK refuses «fact:ساكن-طنطا» before the migration", oldCheckRefused);

// The migration, executed as written.
await db.exec(readFileSync(resolve(ROOT, MIGRATION), "utf8"));

const ctype = await db.query(
  "select datcollate, datctype from pg_database where datname = current_database()",
);
console.log(`     (this engine's collation is ${JSON.stringify(ctype.rows[0])})`);

// 1. the SQL and the TypeScript agree, sentence by sentence
const sentences = [
  "بحب القهوة السادة",
  "أنا بحب القهوة السادة",
  "مش بحب القهوة السادة",
  "بحب القهوة باللبن",
  "مش بحب القهوة باللبن",
  "أنا ساكن في طنطا",
];
for (const sentence of sentences) {
  const sql = await db.query("select public.suly_memory_fact_key($1) as k", [sentence]);
  check(
    `SQL and TypeScript agree on «${sentence}»`,
    sql.rows[0].k === factKey(sentence),
    `sql=${sql.rows[0].k} ts=${factKey(sentence)}`,
  );
}

// 2. an Arabic sentence is not stripped to nothing under this engine's ctype
const arabic = await db.query("select public.suly_memory_fact_key('أنا ساكن في طنطا') as k");
check(
  "an Arabic sentence keeps its words under this ctype",
  arabic.rows[0].k !== "fact:",
  arabic.rows[0].k,
);

// 3. the key carries no scope and no kind
const noScope = await db.query(
  "select public.suly_memory_fact_key('ساكن في طنطا.') as a, public.suly_memory_fact_key('أنا ساكن في طنطا') as b",
);
check(
  "the key is the signature alone, with no scope or kind in front of it",
  noScope.rows[0].a === noScope.rows[0].b && noScope.rows[0].a === "fact:ساكن-طنطا",
  JSON.stringify(noScope.rows[0]),
);

// 4. the two coffee phrasings collapsed, the newer kept its key, and the older was archived not deleted
const rows = await db.query(
  "select content, status, scope, kind, memory_key from public.agent_memories order by updated_at",
);
const coffee = rows.rows.filter((row) => row.content.includes("القهوة"));
check(
  "the two coffee phrasings are one active row",
  coffee.filter((r) => r.status === "active").length === 1,
  JSON.stringify(coffee),
);
check(
  "the newer phrasing is the one that stayed active",
  coffee.find((r) => r.status === "active")?.content === "أنا بحب القهوة السادة",
  JSON.stringify(coffee),
);
check("nothing was deleted", rows.rows.length === 4, `${rows.rows.length} rows`);

// 5. one fact is one row whatever the classifier calls it: the person fact survives, the conversation
//    row with the same words is archived - and it was the newer of the two.
const tanta = rows.rows.filter((row) => row.content.includes("طنطا"));
check(
  "a person row and a conversation row with one fact are one active row",
  tanta.filter((r) => r.status === "active").length === 1,
  JSON.stringify(tanta),
);
check(
  "the person fact is the one that stayed active, though the chat row was newer",
  tanta.find((r) => r.status === "active")?.scope === "person",
  JSON.stringify(tanta),
);
check(
  "both rows now hold the same key",
  tanta.every((r) => r.memory_key === "fact:ساكن-طنطا"),
  JSON.stringify(tanta.map((r) => r.memory_key)),
);

// 6. the archive set is named by this change, in its own table
const named = await db.query(
  "select memory_id, previous_key, new_key, previous_status, new_status from public.memory_rekey_archive where migration = '20261215160000'",
);
check("every row the migration moved is named", named.rows.length === 4, JSON.stringify(named.rows));
check(
  "the archive names the two rows it archived",
  named.rows.filter((r) => r.new_status === "archived").length === 2,
  JSON.stringify(named.rows),
);
const previousKeys = await db.query(
  `select m.content, a.previous_key
   from public.memory_rekey_archive a
   join public.agent_memories m on m.id = a.memory_id
   where a.migration = '20261215160000'`,
);
check(
  "the archive keeps the key each row had before",
  previousKeys.rows.length === 4 &&
    previousKeys.rows.every((r) => r.previous_key === OLD_KEY(r.content)),
  JSON.stringify(previousKeys.rows),
);

// 7. admin_audit_logs is not written at all, and could not have been
const audit = await db.query("select count(*)::int as n from public.admin_audit_logs");
check("admin_audit_logs is untouched by the migration", audit.rows[0].n === 0, JSON.stringify(audit.rows));
let auditInsertFailed = false;
try {
  await db.query(
    `insert into public.admin_audit_logs (action, target_table, target_id, old_value, new_value)
     values ('memory_rekey_archive', 'agent_memories', gen_random_uuid(), '{}'::jsonb, '{}'::jsonb)`,
  );
} catch (error) {
  auditInsertFailed = /admin_id|null value/i.test(String(error?.message ?? ""));
}
check(
  "an audit row with no administrator is refused (23502), which is why the first cut named nothing",
  auditInsertFailed,
);

// 8. the index is partial, and it is the guard
const oldObjects = await db.query(
  `select (select count(*)::int from pg_constraint where conname = 'agent_memories_user_key_unique') as constraint_left,
          (select count(*)::int from pg_indexes where indexname = 'agent_memories_user_key_uniq') as index_left`,
);
check(
  "both live unique objects are gone, so the partial index is the only one left",
  oldObjects.rows[0].constraint_left === 0 && oldObjects.rows[0].index_left === 0,
  JSON.stringify(oldObjects.rows),
);
const indexDef = await db.query(
  "select indexdef from pg_indexes where schemaname = 'public' and indexname = 'agent_memories_active_user_key_uniq'",
);
check(
  "the unique index covers active rows only",
  /unique/i.test(indexDef.rows[0]?.indexdef ?? "") &&
    /where \(status = 'active'::text\)/i.test(indexDef.rows[0]?.indexdef ?? ""),
  JSON.stringify(indexDef.rows),
);
let secondActiveRefused = false;
try {
  await db.query(
    `insert into public.agent_memories (user_id, memory_key, content, kind, scope, status)
     values ($1, 'fact:ساكن-طنطا', 'أنا ساكن في طنطا', 'fact', 'person', 'active')`,
    [USER],
  );
} catch (error) {
  secondActiveRefused = /duplicate key|23505/i.test(String(error?.message ?? ""));
}
check("a second active row on one key is refused by the index", secondActiveRefused);

let whitespaceRefused = false;
try {
  await db.query(
    `insert into public.agent_memories (user_id, memory_key, content, kind, scope, status)
     values ($1, 'fact:two words', 'x y z', 'fact', 'person', 'active')`,
    [USER],
  );
} catch (error) {
  whitespaceRefused = /agent_memories_key_check|check constraint/i.test(String(error?.message ?? ""));
}
check("the replacement CHECK still refuses a key with whitespace in it", whitespaceRefused);

const archivedCopy = await db.query(
  `insert into public.agent_memories (user_id, memory_key, content, kind, scope, status)
   values ($1, 'fact:ساكن-طنطا', 'ساكن في طنطا', 'task', 'conversation', 'archived')
   returning id`,
  [USER],
);
check("an archived row may hold the key of the row that replaced it", archivedCopy.rows.length === 1);

// 9. the write path still works: the upsert infers the partial index and merges onto the active row
async function write(content, kind) {
  const result = await db.query(
    "select public.suly_memory_write($1, $2, $3, null, null, 'proof-turn', 3, $4, null, 'person', null) as id",
    [WRITER, content, kind, factKey(content)],
  );
  return result.rows[0].id;
}
let writeError = null;
let firstId = null;
let secondId = null;
try {
  firstId = await write("بشتغل من البيت", "note");
  secondId = await write("أنا بشتغل من البيت", "fact");
} catch (error) {
  writeError = String(error?.message ?? error);
}
check("the write path runs after the index change (no 42P10)", writeError === null, String(writeError));
check(
  "one fact written twice as a note and then as a fact is one row",
  firstId !== null && firstId === secondId,
  `first=${firstId} second=${secondId}`,
);
const written = await db.query(
  "select count(*)::int as n, min(kind) as kind from public.agent_memories where user_id = $1 and status = 'active'",
  [WRITER],
);
check(
  "the note and the fact are one active row, and the newer kind is what stands",
  written.rows[0].n === 1 && written.rows[0].kind === "fact",
  JSON.stringify(written.rows),
);

// 10. the rollback restores every recorded row and the previous key scheme
await db.exec(readFileSync(resolve(ROOT, ROLLBACK), "utf8"));
const after = await db.query(
  "select content, status, memory_key from public.agent_memories where user_id = $1 order by created_at",
  [USER],
);
const SEEDED = ["بحب القهوة السادة", "أنا بحب القهوة السادة", "أنا ساكن في طنطا", "ساكن في طنطا."];
const seeded = after.rows.filter((row) => SEEDED.includes(row.content));
check(
  "the rollback puts every archived row back",
  seeded.every((row) => row.status === "active"),
  JSON.stringify(seeded),
);
check(
  "the rollback restores the previous key scheme",
  seeded.every((row) => row.memory_key === OLD_KEY(row.content)),
  JSON.stringify(seeded.map((row) => row.memory_key)),
);
const restored = await db.query(
  `select (select count(*)::int from pg_constraint where conname = 'agent_memories_user_key_unique') as constraint_back,
          (select count(*)::int from pg_indexes where indexname = 'agent_memories_user_key_uniq') as index_back,
          (select pg_get_constraintdef(oid) from pg_constraint where conname = 'agent_memories_key_check') as check_def`,
);
check(
  "the rollback puts both live unique objects back, by their live names",
  restored.rows[0].constraint_back === 1 && restored.rows[0].index_back === 1,
  JSON.stringify(restored.rows),
);
check(
  "the rollback puts the original key CHECK back verbatim",
  /\^\[a-z0-9\]\[a-z0-9_-\]\{1,63\}\$/.test(restored.rows[0].check_def ?? ""),
  JSON.stringify(restored.rows[0].check_def),
);
const indexAfter = await db.query(
  "select count(*)::int as n from pg_indexes where indexname = 'agent_memories_active_user_key_uniq'",
);
check("the rollback drops the partial index", indexAfter.rows[0].n === 0, JSON.stringify(indexAfter.rows));
const fn = await db.query("select to_regprocedure('public.suly_memory_fact_key(text)') as f");
check("the rollback drops the key function", fn.rows[0].f === null, JSON.stringify(fn.rows));

await db.close();

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
