// supabase/functions/ai-router/agent/request_text.ts
//
// What the request row keeps of the question.
//
// Every channel that writes its own user message row already stores the question, and the request
// points at it. A caller that does not - the harness, a direct API turn - left a request that could
// not say what it was asked: on 14 Dec a turn's question had to be inferred from the reviewer's
// refusal. The row keeps the last user turn itself, so the question survives whether or not the
// caller wrote it anywhere.
export const REQUEST_TEXT_LIMIT = 4000;

/** The text to keep on the request row, or null when there is nothing worth keeping. */
export function requestTextForRecord(text: string | null | undefined): string | null {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return null;
  return trimmed.slice(0, REQUEST_TEXT_LIMIT);
}
