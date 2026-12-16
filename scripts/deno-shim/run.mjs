#!/usr/bin/env node
// Run this repo's Deno-style .ts tests with node, where Deno is not installed.
//
// Usage: node --experimental-transform-types scripts/deno-shim/run.mjs [file or directory ...]
// With no arguments it walks supabase/functions for *_test.ts and *.test.ts.
//
// Every file runs in its own process. The run fails loudly - non-zero exit - when a test fails, when
// a file throws while loading, when a file registers no tests at all, or when a file exceeds the
// timeout. Nothing here can turn a broken test green.
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TIMEOUT_MS = Number(process.env.SHIM_TIMEOUT_MS ?? 120_000);

async function collect(target) {
  const stats = await import("node:fs/promises").then((fs) => fs.stat(target).catch(() => null));
  if (!stats) return [];
  if (stats.isFile()) return /_test\.ts$|\.test\.ts$/.test(target) ? [target] : [];
  const entries = await readdir(target, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const child = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      files.push(...await collect(child));
    } else if (/_test\.ts$|\.test\.ts$/.test(entry.name)) {
      files.push(child);
    }
  }
  return files;
}

const targets = process.argv.slice(2);
const files = targets.length ? (await Promise.all(targets.map(collect))).flat() : await collect(path.join(ROOT, "supabase/functions"));
files.sort();

if (files.length === 0) {
  console.error("no .ts test files found");
  process.exit(1);
}

const runOne = (file) => new Promise((resolve) => {
  const child = spawn(process.execPath, [
    "--experimental-transform-types",
    "--no-warnings",
    "--import", path.join(ROOT, "scripts/deno-shim/register.mjs"),
    path.join(ROOT, "scripts/deno-shim/run-one.mjs"),
    file,
  ], {
    cwd: ROOT,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  child.on("close", (code) => {
    clearTimeout(timer);
    const line = out.split("\n").find((value) => value.startsWith("__SHIM_RESULT__"));
    if (!line) {
      resolve({ file, loaded: false, total: 0, passed: 0, failures: [code === null || code === 137 ? "timed out" : `crashed: ${err.trim().split("\n").slice(-1)[0] ?? "no output"}`] });
      return;
    }
    resolve(JSON.parse(line.slice("__SHIM_RESULT__".length)));
  });
});

let filesPassed = 0;
let testsPassed = 0;
let testsTotal = 0;
const failures = [];

for (const file of files) {
  const result = await runOne(file);
  const relative = path.relative(ROOT, result.file);
  testsTotal += result.total;
  testsPassed += result.passed;
  const clean = result.failures.length === 0 && result.loaded && result.total > 0;
  if (clean) filesPassed += 1;
  console.log(`${clean ? "PASS" : "FAIL"}  ${result.passed}/${result.total}  ${relative}${result.ignored ? ` (${result.ignored} ignored)` : ""}`);
  for (const failure of result.failures) {
    console.log(`        ${failure}`);
    failures.push(`${relative} :: ${failure}`);
  }
  if (result.loaded && result.total === 0) {
    const note = "registered no tests";
    console.log(`        ${note}`);
    failures.push(`${relative} :: ${note}`);
  }
}

console.log(`\n${filesPassed}/${files.length} files pass, ${testsPassed}/${testsTotal} tests pass, ${failures.length} failure(s)`);
process.exit(failures.length === 0 && filesPassed === files.length ? 0 : 1);
