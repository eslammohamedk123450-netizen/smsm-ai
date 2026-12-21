// The skills runner: run every skill's test, then write the gate.
//
//   deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//     supabase/functions/ai-router/skills/verify/run.ts
//
// What it does, in order:
//   1. finds every `skills/tests/*.test.ts`, plus the test files the family lanes keep beside their
//      own family, and runs them in one `deno test` pass, with a JUnit report so each test's name,
//      file and result can be read back;
//   2. attributes each test to a skill by name ("document.word: ..."), and refuses to guess: a test
//      in `tests/` that names no skill and is not a `gate:` self-test fails the run. A family
//      lane's own test file may also carry family-level tests (a family that refuses with no
//      connection, the planner's split of reads and writes); they register nothing, and a failure
//      in one of them means nothing in the run is proven;
//   3. writes `registry-gate.ts`, which is what `registry.ts` reads. A skill with no test, or with a
//      failing test, is written as refused and is not offered to the planner;
//   4. writes `VERIFY.md` (what ran, what passed, what is blocked and why) and `QUEUE.md` (the loop:
//      which skill is next).
//
// `--check` runs everything but writes nothing, and exits non-zero when the committed gate does not
// match what a fresh run would produce. That is the pre-merge check.
//
// While the tests run, the gate is held open: a test that inspects the planner surface (a family
// lane's "the planner sees these skills, and only the writes are gated") has to see the family it
// is proving, and that family is not registered yet on the run that first proves it. The real gate
// is written before this process exits; if the run throws instead, the gate it found is put back.
import { ALL_CATALOG_ONLY, ALL_SKILLS } from "../all.ts";
import { guardGateFile, refuseAnonymousTests } from "./gate_guard.ts";
import {
  GATE_VERSION,
  INFRA_TEST_PREFIX,
  skillIdsNamedBy,
  specFingerprint,
  type GateEntry,
  type GateFile,
  type GateRefusal,
} from "../gate.ts";

const TESTS_DIR = new URL("../tests/", import.meta.url);
const SKILLS_DIR = new URL("../", import.meta.url);
const REPO_ROOT = new URL("../../../../../", import.meta.url).pathname.replace(/\/$/, "");
const GATE_FILE = new URL("../registry-gate.ts", import.meta.url);
const REPORT_FILE = new URL("../VERIFY.md", import.meta.url);
const QUEUE_FILE = new URL("../QUEUE.md", import.meta.url);
const checkOnly = Deno.args.includes("--check");

interface Case {
  name: string;
  file: string;
  timeMs: number;
  failure: string | null;
}

const decodeXml = (value: string): string =>
  value
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const stripAnsi = (value: string): string => value.replace(/\u001b\[[0-9;]*m/g, "");

function parseJunit(xml: string): Case[] {
  const cases: Case[] = [];
  const chunks = xml.split("<testcase ").slice(1);
  for (const chunk of chunks) {
    const head = chunk.slice(0, chunk.indexOf(">"));
    const name = /name="([^"]*)"/.exec(head)?.[1];
    if (!name) continue;
    const failure = chunk.includes("<failure")
      ? decodeXml(/<failure message="([\s\S]*?)"/.exec(chunk)?.[1] ?? "failed")
      : null;
    cases.push({
      name: decodeXml(name),
      file: decodeXml(/classname="([^"]*)"/.exec(head)?.[1] ?? ""),
      timeMs: Math.round(Number(/time="([^"]*)"/.exec(head)?.[1] ?? "0") * 1000),
      failure: failure === null ? null : stripAnsi(failure).replace(/\s+/g, " ").trim().slice(0, 300),
    });
  }
  return cases;
}

/**
 * Every test file in the skills tree runs, found by walking it, not by a hand-written list.
 *
 * The list this replaces had eight names and quietly missed two real test files (gmail/connect and
 * gmail/shapes), so thirteen tests counted for nothing at registration. A list that must be
 * remembered is a list that will be wrong; the glob cannot forget.
 */
const TEST_FILE_PATTERN = /(?:\.test|_test)\.ts$/;
const TEST_FILE_SKIP = new Set(["node_modules", "verify", "studio", "tests/fixtures"]);

function walkForTests(dir: string, depth = 0): string[] {
  if (depth > 6) return [];
  const found: string[] = [];
  for (const entry of Deno.readDirSync(dir)) {
    if (entry.name.startsWith(".") || TEST_FILE_SKIP.has(entry.name)) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory) found.push(...walkForTests(path, depth + 1));
    else if (entry.isFile && TEST_FILE_PATTERN.test(entry.name)) found.push(path);
  }
  return found;
}

