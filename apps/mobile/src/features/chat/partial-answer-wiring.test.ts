// src/features/chat/partial-answer-wiring.test.ts
//
// Rows 11 and 38 of the failure matrix. The sentence itself is tested in answer-notice.test.ts; this
// file is about the call sites, the same way the router's wiring tests read index.ts. The chat screen
// cannot be rendered in a test, so the only way to know a partial answer is kept with its notice is to
// read the branch that keeps it.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const screen = readFileSync(join(__dirname, "../../../app/(protected)/chat.tsx"), "utf8");

function branch(reason: "stopped" | "interrupted" | "not_saved"): string {
  const at = screen.indexOf(`reason: "${reason}"`);
  if (at < 0) return "";
  const open = screen.lastIndexOf("localAnswerMessage({", at);
  return open < 0 ? "" : screen.slice(open, at + 40);
}

describe("rows 11 and 38: a partial answer keeps what arrived and says where it stops", () => {
  it("keeps the text he stopped, with the stopped line, and clears the error", () => {
    expect(branch("stopped")).toContain("localAnswerMessage({");
    expect(branch("stopped")).toContain("content: partialContent");
    expect(screen).toContain("setError(null);");
  });

  it("keeps the text a broken stream left, with the interrupted line", () => {
    expect(branch("interrupted")).toContain("localAnswerMessage({");
    expect(branch("interrupted")).toContain("content: partialAfterRetry");
  });

  it("keeps an answer that was shown and not stored, with the not-saved line", () => {
    expect(branch("not_saved")).toContain("localAnswerMessage({");
    expect(branch("not_saved")).toContain("content: text");
  });

  it("never keeps a partial answer by building a message by hand", () => {
    // The notice is added inside localAnswerMessage. A raw assistant message with the partial text
    // and no notice is the defect: it reads as a finished answer.
    expect(screen).not.toMatch(/id: `partial-\$\{[^}]+\}`,\s*conversationId:[^,]+,\s*role:/);
  });
});
