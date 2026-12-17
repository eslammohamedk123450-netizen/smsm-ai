/**
 * A message he asked for is the answer.
 *
 * Measured on the live build: «جهزلي رد عليه» came back as «تمام، وصلتني رسالتك. هراجع مواعيدي…» - an
 * acknowledgement to him and nothing he could send. These tests hold the instruction that replaces it,
 * and the fact that it reaches the prompt on both paths.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { DRAFT_INSTRUCTION_MARKER, draftInstruction } from "./draft_instruction.ts";

const BLOCK = draftInstruction();

Deno.test("the deliverable is the other person's message, not a reply about it", () => {
  assert(BLOCK.includes("الحاجة اللي بيقراها هي الرسالة نفسها"), "the block must name the deliverable");
  assert(BLOCK.includes("بضمير المتكلم"), "the draft is in his voice, not hers");
  assert(BLOCK.includes("جاهزة ينسخها"), "it has to be sendable as it stands");
});

Deno.test("no preamble, and the first line is the message", () => {
  assert(BLOCK.includes("أول سطر في ردك هو أول سطر في الرسالة"), "the first line is the draft");
  assert(BLOCK.includes("«تمام»"), "the acknowledgement it replaces is named");
  assert(BLOCK.includes("«هجهزهولك»"), "the promise it replaces is named");
});

Deno.test("a missing detail costs one question, and the draft still comes", () => {
  assert(BLOCK.includes("سؤال واحد"), "one question, not an interview");
  assert(BLOCK.includes("في نفس الرد"), "the draft is not deferred to a second turn");
});

Deno.test("she writes the text and does not claim to have sent it", () => {
  assert(BLOCK.includes("إنت كتبتي النص"), "the boundary is stated");
  assert(BLOCK.includes("هو اللي بيبعته"), "sending stays his");
});

Deno.test("the block is short enough to carry on every turn", () => {
  assertEquals(BLOCK.length < 700, true, `the block is ${BLOCK.length} characters`);
  assert(BLOCK.startsWith(DRAFT_INSTRUCTION_MARKER), "the block carries its marker");
});

Deno.test("the prompt carries it on both paths, chat and agent", async () => {
  // The router cannot be started in a test, so the wiring is asserted the way the repo's other router
  // tests do it: one call site, after systemPrompt is composed, before the mode branches.
  const router = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assert(router.includes("draftInstruction()"), "the router does not carry the draft instruction");
  const at = router.indexOf("draftInstruction()");
  const systemPromptAt = router.indexOf("let systemPrompt =");
  assert(systemPromptAt > 0 && at > systemPromptAt, "the instruction is attached before systemPrompt is composed");
  const branchAt = router.indexOf("if (basicChatOnly) {");
  assert(branchAt > at, "the instruction must be on the prompt both branches build from, not inside one of them");
});

Deno.test("the draft carries the boundary the voice guard needs, and the marker is not the message", () => {
  // Without a boundary in the reply, a mechanical voice fix has to guess which words are the draft.
  // The instruction asks for the marker; the serve path strips it and converts only what is inside.
  const block = draftInstruction();
  assert(block.includes("[[/suly-draft]]"), "the closing marker is not asked for");
  assert(block.includes("الماركر مش جزء من الرسالة"), "the marker is not declared as machinery");
});
