// Global infrastructure: the answer cache that sits in front of the models.
//
// One cache, in front of every text-model call the app makes, so a repeated ask
// costs no request and no tokens. It is deliberately narrow, and the narrowness
// is the feature:
//
//   * Per account, always. Every key carries the user id and every lookup names
//     it, so an answer produced on one account can never be served to another.
//     There is no global branch in this module.
//   * Never a turn that changed something. An answer is only stored when no tool
//     ran and nothing was generated, sent, booked or deleted, and a stored entry
//     whose metadata says a tool ran is never returned.
//   * Never live state. Questions about an inbox, a balance, a price, a
//     calendar, the news, a link, the weather or "now" are refused before the
//     cache is even asked, because a stale answer to those is worse than no
//     cache at all.
//   * Measured. Every lookup, hit, miss and skip writes one row to
//     ai_cache_events, and ai_cache_savings turns those rows into requests
//     avoided and tokens saved against the measured 2545 input tokens per agent
//     step.
//
// The exact layer needs no embedding provider, so it works today. The semantic
// layer is optional and only runs when an embedding is already in hand.

import { containsSensitiveText, normalizeText, sha256Hex } from "./prompt_keys.ts";

export const ANSWER_CACHE_VERSION = "v1";
/** A chat answer stays reusable for a day; an agent answer for six hours. */
export const ANSWER_CACHE_TTL_SECONDS = 24 * 60 * 60;
export const ANSWER_CACHE_AGENT_TTL_SECONDS = 6 * 60 * 60;
/** The one measured figure the consumption work uses: input tokens per agent step. */
export const AGENT_STEP_BASELINE_INPUT_TOKENS = 2545;
/** Answers shorter than this are not worth a row. */
export const ANSWER_CACHE_MIN_ANSWER_CHARS = 20;
/** Questions shorter than this are too ambiguous to reuse an answer for. */
export const ANSWER_CACHE_MIN_QUESTION_CHARS = 8;

export type AnswerCacheMode = "chat" | "agent";

export interface AnswerCacheRequest {
  /** The account this request belongs to. Part of every key, so a key can only
   *  ever match rows written for the same account. */
  userId: string;
  userMessage: string;
  mode: AnswerCacheMode;
  featureKey?: string;
  systemPrompt?: string | null;
  routingMode?: string | null;
  pinnedModelId?: number | string | null;
  temperature?: number | null;
  hasAttachments?: boolean;
  wantsLiveSearch?: boolean;
  hasConnectorRequest?: boolean;
  hasCalendarRequest?: boolean;
}

export interface AnswerCachePlan {
  /** May this request be answered from the cache? */
  eligible: boolean;
  /** Why not, in one word, for the metric row. */
  reason: string;
  /** The word that made it live state, when that is the reason. */
  liveStateMarker: string | null;
  ttlSeconds: number;
}

export interface AnswerCacheStoreCheck {
  plan: AnswerCachePlan;
  answer: string;
  toolsRan: boolean;
  producedFiles: boolean;
  truncated?: boolean;
  status?: string;
}

/**
 * Questions whose answer is a fact about the world right now. The list is
 * deliberately generous: refusing to cache costs savings, and a stale answer
 * costs the person's trust. Arabic markers are matched as substrings (Arabic
 * has no word-boundary escape); ASCII markers only as whole words.
 */
