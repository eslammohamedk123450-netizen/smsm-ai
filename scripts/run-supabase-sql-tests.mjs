// Run every SQL regression test in supabase/tests against one database.
//
// Each file is self-asserting: it opens a transaction, raises on the wrong state, and rolls back, so a
// passing file leaves nothing behind. This runner exists because those files were written, reviewed
// and then never called by anything - a test nobody runs is a comment.
//
// Usage: SUPABASE_DB_URL=postgres://... node scripts/run-supabase-sql-tests.mjs
// Exit code is non-zero when any file fails, so CI can gate on it.

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is not set. Nothing was run.");
  process.exit(2);
}

const dir = "supabase/tests";
const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
if (files.length === 0) {
  console.error(`No .sql files under ${dir}.`);
  process.exit(2);
}

const failed = [];
for (const name of files) {
  const path = join(dir, name);
  const started = Date.now();
  const result = spawnSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-f", path], {
    encoding: "utf8",
    env: { ...process.env, PGOPTIONS: "-c statement_timeout=60000" },
  });
  const took = Date.now() - started;
  if (result.status === 0) {
    console.log(`ok    ${name} (${took}ms)`);
  } else {
    failed.push(name);
    console.log(`FAIL  ${name} (${took}ms)`);
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    if (output) console.log(output.split("\n").map((line) => `      ${line}`).join("\n"));
  }
}

console.log(`\n${files.length - failed.length}/${files.length} passed`);
if (failed.length > 0) {
  console.log(`failed: ${failed.join(", ")}`);
  process.exit(1);
}
