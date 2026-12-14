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
import { serveAnswer } from "../../_shared/served_answer.ts";

export function shouldReadServedText(
  status: string,
  responseMessageId: string | null,
  responseText: string | null,
): boolean {
  if (status !== "completed") return false;
  if (!responseMessageId) return false;
  return responseText === null || responseText === "";
}

/**
 * The text a deterministic answer persists and delivers.
 *
 * A deterministic answer is composed whole - there is no stream to filter chunk by chunk - so the
 * serving step can run before the message row is written instead of after it. That is the whole point
 * of this seam: the row, the request row and the bubble must carry the same sentence. On 14 Dec the
 * image branch composed «اتفضل الصورة» with our own storage URL, the row was written with that text,
 * the exit filter then turned it into «ما اتنفذش», and the record kept the version the person never
 * saw.
 */
export function servedDeterministicText(composed: string): string {
  return serveAnswer(composed);
}
