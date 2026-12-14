// supabase/functions/_shared/failure_matrix_citations_test.ts
//
// The matrix's other half. `failure_matrix_test.ts` checks the document's shape - codes, cells,
// sentences, counts. It does not read the column that names the test, and that column is hand-typed
// prose: a row could cite a test that does not exist, or one that runs nowhere, and the gate would
// stay green. That is a record of proof that was never produced, which is worse than no record.
//
// So this file checks the citations themselves: every test file a row names exists, every deno test
// file it names is in the CI run list, and the test name it quotes is in the file.
//
// Run with --allow-read (it reads the tree). A gate that needs a flag can quietly stop running, so
// the workflow line that calls it carries the flag, and the reconciling test below fails if the
// matrix names a file that is on no list.

import matrixText from "../../../docs/testing/failure-matrix.md" with { type: "text" };

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const ROOT = new URL("../../../", import.meta.url);
const WORKFLOW = new URL("../../../.github/workflows/verify-agent-queue.yml", import.meta.url);
const workflowText = await Deno.readTextFile(WORKFLOW);

const rows = matrixText
  .split("\n")
  .filter((line) => /^\|\s*\d+\s*\|/.test(line))
  .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));

/** Every path in a cell that looks like a test file. */
const TEST_PATH = /(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]*(?:test|spec)[A-Za-z0-9_.-]*\.tsx?/g;

/** Where a cited path lives, from the form the matrix uses for it. */
function repoPath(cited: string): string | null {
  if (cited.startsWith("apps/mobile/")) return cited;
  if (cited.startsWith("supabase/functions/")) return cited;
  if (cited.startsWith("_shared/")) return `supabase/functions/${cited}`;
  if (cited.startsWith("ai-router/")) return `supabase/functions/${cited}`;
  if (cited.startsWith("agent/") || cited.startsWith("skills/")) return `supabase/functions/ai-router/${cited}`;
  return null;
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(new URL(path, ROOT));
    return true;
  } catch {
    return false;
  }
}

type Citation = { row: string; cited: string; path: string; name: string | null };

const citations: Citation[] = [];
const unresolved: string[] = [];

/** A name with a placeholder is a template in the file, so both sides are normalised to one wildcard. */
function asPattern(name: string): RegExp {
  const escaped = name
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/<[^>]+>/g, "\u0001")
    .split("\u0001")
    .join("[\\s\\S]*");
  return new RegExp(escaped);
}

function fileAsPatternText(text: string): string {
  // `${shape.label}` in a test title is the same wildcard as `<shape>` in the document.
  return text.replace(/\$\{[^}]+\}/g, "\u0001");
}

for (const row of rows) {
  const cell = row[5] ?? "";
  if (cell.length === 0) {
    unresolved.push(`row ${row[0]}: no test column at all`);
    continue;
  }
  // One cell can cite several tests, separated by ";" or by ", and ".
  // A parenthetical in a cell is the row's own note, not part of any name: drop them before
  // splitting, or a note that contains "; " cuts a name in half.
  const cleaned = cell.replace(/\s*\([^)]*\)/g, "");
  const segments = cleaned.split(/;\s*|,\s*and\s+/);
  let lastDir = "";
  for (const segment of segments) {
    const found = segment.match(TEST_PATH);
    if (!found) continue;
    let cited = found[0];
    if (!cited.includes("/") && lastDir) cited = `${lastDir}${cited}`;
    const path = repoPath(cited);
    if (!path) {
      unresolved.push(`row ${row[0]}: "${cited}" is not a path this gate can resolve`);
      continue;
    }
    lastDir = path.slice(0, path.lastIndexOf("/") + 1);
    let name = segment.slice(segment.indexOf(found[0]) + found[0].length);
    name = name.startsWith("::") ? name.slice(2) : "";
    name = name.replace(/\s+/g, " ").trim().replace(/[,.]$/, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
    citations.push({ row: row[0], cited, path, name: name.length > 0 ? name : null });
  }
}

Deno.test("every test a row cites is a file that exists", async () => {
  const missing: string[] = [];
  for (const citation of citations) {
    if (!(await exists(citation.path))) missing.push(`row ${citation.row}: ${citation.path}`);
  }
  check(missing.length === 0, `the matrix cites test files that are not in the tree:\n${missing.join("\n")}`);
});

// "Runs in CI" changed shape when the hand-listed test lines were deleted: CI now runs the whole tree,
// so a test runs if deno's discovery finds it. The check is the same question asked of the new harness,
// and it is blind-by-default in the same way: if the workflow stops running the tree, this fails.
const DISCOVERY_RUN = /deno test[^\n]*supabase\/functions\/(?:\s|$)/;
const DENO_TEST_FILE = /(?:^|\/)(?:[^/]*_test|[^/]*\.test|test)\.ts$/;

Deno.test("every deno test a row cites is discovered by the whole-tree run", () => {
  check(DISCOVERY_RUN.test(workflowText), "the workflow no longer runs the whole tree, so this check would be blind");
  const missing = citations
    .filter((citation) => citation.path.startsWith("supabase/functions/") && !DENO_TEST_FILE.test(citation.path))
    .map((citation) => `row ${citation.row}: ${citation.path} is not a file deno test would discover`);
  check(missing.length === 0, `the matrix cites deno tests the tree run would not pick up:\n${missing.join("\n")}`);
});

Deno.test("every test name a row quotes is in the file it names", async () => {
  const missing: string[] = [];
  for (const citation of citations) {
    if (!citation.name) continue;
    const text = await Deno.readTextFile(new URL(citation.path, ROOT)).catch(() => "");
    const haystack = fileAsPatternText(text);
    const pattern = asPattern(citation.name.length > 80 ? citation.name.slice(0, 80) : citation.name);
    if (!pattern.test(haystack)) missing.push(`row ${citation.row}: "${citation.name}" is not in ${citation.path}`);
  }
  check(missing.length === 0, `the matrix quotes test names that are not in their files:\n${missing.join("\n")}`);
});

Deno.test("a citation this gate cannot resolve is a defect, not a skip", () => {
  check(unresolved.length === 0, `unresolved citations:\n${unresolved.join("\n")}`);
});

// The general form of the day's lesson: every hand-maintained list gets a test that fails when the
// list and the disk disagree. This is the CI list's.
Deno.test("every deno test file the workflow names exists, and the tree run is the list now", async () => {
  const named = [...new Set(workflowText.match(/supabase\/functions\/[A-Za-z0-9_./-]*test[A-Za-z0-9_.-]*\.ts/g) ?? [])];
  if (named.length === 0) {
    // Stage 2: the hand-listed lines are gone, so the list is the tree itself. Prove the run that
    // makes it a list is still there, or this whole file is checking a harness nobody runs.
    check(DISCOVERY_RUN.test(workflowText), "no named tests and no whole-tree run: the suite would run nothing");
    return;
  }
  const missing: string[] = [];
  for (const path of named) {
    if (!(await exists(path))) missing.push(path);
  }
  check(missing.length === 0, `the workflow names test files that are not in the tree:\n${missing.join("\n")}`);
});
