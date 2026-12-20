import { NEUTRAL_SOURCE_ANSWER, PRESSURE_ANSWER } from "./turn_failure.ts";

// Our machinery, kept out of his mouth.
//
// On 13 Dec a reply he read was: «مش هقول اني عملت حاجة وانا ما نفذتش ولا أداة، الطلب ده محتاج أداة
// والأدوات المتاحة ما نفذتش أي خطوة عالية عليه دلوقتي...». That was not the constant in tool_need.ts -
// the model wrote it, in its own words, feminine, with the vocabulary of an internal dashboard. So
// rewriting the constant fixed nothing on that path: the words a person reads come from a model, and
// a model will describe the inside of the system unless something stands at the exit and stops it.
//
// This is that something. It runs on the reply a person is about to read, and it asks one question:
// does this sentence talk about tools, providers, endpoints or status codes? If it does, the person
// gets one plain sentence instead. Nothing here inspects a prompt or an argument, and nothing is
// removed from a sentence that is only about his own work - a developer saying "API" is talking about
// his job, not about us.

/** The words that only exist inside our machinery, never in a friendship. */
const PLUMBING_PATTERNS: ReadonlyArray<RegExp> = [
  /أدوات/i,
  /أداة/,
  /\btools?\b/i,
  /\btool[_\s]?call/i,
  /\bendpoint/i,
  /\bprovider\b/i,
  /\bstatus\s*code/i,
  /\bHTTP\s*[45]\d\d\b/i,
  /\b[45]\d\d\s*(internal server|bad request|unauthorized|forbidden|error)/i,
  /\bstack\s*trace/i,
  /\bsupabase\b/i,
  /\bedge function\b/i,
  /\bRPC\b/,
];

/**
 * What he reads instead. It says the request did not happen, does not claim otherwise, and gives him
 * one way forward - without a single word about what we run underneath.
 */
export const PLAIN_FAILURE =
  "معلش، حصلت مشكلة وأنا بنفّذ الطلب ده، وما اتنفذش. لو اتكرر قوللي وأنا أسجّله.";

/**
 * The composed read answer's own data lines: what his mail or file says, read out verbatim.
 *
 * A body line under «مكتوب فيها:» is his mail, not us narrating. On 14 Dec a body read «RPC call to
 * supabase failed», the line was not quoted, and the filter that serves read turns threw away the
 * whole answer. The guard exists to stop our machinery leaking, not to censor his inbox, so these
 * lines are removed before the question is asked - exactly like a quoted span.
 */
const COMPOSED_DATA_LINE = /^\s*(?:مكتوب فيها:|مفيش نص ظاهر في)/u;

/**
 * His data, quoted, removed before the question is asked.
 *
 * On 13 Dec a composed answer listed three messages and one subject read «Verify Edge Function
 * deployment artifacts», so the whole answer was dropped and he was told the answer could not be
 * written. Depth is counted, because a title can quote a word inside itself (a commit message did:
 * «fix(memory): «سفري» is «سفر»»), and the old single-pair regex closed on the inner quote and left
 * the rest of his mail standing as if it were our narration.
 */
function withoutHisData(text: string): string {
  const unlined = text.split("\n").map((line) => (COMPOSED_DATA_LINE.test(line) ? " " : line)).join("\n");
  let out = "";
  let depth = 0;
  for (const char of unlined) {
    if (char === "«") {
      depth += 1;
      continue;
    }
    if (char === "»") {
      if (depth > 0) {
        depth -= 1;
        continue;
      }
    }
    if (depth === 0) out += char;
  }
  return out;
}

/** Whether a reply talks about the inside of the system. */
/**
 * A sentence about HIS account, not about our machinery.
 *
 * Measured on 16 Dec: the worker composed «مش هقدر أنفذها دلوقتي لأن مفيش أداة اتصال متوصلة في
 * الحساب» - the only sentence in the reply that explained why - and the exit removed it because it
 * contains «أداة», leaving «دي مستنية موافقتك» as the whole message. The person was told nothing.
 * The same file already draws this line twice: a URL is an address, not prose, and a developer
 * saying "API" is talking about his job. A negated capability about his own account is the same
 * kind of sentence: it names what he does not have, which is his situation, not our stack.
 */