function testFiles(): string[] {
  const canonical = [...Deno.readDirSync(TESTS_DIR)]
    .filter((entry) => entry.isFile && TEST_FILE_PATTERN.test(entry.name))
    .map((entry) => new URL(entry.name, TESTS_DIR).pathname);
  const walked = walkForTests(SKILLS_DIR.pathname);
  return [...new Set([...canonical, ...walked])].sort((a, b) => a.localeCompare(b));
}

/** The path a test file is recorded under: relative to the skills directory, so the gate can read
 *  the exact source its fingerprint was taken from wherever that file lives. */
function skillRelative(file: string): string {
  const marker = "/skills/";
  const at = file.indexOf(marker);
  return at === -1 ? (file.split("/").pop() ?? file) : file.slice(at + marker.length);
}

async function runTests(files: string[]): Promise<{ cases: Case[]; output: string; code: number; ms: number }> {
  const junitPath = await Deno.makeTempFile({ suffix: ".xml" });
  const started = performance.now();
  const command = new Deno.Command(Deno.execPath(), {
    cwd: REPO_ROOT,
    // The gate test runs this generator, and this generator runs the gate test. Without this flag
    // in the child's environment the two recurse until the nested run dies, and every skill is then
    // written as infra_failed: measured on 15 Dec as "0 registered, 195 refused", and on the GitHub
    // runner on 13 Dec as "0 registered, 114 refused", which is why the test was reverted then. The
    // guard belongs here, in the caller that spawns the run, not in whoever remembers to export it.
    env: { SKILL_GATE_CHECK_NESTED: "1" },
    args: [
      "test",
      // The repo's deno.lock covers the app's npm graph too; a test run must not rewrite it.
      "--no-lock",
      // No deno.json here, so the npm graph has to resolve the same way CI resolves it.
      "--node-modules-dir=auto",
      "--allow-read",
      "--allow-write",
      "--allow-env",
      "--allow-net",
      "--reporter=pretty",
      `--junit-path=${junitPath}`,
      ...files,
    ],
    stdout: "piped",
    stderr: "piped",
  });
  const { code, stdout, stderr } = await command.output();
  const ms = Math.round(performance.now() - started);
  const xml = await Deno.readTextFile(junitPath).catch(() => "");
  await Deno.remove(junitPath).catch(() => undefined);
  const output = stripAnsi(new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr));
  return { cases: parseJunit(xml), output, code, ms };
}

function gateSource(gate: GateFile): string {
  return [
    "// GENERATED FILE - do not edit by hand.",
    "// Written by skills/verify/run.ts from a real test run. A skill appears in `verified` only",
    "// because its own tests ran and passed; everything else is refused with the reason.",
    "// Regenerate: deno run --allow-read --allow-write --allow-run --allow-env --allow-net \\",
    "//   supabase/functions/ai-router/skills/verify/run.ts",
    'import type { GateFile } from "./gate.ts";',
    "",
    `export const SKILL_GATE: GateFile = ${JSON.stringify(gate, null, 2)};`,
    "",
  ].join("\n");
}

function committedGate(): GateFile | null {
  try {
    const source = Deno.readTextFileSync(GATE_FILE);
    const json = source.slice(source.indexOf("= {") + 2, source.lastIndexOf("}") + 1);
    return JSON.parse(json) as GateFile;
  } catch {
    return null;
  }
}

const previousGate = Deno.readTextFileSync(GATE_FILE);
// Every exit below goes through this: the placeholder gate on disk must not outlive the run.
const gateFile = guardGateFile(GATE_FILE.pathname, previousGate, {
  write: (path, source) => Deno.writeTextFileSync(path, source),
  exit: (code) => Deno.exit(code),
});

// The guard covers every exit this process chooses. It does not cover the ones chosen for it, and a
// killed run is exactly how the bootstrap placeholder survived into a commit on 22 Dec: the suite ran
// under a timeout, the child was killed mid-run, and the file on disk was the fake. A signal is an
// exit too, so it restores before it dies. `try` because a platform without signal support must not
// lose the run over this.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  try {
    Deno.addSignalListener(signal, () => gateFile.finish(signal === "SIGINT" ? 130 : 143));
  } catch {
    // Not supported here; the test that drives this file restores its own copy.
  }
}

const files = testFiles();
if (files.length === 0) {
  console.error("no test files under skills/tests/ - refusing to write a gate with nothing proven");
  gateFile.finish(2);
}

const ids = ALL_SKILLS.map((skill) => skill.id);

/** Every skill registered, for the length of one test run. Never committed: the runner replaces it
 *  with the real gate before it exits, and puts the previous gate back if the run throws. */
function openGateSource(): string {
  const now = new Date().toISOString();
  const open: GateFile = {
    version: GATE_VERSION,
    generatedAt: now,
    runMs: 0,
    deno: Deno.version.deno,
    verified: ALL_SKILLS.map((skill) => ({ id: skill.id, fingerprint: "bootstrap", tests: [], files: [], at: now })),
    refused: [],
  };
  return gateSource(open);
}

