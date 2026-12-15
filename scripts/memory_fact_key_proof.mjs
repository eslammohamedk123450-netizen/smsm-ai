// Proves the fact-key migration against a real Postgres engine in a throwaway database, so the SQL
// is executed instead of read. PGlite is Postgres compiled to WebAssembly and run in this process:
// no server, no connection string, no hosted project and no user data. Every table lives in memory
// and disappears when the process exits. It is NOT the project's database and must never be pointed
// at one.
//
// What it proves, because reading the SQL cannot:
//   - the function returns the same string the TypeScript factKey returns, for the same sentences;
//   - it works under a C ctype, where [[:alnum:]] does not match Arabic letters - the reason the
//     punctuation is an explicit list instead of a character class;
//   - two phrasings of one fact collapse onto one row, and the newer one wins;
//   - a conversation row and a person row with the same words do NOT collapse (scope is in the
//     partition), so a chat line cannot archive a fact about him;
//   - the archived rows are named in admin_audit_logs, so the set can be found and rolled back;
//   - the rollback file restores the set and the previous key scheme.
//
//   node scripts/memory_fact_key_proof.mjs
//
// Exits non-zero if any check fails. It changes nothing outside this process.
import { PGlite } from "@electric-sql/pglite";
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

const db = new PGlite();

// The roles the migration revokes from and grants to. A throwaway engine has none of them.
await db.exec(`
  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
`);

// The tables the migration touches, reduced to the columns it reads and writes.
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
    status text not null default 'active',
    scope text not null default 'person',
    feature text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, memory_key)
  );
  create table public.admin_audit_logs (
    id bigserial primary key,
    admin_id uuid,
    action text not null,
    target_table text not null,
    target_id text not null,
    old_value jsonb,
    new_value jsonb,
    created_at timestamptz not null default now()
  );
`);

const USER = "11111111-1111-4111-8111-111111111111";
const OLD_KEY = (content) => createHash("md5").update(content.trim().toLowerCase()).digest("hex");

// The store as it was before this migration: keyed by a hash of the exact text.
await db.query(
  `insert into public.agent_memories (user_id, memory_key, content, kind, scope, updated_at) values
     ($1, $2, 'بحب القهوة السادة', 'preference', 'person', now() - interval '2 days'),
     ($1, $3, 'أنا بحب القهوة السادة', 'preference', 'person', now()),
     ($1, $4, 'أنا ساكن في طنطا', 'fact', 'person', now() - interval '100 days'),
     ($1, $5, 'أنا ساكن في طنطا.', 'task', 'conversation', now())`,
  [
    USER,
    OLD_KEY("بحب القهوة السادة"),
    OLD_KEY("أنا بحب القهوة السادة"),
    OLD_KEY("أنا ساكن في طنطا"),
    OLD_KEY("أنا ساكن في طنطا."),
  ],
);

const before = await db.query("select count(*)::int as n from public.agent_memories");
check("the store starts with four rows", before.rows[0].n === 4, JSON.stringify(before.rows));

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

// 3. the two phrasings collapsed, the newer kept its key, and the older was archived not deleted
const rows = await db.query(
  "select content, status, scope, kind from public.agent_memories order by updated_at",
);
const coffee = rows.rows.filter((row) => row.content.includes("القهوة"));
check("the two coffee phrasings are one active row", coffee.filter((r) => r.status === "active").length === 1, JSON.stringify(coffee));
check(
  "the newer phrasing is the one that stayed active",
  coffee.find((r) => r.status === "active")?.content === "أنا بحب القهوة السادة",
  JSON.stringify(coffee),
);
check("nothing was deleted", rows.rows.length === 4, `${rows.rows.length} rows`);

// 4. scope is in the partition: the person fact is not archived because a conversation row is newer
const tanta = rows.rows.filter((row) => row.content.startsWith("أنا ساكن في طنطا"));
check("the person fact and the conversation row both survive", tanta.length === 2, JSON.stringify(tanta));
check(
  "the person fact is still active",
  tanta.find((r) => r.scope === "person")?.status === "active",
  JSON.stringify(tanta),
);

// 5. the archived set is named
const audit = await db.query(
  "select target_id, new_value->>'migration' as migration from public.admin_audit_logs where action = 'memory_rekey_archive'",
);
check("the archived row is named in the audit log", audit.rows.length === 1, JSON.stringify(audit.rows));
check("the audit row names this migration", audit.rows[0]?.migration === "20261215160000", JSON.stringify(audit.rows));

// 6. the rollback restores the set and the previous key scheme
await db.exec(readFileSync(resolve(ROOT, ROLLBACK), "utf8"));
const after = await db.query("select content, status, memory_key from public.agent_memories order by updated_at");
check("the rollback puts the archived row back", after.rows.every((row) => row.status === "active"), JSON.stringify(after.rows));
check(
  "the rollback restores the previous key scheme",
  after.rows.every((row) => row.memory_key === OLD_KEY(row.content)),
  JSON.stringify(after.rows.map((row) => row.memory_key)),
);
const fn = await db.query("select to_regprocedure('public.suly_memory_fact_key(text)') as f");
check("the rollback drops the function", fn.rows[0].f === null, JSON.stringify(fn.rows));

await db.close();

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
