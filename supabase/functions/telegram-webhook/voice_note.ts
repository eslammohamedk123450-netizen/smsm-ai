/**
 * A voice note, turned into the words the person said.
 *
 * Telegram hands the bot an audio file and nothing else; the turn it runs expects text. So the
 * note is downloaded, transcribed, and the transcript is handed to the ordinary turn exactly as
 * if the person had typed it. The reply never mentions transcription: he wants to talk to the
 * bot, not to a pipeline.
 *
 * The key is the one already in his vault (slot "groq"), read through the same service the
 * skills use, and the request is the same `transcribe` helper the media.transcribe skill calls —
 * one provider, one code path, so the bot and the skill cannot disagree about what works.
 *
 * Failure is spoken, not silent: a caller that cannot transcribe says so in one sentence and
 * offers typing, rather than answering as if the person had said nothing.
 */

import { transcribe } from "../_shared/media_generation.ts";
/** The wider shape the media helper takes: it may hand the fetch a URL or a Request. */
export type WideFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface VoiceNoteOptions {
  url: string;
  serviceRoleKey: string;
  fetchImpl?: WideFetch;
  /** The provider's own key when the account has none; the same fallback the skills use.
   *  Read lazily, on the first voice note, so a plain `deno test` never touches the environment. */
  envKey?: () => string | null;
}

export type VoiceResult =
  | { ok: true; text: string; language: string | null; seconds: number | null }
  | { ok: false; reason: "no_key" | "too_large" | "provider_failed" | "empty" };

/** Telegram voice notes arrive as Ogg/Opus; the provider sniffs the bytes anyway. */
const VOICE_MIME = "audio/ogg";

export function createVoiceNotes(options: VoiceNoteOptions) {
  const base = `${options.url.replace(/\/+$/, "")}/rest/v1`;
  const fetchImpl: WideFetch = options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function keyFor(userId: string): Promise<string | null> {
    try {
      const response = await fetchImpl(`${base}/rpc/suly_service_vault_use_secret`, {
        method: "POST",
        headers: {
          apikey: options.serviceRoleKey,
          Authorization: `Bearer ${options.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_user_id: userId,
          p_slot_key: "groq",
          p_action_key: "read",
        }),
      });
      if (response.ok) {
        const value = await response.json();
        if (typeof value === "string" && value.trim()) return value.trim();
      }
    } catch {
      // Fall through to the environment key below.
    }
    const fallback = (options.envKey?.() ?? "").trim();
    return fallback || null;
  }

  return {
    async transcribeFor(input: { userId: string; bytes: Uint8Array; mime?: string | null; filename?: string | null }): Promise<VoiceResult> {
      const key = await keyFor(input.userId);
      if (!key) return { ok: false, reason: "no_key" };
      try {
        const result = await transcribe({
          bytes: input.bytes,
          mime: input.mime || VOICE_MIME,
          filename: input.filename || "voice.ogg",
          key,
          fetchImpl,
        });
        const text = String(result.text ?? "").trim();
        if (!text) return { ok: false, reason: "empty" };
        return { ok: true, text, language: result.language ?? null, seconds: result.seconds ?? null };
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === "too_large") return { ok: false, reason: "too_large" };
        return { ok: false, reason: "provider_failed" };
      }
    },
  };
}
