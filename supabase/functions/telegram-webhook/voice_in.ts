/**
 * Voice in: a recording he sent becomes words the assistant can answer.
 *
 * The Telegram channel has only ever refused a voice note, because a voice note is a file and the
 * handler could read files only as text. The words in a recording are not in the file as text, so
 * the file is transcribed first and the answer path is handed the same thing it always gets: a
 * message. Nothing downstream knows the difference.
 *
 * Three things this file will not do:
 *
 *  - It never names the provider to the person. A failure is one Arabic sentence from
 *    media_generation.ts, and the status code goes to the caller's log.
 *  - It never logs, returns or echoes the key. The key comes from the vault through
 *    media_generation.ts, is spent on one request, and stays in that request.
 *  - It never guesses what was said. An empty transcript is a failure with a sentence, not a
 *    message that says "[رسالة صوتية]" with nothing in it.
 */
import { TRANSCRIPTION_PREFIX } from "../_shared/transcription.ts";
import {
  MediaError,
  mediaFailureText,
  transcribeForUser,
} from "../_shared/media_generation.ts";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** The one database call this module needs: the vault's own rpc. */
export type VaultRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string } | null }>;

/** A recording longer than this is cut, not refused: the beginning is what he asked about. */
export const MAX_TRANSCRIPT_CHARS = 4000;

/**
 * The line that says a recording came through as noise.
 *
 * It is not the transcript marker: there are no words to hand on, and handing on words that were
 * guessed is what produced «تمام، وإيه الحاجة التانية؟» on 15 Dec and, at 22:55 the same night, a
 * confident answer about the price of the dollar to a recording nobody could read.
 */
export const VOICE_UNCLEAR_MARKER = "[[suly-voice-unclear:v1]]";

/**
 * How sure the provider has to be before its words are handed to the model as his words.
 *
 * Deliberately low: a real Egyptian recording scores high even with background noise, and asking a
 * man to repeat something he said clearly is its own failure. It is set to catch a mishearing, not
 * a mediocre one.
 */
export const MIN_TRANSCRIPT_CONFIDENCE = 0.55;

/** A recording this long, with this few words in it, was not heard - it was invented. */
export const RATE_FLOOR_SECONDS = 5;
export const MIN_WORDS_PER_SECOND = 0.5;

/** Whether these words can be handed on as what he said. */
export function transcriptLooksUnclear(input: {
  text: string;
  seconds: number | null;
  confidence: number | null;
}): boolean {
  const text = input.text.trim();
  if (!text) return true;
  // He speaks Arabic. A recording of Arabic that comes back with no Arabic letter in it was not
  // heard, whatever the provider thought of it.
  if (/[A-Za-z]/.test(text) && !/[\u0600-\u06FF]/.test(text)) return true;
  if (input.confidence !== null && input.confidence < MIN_TRANSCRIPT_CONFIDENCE) return true;
  const words = text.split(/\s+/).filter(Boolean).length;
  if (
    input.seconds !== null && input.seconds >= RATE_FLOOR_SECONDS &&
    words / input.seconds < MIN_WORDS_PER_SECOND
  ) return true;
  return false;
}

export interface VoiceInResult {
  ok: boolean;
  /** What was said, when it was heard. */
  text: string;
  /** What the answer path receives instead of the recording. */
  marker: string;
  /** Length of the recording, when the provider reports it. */
  seconds: number | null;
  /** One Arabic sentence for the person when the recording could not be heard. */
  failure: string | null;
  /** True when the words were not trusted: the answer path is told, and gets no transcript. */
  unclear: boolean;
  /** What the provider said about its own words, for the log. */
  confidence: number | null;
}

/**
 * How the words are handed on.
 *
 * The line is deliberately plain: it says the message came as a recording, so a reply that refers
 * to "what you wrote" reads as a mistake. It is not an instruction to the model and it is not a
 * place to hide anything - the transcript follows it word for word.
 */
export function voiceMarker(transcript: string): string {
  return `${TRANSCRIPTION_PREFIX}\n${transcript}`;
}

/**
 * What the answer path gets when the words are not trusted.
 *
 * The recording is announced - so the answer is spoken and short, like any spoken turn - and the
 * words are left out entirely. A model given the garbled text will always find something in it; a
 * model given no text can only say it did not hear him.
 */
export function voiceUnclearMarker(): string {
  return `[رسالة صوتية من صاحب الحساب]\n${VOICE_UNCLEAR_MARKER}`;
}

function failed(sentence: string): VoiceInResult {
  return { ok: false, text: "", marker: "", seconds: null, failure: sentence, unclear: false, confidence: null };
}

/**
 * Hear one recording.
 *
 * The key is resolved first, so a missing key is reported as a missing key rather than as a failed
 * transcription, and no request is made with an empty credential.
 */
export async function hearVoice(input: {
  bytes: Uint8Array;
  mime: string | null;
  filename: string | null;
  userId: string;
  rpc: VaultRpc;
  env?: { get: (key: string) => string | undefined };
  fetchImpl?: FetchLike;
}): Promise<VoiceInResult> {
  if (!input.bytes?.length) {
    return failed(mediaFailureText(new MediaError("no_source", "voice_no_audio")));
  }

  let heard;
  try {
    heard = await transcribeForUser({
      client: { rpc: input.rpc },
      userId: input.userId,
      bytes: input.bytes,
      filename: input.filename ?? "voice.ogg",
      mime: input.mime ?? "audio/ogg",
      fetchImpl: input.fetchImpl,
      env: input.env ?? Deno.env,
    });
  } catch (error) {
    return failed(mediaFailureText(error));
  }

  const text = heard.text.trim().slice(0, MAX_TRANSCRIPT_CHARS).trim();
  if (!text) {
    return failed(mediaFailureText(new MediaError("bad_response", "voice_empty")));
  }

  if (transcriptLooksUnclear({ text, seconds: heard.seconds, confidence: heard.confidence })) {
    return {
      ok: true,
      text: "",
      marker: voiceUnclearMarker(),
      seconds: heard.seconds,
      failure: null,
      unclear: true,
      confidence: heard.confidence,
    };
  }

  return {
    ok: true,
    text,
    marker: voiceMarker(text),
    seconds: heard.seconds,
    failure: null,
    unclear: false,
    confidence: heard.confidence,
  };
}
