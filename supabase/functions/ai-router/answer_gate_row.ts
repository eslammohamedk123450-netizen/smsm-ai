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

const digest = async (text: string): Promise<string> => {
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
