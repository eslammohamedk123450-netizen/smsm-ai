// Proves the context filter against a real Postgres engine in a throwaway database: the block the
// reader builds is executed, not reasoned about. PGlite is Postgres in WebAssembly, in this process,
// with no connection string and no project attached. Every table lives in memory and is gone when the
// process exits.
//
// The function body the proof runs is the migration's own, which is the live definition plus two
// lines. The supporting tables (work log, work state, company memory, self memory) are stubs with the
// columns the reader names, because nothing here reads them.
//
// What it proves, because reading the SQL cannot:
//   - before the migration the block really does carry the raw message and the request logs, so the
//     filter has something to remove and this test is not a no-op;
//   - after it, the block carries neither, and still carries a real fact about him;
//   - no row left the table: the raw row is still there, still active, only unloaded;
//   - the rollback puts the live reader back and the block shows the raw line again.
//
//   node scripts/memory_context_filter_proof.mjs
//
// Exits non-zero if any check fails. It changes nothing outside this process.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = "supabase/migrations/20261215170000_memory_context_filter.sql";
const ROLLBACK = "supabase/rollbacks/20261215170000_memory_context_filter_rollback.sql";

let failures = 0;
function check(name, condition, detail = "") {
  if (condition) console.log(`ok   ${name}`);
  else {
    failures += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const db = new PGlite();

await db.exec(`
  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;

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
    updated_at timestamptz not null default now()
  );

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

// The store as it is today: one real fact about him, one raw message stored as a fact, and two
// request logs in the conversation slice.
await db.query(
  `insert into public.agent_memories (id, user_id, memory_key, content, kind, scope, importance, source_ref, surface, updated_at) values
     (gen_random_uuid(), $1, 'fact:ساكن-طنطا', 'أنا ساكن في طنطا', 'fact', 'person', 4, $2, 'telegram', now()),
     ($3, $1, 'fact:اسمه-بلس-حدتلك', 'انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده', 'fact', 'person', 4, $2, 'telegram', now() - interval '1 day'),
     (gen_random_uuid(), $1, 'fact:اخر-بريد-جميل', 'طلب منّي: اخر بريد من جميل', 'task', 'conversation', 3, $2, 'telegram', now() - interval '2 day'),
     (gen_random_uuid(), $1, 'fact:افحصي-المشروع', 'طلب منّي: افحصي المشروع وهاتيلي تقرير عنه', 'task', 'conversation', 3, $2, 'telegram', now() - interval '3 day')`,
  [USER, CONVO, RAW_ID],
);

async function block() {
  const result = await db.query(
    "select public.suly_memory_context($1::uuid, null, 12, null, $2::uuid)::text as b",
    [USER, CONVO],
  );
  return JSON.parse(result.rows[0].b);
}

// The live reader, before the filter, to show what the block carries today.
const liveBefore = readFileSync(resolve(ROOT, "supabase/rollbacks/20261215170000_memory_context_filter_rollback.sql"), "utf8");
const liveReader = liveBefore
  .slice(liveBefore.indexOf("CREATE OR REPLACE"), liveBefore.indexOf("update public.agent_memories"))
  .trim();
await db.exec(`${liveReader};`);
const before = await block();
check(
  "before the filter the block carries the raw message",
  JSON.stringify(before.person).includes("انا حدتلك صلاحيه"),
  JSON.stringify(before.person),
);
check(
  "before the filter the block carries the request logs",
  JSON.stringify(before.conversation).includes("طلب منّي"),
  `${before.conversation.length} rows`,
);

// The migration, executed as written.
await db.exec(readFileSync(resolve(ROOT, MIGRATION), "utf8"));

const after = await block();
check(
  "after the filter the block does not carry the raw message",
  !JSON.stringify(after.person).includes("انا حدتلك صلاحيه"),
  JSON.stringify(after.person),
);
check(
  "after the filter the block does not carry the request logs",
  !JSON.stringify(after.conversation).includes("طلب منّي"),
  JSON.stringify(after.conversation),
);
check(
  "after the filter the block still carries a real fact about him",
  JSON.stringify(after.person).includes("أنا ساكن في طنطا"),
  JSON.stringify(after.person),
);

const rows = await db.query("select count(*)::int as n from public.agent_memories");
check("no row left the table", rows.rows[0].n === 4, JSON.stringify(rows.rows));
const raw = await db.query(
  "select status, loads_into_context from public.agent_memories where id = $1",
  [RAW_ID],
);
check(
  "the raw row is still there, still active, only unloaded",
  raw.rows[0]?.status === "active" && raw.rows[0]?.loads_into_context === false,
  JSON.stringify(raw.rows),
);
const marks = await db.query(
  "select scope, count(*)::int as n from public.agent_memories where not loads_into_context group by scope order by scope",
);
check(
  "the marked set is the conversation slice and the one person row",
  JSON.stringify(marks.rows) === JSON.stringify([{ scope: "conversation", n: 2 }, { scope: "person", n: 1 }]),
  JSON.stringify(marks.rows),
);

// The rollback puts the live reader back and clears the marks.
await db.exec(readFileSync(resolve(ROOT, ROLLBACK), "utf8"));
const restored = await block();
check(
  "the rollback puts the raw message back in the block",
  JSON.stringify(restored.person).includes("انا حدتلك صلاحيه"),
  JSON.stringify(restored.person),
);
const column = await db.query(
  "select count(*)::int as n from information_schema.columns where table_name = 'agent_memories' and column_name = 'loads_into_context'",
);
check("the rollback drops the column", column.rows[0].n === 0, JSON.stringify(column.rows));

await db.close();

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