let cases: Case[] = [];
let output = "";
let code = 0;
let ms = 0;
try {
  // A generated file that changes size without saying so is how 18 Dec went wrong: the gate was
  // rewritten from 2425 lines to 1374 and read as a result. The runner says what it did to the file,
  // before and after, so the line is in the output of every run and a silent rewrite cannot happen.
  console.log(`regenerated registry-gate: ${previousGate.split("\n").length} -> ${openGateSource().split("\n").length} lines (placeholder, run starting)`);
  Deno.writeTextFileSync(GATE_FILE, openGateSource());
  ({ cases, output, code, ms } = await runTests(files));
} catch (error) {
  gateFile.restore();
  throw error;
}

const infra = cases.filter((item) => item.name.startsWith(INFRA_TEST_PREFIX));
const infraFailures = infra.filter((item) => item.failure !== null);

// A run that never got as far as running a test - a type error, a missing import, a dead network -
// must not be reported as "no test". Nothing was proven, and the gate says so in those words.
if (cases.length === 0) {
  const reason = output.split("\n").filter((line) => /error/i.test(line)).slice(0, 3).join(" ").trim();
  infraFailures.push({ name: `${INFRA_TEST_PREFIX}the test run itself`, file: "", timeMs: ms, failure: reason || `deno test exited ${code} without running a test` });
}
const skillCases = cases.filter((item) => !item.name.startsWith(INFRA_TEST_PREFIX));

const unattributed = skillCases.filter((item) => skillIdsNamedBy(item.name, ids).length === 0);

// A test in `tests/` must name the skill it proves: there is no other reason for it to exist.
const anonymous = unattributed.filter((item) => skillRelative(item.file).startsWith("tests/"));
if (anonymous.length > 0) refuseAnonymousTests(anonymous.map((item) => item.name), gateFile);

// A lane's own test file may also carry family-level tests. They register no skill, but they are
// still proof: if one fails, the run proved nothing and every skill is refused as infra_failed.
const familyCases = unattributed.filter((item) => !skillRelative(item.file).startsWith("tests/"));
for (const item of familyCases) {
  if (item.failure !== null) infraFailures.push(item);
}

const bySkill = new Map<string, Case[]>();
for (const item of skillCases) {
  // A test may prove more than one skill: it counts for each one it names.
  for (const id of skillIdsNamedBy(item.name, ids)) {
    bySkill.set(id, [...(bySkill.get(id) ?? []), item]);
  }
}

const verified: GateEntry[] = [];
const refused: GateRefusal[] = [];
const at = new Date().toISOString();

for (const skill of ALL_SKILLS) {
  const own = bySkill.get(skill.id) ?? [];
  const tests = own.map((item) => item.name);
  const failed = own.find((item) => item.failure !== null);

  if (infraFailures.length > 0) {
    refused.push({ id: skill.id, reason: "infra_failed", tests, detail: infraFailures[0].failure ?? "" });
    continue;
  }
  if (own.length === 0) {
    refused.push({ id: skill.id, reason: "no_test", tests: [], detail: "" });
    continue;
  }
  if (failed) {
    refused.push({ id: skill.id, reason: "test_failed", tests, detail: failed.failure ?? "" });
    continue;
  }
  // Which files proved it, by basename: the gate records them so a later freshness check reads
  // exactly the sources this fingerprint was taken from, instead of guessing from the test names.
  const files = [...new Set(own.map((item) => skillRelative(item.file)))].sort();
  const sources = files.map((name) => Deno.readTextFileSync(new URL(name, SKILLS_DIR)));
  verified.push({ id: skill.id, fingerprint: specFingerprint(skill, sources), tests, files, at });
}

const gate: GateFile = {
  version: GATE_VERSION,
  generatedAt: at,
  runMs: ms,
  deno: Deno.version.deno,
  verified,
  refused,
};

const totalTests = cases.length;
const failedTests = cases.filter((item) => item.failure !== null);

const report: string[] = [
  "# Skill verification",
  "",
  "Generated by `skills/verify/run.ts`. Do not edit: re-run the runner.",
  "",
  `- run at: ${gate.generatedAt}`,
  `- deno: ${gate.deno}`,
  `- tests: ${totalTests} (${failedTests.length} failed) in ${gate.runMs} ms`,
  `- family-level tests, which prove a family and register no skill: ${familyCases.length}`,
  `- skills defined: ${ALL_SKILLS.length} callable candidates + ${ALL_CATALOG_ONLY.length} catalogued only`,
  `- registered (tests passed): **${verified.length}**`,
  `- refused: **${refused.length}**`,
  "",
  "## Registered",
  "",
  "| skill | tests |",
  "|-------|-------|",
  ...verified.map((entry) => `| \`${entry.id}\` | ${entry.tests.length} |`),
  "",
  "## Refused",
  "",
];