const LIVE_STATE_MARKERS: Array<[marker: string, category: string]> = [
  // inbox, mail, messages
  // «بريد» on its own is how he says it («آخر بريد إلكتروني جالي»), and a cached answer to that
  // question is a mailbox read served from a day-old turn. The bare noun covers «بريدي» and
  // «البريد», so it replaces them.
  ["بريد", "inbox"], ["الايميل", "inbox"], ["الإيميل", "inbox"], ["ايميلي", "inbox"],
  ["رسايلي", "inbox"], ["الرسائل", "inbox"], ["inbox", "inbox"], ["unread", "inbox"],
  ["غير مقروء", "inbox"],
  // money, balances, prices
  ["رصيدي", "balance"], ["الرصيد", "balance"], ["فلوسي", "balance"], ["حسابي البنكي", "balance"],
  ["بكام", "price"], ["سعره", "price"], ["سعرها", "price"], ["السعر", "price"], ["الأسعار", "price"],
  ["الاسعار", "price"], ["الدولار", "price"], ["اليورو", "price"], ["الجنيه", "price"],
  ["بيتكوين", "price"], ["bitcoin", "price"], ["price", "price"], ["exchange rate", "price"],
  ["balance", "balance"],
  // calendar, appointments
  ["مواعيدي", "calendar"], ["المواعيد", "calendar"], ["ميعادي", "calendar"],
  ["تقويمي", "calendar"], ["الكالندر", "calendar"], ["calendar", "calendar"], ["agenda", "calendar"],
  // now, today, latest
  ["النهاردة", "now"], ["النهارده", "now"], ["دلوقتي", "now"], ["دلوقت", "now"],
  ["الآن", "now"], ["الان", "now"], ["الحين", "now"], ["بكرة", "now"], ["بكره", "now"],
  ["today", "now"], ["tonight", "now"], ["right now", "now"], ["latest", "now"],
  ["currently", "now"], ["this morning", "now"], ["this week", "now"],
  // news and what is new
  ["أخبار", "news"], ["اخبار", "news"], ["الجديد", "news"], ["آخر الأخبار", "news"],
  ["news", "news"],
  // live search
  ["ابحث", "search"], ["دور في", "search"], ["جوجل", "search"], ["search", "search"],
  ["google", "search"],
  // links (the page behind them changes)
  ["http://", "link"], ["https://", "link"], ["www.", "link"],
  // anything that produces a file, an image or a video
  ["ملف", "file"], ["مستند", "file"], ["pdf", "file"], ["word", "file"], ["excel", "file"],
  ["تقرير", "file"], ["صورة", "file"], ["صوره", "file"], ["فيديو", "file"],
  ["file", "file"], ["report", "file"], ["image", "file"], ["video", "file"],
  ["cv", "file"], ["resume", "file"], ["سيرة ذاتية", "file"], ["presentation", "file"],
  ["عرض تقديمي", "file"], ["slides", "file"], ["مستند", "file"],
  // orders and delivery
  ["أوردر", "order"], ["اوردر", "order"], ["شحنة", "order"], ["توصيل", "order"],
  ["order", "order"], ["delivery", "order"], ["tracking", "order"],
  // the person's own vault (answered from server metadata, never worth caching)
  ["خزنتي", "vault"], ["الخزنة", "vault"], ["vault", "vault"],
  // weather
  ["الطقس", "weather"], ["الجو", "weather"], ["weather", "weather"],
];

/**
 * Follow-ups that only mean something next to an earlier turn ("and the
 * second one?", "continue"). The same words in a fresh conversation have a
 * different answer, so they are never cached.
 */
