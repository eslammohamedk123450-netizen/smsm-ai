// An answer is words, not an envelope.
//
// The planner's own decision format is a JSON object: `{"action":"respond","answer":"..."}`. It is
// machinery, and it exists to be parsed before the answer exists. On 15 Dec a turn served the object
// itself to his chat - escaped unicode and all, «{"action":"respond","answer":"ملقيتش حاجة..."}» -
// because the planner's prose path accepted the reply as text and the exit had nothing to say about
// it. The content was right and the delivery was the worst thing a person can be handed.
//
// Two readers, one predicate, the way admission.ts does it: the planner asks before it accepts a
// native reply as prose, and the exit asks again so no path can hand a person a decision envelope.
//
// What is not an envelope stays untouched. A JSON file he asked to see is his data, so an object is
// only treated as a decision when its shape is the decision's shape - an `action` plus nothing but
// the keys a decision carries. A file with its own keys is never rewritten.

/** The three actions a decision can carry. Any other action makes the object his data, not ours. */
const DECISION_ACTIONS = new Set(["respond", "clarify", "tool"]);

/** The keys a decision object is allowed to carry. Anything else makes the object his data, not ours. */
const DECISION_KEYS = new Set(["action", "answer", "tool", "input", "reason", "question", "plan", "steps", "text"]);

const FENCED = /^```(?:json|JSON)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/u;

export type DecisionEnvelopeRead =
  /** Not an envelope: the text is the answer, whatever it looks like. */
  | { kind: "none" }
  /** A respond envelope. Its `answer` is the only part a person may read. */
  | { kind: "answer"; text: string }
  /** A decision envelope with no answer in it: a tool call, an ask, a refusal. Never served as text. */
  | { kind: "envelope"; action: string };

/** Read a reply as a decision envelope, or say it is not one. Never throws. */
export function readDecisionEnvelope(raw: string): DecisionEnvelopeRead {
  const text = String(raw ?? "").trim();
  if (!text) return { kind: "none" };
  const fenced = FENCED.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  if (!body.startsWith("{") || !body.endsWith("}")) return { kind: "none" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { kind: "none" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { kind: "none" };
  const record = parsed as Record<string, unknown>;

  const keys = Object.keys(record);
  if (keys.some((key) => !DECISION_KEYS.has(key))) return { kind: "none" };
  const action = typeof record.action === "string" ? record.action.trim() : "";
  // The action is the decision's own vocabulary. `{"action":"like","text":"hi"}` is a file he asked to
  // see, and serving him a refusal for it was the false positive this line removes.
  if (!action || !DECISION_ACTIONS.has(action)) return { kind: "none" };

  if (action === "respond") {
    const answer = typeof record.answer === "string" ? record.answer.trim() : "";
    if (answer) return { kind: "answer", text: answer };
  }
  return { kind: "envelope", action };
}

/**
 * What to serve instead of a decision envelope: the answer it carries, or the honest sentence when it
 * carries none. Text that is not an envelope comes back exactly as it went in.
 */
export function withoutDecisionEnvelope(raw: string, refusal: string): string {
  const read = readDecisionEnvelope(raw);
  if (read.kind === "answer") return read.text;
  if (read.kind === "envelope") return refusal;
  return raw;
}
