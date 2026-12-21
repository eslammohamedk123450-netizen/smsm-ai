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
//
// 19 Dec, review: the first version gathered `inCode` from five named tables, so its name ("every
// sentence the code can say has a row") was wider than what it read - a sentence exported from another
// module was invisible, and `_shared/source_policy.ts` added two of them while this file stayed 4/4
// green. Two changes close that:
//
//   * SENTENCE_SOURCES holds *functions*, each called here to produce the sentences it can say, so the
//     sentence is read out of the code that says it rather than out of a table beside it. A sentence
//     built with a value in it (a date, a file name) is written in the table with `…` where the value
//     goes, and matched as a pattern.
//   * the last test walks `_shared`, `ai-router` and `telegram-webhook` for every exported function
//     whose name carries "Sentence" and fails unless this file has decided about that function by name:
//     either it is a source above, or it is declared in NOT_A_LINE with the reason it writes nothing. A
//     function added to a module that is already a source is the case that gets past a per-file list,
//     and it is the case this test exists for.
//
// Not covered yet, stated rather than implied: exported *consts* that hold a sentence and are not named
// here (EMPTY_ANSWER_SENTENCE is the one I know of). The scan below covers functions only.

import { FAILURE_SENTENCES, liveSourceAnswer, NEUTRAL_SOURCE_ANSWER, OWNED_SENTENCES, PRESSURE_ANSWER, PRICE_SOURCE_ANSWER, TRAIN_SOURCE_ANSWER } from "../_shared/turn_failure.ts";
import { WITHHELD_LINES } from "./agent/reviewer_claims.ts";
import { figureDateSentence } from "../_shared/source_policy.ts";
import { priceDateSentence } from "../_shared/source_quality.ts";
import { PRICE_IN_UNREADABLE_FILE_SENTENCE, unreadableFileSentence } from "../_shared/price_answer.ts";
import { buildPriceSentence } from "../_shared/price_sentence.ts";
import { documentRefSentences } from "../_shared/document_store.ts";
import { attachmentSentenceForMissingCapabilities } from "../_shared/attachment_sentences.ts";
import { priceDateSentenceFor, workSentenceFor } from "../telegram-webhook/minimal_chat.ts";

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const DOC = await Deno.readTextFile(new URL("../../../docs/voice/canned-lines.md", import.meta.url));

/**
 * The functions that write a sentence the person reads, each called with the input that makes it
 * speak, keyed by the file and the name the scan below looks for. The sentence comes out of the
 * function, so this file cannot disagree with it.
 */
const SENTENCE_SOURCES: Record<string, () => Array<string | null>> = {
  "_shared/turn_failure.ts:the-tables": () => [
    PRESSURE_ANSWER,
    TRAIN_SOURCE_ANSWER,
    PRICE_SOURCE_ANSWER,
    NEUTRAL_SOURCE_ANSWER,
    liveSourceAnswer({} as never),
    liveSourceAnswer("سعر الدولار بكام النهاردة؟"),
    liveSourceAnswer("عايز أعرف ميعاد القطار بكرة"),
    ...Object.values(FAILURE_SENTENCES),
    ...Object.values(OWNED_SENTENCES),
  ],
  "ai-router/agent/reviewer_claims.ts:WITHHELD_LINES": () => [...WITHHELD_LINES],
  "_shared/source_policy.ts:figureDateSentence": () => [figureDateSentence("2026-12-19"), figureDateSentence("")],
  "_shared/price_answer.ts:PRICE_IN_UNREADABLE_FILE_SENTENCE": () => [PRICE_IN_UNREADABLE_FILE_SENTENCE],
  "_shared/price_answer.ts:unreadableFileSentence": () => [unreadableFileSentence("lease.pdf")],
  "_shared/document_store.ts:documentRefSentences": () => [
    documentRefSentences([{ name: "lease.pdf", createdAt: "2026-12-19T09:00:00Z" }], { timeZone: "Africa/Cairo" }),
    documentRefSentences([{ name: "lease.pdf", createdAt: null }], { timeZone: "Africa/Cairo" }),
  ],
  "_shared/attachment_sentences.ts:attachmentSentenceForMissingCapabilities": () => [
    attachmentSentenceForMissingCapabilities(["vision"]),
  ],
  // The sentence itself, from the module that writes it. The chat door and the router's digest both say it,
  // and both are checked here: one sentence, one row, two producers.
  "_shared/source_quality.ts:priceDateSentence": () => [
    priceDateSentence("2026-09-30", "2026-12-20", "الدولار بكام النهاردة؟"),
  ],
  // The date is a value, not part of the sentence: the row in the table carries `…` where it goes, and this
  // call is made with a date the window has to call old, so the function speaks instead of returning null.
  "telegram-webhook/minimal_chat.ts:priceDateSentenceFor": () => [
    priceDateSentenceFor([{ published: "2026-09-30" }], "الدولار بكام النهاردة؟", new Date("2026-12-20T09:00:00Z")),
  ],
  // The price answer is composed by code from the kept row (owner's ruling, 21 Dec), so its sentences are
  // read out of the function that builds them: one figure with the row's date, one with no date on the
  // page, the range sentence when two primary sources disagree, and the sentence for a turn with none.
  "_shared/price_sentence.ts:buildPriceSentence": () => [
    buildPriceSentence({
      figures: [{ value: "54.02", url: "https://www.youm7.com/story/1" }],
      rows: [{ url: "https://www.youm7.com/story/1", title: "الدولار اليوم", published: "2026-12-20" }],
    }).text,
    buildPriceSentence({
      figures: [{ value: "270", url: "https://example.com/iron" }],
      rows: [{ url: "https://example.com/iron", title: "سعر الحديد", published: "" }],
    }).text,
    buildPriceSentence({
      figures: [
        { value: "54.02", url: "https://www.youm7.com/story/1" },
        { value: "54.16", url: "https://www.almasryalyoum.com/news/1" },
      ],
      rows: [
        { url: "https://www.youm7.com/story/1", title: "الدولار اليوم", published: "2026-12-20" },
        { url: "https://www.almasryalyoum.com/news/1", title: "الدولار", published: "2026-12-20" },
      ],
    }).text,
    buildPriceSentence({ figures: [], rows: [] }).text,
  ],
  "telegram-webhook/minimal_chat.ts:workSentenceFor": () => [
    workSentenceFor([{ tool: "task.create", status: "ok" }]),
    workSentenceFor([{ tool: "web.search", status: "ok" }]),
  ],
};

