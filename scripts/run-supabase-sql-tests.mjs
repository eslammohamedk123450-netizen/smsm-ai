// Run every SQL regression test in supabase/tests against the project database.
//
// Each file is self-asserting: it opens a transaction, raises on the wrong state, and rolls back, so a
// passing run leaves nothing behind. This runner exists because those files were written, reviewed
// and then never called by anything - a test nobody runs is a comment.
//
// Two ways in, tried in this order:
//   1. SUPABASE_DB_URL        - psql, a direct connection.
//   2. SUPABASE_ACCESS_TOKEN  - the Management API's query endpoint, with SUPABASE_PROJECT_REF.
//      Same endpoint a person uses from the dashboard, so it needs no database password.
// If neither is configured the runner fails. It never reports success for a run that did not happen.
//
// The token can execute any SQL against the live database, so the runner does not trust the files:
// a file must open with BEGIN and end with ROLLBACK, or it is refused before a single statement is
// sent. That check lives here rather than in a review checklist because a checklist is not enforced
// by the thing that runs the code.

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = "supabase/tests";
const url = process.env.SUPABASE_DB_URL;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = process.env.SUPABASE_PROJECT_REF;

function fail(message) {
  console.error(message);
  process.exit(1);
}

let mode;
if (url) mode = "psql";
else if (token && ref) mode = "api";
else fail(
  "Neither SUPABASE_DB_URL nor SUPABASE_ACCESS_TOKEN+SUPABASE_PROJECT_REF is set, so the SQL tests cannot run. " +
  "Failing instead of passing: a green run that tested nothing is the failure this job exists to prevent.",
);

// The text with comment lines removed, so a header that mentions BEGIN does not satisfy the check.
function statements(sql) {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
}

// A file that is not wrapped in BEGIN ... ROLLBACK may still run, but only if a static scan finds no
// write in it at all. The scan is the rule, not a list of names: a list goes stale the day someone adds
// one UPDATE to a file that was read-only yesterday, and nothing would notice.
const WRITE = /\b(insert|update|delete|truncate|grant|revoke|alter|drop|create)\b|\breplace\s+into\b/;

function withoutComments(sql) {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .toLowerCase();
}

function refusal(sql) {
  const parts = statements(sql).map((part) => part.toLowerCase());
  const opensWithBegin = (parts[0] ?? "").startsWith("begin");
  const lastRollback = parts
    .map((part, index) => (part.startsWith("rollback") ? index : -1))
    .reduce((a, b) => Math.max(a, b), -1);

  if (opensWithBegin && lastRollback !== -1) {
    // Wrapped. Nothing may write after the rollback.
    const after = parts.slice(lastRollback + 1);
    const writesAfter = after.find((part) => WRITE.test(part));
    if (writesAfter) return { kind: "refuse", reason: `writes after its ROLLBACK (${writesAfter.match(WRITE)[0]})` };
    return { kind: "run" };
  }

  // Not wrapped. Allowed only when it cannot write.
  const write = withoutComments(sql).match(WRITE);
  if (write) {
    const where = !opensWithBegin ? "does not open with BEGIN" : "never ROLLBACKs";
    return { kind: "refuse", reason: `${where} and contains "${write[0]}"` };
  }
  return { kind: "readonly" };
}

async function viaApi(sql) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  if (response.ok) return { ok: true, output: "" };
  const body = await response.text();
  return { ok: false, output: body.slice(0, 2000) };
}

function viaPsql(path) {
  const result = spawnSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-f", path], {
    encoding: "utf8",
    env: { ...process.env, PGOPTIONS: "-c statement_timeout=60000" },
  });
  return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}

const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
if (files.length === 0) fail(`No .sql files under ${dir}.`);

const failed = [];
const refused = [];
console.log(`mode=${mode} files=${files.length}\n`);

for (const name of files) {
  const path = join(dir, name);
  const sql = readFileSync(path, "utf8");

  const verdict = refusal(sql);
  if (verdict.kind === "refuse") {
    refused.push(name);
    console.log(`REFUSED ${name}: ${verdict.reason}. A test that can write without rolling back is not a test.`);
    continue;
  }
  if (verdict.kind === "readonly") {
    console.log(`note    ${name}: no BEGIN ... ROLLBACK, but no write either, so it runs as-is.`);
  }

  const started = Date.now();
  const result = mode === "psql" ? viaPsql(path) : await viaApi(sql);
  const took = Date.now() - started;

  if (result.ok) {
    console.log(`ok      ${name} (${took}ms)`);
  } else {
    failed.push(name);
    console.log(`FAIL    ${name} (${took}ms)`);
    if (result.output) console.log(result.output.split("\n").map((line) => `        ${line}`).join("\n"));
  }
}

const passed = files.length - failed.length - refused.length;
console.log(`\n${passed}/${files.length} passed, ${failed.length} failed, ${refused.length} refused`);
if (failed.length > 0) console.log(`failed: ${failed.join(", ")}`);
if (refused.length > 0) console.log(`refused (not wrapped in BEGIN ... ROLLBACK): ${refused.join(", ")}`);
if (failed.length > 0 || refused.length > 0) process.exit(1);
