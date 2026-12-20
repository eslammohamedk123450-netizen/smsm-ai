// The memory the turn answered from is evidence the reviewer can see.
//
// Measured 20 Dec on a memory question: the planner and the writer were both given the person's own
// saved facts, the draft repeated one, and the reviewer - whose message carried only tool evidence -
// called it invented («Cannot provide personal information about a private individual without
// consent; the answer is invented») and the guard withheld a correct answer.
//
// The block says where the facts come from. A reviewer told only "facts" sees a claim about a third
// party and refuses it; a reviewer told that this person said this themselves, and that it is stored
// at their request, can tell a repeated fact from an invented one. It is evidence for the sentence
// that repeats it and for nothing else.

export function reviewerMemoryBlock(memories: ReadonlyArray<{ content: string }>): string {
  const rows = memories
    .map((memory) => String(memory?.content ?? "").trim())
    .filter((content) => content.length > 0);
  if (rows.length === 0) return "";
  return `\n\nWhat this person told you about themselves or their family, in their own words, saved at their request:\n${rows.map((content) => `- ${content}`).join("\n")}\nThese are the person's own statements, not claims about a third party gathered from elsewhere: a sentence that repeats one of them is grounded, and a sentence that goes beyond them is not. They are evidence for that sentence only - they are not permission to approve anything else.`;
}