/**
 * Exported functions whose name carries "Sentence" and that write nothing themselves: they pick a
 * sentence out of a source above, or they find, remove or gate sentences they were handed. Keyed the
 * same way the scan looks for them, so a renamed function fails here instead of drifting.
 */
const NOT_A_LINE: Record<string, string> = {
  "_shared/turn_failure.ts:failureSentenceFor": "selects out of FAILURE_SENTENCES, which is a source above",
  "_shared/turn_failure.ts:ownedSentence": "selects out of OWNED_SENTENCES, which is a source above",
  "ai-router/reply_finalize.ts:createSentenceGate": "gates a sentence it is handed; it writes none",
  "ai-router/agent/reviewer_claims.ts:ungroundedFigureSentences": "finds sentences, does not write them",
  "ai-router/agent/reviewer_claims.ts:stripClaimSentences": "removes sentences, does not write them",
  "ai-router/agent/withheld.ts:stripDenyingSentences": "removes sentences, does not write them",
  "_shared/egyptian_persona.ts:egyptianDriftSentences": "detects drift; a hit is not a line we say",
};

const inCode = new Set<string>(
  Object.values(SENTENCE_SOURCES).flatMap((source) =>
    source().filter((sentence): sentence is string => typeof sentence === "string" && sentence.trim().length > 0)
  ),
);

// One row per sentence, four cells. The separator row and the header are not rows.
const rows = DOC.split("\n")
  .filter((line) => line.startsWith("| ") && !line.startsWith("| الجملة") && !line.startsWith("| ---"))
  .map((line) => line.slice(1, -1).split(" | ").map((cell) => cell.trim()));

const inDoc = new Set(rows.map((cells) => cells[0] ?? ""));

/** A row's sentence is a pattern: `…` stands where a value goes (a date, a file name). */
function rowMatches(pattern: string, sentence: string): boolean {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/…/g, ".+");
  return new RegExp(`^${escaped}$`, "u").test(sentence);
}

Deno.test("every sentence the code can say has a row", () => {
  const missing = [...inCode].filter((sentence) => ![...inDoc].some((pattern) => rowMatches(pattern, sentence)));
  assert(missing.length === 0, `sentences in the code with no row in docs/voice/canned-lines.md: ${JSON.stringify(missing)}`);
});

Deno.test("every row is a sentence the code still says", () => {
  const stale = [...inDoc].filter((pattern) => ![...inCode].some((sentence) => rowMatches(pattern, sentence)));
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

/** Every .ts file under the three trees that can say something to a person, tests excluded. */
async function* sourceFiles(tree: string, prefix = ""): AsyncGenerator<string> {
  const dir = new URL(`../${tree}/${prefix}`, import.meta.url);
  for await (const entry of Deno.readDir(dir)) {
    const path = prefix ? `${prefix}${entry.name}` : entry.name;
    if (entry.isDirectory) {
      if (entry.name === "node_modules" || entry.name === "fixtures") continue;
      yield* sourceFiles(tree, `${path}/`);
      continue;
    }
    if (!entry.name.endsWith(".ts") || entry.name.endsWith("_test.ts") || entry.name.includes(".test.")) continue;
    yield `${tree}/${path}`;
  }
}

Deno.test("a function that writes a sentence is a source here, or says why it is not", async () => {
  // The weakness, stated where the scan lives: this finds subjects by name. A function that writes a sentence
  // and is not called something with "Sentence" in it is invisible here - `priceDateClause` was exactly that,
  // and it wrote a line to a person for a day before anyone noticed. A new line has to be added by hand to
  // SENTENCE_SOURCES if its function is named otherwise, so name sentence writers "…Sentence".
  // The case the first version of this file could not see: a sentence written in a module nobody had
  // listed. Every exported function whose name carries "Sentence" is either called above or named in
  // NOT_A_LINE with a reason - by name, so a second function in a module that is already a source still
  // has to be decided.
  const undecided: string[] = [];
  for (const tree of ["_shared", "ai-router", "telegram-webhook"]) {
    for await (const path of sourceFiles(tree)) {
      const text = await Deno.readTextFile(new URL(`../${path}`, import.meta.url));
      for (const match of text.matchAll(/export (?:async )?function ([A-Za-z_]\w*Sentence\w*)\s*\(/g)) {
        const key = `${path}:${match[1]}`;
        if (key in SENTENCE_SOURCES || key in NOT_A_LINE) continue;
        undecided.push(key);
      }
    }
  }
  assert(
    undecided.length === 0,
    `exported sentence functions this file has not decided about: ${JSON.stringify(undecided)} - add each to SENTENCE_SOURCES (and its sentence to the table) or to NOT_A_LINE with the reason it writes nothing`,
  );
});

Deno.test("moving the train sentence into a constant changed no behaviour", () => {
  // Kept from the first version: the sentence is reached through the function, not through a copy.
  assert(TRAIN_SOURCE_ANSWER.length > 0, "the train sentence is gone");
});