const CONTEXTUAL_MARKERS: string[] = [
  "كمّل", "كمل", "التاني", "التانية", "التالت", "ده", "دي", "دا", "كمان", "برضه",
  "برضو", "نفس الحاجة", "زي ما قلت", "continue", "go on", "more of", "the second one",
  "same thing", "another one",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAscii(value: string): boolean {
  return /^[\x00-\x7F]+$/.test(value);
}

/** Returns the category of the first live-state marker found, or null. */
export function findLiveStateMarker(text: string): { marker: string; category: string } | null {
  const normalized = normalizeText(text);
  if (!normalized) return null;
  for (const [marker, category] of LIVE_STATE_MARKERS) {
    const needle = marker.toLowerCase();
    if (isAscii(needle)) {
      if (new RegExp(`\\b${escapeRegExp(needle)}\\b`, "i").test(normalized)) {
        return { marker, category };
      }
    } else if (normalized.includes(normalizeText(needle))) {
      return { marker, category };
    }
  }
  return null;
}

export function isContextualFollowUp(text: string): boolean {
  const normalized = normalizeText(text);
  if (!normalized) return false;
  return CONTEXTUAL_MARKERS.some((marker) => {
    const needle = marker.toLowerCase();
    return isAscii(needle)
      ? new RegExp(`\\b${escapeRegExp(needle)}\\b`, "i").test(normalized)
      : normalized.includes(normalizeText(needle));
  });
}

/**
 * Decides whether this request may be answered from the cache at all. Runs
 * before any provider call, so a refusal here costs nothing.
 */
export function planAnswerCache(request: AnswerCacheRequest): AnswerCachePlan {
  const ttlSeconds = request.mode === "agent" ? ANSWER_CACHE_AGENT_TTL_SECONDS : ANSWER_CACHE_TTL_SECONDS;
  const refuse = (reason: string, liveStateMarker: string | null = null): AnswerCachePlan =>
    ({ eligible: false, reason, liveStateMarker, ttlSeconds: 0 });

  const text = (request.userMessage ?? "").trim();
  if (!text) return refuse("empty");
  if (request.hasAttachments) return refuse("attachments");
  if (request.wantsLiveSearch) return refuse("live_search");
  if (request.hasConnectorRequest) return refuse("connected_app");
  if (request.hasCalendarRequest) return refuse("calendar");
  const live = findLiveStateMarker(text);
  if (live) return refuse(`live_state:${live.category}`, live.marker);
  if (containsSensitiveText(text)) return refuse("sensitive");
  if (normalizeText(text).length < ANSWER_CACHE_MIN_QUESTION_CHARS) return refuse("too_short");
  if (isContextualFollowUp(text)) return refuse("contextual");
  return { eligible: true, reason: "eligible", liveStateMarker: null, ttlSeconds };
}

/**
 * Decides whether the finished answer may be stored. This is the gate that
 * keeps every turn which changed something out of the cache.
 */
/**
 * A refusal or a failure is never an answer worth remembering.
 *
 * A permission refusal ("I can't share that", "مش مسموح لي") and an error
 * ("something went wrong, try again") both arrive as a completed turn with no
 * tool run, so every other gate would let them through. Caching one would serve
 * the same refusal to the same account for the whole TTL, long after the reason
 * for it went away. The check looks at the opening of the answer, because a
 * refusal leads with the refusal, and at the whole answer for failure wording.
 */
const REFUSAL_LEAD =
  /^(?:عذر[اً]?|آسف|اسف|معلش|للأسف|للاسف|للأسف،|sorry|i['’]?m sorry|i am sorry|i can['’]?t|i cannot|i['’]?m not able|i am not able|i don['’]?t have (?:access|permission)|i do not have (?:access|permission)|i['’]?m unable|i am unable|not authorized|unauthorized|لا أستطيع|لا استطيع|لا يمكنني|مش قادر|مش هقدر|مش مسموح|غير مسموح|لا أملك|لا املك|ليس لدي|لا يوجد لدي)/i;
const FAILURE_WORDING =
  /(?:حدث خطأ|حصل خطأ|حصلت مشكلة|حدثت مشكلة|تعذر (?:إكمال|اكمال|تنفيذ|الوصول)|فشل (?:الطلب|التنفيذ)|أعد المحاولة|اعد المحاولة|إعادة المحاولة|something went wrong|try again|please retry|failed to (?:complete|fetch|load)|an error occurred|internal error)/i;

export function answerLooksLikeRefusalOrFailure(answer: string): boolean {
  const trimmed = (answer ?? "").trim();
  if (!trimmed) return true;
  if (FAILURE_WORDING.test(trimmed)) return true;
  return REFUSAL_LEAD.test(trimmed.slice(0, 240));
}

export function canStoreAnswer(check: AnswerCacheStoreCheck): { store: boolean; reason: string } {
  if (!check.plan.eligible) return { store: false, reason: check.plan.reason };
  if (check.toolsRan) return { store: false, reason: "tools_ran" };
  if (check.producedFiles) return { store: false, reason: "produced_files" };
  if (check.truncated) return { store: false, reason: "truncated" };
  if (check.status && check.status !== "completed") return { store: false, reason: `status:${check.status}` };
  const answer = (check.answer ?? "").trim();
  if (answer.length < ANSWER_CACHE_MIN_ANSWER_CHARS) return { store: false, reason: "answer_too_short" };
  if (answerLooksLikeRefusalOrFailure(answer)) return { store: false, reason: "refusal_or_failure" };
  if (containsSensitiveText(answer)) return { store: false, reason: "sensitive_answer" };
  return { store: true, reason: "eligible" };
}

export function estimateTokens(text: string): number {
  return Math.ceil((text ?? "").length / 4);
}

function normalizeTemperature(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "default";
  return (Math.round(Math.min(2, Math.max(0, value)) * 100) / 100).toFixed(2);
}

export interface AnswerCacheKeys {
  promptHash: string;
  contextHash: string;
}

/**
 * Two hashes. The prompt hash answers "the same question, asked the same way".
 * The context hash answers "in the same surroundings": the same mode, the same
 * routing, and the same system prompt, so a cached answer cannot outlive a
 * change in how the assistant was told to behave.
 */
export async function buildAnswerCacheKeys(request: AnswerCacheRequest): Promise<AnswerCacheKeys> {
  const featureKey = (request.featureKey ?? "general").trim().toLowerCase() || "general";
  const mode = request.mode === "agent" ? "agent" : "chat";
  const account = (request.userId ?? "").trim().toLowerCase();
  const promptPayload = [
    "answer-cache", ANSWER_CACHE_VERSION, account, featureKey, mode,
    normalizeText(request.userMessage ?? ""),
    normalizeTemperature(request.temperature),
  ].join("|");
  const systemFingerprint = await sha256Hex(normalizeText(request.systemPrompt ?? ""));
  const pinnedModel = request.routingMode === "manual" && request.pinnedModelId != null
    ? String(request.pinnedModelId)
    : "auto";
  const contextPayload = [
    "answer-cache-context", ANSWER_CACHE_VERSION, account, featureKey, mode,
    request.routingMode === "manual" ? "manual" : "auto",
    pinnedModel,
    systemFingerprint,
  ].join("|");
  const [promptHash, contextHash] = await Promise.all([sha256Hex(promptPayload), sha256Hex(contextPayload)]);
  return { promptHash, contextHash };
}

/**
 * The migration that creates the cache objects may land after the function that
 * calls them (they are separate deploys). Until it does, every call would fail
 * and every failure would log. One failure marks the cache unavailable for a few
 * minutes, so a function deployed ahead of its migration behaves exactly like
 * the code before it: no cache, no noise, no latency.
 */
const CACHE_RETRY_AFTER_MS = 5 * 60 * 1000;
let cacheUnavailableUntil = 0;

export function isAnswerCacheUnavailable(now = Date.now()): boolean {
  return now < cacheUnavailableUntil;
}

function noteCacheFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  // Only a missing object (or a missing function) means "not deployed yet".
  if (/does not exist|Could not find the function|schema cache|PGRST202|42883|42P01/i.test(message)) {
    cacheUnavailableUntil = Date.now() + CACHE_RETRY_AFTER_MS;
  }
}

/** Test hook: forget a previous failure so the next call is attempted again. */
export function resetAnswerCacheAvailability(): void {
  cacheUnavailableUntil = 0;
}

export interface CachedAnswer {
  id: string;
  answer: string;
  modelIdentifier: string | null;
  providerType: string | null;
  createdAt: string | null;
  inputTokens: number;
}

function numericMetadata(metadata: unknown, key: string): number | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = (metadata as Record<string, unknown>)[key];
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
}

/**
 * Asks Postgres for this account's earlier answer. Every failure degrades to a
 * miss: the cache can only ever accelerate a reply, never break one.
 */
export async function lookupAnswerCache(
  supabase: any,
  input: { userId: string; featureKey: string; promptHash: string; contextHash: string },
): Promise<CachedAnswer | null> {
  if (!input.userId || !input.promptHash) return null;
  if (isAnswerCacheUnavailable()) return null;
  try {
    const { data, error } = await supabase.rpc("suly_answer_cache_lookup", {
      p_user_id: input.userId,
      p_feature_key: input.featureKey,
      p_prompt_hash: input.promptHash,
      p_context_hash: input.contextHash,
    });
    if (error) throw new Error(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== "object") return null;
    const answer = typeof row.response_text === "string" ? row.response_text.trim() : "";
    if (!answer) return null;
    return {
      id: String(row.id ?? ""),
      answer,
      modelIdentifier: typeof row.model_identifier === "string" ? row.model_identifier : null,
      providerType: typeof row.provider_type === "string" ? row.provider_type : null,
      createdAt: typeof row.created_at === "string" ? row.created_at : null,
      inputTokens: numericMetadata(row.metadata, "input_tokens") ?? AGENT_STEP_BASELINE_INPUT_TOKENS,
    };
  } catch (error) {
    noteCacheFailure(error);
    console.warn("Answer cache lookup failed:", error instanceof Error ? error.message : String(error));
    return null;
  }
}

export async function recordAnswerCacheHit(supabase: any, cacheId: string): Promise<void> {
  if (!cacheId) return;
  try {
    const { error } = await supabase.rpc("suly_answer_cache_hit", { p_id: cacheId });
    if (error) console.warn("Could not count an answer cache hit:", error.message);
  } catch (error) {
    console.warn("Could not count an answer cache hit:", error instanceof Error ? error.message : String(error));
  }
}

export interface StoreAnswerCacheInput {
  userId: string;
  featureKey: string;
  promptHash: string;
  contextHash: string;
  userMessage: string;
  answer: string;
  mode: AnswerCacheMode;
  ttlSeconds: number;
  modelIdentifier?: string | null;
  providerType?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

/** Writes one answer for one account. Best effort, never throws. */
export async function storeAnswerCache(supabase: any, input: StoreAnswerCacheInput): Promise<string | null> {
  if (!input.userId || !input.promptHash) return null;
  if (isAnswerCacheUnavailable()) return null;
  try {
    const { data, error } = await supabase.rpc("suly_answer_cache_store", {
      p_user_id: input.userId,
      p_feature_key: input.featureKey,
      p_prompt_hash: input.promptHash,
      p_context_hash: input.contextHash,
      p_prompt_text: input.userMessage.slice(0, 8000),
      p_response_text: input.answer.slice(0, 20000),
      p_model_identifier: input.modelIdentifier ?? null,
      p_provider_type: input.providerType ?? null,
      p_ttl_seconds: input.ttlSeconds,
      p_metadata: {
        cache_version: ANSWER_CACHE_VERSION,
        mode: input.mode,
        tools_ran: false,
        input_tokens: input.inputTokens ?? null,
        output_tokens: input.outputTokens ?? null,
      },
    });
    if (error) throw new Error(error.message);
    return typeof data === "string" ? data : null;
  } catch (error) {
    noteCacheFailure(error);
    console.warn("Could not store an answer cache entry:", error instanceof Error ? error.message : String(error));
    return null;
  }
}

export interface AnswerCacheEvent {
  userId: string;
  layer: "exact" | "semantic" | "plan";
  outcome: "hit" | "miss" | "skip" | "store";
  reason?: string | null;
  featureKey?: string | null;
  mode?: string | null;
  modelIdentifier?: string | null;
  tokensAvoided?: number;
  latencyMs?: number | null;
}

/** One row per decision, so the savings can be read back. Best effort. */
export async function recordAnswerCacheEvent(supabase: any, event: AnswerCacheEvent): Promise<void> {
  if (!event.userId) return;
  if (isAnswerCacheUnavailable()) return;
  try {
    const { error } = await supabase.from("ai_cache_events").insert({
      user_id: event.userId,
      layer: event.layer,
      outcome: event.outcome,
      reason: event.reason ?? null,
      feature_key: event.featureKey ?? null,
      mode: event.mode ?? null,
      model_identifier: event.modelIdentifier ?? null,
      tokens_avoided: Math.max(0, Math.round(event.tokensAvoided ?? 0)),
      latency_ms: event.latencyMs ?? null,
    });
    if (error) {
      noteCacheFailure(new Error(error.message));
      console.warn("Could not record an answer cache event:", error.message);
    }
  } catch (error) {
    noteCacheFailure(error);
    console.warn("Could not record an answer cache event:", error instanceof Error ? error.message : String(error));
  }
}
