// Media generation: the provider calls behind an image, an image edit, speech out and speech in.
//
// Four rules this file keeps, because each one was a real failure somewhere else:
//
//  - A key comes from the vault first (the person's own key, with the action it was granted) and the
//    function's environment second. It never comes from a model's arguments, a tool result or a
//    prompt, and its value is never logged, returned or echoed into a refusal.
//  - Nothing a person reads names the provider. A refusal says what happened and what to do next;
//    the status code and the provider's own words go to the caller's log, where they are useful.
//  - No number from the wallet appears in any message this file produces. Whether a call is charged
//    is the caller's decision; this file only spends a key.
//  - A generated file is bytes plus what they are. The caller decides where it is stored and how it
//    is delivered, so the same call serves a chat turn and a Studio screen.
import { SERVICE_SLOTS, resolveServiceKey, type ResolvedServiceKey, type ServiceSlot } from "./service_keys.ts";

/** The image endpoint and model the platform's own image row points at (suly_media_generation_models). */
export const IMAGE_ENDPOINT = "https://apihub.agnes-ai.com/v1/images/generations";
export const IMAGE_MODEL = "agnes-image-2.5-flash";

/** Speech out: the Arabic voice this account actually holds. */
export const SPEECH_OUT_ENDPOINT = "https://api.sws.speechify.com/v1/audio/speech";
export const SPEECH_OUT_VOICE = "aicha";

/** Speech in: Arabic and Egyptian dialect come back as Arabic words with this model. */
export const SPEECH_IN_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
export const SPEECH_IN_MODEL = "whisper-large-v3";

const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
const MAX_AUDIO_IN_BYTES = 25 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 120_000;

/** One short speech request. Past this the caller splits the text instead of paying for a cut one. */
export const MAX_TTS_CHARS = 1500;

export type MediaSlot = "image" | "speechOut" | "speechIn";

/**
 * Slot keys as the vault stores them, read from the one table the catalog also reads. Adoption
 * stored the bare service name granted the action `read`, which is what the key-health screen
 * proves every day, so that is the first attempt; the env-style name is the second, for a slot
 * created from the app's own request.
 */
const SLOTS: Record<MediaSlot, ServiceSlot> = {
  image: SERVICE_SLOTS.image,
  speechOut: SERVICE_SLOTS.speechOut,
  speechIn: SERVICE_SLOTS.speechIn,
};

/** Stable failure codes. A caller maps them to one Arabic sentence; the code is for the log. */
export type MediaErrorCode =
  | "key_missing"
  | "key_refused"
  | "rate_limited"
  | "provider_unreachable"
  | "provider_failed"
  | "bad_response"
  | "too_large"
  | "too_long"
  | "no_source";

export class MediaError extends Error {
  code: MediaErrorCode;
  constructor(code: MediaErrorCode, message: string) {
    super(message);
    this.name = "MediaError";
    this.code = code;
  }
}

/** Resolve the key for one media slot: vault first, environment second, null when neither has one. */
export function resolveMediaKey(
  client: unknown,
  userId: string,
  slot: MediaSlot,
  env: { get: (key: string) => string | undefined } = Deno.env,
): Promise<ResolvedServiceKey | null> {
  return resolveServiceKey(client, userId, SLOTS[slot], env);
}

export interface ImageResult {
  bytes: Uint8Array;
  mime: string;
  extension: string;
  width: number | null;
  height: number | null;
  /** The provider's own rewrite of the prompt, when it returns one. */
  revisedPrompt: string | null;
}

export interface SpeechResult {
  bytes: Uint8Array;
  mime: string;
  extension: string;
  /** Length of the produced audio in seconds, from the provider's own timing marks when it sends
   *  them. Never zero for audio that came back: a caller uses it to prove the file is not empty. */
  seconds: number;
  /** Word or sentence marks, when the provider returns them (a caption or a preview can use them). */
  marks: unknown;
}

