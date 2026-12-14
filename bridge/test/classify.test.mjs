// The decision layer must answer the question it is asked.
//
// classify() decides whether a person is asked. Saying "auto" (no need to ask) about a path the
// bridge will never read is a wrong answer even though execute() refuses it afterwards: the
// answer a person would see is "I didn't need to ask you", about a file that was never an option.
//
//   node --test test/classify.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { classify, loadPolicy, DEFAULT_POLICY } from "../lib/exec.mjs";

const ROOT = "/tmp/solina-classify-test/root";

async function policyWithRoot() {
  await mkdir(join(ROOT, "notes"), { recursive: true });
  await writeFile(join(ROOT, "notes", "hello.txt"), "hi\n", "utf8");
  await writeFile(join(ROOT, "notes", ".env"), "SECRET=1\n", "utf8");
  return loadPolicy({ ...DEFAULT_POLICY, roots: [ROOT] }, { home: ROOT });
}

test("a read outside the allowed folders is refused, not silently allowed", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("fs.read", { path: "/etc/passwd" }, policy);
  assert.equal(verdict.decision, "refuse");
  assert.match(verdict.reason, /برّه الأماكن المسموح بيها/);
});

test("a read inside the allowed folders needs no person", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("fs.read", { path: join(ROOT, "notes", "hello.txt") }, policy);
  assert.equal(verdict.decision, "auto");
});

test("a write outside the allowed folders is refused before anyone is asked", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("fs.write", { path: "/etc/solina-should-never-exist" }, policy);
  assert.equal(verdict.decision, "refuse");
});

test("a shell command pointed at a folder outside the roots is refused", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("shell.run", { command: "ls", cwd: "/etc" }, policy);
  assert.equal(verdict.decision, "refuse");
});

test("a command with no cwd is judged on the command's own rule, not on a path", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("shell.run", { command: "echo hi" }, policy);
  assert.equal(verdict.decision, "approval");
});

test("a credentials file inside the folders still needs a person", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("fs.read", { path: join(ROOT, "notes", ".env") }, policy);
  assert.equal(verdict.decision, "approval");
});

test("a file that is simply not there is not a permission problem", async () => {
  const policy = await policyWithRoot();
  const verdict = await classify("fs.read", { path: join(ROOT, "notes", "missing.txt") }, policy);
  assert.equal(verdict.decision, "auto");
});

test("the server can raise the bar and never lower it", async () => {
  const policy = await policyWithRoot();
  const raised = await classify("fs.read", { path: join(ROOT, "notes", "hello.txt") }, policy, "required");
  assert.equal(raised.decision, "approval");
  const lowered = await classify("shell.run", { command: "echo hi" }, policy, "auto");
  assert.equal(lowered.decision, "approval");
});

test("cleanup", async () => {
  await rm("/tmp/solina-classify-test", { recursive: true, force: true });
});
