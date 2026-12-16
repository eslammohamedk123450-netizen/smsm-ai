#!/usr/bin/env node
// Run several test files in ONE process, the way `deno test <tree>` does.
//
// This is the counterpart of run-one.mjs, and it exists for one purpose: reproducing Deno's single-process
// behaviour without Deno, so the next leak of this shape can be found in a sandbox instead of inferred from
// a gate run. `deno test` loads every file into one process, so a test that sets an env key, stubs a global
// or leaves a module-level cache behind changes the answer of a file that runs later. On 14 Dec that made
// two voice tests pass alone and fail in the tree: media.test.ts left AGNES_API_KEY and SPEECHIFY_API_KEY
// set, and the voice path then answered with the generic sentence instead of the not-connected one.
//
// Use it to reproduce, not to gate: the gate runs one process per file on purpose.
//
//   node --experimental-transform-types --import ./scripts/deno-shim/register.mjs \
//     scripts/deno-shim/run-many.mjs supabase/functions/telegram-webhook/voice_out.test.ts <more files...>
//
// A directory argument is walked for *_test.ts and *.test.ts, like run.mjs. Exit code is non-zero when any
// test fails or when a file cannot be loaded.
import { pathToFileURL } from "node:url";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { runRegisteredTests } from "./deno.ts";

async function collect(target) {
  const stats = await stat(target).catch(() => null);
  if (!stats) return [];
  if (stats.isFile()) return /_test\.ts$|\.test\.ts$/.test(target) ? [target] : [];
  const files = [];
  for (const entry of await readdir(target, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    files.push(...await collect(path.join(target, entry.name)));
  }
  return files;
}

const targets = process.argv.slice(2);
const files = (await Promise.all(targets.map(collect))).flat().sort();
// A file named on the command line that this runner cannot load is a refusal, not a skip. The first
// version dropped it silently and reported "1 files in one process, 3/3" for a two-file invocation: a
// count that describes a subset is the exact failure this tool exists to expose in the gate, and it
// would have been reproduced here instead. `.mjs` tests are node:test files with their own process
// model, so they are named as unsupported rather than half-run.
const unsupported = [];
for (const target of targets) {
  const stats = await stat(target).catch(() => null);
  if (stats?.isFile() && !files.includes(target)) unsupported.push(target);
}
if (unsupported.length > 0) {
  for (const target of unsupported) console.error(`run-many: cannot run ${target} here (Deno-style *_test.ts / *.test.ts only; .mjs tests run under node --test)`);
  process.exit(2);
}
if (files.length === 0) {
  console.error("run-many: no .ts test files found");
  process.exit(1);
}

const loadFailures = [];
for (const file of files) {
  try {
    await import(pathToFileURL(path.resolve(file)).href);
  } catch (error) {
    loadFailures.push(`${file} :: load: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
}

const result = await runRegisteredTests();
for (const failure of result.failures) console.log(`FAIL  ${failure}`);
for (const failure of loadFailures) console.log(`FAIL  ${failure}`);
console.log(`\n${files.length} files in one process, ${result.passed}/${result.total} tests pass${result.ignored ? ` (${result.ignored} ignored)` : ""}, ${result.failures.length + loadFailures.length} failure(s)`);
process.exit(result.failures.length + loadFailures.length === 0 ? 0 : 1);
