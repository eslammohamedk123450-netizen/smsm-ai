// The reviewer is told where a remembered fact came from, or it reads it as a claim about a stranger.
//
// Measured 20 Dec: a draft that repeated «أختك اسمها منة وساكنة في الإسكندرية» from the person's own
// saved facts was called invented by the reviewer, and the guard withheld a correct answer.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { reviewerMemoryBlock } from "./reviewer_memory.ts";

Deno.test("a turn with no memory adds nothing to the reviewer's message", () => {
  assertEquals(reviewerMemoryBlock([]), "");
  assertEquals(reviewerMemoryBlock([{ content: "   " }]), "");
});

Deno.test("the block carries the facts and says whose statements they are", () => {
  const block = reviewerMemoryBlock([
    { content: "أخته اسمها منة وساكنة في الإسكندرية" },
    { content: "بيحب القهوة السادة" },
  ]);
  assert(block.includes("أخته اسمها منة"), block);
  assert(block.includes("بيحب القهوة السادة"), block);
  assert(/person's own statements/u.test(block), "the block does not say whose statements these are");
  assert(/not claims about a third party/u.test(block), "the block does not separate a repeated fact from a claim about someone else");
  assert(/evidence for that sentence only/u.test(block), "the block reads as permission to approve anything");
});

Deno.test("the reviewer's message carries the block, beside the tool evidence", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(source.includes("${boundedReviewerEvidence(agentEvidence).text}${memoryEvidenceForReviewer}"), true, "the reviewer's message does not carry the memory");
  assertEquals(source.includes("const memoryEvidenceForReviewer = reviewerMemoryBlock(accountMemories.person);"), true, "the block is built from somewhere other than this turn's memory");
});

Deno.test("the reviewer is told that a fact the person told us is not a thing to search for", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  // 22 Dec: the rule moved into C2, which says where a person's own statement is evidenced. Reword the
  // rubric and this assertion moves with it in the same commit.
  assertEquals(
    source.includes("A fact the person told you about themselves is evidenced by the memory block"),
    true,
    "the reviewer can still demand a search for a fact the person told us themselves",
  );
});
