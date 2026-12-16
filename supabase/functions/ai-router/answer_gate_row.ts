/**
 * The row a serve-time gate writes about the answer it changed.
 *
 * The gate exists to stop a reply that carries a credential, an address or a private identifier from
 * reaching the person. It used to write the first 1500 characters of that same reply into
 * tool_execution_logs, so the leak it refused to serve was stored instead. Review, 16 Dec: the agent
 * path redacted its failed row and the gate row was not redacted at all.
 *
 * The row keeps what an audit needs - which gate fired, why, how much text it saw, and a keyed digest
 * of the text on both sides - and none of the text.
 */
export type AnswerGateRow = {
  tool_name: string;
  args: string;
  result: string;
  status: "applied";
  latency_ms: null;
};

/**
 * The digest is keyed, and it is skipped on short text.
 *
 * A plain SHA-256 of a short, low-entropy string is the string: «ghp_ABC123» has few enough candidates
 * to count offline, and a token or an account number is exactly the short text this row is written
 * about. So the digest is an HMAC under a key that lives in the function's environment and in no row,
 * and below 40 characters there is no digest at all. A short reply is found by its request_id, its
 * time and its length, so the digest adds nothing there but exposure.
 *
 * A missing key means no digest, not a plain hash: failing closed keeps the guarantee.
 */
export const ANSWER_GATE_KEY_ENV = "ANSWER_GATE_HMAC_KEY";
const DIGEST_MIN_CHARS = 40;

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes.slice(0, 8)).map((byte) => byte.toString(16).padStart(2, "0")).join("");

const keyedDigest = async (text: string, key: string): Promise<string> => {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(text));
  return hex(new Uint8Array(signature));
};

const digest = async (text: string): Promise<{ digest: string | null; digest_key: string | null }> => {
  if (text.length < DIGEST_MIN_CHARS) return { digest: null, digest_key: null };
  const key = Deno.env.get(ANSWER_GATE_KEY_ENV) ?? "";
  if (!key) return { digest: null, digest_key: null };
  // The key's name travels with the row; its value never does.
  return { digest: await keyedDigest(text, key), digest_key: ANSWER_GATE_KEY_ENV };
};

export async function answerGateRow(gate: string, before: string, after: string, reason: string, requestId: string | null): Promise<AnswerGateRow> {
  const beforeDigest = await digest(before);
  const afterDigest = await digest(after);
  return {
    tool_name: `answer_gate:${gate}`,
    args: JSON.stringify({
      request_id: requestId,
      before_chars: before.length,
      before_digest: beforeDigest.digest,
      digest_key: beforeDigest.digest_key ?? afterDigest.digest_key,
      changed: before !== after,
    }).slice(0, 8000),
    result: JSON.stringify({
      after_chars: after.length,
      after_digest: afterDigest.digest,
      reason,
    }).slice(0, 8000),
    status: "applied",
    latency_ms: null,
  };
}
