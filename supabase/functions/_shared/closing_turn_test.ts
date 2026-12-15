// The closing turn: a fact in, her sentence out.
import { assert, assertEquals } from "jsr:@std/assert";
import { CLOSING_FACT_CODES, CLOSING_FACTS, CLOSING_INSTRUCTION, closingFactLine, closingSentence, closingSentenceDetailed } from "./closing_turn.ts";
import { FAILURE_SENTENCES } from "./turn_failure.ts";

Deno.test("every closing code has one fact line, and no failure sentence of its own", () => {
  for (const code of CLOSING_FACT_CODES) {
    assert(CLOSING_FACTS[code], `${code} has no fact line`);
    assertEquals(FAILURE_SENTENCES[code], undefined, `${code} still has a canned sentence as well as a fact`);
  }
});

Deno.test("a fact line names no tool, no field and no code", () => {
  // The person asked her, not the machinery. A fact that says «أداة» or a field name is the loop
  // describing itself again, one layer down.
  for (const [code, fact] of Object.entries(CLOSING_FACTS)) {
    for (const forbidden of ["أداة", "الأداة", "حقل", "كود", "النظام", "step", "tool"]) {
      assert(!fact.includes(forbidden), `${code} names ${forbidden}: ${fact}`);
    }
  }
});

Deno.test("the instruction asks for her words and forbids the machinery", () => {
  assert(CLOSING_INSTRUCTION.includes("بكلامك إنتِ"));
  assert(CLOSING_INSTRUCTION.includes("ممنوع تشرحي أسماء أدوات"));
});

Deno.test("a code outside the set gets no fact and no closing turn", async () => {
  assertEquals(closingFactLine("model_timeout"), null);
  const sentence = await closingSentence({ supabase: {}, identity: "x", code: "model_timeout" });
  assertEquals(sentence, null, "a no-model code must not reach for a model");
});

Deno.test("a model that cannot answer returns null, so the floor sentence stands", async () => {
  const broken = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "down" } }) }) }) }) }) };
  const sentence = await closingSentence({ supabase: broken, identity: "x", code: "repeated_tool" });
  assertEquals(sentence, null);
});

Deno.test("a code with no fact line never asks a model, and says so", async () => {
  // The four misses are named because the caller serves the same floor for all of them. This one is
  // the branch that does not even spend a call: no fact, no model, miss no_fact.
  let called = false;
  const supabase = {
    from() {
      called = true;
      throw new Error("the provider must not be asked when there is no fact to say");
    },
    rpc() {
      called = true;
      throw new Error("the provider must not be asked when there is no fact to say");
    },
  };
  const result = await closingSentenceDetailed({ supabase, identity: "identity", code: "not_a_closing_code" });
  if (result.miss !== "no_fact") throw new Error(`expected no_fact, got ${result.miss}`);
  if (result.text !== null) throw new Error("no fact must not produce a sentence");
  if (called) throw new Error("a model was asked for a fact that does not exist");
});
