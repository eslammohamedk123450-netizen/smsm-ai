// Every rollback file has to be a statement a database will actually run.
//
// Written after 16 Dec: 20261216152000_model_order_health_first_rollback.sql ended with
// `$function$` and no semicolon, so it failed at EOF. The gate's only rollback check looked at
// supabase/migrations and never opened this folder, so a file that promised to restore the routing
// function could not have restored anything - a false assurance, which is worse than a missing file.
//
// This is not a parser. It catches the shape that got through: the last statement is not closed.
// A file whose final non-comment line ends in `;` passes; a comment-only tail is allowed, because a
// rollback that ends by telling the next person what to re-apply is still a closed file.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = "supabase/rollbacks";
let files;
try {
  files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
} catch {
  console.log(`no ${dir} directory, nothing to check`);
  process.exit(0);
}

const offenders = [];
for (const name of files) {
  const lines = readFileSync(join(dir, name), "utf8").split("\n");
  let last = "";
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (line.length === 0 || line.startsWith("--")) continue;
    last = line;
    break;
  }
  if (last.length === 0) {
    offenders.push(`${name}: no statement at all`);
  } else if (!last.endsWith(";")) {
    offenders.push(`${name}: the last statement is not closed - it ends with "${last.slice(-40)}"`);
  }
}

// A rollback without a migration is an instruction whose premise is gone.
//
// Measured 21 Dec: the migration that opened user_tasks to clients was deleted from the tree and its
// rollback file was left behind, and this check said "79 rollback files, every last statement closed"
// - which was true and useless, because it never asks whether the thing being rolled back exists. The
// file would run `revoke select ... ; drop policy ...` against a table that no longer has either, and
// if a later migration ever reuses that policy name, an old rollback becomes a live instruction to
// drop it. Orphans are cheap to remove and expensive to explain, so they fail here.
const migrationNames = new Set(
  (() => {
    try {
      return readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql"));
    } catch {
      return [];
    }
  })().map((name) => name.replace(/\.sql$/u, "")),
);
const orphans = files
  .filter((name) => name.endsWith("_rollback.sql"))
  .filter((name) => !migrationNames.has(name.replace(/_rollback\.sql$/u, "")));

if (orphans.length > 0) {
  console.error("a rollback for a migration that is not in the tree:");
  for (const orphan of orphans) console.error(`  ${orphan}: no supabase/migrations/${orphan.replace(/_rollback\.sql$/u, "")}.sql`);
  process.exit(1);
}

if (offenders.length > 0) {
  console.error("a rollback file that cannot run is worse than a missing one:");
  for (const offender of offenders) console.error(`  ${offender}`);
  process.exit(1);
}
console.log(`${files.length} rollback files, every last statement closed`);
