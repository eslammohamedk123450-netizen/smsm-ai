// What a tool hands the model: its sentence, and the handles the next step needs.
//
// The rule came out of 15 Dec. A tool returned a finished sentence and a data shape carrying the
// installation's permission booleans; the model read the booleans and told him he could do nothing on
// his own repository. But the shape is also where a created event's id lives, and a next step needs
// that id. So the note is the sentence plus the handle names, never the rest of the shape.
import { assert } from "jsr:@std/assert";

// The record is written in agent/evidence_state.ts now: evidenceRecord() owns the sentence-and-handles
// shape for both consumers, so the guard reads it there. This test asserts behaviour, not location -
// if the code moves again, move the file it reads rather than deleting the assertion.
const SOURCE = await Deno.readTextFile(new URL("./agent/evidence_state.ts", import.meta.url));

Deno.test("a tool's sentence travels with its handles, and nothing else", () => {
  assert(SOURCE.includes("const handles = evidenceHandles(result);"), "the handles are read from the result");
  assert(SOURCE.includes("JSON.stringify(Object.keys(handles).length > 0 ? { text: spoken, handles } : { text: spoken })"), "the sentence and the handles are what the model gets");
});

Deno.test("a permission record cannot travel as a handle", () => {
  const start = SOURCE.indexOf("const HANDLE_KEYS = new Set([");
  const end = SOURCE.indexOf("]);", start);
  assert(start > 0 && end > start, "the handle list is where this test can see it");
  const list = SOURCE.slice(start, end);
  for (const forbidden of ["permissions", "admin", "push", "pull", "triage", "maintain"]) {
    assert(!list.includes(`"${forbidden}"`), `${forbidden} must never be a handle`);
  }
  assert(SOURCE.includes("if (!HANDLE_KEYS.has(key)) continue;"), "only listed keys are taken");
  assert(SOURCE.includes('typeof value === "string"'), "and only scalars");
});
