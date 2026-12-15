// What a tool hands the model: its sentence, and the handles the next step needs.
//
// The rule came out of 15 Dec. A tool returned a finished sentence and a data shape carrying the
// installation's permission booleans; the model read the booleans and told him he could do nothing on
// his own repository. But the shape is also where a created event's id lives, and a next step needs
// that id. So the note is the sentence plus the handle names, never the rest of the shape.
import { assert } from "jsr:@std/assert";

// The record lives in agent/evidence_state.ts now: index.ts calls `evidenceRecord` and nothing else
// builds the shape. The rule is unchanged - a sentence plus the handle names, never the rest of the
// data - so this reads the module that owns it instead of the file it used to sit in.
const SOURCE = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
const EVIDENCE = await Deno.readTextFile(new URL("./agent/evidence_state.ts", import.meta.url));

Deno.test("a tool's sentence travels with its handles, and nothing else", () => {
  assert(SOURCE.includes("const skillSerialized = evidenceRecord(result);"), "the router does not use the one record");
  assert(EVIDENCE.includes("const handles = evidenceHandles(result);"), "the handles are read from the result");
  assert(EVIDENCE.includes("{ text: spoken, handles }"), "the sentence and the handles are what the model gets");
});

Deno.test("a permission record cannot travel as a handle", () => {
  const start = EVIDENCE.indexOf("const HANDLE_KEYS = new Set([");
  // start indexes EVIDENCE, so end must too: mixing the two files made the slice land in index.ts
  // and the forbidden-key loop below assert nothing at all.
  const end = EVIDENCE.indexOf("]);", start);
  assert(start > 0 && end > start, "the handle list is where this test can see it");
  const list = EVIDENCE.slice(start, end);
  for (const forbidden of ["permissions", "admin", "push", "pull", "triage", "maintain"]) {
    assert(!list.includes(`"${forbidden}"`), `${forbidden} must never be a handle`);
  }
  assert(EVIDENCE.includes("if (!HANDLE_KEYS.has(key)) continue;"), "only listed keys are taken");
  assert(EVIDENCE.includes('typeof value === "string"'), "and only scalars");
});