const HIS_ACCOUNT_CAPABILITY = /(?:مفيش|مش\s*(?:فيه|موجود|متاح|متوصلة|متوصل))\s*(?:أداة|أدوات|وسيلة|خدمة)\s*(?:اتصال|إرسال|قراءة|كتابة|ميل|جيميل|واتساب|تقويم|درايف|جوجل)/u;

export function hasPlumbing(text: string): boolean {
  if (!text) return false;
  const his = withoutHisData(text);
  // The allowance is checked first and only covers the negated form above. Everything else the
  // patterns catch - a tool name, an endpoint, a status code, a stack trace - still replaces the
  // sentence, because that is the leak this exists for.
  const scrubbed = his.replace(new RegExp(HIS_ACCOUNT_CAPABILITY.source, "gu"), " ");
  return PLUMBING_PATTERNS.some((pattern) => pattern.test(scrubbed));
}

/**
 * What a person reads when the turn produced no words at all.
 *
 * On 13 Dec a booking turn came back 200 with an empty body. In Telegram that is a message with no
 * answer, which reads as being ignored. Silence is never a valid reply: an empty reply becomes this
 * sentence, at the exit, on every surface.
 *
 * It used to say «جرّب تقوله بطريقة تانية» first, which blames his wording for a turn where no words
 * were produced at all - the one thing he reads as an insult. It is the PLAIN_FAILURE shape now: what
 * happened, then one way forward. The attempt row still carries empty_response for whoever looks; the
 * person gets the truth.
 */
export const EMPTY_REPLY =
  "معلش، حصلت مشكلة وأنا بجهّز الرد، ومفيش رد خرج. لو اتكرر قوللي وأنا أسجّله.";

/**
 * An English word inside an Arabic sentence.
 *
 * On 13 Dec a reply read «جوجل درايف لسه مش متوصّل بحسابي، فمش able أفتحه». He talks Egyptian Arabic;
 * a sentence that breaks into English is not his voice, and it is not a wording preference to leave
 * to the model. Only words with an exact Egyptian equivalent are here - a brand, a product name or a
 * link stays as it is.
 */
const CODE_SWITCH: ReadonlyArray<[RegExp, string]> = [
  [/\bable\b/gi, "قادرة"],
  [/\bok(?:ay)?\b/gi, "تمام"],
  [/\bsorry\b/gi, "آسفة"],
  [/\bplease\b/gi, "لو سمحت"],
  [/\bthanks?\b/gi, "شكرًا"],
  [/\bdeal\b/gi, "اتفقنا"],
  [/\bcool\b/gi, "تمام"],
];

/** Replaces an English word that has an exact Egyptian equivalent, and leaves everything else alone. */
export function fixCodeSwitch(text: string): string {
  if (!text) return text;
  let out = text;
  for (const [pattern, arabic] of CODE_SWITCH) out = out.replace(pattern, arabic);
  return out;
}

/**
 * The reply a person may read: unchanged when it is only about his work, replaced when it is about
 * ours. A whole-sentence replacement is deliberate - a sentence with "أداة" taken out of it still
 * reads like a machine apologising.
 */
/**
 * A line that is data, not the agent talking.
 *
 * His own mail says "Verify Edge Function deployment artifacts" and "supabase" in it. The filter below
 * exists to stop the agent narrating our machinery; it must not read his mail as our machinery. On
 * 13 Dec the composed answer to "summarise my last five emails" was five correct lines, and on the
 * Telegram delivery path the whole reply was replaced with the apology sentence because two of his
 * GitHub notifications contain the words "Edge Function" (checked against the stored answer, 01:18).
 * A list item, or the line under it, is quoted material: the words in it are his, not ours.
 */
export function isDataLine(line: string): boolean {
  // What the mail says, named as such.
  if (/^\s*مكتوب فيها:/u.test(line)) return true;
  // The line under an item, indented.
  if (/^\s{3,}\S/u.test(line)) return true;
  // A numbered or bulleted item that quotes the mail's own subject.
  return /^\s*(?:\d+[.)]|[-•*])/u.test(line) && /«[^»]{2,}»/u.test(line);
}