if (refused.length === 0) {
  report.push("None. Every skill that claims to run here has a passing test.");
} else {
  report.push("| skill | reason | what the test said |", "|-------|--------|--------------------|");
  for (const entry of refused) {
    const detail = entry.detail ? entry.detail.replace(/\|/g, "\\|") : "-";
    report.push(`| \`${entry.id}\` | ${entry.reason} | ${detail} |`);
  }
}

report.push(
  "",
  "## Catalogued but not runnable here",
  "",
  "These were never callable on this platform: their Studio dependency is not mapped yet, so there",
  "is nothing to test until that work lands.",
  "",
  ...ALL_CATALOG_ONLY.map((skill) => `- \`${skill.id}\` - ${(skill.needs ?? []).join("; ")}`),
  "",
);

const queue = [...ALL_SKILLS.filter((skill) => !verified.some((entry) => entry.id === skill.id))];

if (checkOnly) {
  // --check writes nothing: put the gate it found back before it answers.
  gateFile.restore();
  const committed = committedGate();
  const same = committed !== null &&
    JSON.stringify(committed.verified.map((entry) => [entry.id, entry.fingerprint])) ===
      JSON.stringify(verified.map((entry) => [entry.id, entry.fingerprint])) &&
    JSON.stringify(committed.refused.map((entry) => [entry.id, entry.reason])) ===
      JSON.stringify(refused.map((entry) => [entry.id, entry.reason]));

  console.log(`tests: ${totalTests} run, ${failedTests.length} failed, ${gate.runMs} ms`);
  console.log(`gate: ${verified.length} registered, ${refused.length} refused`);
  if (!same) {
    console.log("\nthe committed gate does not match a fresh run:");
    for (const entry of verified) {
      const was = committed?.verified.find((item) => item.id === entry.id);
      if (!was) console.log(`  + ${entry.id} would be registered`);
      else if (was.fingerprint !== entry.fingerprint) console.log(`  ~ ${entry.id} changed since it was tested`);
    }
    for (const entry of committed?.verified ?? []) {
      if (!verified.some((item) => item.id === entry.id)) console.log(`  - ${entry.id} is no longer registered`);
    }
    gateFile.finish(1);
  }
  console.log("committed gate matches: every registered skill is still the code that was tested");
  if (refused.length > 0) console.log(`${refused.length} skill(s) are refused in this gate; that is recorded in the gate and in VERIFY.md, not drift`);
  // --check answers one question: does the committed gate match a fresh run? A refusal is a state
  // the gate records, not drift, so it does not fail the check.
  gateFile.finish(0);
}

Deno.writeTextFileSync(REPORT_FILE, report.join("\n") + "\n");
Deno.writeTextFileSync(
  QUEUE_FILE,
  [
    "# Skill queue",
    "",
    "The loop: a skill is registered only when its test passes, and the next unregistered skill is",
    "the next thing to write a test for.",
    "",
    "```",
    "write the test  ->  run skills/verify/run.ts  ->  passing: registered, the planner gets it",
    "                                              ->  failing or missing: refused, with the reason",
    "```",
    "",
    `Registered today: **${verified.length}** of ${ALL_SKILLS.length}.`,
    "",
  ].join("\n") + (queue.length === 0
    ? "\nNothing is waiting: every skill that claims to run here is tested and registered.\n"
    : "\n" + queue.map((skill, index) => {
      const refusal = refused.find((entry) => entry.id === skill.id);
      const state = refusal ? `refused: ${refusal.reason}` : "refused: no_test";
      return `${index + 1}. \`${skill.id}\` - ${skill.family} (${state})`;
    }).join("\n") + "\n"),
);

// The gate is written last, so the file on disk stays the bootstrap gate for as short a time as
// possible. A hard kill between the bootstrap write and this line leaves it behind; `--check` and
// skills_verify.ts both flag such a gate, and `git status` shows the generated file modified.
Deno.writeTextFileSync(GATE_FILE, gateSource(gate));
console.log(`regenerated registry-gate: ${previousGate.split("\n").length} -> ${gateSource(gate).split("\n").length} lines, ${verified.length} registered, ${refused.length} refused, ${gate.runMs} ms`);
gateFile.settle();

console.log(output.trimEnd());
console.log("");
console.log(`skills: ${verified.length} registered, ${refused.length} refused, ${totalTests} tests in ${gate.runMs} ms`);
for (const entry of refused) {
  console.log(`  refused ${entry.id} (${entry.reason})${entry.detail ? `: ${entry.detail.slice(0, 120)}` : ""}`);
}
console.log(`wrote ${GATE_FILE.pathname}, VERIFY.md, QUEUE.md`);

gateFile.finish(failedTests.length > 0 || refused.length > 0 ? 1 : 0);
