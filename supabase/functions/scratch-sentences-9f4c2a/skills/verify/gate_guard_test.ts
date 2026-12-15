import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guardGateFile, refuseAnonymousTests } from "./gate_guard.ts";

const PREVIOUS = [
  "// GENERATED FILE - do not edit by hand.",
  'export const SKILL_GATE = { "generatedAt": "2026-12-14T11:05:57.208Z" };',
  "",
].join("\n");

const PLACEHOLDER = [
  "// GENERATED FILE - do not edit by hand.",
  'export const SKILL_GATE = { "generatedAt": "now", "verified": [{ "fingerprint": "bootstrap" }] };',
  "",
].join("\n");

function tempGate(): string {
  const dir = mkdtempSync(join(tmpdir(), "gate-guard-"));
  const path = join(dir, "registry-gate.ts");
  writeFileSync(path, PREVIOUS);
  return path;
}

/** An exit that records the code and unwinds, standing in for Deno.exit inside a test runner. */
function recorder(): { exit: (code: number) => never; code: () => number | null } {
  let seen: number | null = null;
  return {
    exit(code: number): never {
      seen = code;
      throw new Error(`exit:${code}`);
    },
    code: () => seen,
  };
}

Deno.test("gate guard: the anonymous-test refusal puts the gate it found back, byte for byte", () => {
  const path = tempGate();
  // The runner's placeholder is on disk, which is the state the hazard is about.
  writeFileSync(path, PLACEHOLDER);
  const rec = recorder();
  const guard = guardGateFile(path, PREVIOUS, { write: writeFileSync, exit: rec.exit });

  let threw = false;
  try {
    refuseAnonymousTests(["contributions: two reads and one carded write"], guard);
  } catch {
    threw = true;
  }

  assert(threw, "the refusal must not return");
  assertEquals(rec.code(), 2);
  assertEquals(readFileSync(path, "utf8"), PREVIOUS, "the placeholder outlived the refused run");
});

Deno.test("gate guard: a thrown run is restored too, and so is a plain finish", () => {
  const path = tempGate();
  writeFileSync(path, PLACEHOLDER);
  const rec = recorder();
  const guard = guardGateFile(path, PREVIOUS, { write: writeFileSync, exit: rec.exit });
  assert(guard.restore());
  assertEquals(readFileSync(path, "utf8"), PREVIOUS);

  writeFileSync(path, PLACEHOLDER);
  try {
    guard.finish(1);
  } catch {
    // the injected exit
  }
  assertEquals(rec.code(), 1);
  assertEquals(readFileSync(path, "utf8"), PREVIOUS);
});

Deno.test("gate guard: once the real gate is written, an exit leaves it alone", () => {
  const path = tempGate();
  const real = "// GENERATED FILE - do not edit by hand.\n// a real run\n";
  const rec = recorder();
  const guard = guardGateFile(path, PREVIOUS, { write: writeFileSync, exit: rec.exit });
  writeFileSync(path, real);
  guard.settle();

  assertEquals(guard.restore(), false);
  try {
    guard.finish(1);
  } catch {
    // the injected exit
  }
  assertEquals(rec.code(), 1);
  assertEquals(readFileSync(path, "utf8"), real, "a finished run must keep the gate it wrote");
});

Deno.test("gate guard: run.ts has no exit that skips the guard", () => {
  // The guarantee above holds only while every exit goes through finish(). One bare Deno.exit
  // added later puts the placeholder back on the table, so the file is checked rather than trusted.
  const source = readFileSync(new URL("./run.ts", import.meta.url), "utf8");
  const exits = source.split("\n")
    .map((line, index) => ({ line: line.trim(), index: index + 1 }))
    .filter((item) => item.line.includes("Deno.exit(") && !item.line.startsWith("//"));
  assertEquals(exits.length, 1, `bare exits at lines ${exits.map((item) => item.index).join(",")}`);
  assert(exits[0].line.includes("exit: (code) => Deno.exit(code)"), `the one exit must be the guard's: ${exits[0].line}`);
});