/** Whether the machinery words are only inside data lines. */
function plumbingIsOnlyData(text: string): boolean {
  const lines = text.split("\n");
  return lines.some((line) => hasPlumbing(line) && isDataLine(line))
    && !lines.some((line) => hasPlumbing(line) && !isDataLine(line));
}

export function plainReply(text: string): string {
  // Silence is never a reply.
  if (!text) return EMPTY_REPLY;
  const clean = text.trim();
  if (!clean) return EMPTY_REPLY;
  if (hasPlumbing(clean) && !plumbingIsOnlyData(clean)) return PLAIN_FAILURE;
  return fixCodeSwitch(text);
}

/**
 * Control payloads, removed before a person reads them.
 *
 * The app has a card that switches agent mode, and the model emits it as a fenced ```agent block.
 * On 13 Dec one of those blocks was delivered to him as chat text: a fence, raw JSON, a button name.
 * A block like that is a message to a client, never to a person, so it is stripped at the exit on
 * every surface. The app still gets it because the app renders the block before this filter runs;
 * anything that does not render it must never see it.
 */
const AGENT_CARD = /```agent[\s\S]*?(```|$)/gi;

export function stripControlBlocks(text: string): string {
  if (!text || !text.includes("```agent")) return text;
  return text.replace(AGENT_CARD, "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * A load excuse on a turn that succeeded.
 *
 * On 13 Dec «عايز أعرف ميعاد القطار بكرة» came back completed, route free_race, no error code, and the
 * reply was «في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية.» The model wrote it; nothing failed. A real
 * failure carries that sentence in the error field and never reaches this filter, so anything this
 * sees is a sentence a model chose on a turn that worked.
 *
 * It is replaced with the live-source answer: she cannot see live data, she will not invent it, and
 * she offers the sources and a link he can send. A refusal with an offer reads as competence.
 *
 * 20 Dec: it used the appointments sentence, which this filter has no question to check - so a price
 * turn that produced a load excuse was answered about appointment times. It uses the sentence that
 * names no topic, because this function cannot know which topic the turn was about.
 */
/** The load excuse served until 13 Dec. It stays here as a pattern to catch, never as a sentence to send. */
const LEGACY_LOAD_EXCUSE = "في ضغط على الخدمة";

export function guardLoadExcuse(text: string): string {
  const clean = String(text ?? "").trim();
  if (!clean) return text;
  if (clean === PRESSURE_ANSWER || clean.startsWith(PRESSURE_ANSWER)) return NEUTRAL_SOURCE_ANSWER;
  // The sentence that was served until 13 Dec is still a load excuse wherever an old build, a cached
  // answer or a model that learned it produces it.
  if (clean.includes(LEGACY_LOAD_EXCUSE)) return NEUTRAL_SOURCE_ANSWER;
  return text;
}

/**
 * What a person reads when the read worked and the answer did not.
 *
 * Not «حصلت مشكلة»: nothing failed. The rows came back, and the reply could not be written without
 * machinery in it. Saying that is true, and it is the difference between an outage and a bug.
 */
export const READ_WORKED_NO_ANSWER =
  "قريت من الحساب فعلاً، بس ماقدرتش أكتب لك الرد. جرّب تسألني تاني، ولو اتكرر قوللي وأنا أشوفه.";

/**
 * The reply for a turn that really did read something.
 *
 * On 13 Dec a completed Gmail read was answered with the model narrating its own tool («الأداة رجعت …»),
 * and plainReply replaced the whole answer with «حصلت مشكلة» - a lie about a turn that worked, and it
 * threw away a real subject and sender. Here the sentence that carries the machinery is removed and the
 * rest survives; only when nothing usable is left does the honest sentence take over.
 */
export function plainReplyAfterRead(text: string): string {
  const clean = String(text ?? "").trim();
  if (!clean) return READ_WORKED_NO_ANSWER;
  if (!hasPlumbing(clean)) return fixCodeSwitch(clean);
  const sentences = clean.split(/(?<=[.!؟\n])\s+/).map((part) => part.trim()).filter(Boolean);
  const kept = sentences.filter((sentence) => !hasPlumbing(sentence));
  const joined = kept.join(" ").trim();
  // A fragment shorter than this is not an answer; the honest sentence is better than a stub.
  if (joined.length >= 12) return fixCodeSwitch(joined);
  return READ_WORKED_NO_ANSWER;
}
