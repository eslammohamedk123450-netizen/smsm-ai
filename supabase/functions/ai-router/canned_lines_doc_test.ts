// Every sentence we write for the person is in docs/voice/canned-lines.md, and every row there is a
// sentence the code can still say.
//
// Owner's instruction 19 Dec 12:16: the table is read from the code, not from memory, because a list
// updated by hand lags. So this test reads both sides and compares them in both directions - a
// sentence added to a table without a row fails, and a row whose sentence no longer exists in the code
// fails too, so an edit has to land in both places in the same publish.
//
// It also holds the rule the fourth column exists for: every row states the fact the sentence tells
// the person. A row with an empty fourth column is a sentence nobody could say why we send.

import { FAILURE_SENTENCES, LIVE_SOURCE_ANSWER, liveSourceAnswer, OWNED_SENTENCES, PRESSURE_ANSWER, TRAIN_SOURCE_ANSWER } from "../_shared/turn_failure.ts";
import { WITHHELD_LINES } from "./agent/reviewer_claims.ts";

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const DOC = await Deno.readTextFile(new URL("../../../docs/voice/canned-lines.md", import.meta.url));

const inCode = new Set<string>([
  PRESSURE_ANSWER,
  LIVE_SOURCE_ANSWER,
  TRAIN_SOURCE_ANSWER,
  ...Object.values(FAILURE_SENTENCES),
  ...Object.values(OWNED_SENTENCES),
  ...WITHHELD_LINES,
]);

// One row per sentence, four cells. The separator row and the header are not rows.
const rows = DOC.split("\n")
  .filter((line) => line.startsWith("| ") && !line.startsWith("| الجملة") && !line.startsWith("| ---"))
  .map((line) => line.slice(1, -1).split(" | ").map((cell) => cell.trim()));

const inDoc = new Set(rows.map((cells) => cells[0] ?? ""));

Deno.test("every sentence the code can say has a row", () => {
  const missing = [...inCode].filter((sentence) => !inDoc.has(sentence));
  assert(missing.length === 0, `sentences in the code with no row in docs/voice/canned-lines.md: ${JSON.stringify(missing)}`);
});

Deno.test("every row is a sentence the code still says", () => {
  const stale = rows.map((cells) => cells[0]).filter((sentence) => !inCode.has(sentence));
  assert(stale.length === 0, `rows whose sentence is not in the code any more: ${JSON.stringify(stale)}`);
});

Deno.test("every row says when it appears and the fact it tells the person", () => {
  const thin = rows.filter((cells) => cells.length !== 4 || !cells[2] || !cells[3]).map((cells) => cells[0]);
  assert(thin.length === 0, `rows with an empty column: ${JSON.stringify(thin)}`);
  // One row per cause, not per sentence: two causes can honestly share a sentence (stream_error and
  // stream_incomplete do), and each still says when it appears. So the count is compared on distinct
  // sentences, and a duplicate row is only a defect when it duplicates a sentence with the same cause.
  assert(inDoc.size === inCode.size, `the table lists ${inDoc.size} distinct sentences for ${inCode.size} in the code`);
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const cells of rows) {
    const key = `${cells[0]}|${cells[1]}`;
    if (seen.has(key)) duplicates.push(String(cells[0]));
    seen.add(key);
  }
  assert(duplicates.length === 0, `the same sentence is listed twice for the same place: ${JSON.stringify(duplicates)}`);
});

Deno.test("moving the train sentence into a constant changed no behaviour", () => {
  // It was returned from inside the branch; it is returned from a named constant now. Same words, same
  // branch, same question.
  assert(liveSourceAnswer("مواعيد القطارات من طنطا للقاهرة") === TRAIN_SOURCE_ANSWER, "the train question no longer gets the train sentence");
  assert(liveSourceAnswer("سعر الدولار") === LIVE_SOURCE_ANSWER, "an unnamed question now gets the wrong sentence");
  assert(TRAIN_SOURCE_ANSWER.includes("enr.gov.eg"), "the named official source fell out of the sentence");
});
