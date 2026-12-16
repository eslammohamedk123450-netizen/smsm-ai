/**
 * The row a serve-time gate writes about the answer it changed.
 *
 * The gate exists to stop a reply that carries a credential, an address or a private identifier from
 * reaching the person. It used to write the first 1500 characters of that same reply into
 * tool_execution_logs, so the leak it refused to serve was stored instead. Review, 16 Dec: the agent
 * path redacted its failed row and the gate row was not redacted at all.
 *
 * The row keeps what an audit needs - which gate fired, why, how much text it saw, and a hash of the
 * text on both sides - and none of the text. The hash matches the served row in suly_messages, so the
 * answer can still be identified without being copied into a log.
 */
export type AnswerGateRow = {
  tool_name: string;
  args: string;
  result: string;
  status: "applied";
  latency_ms: null;
};

/**
 * The digest is skipped below this length.
 *
 * A hash of a short, low-entropy string is the string: «ghp_ABC123» has few enough candidates to be
 * counted, and a token or an account number is exactly the short text this row is written about. The
 * row still carries the length, the gate and the reason, and a short reply can be found by its time
 * and length. A salted digest was the other option and it does not work here: the salt would have to
 * be stable to match the answer in suly_messages, and stable-plus-stored is a new secret to keep.
 */
const DIGEST_MIN_CHARS = 20;

const digest = async (text: string): Promise<string | null> => {
  if (text.length < DIGEST_MIN_CHARS) return null;
  const bytes = new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash.slice(0, 8)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

export async function answerGateRow(gate: string, before: string, after: string, reason: string, requestId: string | null): Promise<AnswerGateRow> {
  return {
    tool_name: `answer_gate:${gate}`,
    args: JSON.stringify({
      request_id: requestId,
      before_chars: before.length,
      before_sha256: await digest(before),
      changed: before !== after,
    }).slice(0, 8000),
    result: JSON.stringify({
      after_chars: after.length,
      after_sha256: await digest(after),
      reason,
    }).slice(0, 8000),
    status: "applied",
    latency_ms: null,
  };
}
