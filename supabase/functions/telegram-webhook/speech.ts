/**
 * Voice in, voice out.
 *
 * Transcription is Deepgram (nova-3, Arabic) and speech is ElevenLabs - the
 * engine this project's app is already configured with - using the linked
 * user's own deposited keys. A key is read through a service-role-only SQL
 * function, one key per request, and is never logged, returned in a response,
 * or included in an error message.
 *
 * Both providers are optional in the sense that matters here: a user with no
 * deposited key gets a plain sentence back instead of a broken voice flow, and
 * the channel keeps answering text.
 */

import type { FetchLike } from "./telegram_api.ts";

export const STT_MODEL = "nova-3";
export const STT_LANGUAGE = "ar";
export const STT_TIMEOUT_MS = 45_000;

/**
 * The words this channel hears wrong when nothing tells the engine they exist.
 * Nova-3's keyterm prompting boosts up to 100 terms and needs no training; the
 * owner heard "سولينا" come back as "سوولينا" and "قوليلي بحبك" as "قوليلي لي بحبك",
 * which is the classic symptom of a transcriber with no keyterms at all.
 * Plain terms only: the parameter takes no weights and no comma-separated list.
 */
export const STT_KEYTERMS = [
  "سولينا",
  "Solina",
  "إسلام",
  "سمسم",
  "رفيق",
  "رفيقة",
  "سولي",
  "استوديو",
  "سوميجا",
  "Somega",
] as const;

/**
 * Below this, the transcript is a guess and the channel says so instead of
 * acting on it. A misheard request that gets executed is worse than a question.
 */
export const STT_CONFIDENT = 0.85;

export const TTS_MODEL = "eleven_multilingual_v2";
/**
 * A female ElevenLabs voice that speaks Arabic through the multilingual model.
 * The app lets the owner pick a voice per reply; the channel needs one stable
 * voice, so it is a setting here rather than a per-message choice.
 */
export const DEFAULT_TTS_VOICE_ID = "EXAVITQu4vr4xnSDxMaL";
export const TTS_TIMEOUT_MS = 45_000;
/**
 * A spoken answer longer than this stops being an answer and starts being a
 * lecture. Past it the reply goes out as text, which is what the owner asked
 * for on the channel anyway.
 */
export const MAX_SPEECH_CHARS = 700;

export interface SpeechDeps {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: FetchLike;
  log?: (line: string) => void;
  deepgramBase?: string;
  elevenLabsBase?: string;
  speechifyBase?: string;
  speechifyKey?: string | null;
  speechifyVoiceId?: string;
  voiceId?: string;
  ttsModel?: string;
  language?: string;
  /** Test seam: an env override for the transcription key. */
  deepgramKey?: string | null;
  elevenLabsKey?: string | null;
}

export type SpeechFailureCode =
  | "no_key"
  | "empty"
  | "provider"
  | "network"
  | "too_long";

export type TranscribeResult =
  | { ok: true; text: string; confidence: number | null }
  | { ok: false; code: SpeechFailureCode; detail: string };

export type SpeakResult =
  | { ok: true; bytes: Uint8Array; mimeType: string }
  | { ok: false; code: SpeechFailureCode; detail: string };

export interface Speech {
  transcribe(input: {
    userId: string;
    bytes: Uint8Array;
    mimeType: string | null;
  }): Promise<TranscribeResult>;
  speak(input: { userId: string; text: string }): Promise<SpeakResult>;
}

const SLOT_KEYS = { deepgram: "deepgram", elevenlabs: "elevenlabs", speechify: "speechify" } as const;

/** Strips what only reads well on a screen: emphasis, code fences, link syntax. */
export function speechPlainText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}[-*+]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|\s)[*_]([^*_]+)[*_](\s|$)/g, "$1$2$3")
    .replace(/[*_#>]+/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function speechFits(text: string): boolean {
  return speechPlainText(text).length <= MAX_SPEECH_CHARS;
}

/**
 * Whether this message asks to hear the answer.
 *
 * Voice is opt-in: a spoken reply spends the owner's ElevenLabs credits, and
 * the free plan's 10,000 a month are his to spend, not the channel's. So a
 * reply is text unless the message asks for voice in so many words.
 */
const VOICE_REQUEST = new RegExp(
  [
    "رد(\\s*(ده|دا|داً))?\\s*بصوت",
    "رد\\s*صوتي",
    "بصوتك",
    "بالفويس",
    "(^|[^\\p{L}])(ال)?فويس([^\\p{L}]|$)",
    "قولها\\s*بصوت",
    "سمعني",
    "اسمعني",
    "(^|[^\\p{L}])voice([^\\p{L}]|$)",
  ].join("|"),
  "iu",
);

export function wantsVoice(text: string): boolean {
  const normalized = String(text ?? "")
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0670]/g, "");
  return VOICE_REQUEST.test(normalized);
}

