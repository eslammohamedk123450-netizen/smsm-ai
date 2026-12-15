// Proves the parts table and its three functions against a real Postgres engine in a throwaway
// database, so the SQL is executed instead of read. PGlite is Postgres compiled to WebAssembly and
// run in this process: no server, no connection string, no hosted project and no user data. Every
// table lives in memory and disappears when the process exits. It is NOT the project's database and
// must never be pointed at one.
//
// The tables it runs against are the project's own migrations, executed verbatim: the documents table
// and the task queue the parts point at are the real ones, so the foreign keys and the cascade are
// the real ones.
//
// What it proves, because reading the SQL cannot:
//   - the seed writes exactly the split the TypeScript formula writes, page for page, for a 60-page
//     book, a 256-page book, the 379-part book that stopped at part 18, and past the 120-part cap;
//   - seeding twice inserts nothing the second time;
//   - two claims never get the same part, and a claim that runs while another worker holds live
//     leases takes the parts that are free;
//   - a part whose lease ran out is claimable at once, and one whose lease is still live is not;
//   - only the worker holding a part can end it: a late finish is refused and the row is untouched;
//   - a finished part cannot be written without a summary, and a running part cannot exist without
//     an owner and a lease (the guard migration's two constraints);
//   - the release call puts a running job back in the queue, hands the attempt back, and refuses a
//     worker that does not hold it;
//   - the table is closed to clients: RLS on, no policy, and anon/authenticated hold no privilege;
//   - both rollbacks restore what was there before.
//
//   node scripts/document_summary_parts_proof.mjs
//
// Exits non-zero if any check fails. It changes nothing outside this process.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { splitUnits } from "../supabase/functions/_shared/document_summary_parts.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PARTS = "supabase/migrations/20261215234000_document_summary_parts.sql";
const PARTS_ROLLBACK = "supabase/rollbacks/20261215234000_document_summary_parts_rollback.sql";
const GUARDS = "supabase/migrations/20261215235000_document_summary_parts_guards.sql";
const GUARDS_ROLLBACK = "supabase/rollbacks/20261215235000_document_summary_parts_guards_rollback.sql";
const SUMMARIES = "supabase/migrations/20261215236000_document_summaries.sql";
const SUMMARIES_ROLLBACK = "supabase/rollbacks/20261215236000_document_summaries_rollback.sql";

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
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text);
`);

// The project's own tables, executed verbatim: the documents the parts belong to, and the queue the
// job column points at.
await db.exec(readFileSync(resolve(ROOT, "supabase/migrations/20261215190000_reference_documents.sql"), "utf8"));
await db.exec(readFileSync(resolve(ROOT, "supabase/migrations/20261114222418_agent_task_queue_foundation_20261115.sql"), "utf8"));

await db.exec(readFileSync(resolve(ROOT, PARTS), "utf8"));
await db.exec(readFileSync(resolve(ROOT, GUARDS), "utf8"));
await db.exec(readFileSync(resolve(ROOT, SUMMARIES), "utf8"));

const one = async (sql, params = []) => {
  const result = await db.query(sql, params);
  return result.rows[0];
};
const many = async (sql, params = []) => (await db.query(sql, params)).rows;

const user = (await one("insert into auth.users (email) values ('proof@example.test') returning id")).id;
const job = (await one(
  "insert into public.agent_task_jobs (user_id, job_type, payload) values ($1, 'document_summary', '{}'::jsonb) returning id",
  [user],
)).id;
const doc = (await one(
  "insert into public.reference_documents (user_id, name, mime, chars, parts, source) values ($1, 'كتاب إدارة الأعمال.pdf', 'application/pdf', 455000, 379, 'telegram') returning id",
  [user],
)).id;

// --- the split agrees with the code, page for page ---------------------------------------------

for (const total of [60, 256, 379, 1000, 2400, 4800]) {
  const other = (await one(
    "insert into public.reference_documents (user_id, name) values ($1, $2) returning id",
    [user, `doc-${total}`],
  )).id;
  const unit = total === 379 ? "part" : "page";
  const inserted = (await one(
    "select public.seed_document_summary_parts($1, $2, $3, $4, null, $5) as n",
    [other, user, job, total, unit],
  )).n;
  const rows = await many(
    "select from_unit, to_unit from public.document_summary_parts where document_id = $1 order by part_index",
    [other],
  );
  const expected = splitUnits(total);
  const same = rows.length === expected.length &&
    rows.every((row, index) => Number(row.from_unit) === expected[index].from && Number(row.to_unit) === expected[index].to);
  check(`the seed writes the split the code writes for ${total} ${unit}s (${expected.length} parts)`, same && Number(inserted) === expected.length, `${rows.length} rows, ${inserted} inserted`);
  const again = (await one(
    "select public.seed_document_summary_parts($1, $2, $3, $4, null, $5) as n",
    [other, user, job, total, unit],
  )).n;
  check(`seeding ${total} twice inserts nothing the second time`, Number(again) === 0, `inserted ${again}`);
}

// --- one owner per part -------------------------------------------------------------------------

// The live book: 379 stored parts, the one that stopped at part 18.
await one("select public.seed_document_summary_parts($1, $2, $3, 379, null, 'part') as n", [doc, user, job]);
const claimsA = await many(
  "select part_index from public.claim_document_summary_parts($1, $2, 'worker-a', 3, 90, $3, null) order by part_index",
  [doc, user, job],
);
const claimsB = await many(
  "select part_index from public.claim_document_summary_parts($1, $2, 'worker-b', 3, 90, $3, null) order by part_index",
  [doc, user, job],
);
check(
  "two workers claim different parts, never the same one",
  claimsA.length === 3 && claimsB.length === 3 && claimsA.every((a) => !claimsB.some((b) => b.part_index === a.part_index)),
  `${claimsA.map((r) => r.part_index)} vs ${claimsB.map((r) => r.part_index)}`,
);

const held = await one(
  "select count(*)::int as n from public.document_summary_parts where document_id = $1 and status = 'running' and lease_until > now()",
  [doc],
);
check("a claimed part carries a live lease and an owner", held.n === 6, `${held.n} running`);

const heldAgain = await many(
  "select part_index from public.claim_document_summary_parts($1, $2, 'worker-c', 10, 90, $3, null) order by part_index",
  [doc, user, job],
);
check(
  "a claim takes only the parts nobody is holding",
  heldAgain.every((row) => !claimsA.concat(claimsB).some((taken) => taken.part_index === row.part_index)),
  `${heldAgain.length} free parts taken`,
);

// A lease that ran out is claimable at once; the dead worker's part comes back without waiting for
// the whole job.
await db.exec("update public.document_summary_parts set lease_until = now() - interval '1 minute' where claimed_by = 'worker-a'");
const reclaimed = await many(
  "select part_index, attempts, claimed_by from public.claim_document_summary_parts($1, $2, 'worker-d', 3, 90, $3, null) order by part_index",
  [doc, user, job],
);
check(
  "a part whose lease ran out is reclaimed by the next worker, with its attempt counted",
  reclaimed.length === 3 && reclaimed.every((row) => row.claimed_by === "worker-d" && Number(row.attempts) === 2),
  JSON.stringify(reclaimed),
);

// --- only the holder ends a part -----------------------------------------------------------------

const target = (await one(
  "select id, claimed_by from public.document_summary_parts where document_id = $1 and claimed_by = 'worker-d' order by part_index limit 1",
  [doc],
)).id;
const refused = (await one("select public.finish_document_summary_part($1, 'worker-a', 'done', 'ملخص متأخر', null) as ok", [target])).ok;
const untouched = await one("select status, summary from public.document_summary_parts where id = $1", [target]);
check("a worker that does not hold the part cannot end it", refused === false && untouched.status === "running" && untouched.summary === null);

const accepted = (await one("select public.finish_document_summary_part($1, 'worker-d', 'done', 'ملخص الأجزاء 1-20', null) as ok", [target])).ok;
const finished = await one("select status, summary, lease_until from public.document_summary_parts where id = $1", [target]);
check("the holder ends its part, and the lease is released", accepted === true && finished.status === "done" && finished.summary === "ملخص الأجزاء 1-20" && finished.lease_until === null);

const late = (await one("select public.finish_document_summary_part($1, 'worker-a', 'done', 'ملخص تاني', null) as ok", [target])).ok;
check("a part already finished cannot be finished again by someone else", late === false);

// --- the two guards ------------------------------------------------------------------------------

let guardRefused = false;
try {
  await db.exec("update public.document_summary_parts set status = 'done', summary = null where id = " + `'${target}'`);
} catch {
  guardRefused = true;
}
check("a finished part cannot be written with no summary", guardRefused);

let leaseRefused = false;
try {
  await db.exec("update public.document_summary_parts set status = 'running', claimed_by = null, lease_until = null where id = " + `'${target}'`);
} catch {
  leaseRefused = true;
}
check("a running part cannot exist without an owner and a lease", leaseRefused);

// --- the release call ----------------------------------------------------------------------------

const running = await one(
  "update public.agent_task_jobs set status = 'running', locked_by = 'worker-z', lease_until = now() + interval '3 minutes', attempt_count = 1 where id = $1 returning id",
  [job],
);
const notHolder = (await one("select public.release_agent_task_job($1, 'someone-else', 5) as ok", [running.id])).ok;
check("a worker that does not hold the job cannot release it", notHolder === false);

const released = (await one("select public.release_agent_task_job($1, 'worker-z', 5) as ok", [running.id])).ok;
const jobRow = await one("select status, locked_by, lease_until, attempt_count, available_at > now() as later from public.agent_task_jobs where id = $1", [running.id]);
check(
  "the release puts the job back in the queue and hands the attempt back",
  released === true && jobRow.status === "queued" && jobRow.locked_by === null && jobRow.lease_until === null && Number(jobRow.attempt_count) === 0 && jobRow.later === true,
  JSON.stringify(jobRow),
);

// --- closed to clients ---------------------------------------------------------------------------

const rls = await one("select relrowsecurity as on_ from pg_class where oid = 'public.document_summary_parts'::regclass");
check("RLS is on for the parts table", rls.on_ === true);
const privileges = await many(
  `select grantee, privilege_type from information_schema.role_table_grants
    where table_name = 'document_summary_parts' and grantee in ('anon', 'authenticated', 'PUBLIC')`,
);
check("no client role holds a privilege on the parts table", privileges.length === 0, JSON.stringify(privileges));
const execs = await many(
  `select p.proname, r.rolname as grantee from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     cross join lateral aclexplode(p.proacl) a
     join pg_roles r on r.oid = a.grantee
    where n.nspname = 'public' and p.proname like '%document_summary_part%' and r.rolname in ('anon', 'authenticated')`,
);
check("no client role may execute the parts functions", execs.length === 0, JSON.stringify(execs));

// --- the merged summary, kept against the document ----------------------------------------------

const summaryDoc = (await one(
  "insert into public.reference_documents (user_id, name) values ($1, 'كتاب تاني.pdf') returning id",
  [user],
)).id;
const writeSummary = (documentId) =>
  one(
    `insert into public.document_summaries (document_id, user_id, summary, parts_total, parts_done)
     values ($1, $2, 'ملخص الكتاب', 19, 19)
     on conflict (document_id) do update set summary = excluded.summary, updated_at = now()`,
    [documentId, user],
  );
await writeSummary(summaryDoc);
await writeSummary(summaryDoc);
const summaries = await many("select summary from public.document_summaries where document_id = $1", [summaryDoc]);
check("one summary row per document, however many times it is written", summaries.length === 1);

await db.exec(`delete from public.reference_documents where id = '${summaryDoc}'`);
const afterDelete = await many("select 1 from public.document_summaries where document_id = $1", [summaryDoc]);
check("a summary is deleted with its document", afterDelete.length === 0);

const summaryRls = await one("select relrowsecurity as on_ from pg_class where oid = 'public.document_summaries'::regclass");
const summaryGrants = await many(
  `select grantee from information_schema.role_table_grants
    where table_name = 'document_summaries' and grantee in ('anon', 'authenticated', 'PUBLIC')`,
);
check("the summaries table is closed to clients", summaryRls.on_ === true && summaryGrants.length === 0);

// --- the rollbacks ------------------------------------------------------------------------------

await db.exec(readFileSync(resolve(ROOT, GUARDS_ROLLBACK), "utf8"));
const guardsGone = await many("select conname from pg_constraint where conname in ('document_summary_parts_done_has_summary', 'document_summary_parts_running_has_lease')");
const releaseGone = await many("select proname from pg_proc where proname = 'release_agent_task_job'");
check("the guards rollback removes the two constraints and the release call", guardsGone.length === 0 && releaseGone.length === 0);

await db.exec(readFileSync(resolve(ROOT, SUMMARIES_ROLLBACK), "utf8"));
const summariesGone = await one("select to_regclass('public.document_summaries') as t");
check("the summaries rollback drops the stored summaries", summariesGone.t === null);

await db.exec(readFileSync(resolve(ROOT, PARTS_ROLLBACK), "utf8"));
const tableGone = await one("select to_regclass('public.document_summary_parts') as t");
const functionsGone = await many("select proname from pg_proc where proname in ('seed_document_summary_parts', 'claim_document_summary_parts', 'finish_document_summary_part')");
const documentsKept = await one("select count(*)::int as n from public.reference_documents");
check("the parts rollback drops the table and its functions, and leaves the documents", tableGone.t === null && functionsGone.length === 0 && Number(documentsKept.n) > 0, JSON.stringify({ tableGone, functionsGone: functionsGone.length, documents: documentsKept.n }));

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
