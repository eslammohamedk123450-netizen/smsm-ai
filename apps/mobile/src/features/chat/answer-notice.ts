import type { ChatMessage } from "./chat-service";

/**
 * What an answer that did not finish, or did not get stored, says about itself.
 *
 * Three things can leave a person looking at an answer that is not the whole answer: the stream
 * breaks part-way, he stops it himself, or it arrived and could not be saved. In all three the text
 * that arrived stays on screen, and one calm line in his own dialect says what happened to it. No
 * line here names a server, a connection, a stream or a database.
 */
export type AnswerNoticeReason = "interrupted" | "stopped" | "not_saved";

const NOTICES: Record<AnswerNoticeReason, string> = {
  interrupted: "الرد اتقطع في نصه. اللي فوق هو اللي وصل، مش الرد كامل.",
  stopped: "وقفت الرد. اللي فوق هو اللي وصل لحد ما وقفت.",
  not_saved: "الرد ده مش محفوظ في المحادثة. لو خرجت منها ورجعت مش هتلاقيه.",
};

export function answerNotice(reason: AnswerNoticeReason): string {
  return NOTICES[reason];
}

/** The text that arrived, kept as it arrived, plus the one line that explains where it stops. */
export function withAnswerNotice(content: string, reason: AnswerNoticeReason): string {
  const text = content.trim();
  if (!text) return "";
  const notice = answerNotice(reason);
  if (text.endsWith(notice)) return text;
  return `${text}\n\n${notice}`;
}

/**
 * A message the client keeps for an answer the conversation does not hold.
 *
 * Null when there is nothing to keep: an empty answer is not an answer, and a message made of a
 * notice alone would be a message about nothing.
 */
export function localAnswerMessage(input: {
  id: string;
  conversationId: string;
  content: string;
  reason: AnswerNoticeReason;
  createdAt?: string;
}): ChatMessage | null {
  const content = withAnswerNotice(input.content, input.reason);
  if (!content) return null;
  return {
    id: input.id,
    conversationId: input.conversationId,
    role: "assistant",
    content,
    createdAt: input.createdAt ?? new Date().toISOString(),
    modelId: null,
    status: "sent",
  };
}

/**
 * True when the answer that was just read is not in the conversation the server returned.
 *
 * This is how a client knows an answer was shown and not stored, without asking the server to
 * describe its own failure: the saved conversation either has an answer after this message or it
 * does not. A missing or unknown user message means the question cannot be answered, and guessing
 * would put a "not saved" line under an answer that was saved.
 */
export function answerMissingAfterReload(
  messages: ChatMessage[],
  userMessageId: string | null,
  streamedText: string,
): boolean {
  if (!streamedText.trim() || !userMessageId) return false;
  const userIndex = messages.findIndex((message) => message.id === userMessageId && message.role === "user");
  if (userIndex < 0) return false;
  return !messages
    .slice(userIndex + 1)
    .some((message) => message.role === "assistant" && message.content.trim().length > 0);
}
