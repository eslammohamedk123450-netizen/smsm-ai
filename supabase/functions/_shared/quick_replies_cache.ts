// Global infrastructure: quick replies cache (quick-replies-cache).
//
// Layer 1 is a zero-dependency static map: normalized chit-chat phrases map to
// canned Suly replies. Layer 2 persists earlier exact question/answer pairs in
// Postgres so a repeated question is answered with zero model calls.
// Every lookup/store failure is swallowed: the cache can only ever accelerate
// a response, never break one.

export const QUICK_REPLY_MAX_QUESTION_LENGTH = 120;
export const QUICK_REPLY_MAX_ANSWER_LENGTH = 600;
/** Exact-form DB entries stay valid for one day. */
export const QUICK_REPLY_TTL_SECONDS = 24 * 60 * 60;
// v3: conversation left the cache. The version is part of every stored key, so pairs persisted
// under v2 (greeting -> canned greeting) can no longer match, even if the guard above were bypassed.
const QUICK_REPLY_CACHE_VERSION = "v3";

/**
 * Conversation is not a cache.
 *
 * The owner overruled the canned table: a greeting answered from a table is the product talking, not
 * her, and a person notices by the third night. Greetings, thanks, ok, laughter, goodnights and
 * "how are you" now go to the model with the persona layer every single time. The table stays for
 * mechanical answers only - an exact repeat of a question whose answer cannot change - and holds
 * nothing a person says to another person.
 */
const REPLIES: Record<string, string> = {};

/** Aggressive normalization: diacritics, tatweel, letter variants, punctuation. */
export function normalizeQuickReply(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True for short chit-chat-like messages worth remembering verbatim. */
export function isQuickReplyCandidate(text: string): boolean {
  if (isConversationalMessage(text)) return false;
  const normalized = normalizeQuickReply(text);
  if (!normalized || normalized.length > QUICK_REPLY_MAX_QUESTION_LENGTH) return false;
  // Real work requests are longer, imperative, or contain search markers.
  if (/\b(اعمل|اعملي|ابحث|ابحثي|حلل|صمم|اكتب كود|برمج|خطة|قارن|موقع|تقرير)\b/u.test(normalized)) return false;
  if (/(?:تقدر|تستطيع|يمكنك|تنفيذ|تنفذ|وكيل|agent|رسم|مخطط|جدول|dashboard|chart|graph|مهام|task)/iu.test(normalized)) return false;
  if (normalized.split(" ").length > 8) return false;
  return true;
}

/**
 * The messages that are a person talking, not a question with a fixed answer.
 *
 * Matched against the normalized form (no diacritics, punctuation, or ة/أ/ى variants), so it is a
 * plain whole-message match. This exists as a rule rather than as an empty table so that a greeting
 * can never be re-added to the table later without failing this test: the refusal is structural.
 */
const CONVERSATIONAL =
  /^(?:السلام عليكم|سلام عليكم|سلام|مساء الخير|مساء النور|مساء الفل|مساء الورد|صباح الخير|صباح النور|صباح الفل|صباح الورد|اهلا|اهلا وسهلا|اهلين|هلا|مرحبا|هاي|ازيك|ازي حالك|ازيك عامل ايه|عامل ايه|عامله ايه|ايه الاخبار|الاخبار ايه|اخبارك|كيف حالك|كيفك|تصبح علي خير|تصبحي علي خير|يلا انام|انا هنام|تصبح علي خير يا سولينا|شكرا|شكرا لك|شكرا جدا|متشكر|متشكره|العفو|تمام|ماشي|اوكي|اوك|حاضر|ههه+|hi|hello|hey|thanks|thank you|ok|okay|good night|good morning|bye)$/iu;

/** Her name is not part of the message: «صباح الخير يا سولينا» is the same greeting. */
const HER_NAME = /(?:^|\s)(?:يا\s+)?(?:سولينا|سولي|solina)(?=\s|$)/gu;

export function isConversationalMessage(text: string): boolean {
  const normalized = normalizeQuickReply(text).replace(HER_NAME, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  return CONVERSATIONAL.test(normalized);
}

export function lookupStaticQuickReply(text: string): string | null {
  if (isConversationalMessage(text)) return null;
  const normalized = normalizeQuickReply(text);
  if (!normalized) return null;
  return REPLIES[normalized] ?? null;
}

export interface QuickReplyLookupResult {
  reply: string | null;
  source: "static" | "database" | null;
}

/**
 * Layer 1 is synchronous and free; layer 2 asks Postgres for an earlier exact
 * answer. A missing RPC or table degrades to "no hit" without noise.
 */
export async function lookupQuickReply(
  supabase: any,
  userId: string | null,
  text: string,
): Promise<QuickReplyLookupResult> {
  const staticReply = lookupStaticQuickReply(text);
  if (staticReply) return { reply: staticReply, source: "static" };
  // A stored answer to a greeting is still a canned greeting, so the refusal has to sit here too:
  // rows written under an older version would otherwise replay a reply she never said this time.
  if (isConversationalMessage(text)) return { reply: null, source: null };
  if (!userId) return { reply: null, source: null };
  try {
    const { data, error } = await supabase.rpc("suly_quick_reply_lookup", {
      p_user_id: userId,
      p_question_norm: `${QUICK_REPLY_CACHE_VERSION}:${normalizeQuickReply(text)}`,
    });
    if (error) throw new Error(error.message);
    const answer = typeof data === "string" ? data.trim() : "";
    if (!answer) return { reply: null, source: null };
    return { reply: answer, source: "database" };
  } catch (error) {
    console.warn("Quick reply lookup failed:", error instanceof Error ? error.message : String(error));
    return { reply: null, source: null };
  }
}

/** Persists a short chit-chat answer so the next identical ask costs nothing. */
export async function storeQuickReply(
  supabase: any,
  userId: string | null,
  question: string,
  answer: string,
): Promise<void> {
  if (!userId) return;
  if (!isQuickReplyCandidate(question)) return;
  const trimmed = answer.trim();
  if (!trimmed || trimmed.length > QUICK_REPLY_MAX_ANSWER_LENGTH) return;
  try {
    const { error } = await supabase.rpc("suly_quick_reply_store", {
      p_user_id: userId,
      p_question_norm: `${QUICK_REPLY_CACHE_VERSION}:${normalizeQuickReply(question)}`,
      p_question: question.slice(0, QUICK_REPLY_MAX_QUESTION_LENGTH),
      p_answer: trimmed,
      p_ttl_seconds: QUICK_REPLY_TTL_SECONDS,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.warn("Quick reply store failed:", error instanceof Error ? error.message : String(error));
  }
}
