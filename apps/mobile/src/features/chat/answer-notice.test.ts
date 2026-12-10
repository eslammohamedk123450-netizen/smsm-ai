import type { ChatMessage } from "./chat-service";

import { answerMissingAfterReload, answerNotice, localAnswerMessage, withAnswerNotice } from "./answer-notice";

const message = (id: string, role: ChatMessage["role"], content = id): ChatMessage => ({
  id,
  conversationId: "conversation-1",
  role,
  content,
  createdAt: "2026-01-01T00:00:00.000Z",
  modelId: null,
  status: "sent",
});

describe("withAnswerNotice", () => {
  it("keeps the text that arrived and says it stops early", () => {
    const kept = withAnswerNotice("  الكلام اللي وصل  ", "interrupted");

    expect(kept.startsWith("الكلام اللي وصل")).toBe(true);
    expect(kept).toContain(answerNotice("interrupted"));
    expect(kept.split("\n\n")).toHaveLength(2);
  });

  it("says he stopped it, not that it broke", () => {
    expect(answerNotice("stopped")).not.toBe(answerNotice("interrupted"));
    expect(withAnswerNotice("نص", "stopped")).toContain(answerNotice("stopped"));
  });

  it("adds the line once, however many times it is applied", () => {
    const once = withAnswerNotice("نص", "interrupted");
    expect(withAnswerNotice(once, "interrupted")).toBe(once);
  });

  it("keeps nothing when nothing arrived", () => {
    expect(withAnswerNotice("   ", "interrupted")).toBe("");
  });

  it("never names machinery", () => {
    for (const reason of ["interrupted", "stopped", "not_saved"] as const) {
      const words = answerNotice(reason).toLowerCase();
      for (const forbidden of ["stream", "server", "connection", "database", "socket", "http", "timeout"]) {
        expect(words).not.toContain(forbidden);
      }
    }
  });
});

describe("localAnswerMessage", () => {
  it("builds a normal assistant message that carries the notice", () => {
    const built = localAnswerMessage({
      id: "partial-1",
      conversationId: "conversation-1",
      content: "اللي وصل",
      reason: "not_saved",
      createdAt: "2026-02-02T00:00:00.000Z",
    });

    expect(built).not.toBeNull();
    expect(built).toMatchObject({
      id: "partial-1",
      conversationId: "conversation-1",
      role: "assistant",
      status: "sent",
      createdAt: "2026-02-02T00:00:00.000Z",
    });
    expect(built!.content).toContain("اللي وصل");
    expect(built!.content).toContain(answerNotice("not_saved"));
  });

  it("refuses to make a message out of nothing", () => {
    expect(localAnswerMessage({ id: "x", conversationId: "c", content: "  ", reason: "stopped" })).toBeNull();
  });
});

describe("answerMissingAfterReload", () => {
  it("sees an answer that was stored", () => {
    const saved = [message("user-1", "user"), message("assistant-1", "assistant", "الرد")];
    expect(answerMissingAfterReload(saved, "user-1", "الرد")).toBe(false);
  });

  it("sees an answer that was shown and not stored", () => {
    const saved = [message("user-1", "user")];
    expect(answerMissingAfterReload(saved, "user-1", "الرد اللي شافه")).toBe(true);
  });

  it("does not count an answer that came before the question", () => {
    const saved = [message("assistant-0", "assistant", "رد قديم"), message("user-1", "user")];
    expect(answerMissingAfterReload(saved, "user-1", "الرد")).toBe(true);
  });

  it("says nothing when there is nothing to judge", () => {
    const saved = [message("user-1", "user")];
    expect(answerMissingAfterReload(saved, "user-1", "   ")).toBe(false);
    expect(answerMissingAfterReload(saved, null, "الرد")).toBe(false);
    expect(answerMissingAfterReload(saved, "missing-user", "الرد")).toBe(false);
  });

  it("does not count an empty assistant row as a stored answer", () => {
    const saved = [message("user-1", "user"), message("assistant-1", "assistant", "   ")];
    expect(answerMissingAfterReload(saved, "user-1", "الرد")).toBe(true);
  });
});
