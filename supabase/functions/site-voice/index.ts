/**
 * The site door's voice: he talks into /chat/, and her answer comes back as a recording.
 *
 * This function is the door only. What happens to a recording, and in what order, lives in
 * `voice_turn.ts`; the two halves of the audio live where they already lived - `transcribeForUser`
 * and `speakAnswer`, the modules Telegram's voice notes and voice replies use. Nothing about her
 * words is decided here: the turn goes to `site-chat`, the same function a typed message goes to,
 * so a spoken turn and a typed turn are answered by the same model with the same persona and the
 * same history.
 *
 * The typed path is untouched: a request with no recording never reaches this file.
 *
 * The response carries the recording of the answer as base64 next to its text. He gets the text
 * whatever happens to the audio, so a speech failure costs him the sound and never the answer.
 */
import { MAX_AUDIO_IN_BYTES, MediaError, mediaFailureText, transcribeForUser } from "../_shared/media_generation.ts";
import { speakAnswer } from "../telegram-webhook/voice_out.ts";
import { voiceTurn, type ChatFn } from "./voice_turn.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const url = Deno.env.get("SUPABASE_URL") ?? "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const serviceHeaders = {
  apikey: service,
  Authorization: `Bearer ${service}`,
  "Content-Type": "application/json",
};

/** The answer path gets this long before the door gives up and says so. */
const CHAT_TIMEOUT_MS = 90_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

async function userIdFrom(token: string): Promise<string | null> {
  if (!token) return null;
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = (await response.json()) as { id?: string };
  return typeof user.id === "string" ? user.id : null;
}

/** The vault's own rpc, which is the only database call the audio modules need. */
function vaultRpc() {
  return async (fn: string, args: Record<string, unknown>) => {
    try {
      const response = await fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: serviceHeaders,
        body: JSON.stringify(args),
      });
      const text = await response.text();
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!response.ok) return { data: null, error: { message: `${fn} refused` } };
      return { data, error: null };
    } catch {
      return { data: null, error: { message: `${fn} unreachable` } };
    }
  };
}

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const clean = String(value ?? "").replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    if (!clean) return null;
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** The three shapes an answer has ever come back in, read exactly as the page reads them. */
function answerFrom(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const body = payload as Record<string, unknown>;
  const response = body.response as Record<string, unknown> | string | undefined;
  if (typeof response === "string") return response;
  if (response && typeof response === "object") {
    const choices = (response as Record<string, unknown>).choices;
    if (Array.isArray(choices)) {
      const first = choices[0] as Record<string, unknown> | undefined;
      const message = first?.message as Record<string, unknown> | undefined;
      if (message && typeof message.content === "string") return message.content;
    }
  }
  if (typeof body.text === "string") return body.text;
  return "";
}

/** One Arabic sentence from a failed answer path, never a status code. */
function sentenceFrom(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const error = (payload as Record<string, unknown>).error;
  return typeof error === "string" && error.trim() ? error.trim() : null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ error: "Method not allowed; use POST." }, 405);

  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const userId = await userIdFrom(token);
  if (!userId) return json({ error: "unauthorized" }, 401);

  let body: {
    conversation_id?: string;
    request_id?: string;
    audio?: string;
    mime?: string;
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }

  const audio = typeof body.audio === "string" ? body.audio : "";
  if (!audio) return json({ error: mediaFailureText(new MediaError("no_source", "site_voice_no_audio")) }, 422);
  // base64 is four characters per three bytes: a size check before the decode keeps a huge body
  // from being turned into a huge buffer just to be refused.
  if (audio.length > Math.ceil(MAX_AUDIO_IN_BYTES / 3) * 4 + 1024) {
    return json({ error: mediaFailureText(new MediaError("too_large", "site_voice_too_large")) }, 413);
  }
  const bytes = base64ToBytes(audio);
  if (!bytes?.length) return json({ error: mediaFailureText(new MediaError("no_source", "site_voice_no_audio")) }, 422);

  const rpc = vaultRpc();
  const conversationId = typeof body.conversation_id === "string" && body.conversation_id ? body.conversation_id : null;
  const requestId = typeof body.request_id === "string" && body.request_id ? body.request_id : null;

  const chat: ChatFn = async (input) => {
    try {
      const response = await fetch(`${url}/functions/v1/site-chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: anon,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          conversation_id: input.conversationId,
          request_id: input.requestId,
          messages: [{ role: "user", content: input.message }],
        }),
        signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
      });
      const text = await response.text();
      let payload: unknown = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = null;
      }
      return {
        ok: response.ok,
        status: response.status,
        answer: answerFrom(payload),
        failure: sentenceFrom(payload),
      };
    } catch {
      return { ok: false, status: 0, answer: "", failure: null };
    }
  };

  const result = await voiceTurn({
    audio: bytes,
    mime: typeof body.mime === "string" ? body.mime : "audio/webm",
    conversationId,
    requestId,
    hear: async (input) => {
      const heard = await transcribeForUser({
        client: { rpc },
        userId,
        bytes: input.bytes,
        filename: input.filename,
        mime: input.mime,
      });
      return { text: heard.text, seconds: heard.seconds };
    },
    chat,
    speak: async (input) => {
      const spoken = await speakAnswer({ text: input.text, userId, rpc });
      return {
        ok: spoken.ok,
        bytes: spoken.bytes,
        mime: spoken.mime,
        seconds: spoken.seconds,
        failure: spoken.failure,
      };
    },
  });

  if (result.kind === "failed") return json({ error: result.sentence }, result.status);

  return json({
    heard: true,
    transcript: result.transcript,
    text: result.text,
    spoken: result.spoken,
    audio: result.audio ? bytesToBase64(result.audio) : null,
    audio_mime: result.audioMime,
    seconds: result.seconds,
    note: result.note,
  });
});
