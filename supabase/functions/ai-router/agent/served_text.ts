// supabase/functions/ai-router/agent/served_text.ts
//
// Whether a finishing request has to read its served sentence back from the message row.
//
// `suly_finish_ai_request` took the message id and a null text on every completed path, because the
// id is what the router's own replay needs. A person reading the table afterwards needs the other
// half: on 14 Dec a turn's reply had to be recovered from `suly_messages` to learn what was actually
// served, and the request row said nothing. A completed request that cannot say what it served is a
// record gap of the same kind as a deploy with no log line.
//
// The predicate is separate from the fetch so the rule can be tested without a database: it decides
// only when the read is needed, and it never asks for a read on a turn that served nothing.
export function shouldReadServedText(
  status: string,
  responseMessageId: string | null,
  responseText: string | null,
): boolean {
  if (status !== "completed") return false;
  if (!responseMessageId) return false;
  return responseText === null || responseText === "";
}
