/**
 * Voice mode: the chat where he talks and she answers out loud.
 *
 * This file decides one thing only: whether a message is *about* the mode - «وضع الصوت» said as a
 * request - or something else that happens to mention it. Everything else lives where it is used:
 * the store keeps the flag per chat, the handler speaks the answer, and the router changes how the
 * turn is read.
 *
 * The rules are deliberately narrow, because a switch that flips on a remark is worse than a switch
 * that needs one clear sentence:
 *
 *  - «ابعتيلي صوت» asks for one recording. It is not the mode, and it must not turn it on.
 *  - «وضع الصوت وحش» is a complaint about it. It reaches the model, and nothing is switched.
 *  - «وضع الصوت شغال؟» is a question. It gets the state, not a change.
 *  - A long message that mentions the mode is a conversation, not a command.
 */

export type VoiceModeIntent = "on" | "off" | "status";

const MODE_WORD = /(?:وضع\s*الصوت|وضع\s*صوت|voice\s*mode)/iu;

/** A clear request to switch it on. Whole words: «مفعل» is a state, not a request. */
const ON_WORD =
  /(?:^|\s)(?:ا?شغ+ل(?:ه|ها|ي|يها)?|ا?فع+ل(?:ه|ي)?|ابدا|ابدأ|يلا|عايز|عاوز|عايزه|عايزة|on|enable|start)(?:\s|$)/u;

/** A clear request to switch it off. */
const OFF_WORD =
  /(?:^|\s)(?:ا?قفل(?:ه|ها|ي|يها)?|بطل|بطلي|بط+ل|وق+ف|ا?طفي(?:ه|ي)?|كفايه|كفاية|off|stop|disable)(?:\s|$)/u;

/** «ارجعي كتابة»: the mode asked to stop in its own words. */
const WRITING_REQUEST =
  /(?:ارجع|ارجعي|ردي|ردى|خليكي|خليكى|رجعيني)\s*(?:كتابه|كتابة|بالكتابه|بالكتابة)/u;

/** A question about the state, not a change to it. */
const STATUS_WORD = /(?:شغال|شغاله|شغالة|مفعل|مفعّل|مقفول|مقفوله|مقفولة|لسه|؟|\?)/u;

/** The mode asked for in its own words: «اتكلمي معايا بالصوت». */
const SPOKEN_REQUEST =
  /(?:اتكلمي|اتكلم|كلميني|كلمينى|ردي|ردى|رد+يلي|رد+يلى|خليكي|خليكى)\s*(?:معايا\s*)?(?:ب?الصوت|صوت)/u;

/** «ابعتيلي صوت» is one recording, and it stays one recording. */
const ONE_RECORDING = /(?:ابعت|ابعتها|ابعتلي|ابعتيلي|ابعتلى|ابعتيلى|سمعني|سمعنى)/u;

/** «مش عايز وضع الصوت» is a no, however the request is worded. */
const NEGATION = /(?:^|\s)مش(?:\s|$)/u;

/** Words that say nothing about the switch, so «وضع الصوت» plus these is still just the phrase. */
const FILLER =
  /(?:لو\s*سمحت|من\s*فضلك|بليز|please|يا\s*سولينا|يا\s*سولي|دلوقتي|دلوقت|بقى|بقي|كده|معايا|بالنسبالي|علي\s*طول|على\s*طول)/gu;

/** A command is a sentence, not a paragraph. */
const MAX_WORDS = 8;

/** Diacritics, tatweel and the alef forms go, so one spelling matches them all. */
function normalize(text: string): string {
  return String(text ?? "")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    // A full stop is the end of the sentence, not part of the request.
    .replace(/[.,،؛:!…]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * What this message asks of the mode, or null when it asks nothing.
 *
 * Null is the safe answer: the message then reaches the model exactly as it always would.
 */
export function readVoiceModeIntent(text: string): VoiceModeIntent | null {
  const clean = normalize(text);
  if (!clean) return null;
  const words = clean.split(" ").filter(Boolean);
  if (words.length > MAX_WORDS) return null;

  const mentionsMode = MODE_WORD.test(clean);
  const asksForVoice = SPOKEN_REQUEST.test(clean) && !ONE_RECORDING.test(clean);
  const asksForWriting = WRITING_REQUEST.test(clean);
  if (!mentionsMode && !asksForVoice && !asksForWriting) return null;

  if (OFF_WORD.test(clean) || asksForWriting) return "off";
  // A question wins over a bare phrase: «وضع الصوت شغال؟» is asking, and «عايز أشغله» is not.
  if (STATUS_WORD.test(clean) && !ON_WORD.test(clean)) return "status";
  if (ON_WORD.test(clean)) return NEGATION.test(clean) ? "off" : "on";
  if (!mentionsMode) return "on";

  // «وضع الصوت» on its own - with nothing after it but courtesy - is the request.
  const rest = clean
    .replace(MODE_WORD, " ")
    .replace(FILLER, " ")
    .replace(/\s+/g, " ")
    .trim();
  return rest.length === 0 ? "on" : null;
}

export interface VoiceCommand {
  name: string;
  args: string;
}

/**
 * `/voice` and its arguments.
 *
 * A bare `/voice` reports the state and nothing else: a command that flips on its own is a command
 * that flips by accident. `/voice on`, `/voice off`, and their Arabic words are the switch.
 */
export function readVoiceModeCommand(
  command: VoiceCommand,
): VoiceModeIntent | null {
  if (command.name !== "voice") return null;
  const args = normalize(command.args);
  if (!args || /^(?:status|حاله|حالة|ايه|إيه)$/iu.test(args)) return "status";
  if (OFF_WORD.test(args)) return "off";
  if (ON_WORD.test(args)) return "on";
  return "status";
}
