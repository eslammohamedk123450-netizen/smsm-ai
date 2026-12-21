// supabase/functions/_shared/refusal_beside_draft.ts
//
// A tool that needs a connection answers for the connection, not for the person's request.
//
// 21 Dec: `tool_refusal_served` replaced the whole reply with the tool's own sentence whenever the tool
// had one. That is right for «دوّر على إيميل من محمد» - the answer cannot exist without the account, so
// the refusal is the answer. It is wrong for «جهزلي رد على الإيميل ده»: the draft was already written,
// from the message in front of her, and the gate threw it away and served «اربط حسابك» instead. The
// person asked for a draft and got a connection notice.
//
// A gate that deletes everything is not safer than one that keeps a draft. It is the same answer with
// the product's only useful part removed.
//
// So the refusal is served two ways: alone when there is nothing to write from, and beside the draft
// when there is. Which one it is depends on whether the reply carries a draft at all, and that is what
// this file decides.
import { EMPTY_REPLY, PLAIN_FAILURE } from "./plumbing.ts";
import { PRESSURE_ANSWER } from "./turn_failure.ts";

/** The sentences that stand in for an answer rather than being one. */
const PLACEHOLDERS: ReadonlySet<string> = new Set([
  PRESSURE_ANSWER,
  EMPTY_REPLY,
  PLAIN_FAILURE,
]);

/**
 * Whether a reply is something the person can use as it stands, rather than a sentence standing in for
 * an answer.
 *
 * A draft is measured by what it is: real Arabic text, long enough to be a written reply, and not one of
 * the sentences we put in place of a reply. A short sentence that happens to be Arabic is not a draft,
 * and a placeholder is never one.
 */
export function carriesADraft(content: string): boolean {
  const text = String(content ?? "").trim();
  if (!text) return false;
  if (PLACEHOLDERS.has(text)) return false;
  const arabic = (text.match(/[\u0621-\u064A]/gu) ?? []).length;
  // A draft has a body: sixty Arabic letters is a couple of sentences, which is the least a reply to an
  // email can be. Below that it is a sentence about the turn, not something to send.
  return arabic >= 60;
}

/**
 * The reply to serve when a tool said it needed a connection.
 *
 * The draft stands and the refusal is added beside it as one sentence, so the person keeps what he asked
 * for and learns what it cost. With no draft, the refusal is the answer, which is what it was always for.
 */
export function serveRefusalBesideDraft(content: string, refusal: string): string {
  const answer = String(content ?? "");
  const said = String(refusal ?? "").trim();
  if (!said) return answer;
  if (answer.includes(said)) return answer;
  if (!carriesADraft(answer)) return said;
  return `${answer.trimEnd()}\n\n${said}`;
}