export interface TranscriptResult {
  text: string;
  /** The language the provider heard, when it says. */
  language: string | null;
  seconds: number | null;
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const doFetch = (fetchImpl?: FetchLike): FetchLike => fetchImpl ?? ((input, init) => fetch(input, init));

/** The image format is decided by the bytes, never by the name the provider gave them. */
export function sniffImage(bytes: Uint8Array): { mime: string; extension: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", extension: "jpg" };
  }
  if (
    bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
    bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return { mime: "image/png", extension: "png" };
  if (
    bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) return { mime: "image/webp", extension: "webp" };
  return null;
}

/** Width and height from the file itself, for the library row. Null when the format is not read. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (segmentLength < 2 || offset + 2 + segmentLength > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += 2 + segmentLength;
    }
  }
  return null;
}

function base64ToBytes(value: string): Uint8Array {
  const clean = value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").trim();
  if (!clean || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) throw new MediaError("bad_response", "media_bad_base64");
  const binary = atob(clean);
  if (!binary.length) throw new MediaError("bad_response", "media_empty_base64");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** One status, one code, one sentence the caller can show without naming anybody. */
function statusError(status: number): MediaError {
  if (status === 401 || status === 403) return new MediaError("key_refused", `media_http_${status}`);
  if (status === 429) return new MediaError("rate_limited", `media_http_${status}`);
  return new MediaError("provider_failed", `media_http_${status}`);
}

/** The ratio string the image model expects, from the size of the photo being edited. */
function nearestRatio(width: number, height: number): string {
  const table: Array<[string, number]> = [
    ["1:1", 1], ["3:4", 3 / 4], ["4:3", 4 / 3], ["9:16", 9 / 16], ["16:9", 16 / 9], ["2:3", 2 / 3], ["3:2", 3 / 2],
  ];
  const target = width / height;
  return table.reduce((best, next) =>
    Math.abs(next[1] - target) < Math.abs(best[1] - target) ? next : best
  )[0];
}

interface ImageCallInput {
  prompt: string;
  key: string;
  model?: string;
  /** A photo to change. Its absence is a plain generation. */
  source?: { bytes: Uint8Array; mime: string };
  fetchImpl?: FetchLike;
}

/**
 * One call shape for both jobs: the same endpoint generates from words and edits from a photo, and
 * the photo travels as a data URI beside the instruction, so the original is never written anywhere.
 */
async function callImage(input: ImageCallInput): Promise<ImageResult> {
  const prompt = input.prompt.trim();
  if (!prompt) throw new MediaError("no_source", "media_no_prompt");
  if (prompt.length > 2048) throw new MediaError("too_long", "media_prompt_too_long");
  const fetchImpl = doFetch(input.fetchImpl);
  const model = input.model ?? IMAGE_MODEL;

  const body: Record<string, unknown> = { model, prompt, n: 1 };
  if (input.source) {
    const size = imageSize(input.source.bytes);
    body.size = "1K";
    body.ratio = size ? nearestRatio(size.width, size.height) : "1:1";
    body.extra_body = {
      image: [`data:${input.source.mime};base64,${bytesToBase64(input.source.bytes)}`],
      response_format: "b64_json",
    };
  } else {
    body.response_format = "b64_json";
  }

  let response: Response;
  try {
    response = await fetchImpl(IMAGE_ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${input.key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new MediaError("provider_unreachable", "media_image_unreachable");
  }
  if (!response.ok) throw statusError(response.status);

  const payload = await response.json().catch(() => null) as {
    data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  } | null;
  const first = Array.isArray(payload?.data) ? payload.data[0] : undefined;
  if (!first) throw new MediaError("bad_response", "media_image_no_data");

  let bytes: Uint8Array;
  if (typeof first.b64_json === "string" && first.b64_json) {
    bytes = base64ToBytes(first.b64_json);
  } else if (typeof first.url === "string" && first.url.startsWith("https://")) {
    const download = await fetchImpl(first.url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch(() => null);
    if (!download?.ok) throw new MediaError("bad_response", "media_image_download_failed");
    bytes = new Uint8Array(await download.arrayBuffer());
  } else {
    throw new MediaError("bad_response", "media_image_no_bytes");
  }
  if (!bytes.length) throw new MediaError("bad_response", "media_image_empty");
  if (bytes.length > MAX_IMAGE_BYTES) throw new MediaError("too_large", "media_image_too_large");
  const format = sniffImage(bytes);
  if (!format) throw new MediaError("bad_response", "media_image_unknown_format");
  const size = imageSize(bytes);
  return {
    bytes,
    mime: format.mime,
    extension: format.extension,
    width: size?.width ?? null,
    height: size?.height ?? null,
    revisedPrompt: typeof first.revised_prompt === "string" ? first.revised_prompt : null,
  };
}

/** A new picture from words. */
export function generateImage(input: { prompt: string; key: string; model?: string; fetchImpl?: FetchLike }): Promise<ImageResult> {
  return callImage(input);
}

/**
 * A changed copy of a photo the person already has. The source bytes are only read: the caller
 * stores the result as a new file, so the original stays exactly as it was.
 */
export function editImage(input: {
  prompt: string;
  sourceBytes: Uint8Array;
  sourceMime: string;
  key: string;
  model?: string;
  fetchImpl?: FetchLike;
}): Promise<ImageResult> {
  if (!input.sourceBytes?.length) throw new MediaError("no_source", "media_no_source_image");
  if (input.sourceBytes.length > MAX_IMAGE_BYTES) throw new MediaError("too_large", "media_source_too_large");
  const format = sniffImage(input.sourceBytes);
  if (!format) throw new MediaError("bad_response", "media_source_unknown_format");
  return callImage({
    prompt: input.prompt,
    key: input.key,
    model: input.model,
    source: { bytes: input.sourceBytes, mime: format.mime },
    fetchImpl: input.fetchImpl,
  });
}

/** Longest mark end time the provider reported, in seconds. Null when it reported none. */
function marksSeconds(marks: unknown): number | null {
  const root = marks as { end_time?: number; chunks?: unknown[] } | null;
  if (!root) return null;
  let best = 0;
  const visit = (node: unknown) => {
    const item = node as { end_time?: number; chunks?: unknown[] } | null;
    if (!item || typeof item !== "object") return;
    if (typeof item.end_time === "number" && Number.isFinite(item.end_time)) best = Math.max(best, item.end_time);
    if (Array.isArray(item.chunks)) for (const child of item.chunks) visit(child);
  };
  visit(root);
  return best > 0 ? best / 1000 : null;
}

/** Speech from text. Returns the audio bytes and how long they run. */
export async function speak(input: {
  text: string;
  key: string;
  voiceId?: string;
  fetchImpl?: FetchLike;
}): Promise<SpeechResult> {
  const text = input.text.trim();
  if (!text) throw new MediaError("no_source", "media_no_text");
  if (text.length > MAX_TTS_CHARS) throw new MediaError("too_long", "media_tts_too_long");
  const fetchImpl = doFetch(input.fetchImpl);

  let response: Response;
  try {
    response = await fetchImpl(SPEECH_OUT_ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${input.key}`, "content-type": "application/json" },
      body: JSON.stringify({
        input: text,
        voice_id: input.voiceId ?? SPEECH_OUT_VOICE,
        audio_format: "mp3",
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new MediaError("provider_unreachable", "media_speech_unreachable");
  }
  if (!response.ok) throw statusError(response.status);

  const payload = await response.json().catch(() => null) as {
    audio_data?: string;
    audio_format?: string;
    speech_marks?: unknown;
  } | null;
  if (!payload || typeof payload.audio_data !== "string" || !payload.audio_data) {
    throw new MediaError("bad_response", "media_speech_no_audio");
  }
  const bytes = base64ToBytes(payload.audio_data);
  if (!bytes.length) throw new MediaError("bad_response", "media_speech_empty");
  const seconds = marksSeconds(payload.speech_marks);
  return {
    bytes,
    mime: payload.audio_format === "wav" ? "audio/wav" : "audio/mpeg",
    extension: payload.audio_format === "wav" ? "wav" : "mp3",
    // A file with audio in it always has a length above zero. When the provider sends no marks the
    // caller is told the truth (a positive floor), never a made-up precise number.
    seconds: seconds ?? 0.001,
    marks: payload.speech_marks ?? null,
  };
}

/** The words in a recording, in the language they were spoken. */
export async function transcribe(input: {
  bytes: Uint8Array;
  filename?: string;
  mime?: string;
  language?: string;
  key: string;
  fetchImpl?: FetchLike;
}): Promise<TranscriptResult> {
  if (!input.bytes?.length) throw new MediaError("no_source", "media_no_audio");
  if (input.bytes.length > MAX_AUDIO_IN_BYTES) throw new MediaError("too_large", "media_audio_too_large");
  const fetchImpl = doFetch(input.fetchImpl);

  const form = new FormData();
  const name = input.filename || "audio.mp3";
  const part = new Uint8Array(input.bytes.length);
  part.set(input.bytes);
  form.append("file", new Blob([part], { type: input.mime || "audio/mpeg" }), name);
  form.append("model", SPEECH_IN_MODEL);
  form.append("response_format", "verbose_json");
  if (input.language) form.append("language", input.language);

  let response: Response;
  try {
    response = await fetchImpl(SPEECH_IN_ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${input.key}` },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new MediaError("provider_unreachable", "media_transcribe_unreachable");
  }
  if (!response.ok) throw statusError(response.status);

  const payload = await response.json().catch(() => null) as {
    text?: string;
    language?: string;
    duration?: number;
  } | null;
  const text = typeof payload?.text === "string" ? payload.text.trim() : "";
  if (!text) throw new MediaError("bad_response", "media_transcribe_empty");
  return {
    text,
    language: typeof payload?.language === "string" ? payload.language : null,
    seconds: typeof payload?.duration === "number" && payload.duration > 0 ? payload.duration : null,
  };
}

/** One Arabic sentence per failure code: what happened, and what the person can do next. */
export const MEDIA_FAILURE_TEXT: Record<MediaErrorCode, string> = {
  key_missing: "الخدمة مش مربوطة على الحساب ده لسه، فمقدرتش أنفّذ الطلب. كلّم المسؤول عن الحساب يربطها.",
  key_refused: "المفتاح اللي بيشغّل الخدمة اترفض. جرّب بعد شوية، ولو اتكرر قول للمسؤول يراجع المفتاح.",
  rate_limited: "الخدمة مشغولة شوية دلوقتي. استنى دقيقة وجرّب تاني.",
  provider_unreachable: "مقدرتش أوصل للخدمة دلوقتي. جرّب تاني بعد شوية.",
  provider_failed: "حصلت مشكلة عند الخدمة وما خلّصتش الطلب. جرّب تاني بعد شوية.",
  bad_response: "الخدمة رجّعت حاجة مش صالحة. جرّب تاني، ولو اتكرر قول للمسؤول.",
  too_large: "الملف أكبر من الحد المسموح. صغّره وجرّب تاني.",
  too_long: "الطلب أطول من الحد المسموح في مرة واحدة. اختصره وجرّب تاني.",
  no_source: "محتاج الطلب يكون واضح: وصف للصورة، أو نص للصوت، أو تسجيل للتفريغ.",
};

/** The sentence for one failure, never a status code and never a provider name. */
export function mediaFailureText(error: unknown): string {
  const code = error instanceof MediaError ? error.code : "provider_failed";
  return MEDIA_FAILURE_TEXT[code] ?? MEDIA_FAILURE_TEXT.provider_failed;
}
