// supabase/functions/ai-router/agent/argument_prefill.ts
//
// The value that is already in the sentence, put where the tool can use it.
//
// Measured on 14 Dec, live: the person sent «ساهم بيه <url>», the door opened contributions, and the
// planner called contributions.add twice with an empty input while the URL sat in the message it was
// reading. The guard refused both times and nothing was written - correctly - but the turn ended in a
// question about a link the person had already sent.
//
// The rules here are deliberately narrow, because a wrong value in a write is worse than a question:
//   * only a field the tool's own schema marks required, and only when its type is string;
//   * only when the field is empty: what the model sent is the model's answer and is never overwritten;
//   * only when the message carries exactly one URL, or exactly one email, and not both and not two.
//     Two of either is a real ambiguity, and the honest answer is a question, not a pick.
//   * the filled value is the message's own text, copied verbatim. Nothing is derived, normalised or
//     repaired, so the card the person approves shows the exact string that will be sent.

import type { AgentTool } from "./orchestrator.ts";

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/giu;
const EMAIL_PATTERN = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu;

export type PrefillAmbiguity = "none" | "more_than_one_url" | "more_than_one_email" | "url_and_email";

export interface PrefillResult {
  /** The input to card: the model's own values, plus any field this module filled. */
  input: Record<string, unknown>;
  /** The required fields this module filled, in schema order. */
  filled: string[];
  /** The single value used, when something was filled. */
  value: string | null;
  /** Why nothing was filled although a field was empty. */
  ambiguity: PrefillAmbiguity;
  /** Required string fields that are still empty after the attempt. */
  stillEmpty: string[];
}

function requiredStringFields(tool: AgentTool): string[] {
  const schema = tool.inputSchema as
    | { required?: unknown; properties?: Record<string, { type?: unknown }> }
    | undefined;
  const required = Array.isArray(schema?.required)
    ? schema!.required.filter((field): field is string => typeof field === "string")
    : [];
  const properties = schema?.properties ?? {};
  return required.filter((field) => {
    const type = properties[field]?.type;
    // A field with no declared type is left alone: this module fills strings, and only strings.
    return type === "string";
  });
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === "string" && value.trim().length === 0;
}

/** Every distinct URL in the message, in the order they appear. */
export function urlsIn(message: string): string[] {
  const found = String(message ?? "").match(URL_PATTERN) ?? [];
  return [...new Set(found.map((url) => url.replace(/[.,;:!?]+$/u, "")))];
}

/** Every distinct email address in the message, in the order they appear. */
export function emailsIn(message: string): string[] {
  const found = String(message ?? "").match(EMAIL_PATTERN) ?? [];
  return [...new Set(found)];
}

/**
 * Fill the empty required string fields from the one URL or the one address in the message.
 *
 * Returns the input to card plus what was filled and why it was not, so the caller can show the value
 * on the card and ask a question when the message really does hold two candidates.
 */
export function prefillRequiredFromMessage(
  tool: AgentTool,
  input: unknown,
  message: string,
): PrefillResult {
  const payload: Record<string, unknown> = input && typeof input === "object" && !Array.isArray(input)
    ? { ...(input as Record<string, unknown>) }
    : {};
  const empty = requiredStringFields(tool).filter((field) => isEmptyValue(payload[field]));
  const urls = urlsIn(message);
  const emails = emailsIn(message);

  let value: string | null = null;
  let ambiguity: PrefillAmbiguity = "none";
  if (urls.length > 1) ambiguity = "more_than_one_url";
  else if (emails.length > 1) ambiguity = "more_than_one_email";
  else if (urls.length === 1 && emails.length === 1) ambiguity = "url_and_email";
  else if (urls.length === 1) value = urls[0];
  else if (emails.length === 1) value = emails[0];

  const filled: string[] = [];
  if (value !== null && empty.length > 0) {
    for (const field of empty) {
      payload[field] = value;
      filled.push(field);
    }
  }
  const stillEmpty = requiredStringFields(tool).filter((field) => isEmptyValue(payload[field]));
  return { input: payload, filled, value, ambiguity, stillEmpty };
}

/**
 * The question a person reads when the message holds more than one candidate and nothing was filled.
 *
 * It names what is ambiguous in his terms, and it never picks for him: a write with the wrong link in
 * it is a write to the wrong place.
 */
/**
 * A search phrase the model left empty is the sentence the person already wrote.
 *
 * 15 Dec, live: «الدولار بكام النهاردة» reached the planner, it chose research.deep_search, and it sent
 * the call with no `query` - three times, on two sentences, twice in a row. Nothing in the message was
 * a URL or an address, so the URL/address prefill had nothing to offer and the turn ended asking him
 * for the topic he had just given. A required field whose name says "the thing to search for" is the
 * request itself; filling it with his own words is not a guess.
 */
export function fillEmptyQueryFromMessage(
  tool: AgentTool,
  input: unknown,
  message: string,
): { input: Record<string, unknown>; filled: string[] } | null {
  const text = String(message ?? "").trim();
  if (!text) return null;
  const payload: Record<string, unknown> = input && typeof input === "object" && !Array.isArray(input)
    ? { ...(input as Record<string, unknown>) }
    : {};
  const filled: string[] = [];
  for (const field of requiredStringFields(tool)) {
    if (!isEmptyValue(payload[field])) continue;
    if (!/^(query|q|search|search_query|text|prompt)$/i.test(field)) continue;
    payload[field] = text.slice(0, 2000);
    filled.push(field);
  }
  return filled.length > 0 ? { input: payload, filled } : null;
}

export function ambiguousValueQuestion(ambiguity: PrefillAmbiguity): string {
  if (ambiguity === "more_than_one_url") return "رسالتك فيها أكتر من لينك. حدد أنهي واحد تحب أشتغل عليه وأنا أكمّل.";
  if (ambiguity === "more_than_one_email") return "رسالتك فيها أكتر من إيميل. حدد أنهي واحد تحب أشتغل عليه وأنا أكمّل.";
  if (ambiguity === "url_and_email") return "رسالتك فيها لينك وإيميل. حدد أنهي واحد تحب أشتغل عليه وأنا أكمّل.";
  return "محتاج منك التفاصيل الناقصة قبل ما أكمّل: ابعتهالي وأنا أعملها على طول.";
}
