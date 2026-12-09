// The skills runner: run every skill's test, then write the gate.
//
//   deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
//     supabase/functions/ai-router/skills/verify/run.ts
//
// What it does, in order:
//   1. finds every `skills/tests/*.test.ts` and runs them in one `deno test` pass, with a JUnit
//      report so each test's name, file and result can be read back;
//   2. attributes each test to a skill by name ("document.word: ..."), and refuses to guess: a test
//      that names no skill and is not a `gate:` self-test fails the run;
//   3. writes `registry-gate.ts`, which is what `registry.ts` reads. A skill with no test, or with a
//      failing test, is written as refused and is not offered to the planner;
//   4. writes `VERIFY.md` (what ran, what passed, what is blocked and why) and `QUEUE.md` (the loop:
//      which skill is next).
//
// `--check` runs everything but writes nothing, and exits non-zero when the committed gate does not
// match what a fresh run would produce. That is the pre-merge check.
import { ALL_CATALOG_ONLY, ALL_SKILLS } from "../all.ts";
import {
  GATE_VERSION,
  INFRA_TEST_PREFIX,
  skillIdOfName,
  specFingerprint,
  type GateEntry,
  type GateFile,
  type GateRefusal,
} from "../gate.ts";

const TESTS_DIR = new URL("../tests/", import.meta.url);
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

function testFiles(): string[] {
  return [...Deno.readDirSync(TESTS_DIR)]
    .filter((entry) => entry.isFile && entry.name.endsWith(".test.ts"))
    .map((entry) => new URL(entry.name, TESTS_DIR))
    .sort((a, b) => a.pathname.localeCompare(b.pathname))
    .map((url) => url.pathname);
}

async function runTests(files: string[]): Promise<{ cases: Case[]; output: string; code: number; ms: number }> {
  const junitPath = await Deno.makeTempFile({ suffix: ".xml" });
  const started = performance.now();
  const command = new Deno.Command(Deno.execPath(), {
    cwd: REPO_ROOT,
    args: [
      "test",
      // The repo's deno.lock covers the app's npm graph too; a test run must not rewrite it.
      "--no-lock",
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

const files = testFiles();
if (files.length === 0) {
  console.error("no test files under skills/tests/ - refusing to write a gate with nothing proven");
  Deno.exit(2);
}

const ids = ALL_SKILLS.map((skill) => skill.id);
const { cases, output, code, ms } = await runTests(files);

const infra = cases.filter((item) => item.name.startsWith(INFRA_TEST_PREFIX));
const infraFailures = infra.filter((item) => item.failure !== null);

// A run that never got as far as running a test - a type error, a missing import, a dead network -
// must not be reported as "no test". Nothing was proven, and the gate says so in those words.
if (cases.length === 0) {
  const reason = output.split("\n").filter((line) => /error/i.test(line)).slice(0, 3).join(" ").trim();
  infraFailures.push({ name: `${INFRA_TEST_PREFIX}the test run itself`, file: "", timeMs: ms, failure: reason || `deno test exited ${code} without running a test` });
}
const skillCases = cases.filter((item) => !item.name.startsWith(INFRA_TEST_PREFIX));

const unattributed = skillCases.filter((item) => skillIdOfName(item.name, ids) === null);
if (unattributed.length > 0) {
  console.error("these tests name no skill, so they prove nothing about one:");
  for (const item of unattributed) console.error(`  - ${item.name}`);
  console.error('name a test after the skill it proves: "<skill.id>: <what it proves>"');
  Deno.exit(2);
}

const bySkill = new Map<string, Case[]>();
for (const item of skillCases) {
  const id = skillIdOfName(item.name, ids)!;
  bySkill.set(id, [...(bySkill.get(id) ?? []), item]);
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
  const files = [...new Set(own.map((item) => item.file.split("/").pop() ?? item.file))].sort();
  const sources = files.map((name) => Deno.readTextFileSync(new URL(name, TESTS_DIR)));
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
    Deno.exit(1);
  }
  console.log("committed gate matches: every registered skill is still the code that was tested");
  if (refused.length > 0) console.log(`${refused.length} skill(s) are refused in this gate; that is recorded in the gate and in VERIFY.md, not drift`);
  // --check answers one question: does the committed gate match a fresh run? A refusal is a state
  // the gate records, not drift, so it does not fail the check.
  Deno.exit(0);
}

Deno.writeTextFileSync(GATE_FILE, gateSource(gate));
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

console.log(output.trimEnd());
console.log("");
console.log(`skills: ${verified.length} registered, ${refused.length} refused, ${totalTests} tests in ${gate.runMs} ms`);
for (const entry of refused) {
  console.log(`  refused ${entry.id} (${entry.reason})${entry.detail ? `: ${entry.detail.slice(0, 120)}` : ""}`);
}
console.log(`wrote ${GATE_FILE.pathname}, VERIFY.md, QUEUE.md`);

Deno.exit(failedTests.length > 0 || refused.length > 0 ? 1 : 0);