export function createSpeech(deps: SpeechDeps): Speech {
  const fetchImpl: FetchLike = deps.fetchImpl ??
    ((input, init) => fetch(input, init));
  const log = deps.log ?? (() => {});
  const deepgramBase = (deps.deepgramBase ?? "https://api.deepgram.com")
    .replace(/\/+$/, "");
  const speechifyBase = (deps.speechifyBase ?? "https://api.sws.speechify.com").replace(/\/+$/, "");
  const speechifyVoiceId = deps.speechifyVoiceId ?? "aicha";
  const elevenLabsBase = (deps.elevenLabsBase ?? "https://api.elevenlabs.io")
    .replace(/\/+$/, "");
  const voiceId = deps.voiceId ?? DEFAULT_TTS_VOICE_ID;
  const ttsModel = deps.ttsModel ?? TTS_MODEL;
  const language = deps.language ?? STT_LANGUAGE;

  /** One key, by slot, for a user who is linked to this channel. */
  const readKey = async (
    userId: string,
    slot: string,
  ): Promise<string | null> => {
    if (!deps.supabaseUrl || !deps.serviceRoleKey) return null;
    try {
      const response = await fetchImpl(
        `${deps.supabaseUrl}/rest/v1/rpc/telegram_speech_secret`,
        {
          method: "POST",
          headers: {
            apikey: deps.serviceRoleKey,
            Authorization: `Bearer ${deps.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_user_id: userId, p_slot: slot }),
        },
      );
      if (!response.ok) {
        log(`telegram: speech key read failed for ${slot} (${response.status})`);
        return null;
      }
      const parsed = JSON.parse(await response.text()) as unknown;
      return typeof parsed === "string" && parsed.trim().length > 0
        ? parsed.trim()
        : null;
    } catch (error) {
      log(
        `telegram: speech key read failed for ${slot}: ${
          (error as Error).message
        }`,
      );
      return null;
    }
  };

  const transcribe: Speech["transcribe"] = async (input) => {
    const key = deps.deepgramKey ?? await readKey(
      input.userId,
      SLOT_KEYS.deepgram,
    );
    if (!key) return { ok: false, code: "no_key", detail: "no deepgram key" };

    const query = new URLSearchParams({
      model: STT_MODEL,
      language,
      smart_format: "true",
      punctuate: "true",
    });
    for (const term of STT_KEYTERMS) query.append("keyterm", term);
    let response: Response;
    // A fresh ArrayBuffer: the request body type does not accept a view over
    // shared memory, and the bytes are already ours to copy.
    const audio = input.bytes.slice().buffer as ArrayBuffer;
    try {
      response = await fetchImpl(`${deepgramBase}/v1/listen?${query}`, {
        method: "POST",
        headers: {
          Authorization: `Token ${key}`,
          "Content-Type": input.mimeType ?? "audio/ogg",
        },
        body: audio,
        signal: AbortSignal.timeout(STT_TIMEOUT_MS),
      });
    } catch (error) {
      return { ok: false, code: "network", detail: (error as Error).message };
    }
    const raw = await response.text().catch(() => "");
    if (!response.ok) {
      return {
        ok: false,
        code: "provider",
        detail: `deepgram ${response.status}: ${raw.slice(0, 160)}`,
      };
    }
    let transcript = "";
    let confidence: number | null = null;
    try {
      const payload = JSON.parse(raw) as {
        results?: {
          channels?: {
            alternatives?: { transcript?: string; confidence?: number }[];
          }[];
        };
      };
      const best = payload.results?.channels?.[0]?.alternatives?.[0];
      transcript = (best?.transcript ?? "").trim();
      confidence = typeof best?.confidence === "number"
        ? best.confidence
        : null;
    } catch {
      return { ok: false, code: "provider", detail: "deepgram: bad json" };
    }
    if (!transcript) return { ok: false, code: "empty", detail: "no speech" };
    return { ok: true, text: transcript, confidence };
  };

  const speak: Speech["speak"] = async (input) => {
    const text = speechPlainText(input.text);
    if (!text) return { ok: false, code: "empty", detail: "nothing to say" };
    if (text.length > MAX_SPEECH_CHARS) {
      return { ok: false, code: "too_long", detail: `${text.length} chars` };
    }
    // Speechify, not ElevenLabs. The owner's ElevenLabs key was switched off at the
    // provider ("unusual activity, free tier disabled"), so voice out that depended on
    // it was dead in production. Speechify is the engine the app's own media skill
    // already speaks with, and the same key works here.
    const key = deps.speechifyKey ?? await readKey(
      input.userId,
      SLOT_KEYS.speechify,
    );
    if (!key) return { ok: false, code: "no_key", detail: "no speechify key" };

    let response: Response;
    try {
      response = await fetchImpl(`${speechifyBase}/v1/audio/speech`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: text,
          voice_id: speechifyVoiceId,
          audio_format: "mp3",
        }),
        signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
      });
    } catch (error) {
      return { ok: false, code: "network", detail: (error as Error).message };
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 160);
      return {
        ok: false,
        code: "provider",
        detail: `speechify ${response.status}: ${detail}`,
      };
    }
    let encoded = "";
    try {
      const payload = JSON.parse(await response.text()) as { audio_data?: string };
      encoded = typeof payload.audio_data === "string" ? payload.audio_data : "";
    } catch {
      return { ok: false, code: "provider", detail: "speechify: bad json" };
    }
    if (!encoded) return { ok: false, code: "provider", detail: "empty audio" };
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    if (bytes.byteLength === 0) {
      return { ok: false, code: "provider", detail: "empty audio" };
    }
    return { ok: true, bytes, mimeType: "audio/mpeg" };
  };

  return { transcribe, speak };
}
