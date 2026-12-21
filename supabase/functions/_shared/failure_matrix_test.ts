// supabase/functions/_shared/failure_matrix_test.ts
//
// The failure matrix is a document, so nothing stops it drifting: a code renamed in the router, a row
// deleted, a count that no longer matches the table. This test is the document's own gate.
//
// It reads docs/testing/failure-matrix.md and checks three things:
//   1. every failure code the router can show a person appears in the matrix;
//   2. every row carries a sentence, and no row's sentence is English;
//   3. the counts in the header are the counts in the table.
//
// A row marked NONE is allowed: an open line is honest. A code with no row at all is not.

// Imported as text rather than read at run time: `deno test` runs without --allow-read, and a gate
// that needs a permission flag is a gate that quietly stops running.
import matrixText from "../../../docs/testing/failure-matrix.md" with { type: "text" };

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const lines = matrixText.split("\n");

const rows = lines
  .filter((line) => /^\|\s*\d+\s*\|/.test(line))
  .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));

const codesInMatrix = new Set<string>();
for (const row of rows) {
  for (const code of row[3].split("/")) {
    const clean = code.trim().replace(/^`|`$/g, "");
    if (clean && clean !== "-") codesInMatrix.add(clean);
  }
}
// The mapping table under "Where every code lands": a code that is a second name for a row already
// in the table, so the table stays at one line per behaviour while every code has a place.
const mapStart = lines.findIndex((line) => line.startsWith("## Where every code lands"));
if (mapStart >= 0) {
  for (const line of lines.slice(mapStart)) {
    const match = line.match(/^\|\s*`([a-z0-9_]+)`\s*\|/);
    if (match) codesInMatrix.add(match[1]);
  }
}

Deno.test("the matrix exists and carries its rows", () => {
  // 61 on 19 Dec: row 58 is `turn_deadline`, the turn's own wall clock, and row 61 is
  // `claim_stripped_unrepaired`, the withholding the claim guard caused on a draft the reviewer
  // approved. The count is here so a row cannot disappear quietly; it moves when a row is added on
  // purpose.
  // 62 on 21 Dec: row 62 is `search_no_trusted_source`, the search that ran and had every page refused
  // by the source policy - a search failure with its own sentence, not the pressure line.
  // 67 on 21 Dec: row 67 is `incomplete_answer`, the reply that answered part of the request and
  // dropped the rest - the turn the reviewer approved because the half it read was correct.
  check(rows.length === 67, `the matrix has ${rows.length} rows, not 67`);
});

Deno.test("every row carries a surface, a behaviour and a sentence", () => {
  for (const row of rows) {
    check(row.length === 7, `row ${row[0]} has ${row.length} cells, not 7`);
    check(row[1].length > 0, `row ${row[0]} names no surface`);
    check(row[2].length > 10, `row ${row[0]} states no behaviour`);
    check(row[4].length > 0, `row ${row[0]} shows no sentence`);
  }
});

Deno.test("no row's sentence is English", () => {
  for (const row of rows) {
    const sentence = row[4];
    if (sentence.startsWith("(")) continue;
    // A single product name ("Gmail") is allowed; an English phrase is not.
    const english = sentence.match(/[A-Za-z]{2,}(\s+[A-Za-z]{2,}){2,}/);
    check(!english, `row ${row[0]} shows an English phrase to the person: ${english?.[0] ?? ""}`);
  }
});

Deno.test("every failure code the router can show is a row in the matrix", async () => {
  const { PRESSURE_CODES, OWNED_CODES } = await import("./turn_failure.ts");
  const missing: string[] = [];
  for (const code of [...PRESSURE_CODES, ...OWNED_CODES]) {
    if (!codesInMatrix.has(code)) missing.push(code);
  }
  check(missing.length === 0, `codes with no row in the matrix: ${missing.join(", ")}`);
});

Deno.test("the header's counts are the table's counts", () => {
  const header = lines.find((line) => line.startsWith("**Rows:"));
  check(header, "the matrix has no counts line");
  const counted = (label: string): number => {
    const match = header.match(new RegExp(`${label}:\\s*(\\d+)`));
    check(match, `the counts line has no "${label}" count`);
    return Number(match[1]);
  };
  const proven = rows.filter((row) => row[6] === "PROVEN").length;
  const tested = rows.filter((row) => row[6] === "TEST").length;
  const none = rows.filter((row) => row[6] === "NONE").length;
  check(counted("Proven by removal") === proven, `header says ${counted("Proven by removal")} proven, the table has ${proven}`);
  check(
    counted("Test named, not yet proven by removal") === tested,
    `header says ${counted("Test named, not yet proven by removal")} tested, the table has ${tested}`,
  );
  check(counted("No test at all") === none, `header says ${counted("No test at all")} with no test, the table has ${none}`);
});

Deno.test("every row's gate mark is one of the three", () => {
  for (const row of rows) {
    check(["PROVEN", "TEST", "NONE"].includes(row[6]), `row ${row[0]} carries the mark "${row[6]}"`);
  }
});
